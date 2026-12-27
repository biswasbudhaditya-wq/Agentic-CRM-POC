"""Transcription-only local boundary. No CRM client, business tools or cloud calls."""
import asyncio
import hashlib
import json
import logging
import math
import os
from pathlib import Path
import re
import shutil
import signal
import struct
import tempfile
import time
from threading import Event, Lock
from uuid import UUID

MAX_AUDIO_BYTES=960044
MAX_SECONDS=30
MAX_TEXT=4000
SAMPLE_RATE=16000
LOGGER=logging.getLogger('uvicorn.error.crm_voice')
ROOT=Path(__file__).resolve().parents[2]

class VoiceError(Exception):
 def __init__(self,status,code,message):self.status,self.code,self.message=status,code,message

def fail(status,code,message):raise VoiceError(status,code,message)

def validate_audio(data):
 if len(data)>MAX_AUDIO_BYTES:fail(413,'VOICE_AUDIO_TOO_LARGE','Recording exceeds the30second limit.')
 if len(data)<44:fail(415,'VOICE_AUDIO_FORMAT','Record PCM16 mono16000Hz WAV audio.')
 riff,size,wave,fmt,fmt_size,codec,channels,rate,byte_rate,align,bits,chunk,length=struct.unpack('<4sI4s4sIHHIIHH4sI',data[:44])
 if (riff,wave,fmt,fmt_size,codec,channels,rate,byte_rate,align,bits,chunk)!=(b'RIFF',b'WAVE',b'fmt ',16,1,1,16000,32000,2,16,b'data') or size!=len(data)-8 or length!=len(data)-44 or length%2:
  fail(415,'VOICE_AUDIO_FORMAT','Record PCM16 mono16000Hz WAV audio; compressed/extra chunks are unsupported.')
 seconds=length/32000
 if not .25<=seconds<=MAX_SECONDS:fail(422,'VOICE_AUDIO_DURATION','Record between0.25and30seconds.')
 samples=struct.unpack('<'+str(length//2)+'h',data[44:])
 if not samples or max(abs(x) for x in samples)<50:fail(422,'VOICE_NO_SPEECH','No audible speech detected. Try again or type your request.')
 return round(seconds*1000)

class VoiceService:
 def __init__(self,manifest=None,*,enabled=False,timeout=20):
  self.enabled=enabled;self.timeout=timeout;self.manifest=manifest;self.reason='VOICE_DISABLED';self.ready=False
  self._lock=Lock();self._active={};self._seen={}
  self.root=ROOT/'.voice-runtime'/'transient'
  if enabled:
   self.reason='VOICE_NOT_CONFIGURED'
   if manifest:
    try:
     self.binary=Path(manifest['binary']).resolve();self.model=Path(manifest['model']).resolve()
     if not self.binary.is_file() or not os.access(self.binary,os.X_OK) or not self.model.is_file():raise ValueError
     if self.digest(self.binary)!=manifest['binarySha256'] or self.digest(self.model)!=manifest['modelSha256']:raise ValueError
     if manifest['language']!='en' or manifest['backend'] not in {'CPU','METAL'} or manifest['modelId'] not in {'whisper-base','whisper-small'}:raise ValueError
     self.ready=True;self.reason=None;self.root.mkdir(parents=True,exist_ok=True,mode=0o700);self.root.chmod(0o700);self._clean_orphans()
    except (OSError,KeyError,ValueError):self.reason='VOICE_NOT_CONFIGURED'
 @staticmethod
 def digest(path):
  h=hashlib.sha256()
  with path.open('rb') as f:
   for chunk in iter(lambda:f.read(1024*1024),b''):h.update(chunk)
  return h.hexdigest()
 @classmethod
 def from_environment(cls):
  enabled=os.environ.get('CRM_VOICE_ENABLED','false').lower()
  if enabled not in {'true','false'}:raise ValueError('CRM_VOICE_ENABLED must be true or false.')
  manifest=None;p=ROOT/'.voice-runtime'/'selected.json'
  if enabled=='true':
   try:manifest=json.loads(p.read_text())
   except (OSError,ValueError):pass
  return cls(manifest,enabled=enabled=='true')
 def _clean_orphans(self):
  for p in self.root.iterdir():
   match=re.fullmatch(r'job-(\d+)-[a-z0-9_]+',p.name)
   if not match or p.is_symlink() or not p.is_dir() or time.time()-p.stat().st_mtime<300:continue
   try:os.kill(int(match[1]),0)
   except ProcessLookupError:shutil.rmtree(p)
   except PermissionError:pass
 def availability(self):
  return {'available':self.ready,'reason':self.reason,'language':'en','composer':'CONTEXTUAL','maxSeconds':30,'maxBytes':MAX_AUDIO_BYTES,'experimental':True,**({'recognizer':'whisper.cpp','modelId':self.manifest['modelId'],'modelSha256':self.manifest['modelSha256']} if self.ready else {})}
 def cancel(self,session,utterance):
  with self._lock:
   job=self._active.get((session,utterance))
   if job is None:fail(404,'VOICE_NOT_FOUND','No active recording belongs to this session.')
   job.set()
  return {'status':'CANCEL_REQUESTED','utteranceId':utterance}
 async def transcribe(self,audio,session,utterance,context,composer,current,disconnected,trace):
  if not self.ready:fail(503,self.reason,'Voice input is unavailable. You can type your request.')
  duration=validate_audio(audio);current();key=(session,utterance);now=time.monotonic()
  with self._lock:
   self._seen={k:t for k,t in self._seen.items() if now-t<900}
   if key in self._seen:fail(409,'VOICE_UTTERANCE_USED','This recording was already submitted. Record a new utterance; no automatic retry.')
   if self._active:fail(429,'VOICE_BUSY','Local transcription is busy. Try a new recording shortly or type your request.')
   if len(self._seen)>=512:fail(429,'VOICE_BUSY','Voice input has reached its temporary limit. Use typing.')
   stop=Event();self._active[key]=stop;self._seen[key]=now
  started=time.monotonic();wall_started=time.time();outcome='FAILED';child=None;temporary=None
  LOGGER.info(json.dumps({'operation':'voice.transcription','eventType':'STARTED','correlationId':trace,'outcome':'STARTED','audioDurationMs':duration}))
  try:
   temporary=tempfile.TemporaryDirectory(prefix='job-'+str(os.getpid())+'-',dir=self.root);temp=temporary.name
   directory=Path(temp);directory.chmod(0o700);wav=directory/'audio.wav';wav.write_bytes(audio);wav.chmod(0o600)
   prefix=directory/'result'
   args=[str(self.binary),'-m',str(self.model),'-f',str(wav),'-l','en','-t','4','-oj','-of',str(prefix),'-np','-nt','-nf']
   if self.manifest['backend']=='CPU':args.append('-ng')
   # Recognizer receives audio and fixed parameters only, never CRM tokens/env.
   child=await asyncio.create_subprocess_exec(*args,stdout=asyncio.subprocess.DEVNULL,stderr=asyncio.subprocess.DEVNULL,env={'PATH':os.defpath,'TMPDIR':temp,'LANG':'en_US.UTF-8'},start_new_session=True,umask=0o077)
   while child.returncode is None:
    current()
    if stop.is_set():fail(409,'VOICE_CANCELLED','Recording discarded. Type or record a new request.')
    if await disconnected():fail(409,'VOICE_CANCELLED','The recording request was disconnected.')
    if max(time.monotonic()-started,time.time()-wall_started)>self.timeout:fail(504,'VOICE_TIMEOUT','Transcription timed out. Type your request or record a shorter clip.')
    try:await asyncio.wait_for(child.wait(),.1)
    except TimeoutError:pass
   current()
   if stop.is_set():fail(409,'VOICE_CANCELLED','Recording discarded.')
   if child.returncode!=0:fail(503,'VOICE_RECOGNIZER_UNAVAILABLE','Local recognition failed. Type your request or record again.')
   result=prefix.with_suffix('.json')
   if not result.is_file() or result.stat().st_size>262144:fail(422,'VOICE_INVALID_TRANSCRIPT','No bounded transcript was produced. Use typing.')
   try:
    payload=json.loads(result.read_text());segments=payload['transcription']
    if not isinstance(segments,list) or not all(isinstance(x,dict) and isinstance(x.get('text'),str) for x in segments):raise ValueError
    text=' '.join(x['text'].strip() for x in segments).strip()
   except (ValueError,KeyError,TypeError,UnicodeDecodeError):fail(422,'VOICE_INVALID_TRANSCRIPT','Recognition did not return valid text. Use typing.')
   if not text or text in {'[BLANK_AUDIO]','[ Silence ]','(silence)','[Music]','[MUSIC]'}:fail(422,'VOICE_NO_SPEECH','No speech was recognized. Type your request or record again.')
   if len(text)>MAX_TEXT or any(ord(c)<32 and c not in '\n\t' or 0xD800<=ord(c)<=0xDFFF for c in text):fail(422,'VOICE_TRANSCRIPT_LIMIT','Transcript cannot fit safely. Record a shorter request; no text was truncated.')
   current();outcome='SUCCEEDED'
   return {'utteranceId':utterance,'contextVersion':context,'composer':composer,'transcript':text,'language':'en','audioDurationMs':duration,'processingMs':round((time.monotonic()-started)*1000,2),'recognizer':'whisper.cpp','modelId':self.manifest['modelId'],'modelSha256':self.manifest['modelSha256'],'correlationId':trace}
  except VoiceError as e:outcome=e.code;raise
  except asyncio.CancelledError:outcome='VOICE_CANCELLED';raise
  except (OSError,ValueError):outcome='VOICE_RECOGNIZER_UNAVAILABLE';fail(503,outcome,'Local recognition is unavailable. Use typing.')
  finally:
   try:
    if child and child.returncode is None:
     try:os.killpg(child.pid,signal.SIGKILL)
     except ProcessLookupError:pass
     await asyncio.shield(child.wait())
   finally:
    if temporary is not None:temporary.cleanup()
    with self._lock:self._active.pop(key,None)
    LOGGER.info(json.dumps({'operation':'voice.transcription','eventType':'COMPLETED','correlationId':trace,'outcome':outcome,'audioDurationMs':duration,'processingMs':round((time.monotonic()-started)*1000,2)}))
