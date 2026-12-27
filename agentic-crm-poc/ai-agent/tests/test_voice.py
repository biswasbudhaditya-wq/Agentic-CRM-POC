import asyncio,copy,io,json,logging,math,os,struct,sys,tempfile,time,unittest,wave
from pathlib import Path
from unittest.mock import Mock,patch
from uuid import uuid4
from agent.voice import VoiceService,VoiceError,validate_audio

def audio(seconds=.5,*,silent=False):
 out=io.BytesIO()
 with wave.open(out,'wb') as w:
  w.setnchannels(1);w.setsampwidth(2);w.setframerate(16000)
  w.writeframes(b''.join(struct.pack('<h',0 if silent else int(5000*math.sin(i/15))) for i in range(int(16000*seconds))))
 return out.getvalue()

class VoiceFixture:
 def __init__(self):
  self.temp=tempfile.TemporaryDirectory(prefix='crm-voice-unit-');self.root=Path(self.temp.name);self.binary=self.root/'recognizer';self.model=self.root/'model'
  self.binary.write_text('#!'+sys.executable+'''\nimport json,pathlib,sys,time,os
args=sys.argv;model=pathlib.Path(args[args.index('-m')+1]);mode=model.read_text();(model.parent/'child.pid').write_text(str(os.getpid()))
assert not any(k.startswith('CRM_') for k in os.environ)
if mode=='SLEEP':time.sleep(3)
if mode=='FAIL':sys.exit(2)
text='x'*4001 if mode=='LONG' else 'bad\\x00text' if mode=='NUL' else 'Confirm the order and activate it.'
pathlib.Path(args[args.index('-of')+1]+'.json').write_text(json.dumps({'transcription':[{'text':text}]}))
''');self.binary.chmod(0o700)
 def service(self,mode='OK',timeout=2):
  self.model.write_text(mode);m={'binary':str(self.binary),'binarySha256':VoiceService.digest(self.binary),'model':str(self.model),'modelSha256':VoiceService.digest(self.model),'language':'en','modelId':'whisper-base','backend':'CPU'}
  s=VoiceService(m,enabled=True,timeout=timeout);s.root=self.root/'transient';s.root.mkdir(exist_ok=True);return s
 def close(self):self.temp.cleanup()

class VoiceAudioTests(unittest.TestCase):
 def test_canonical_wav_and_silence(self):
  self.assertEqual(validate_audio(audio()),500)
  with self.assertRaises(VoiceError) as e:validate_audio(audio(silent=True))
  self.assertEqual(e.exception.code,'VOICE_NO_SPEECH')
 def test_compressed_truncated_header_extra_and_long_audio_rejected(self):
  good=audio();bad=[good[:30],good+b'junk',b'not-a-wave',audio(.1),audio(30.1)]
  stereo=bytearray(good);stereo[22:24]=struct.pack('<H',2);bad.append(stereo)
  for value in bad:
   with self.subTest(size=len(value)),self.assertRaises(VoiceError):validate_audio(value)
 def test_disabled_or_invalid_manifest_never_dispatches(self):
  self.assertFalse(VoiceService().availability()['available']);self.assertFalse(VoiceService({'binary':'/missing'},enabled=True).ready)

class VoiceServiceTests(unittest.IsolatedAsyncioTestCase):
 async def asyncSetUp(self):self.fx=VoiceFixture();self.service=self.fx.service()
 async def asyncTearDown(self):self.fx.close()
 async def read(self,*,utterance=None,current=lambda:None,disconnected=None):
  async def connected():return False
  return await self.service.transcribe(audio(),'private-session',utterance or str(uuid4()),0,'CONTEXTUAL',current,disconnected or connected,'trace')
 async def entered(self):
  for _ in range(100):
   if (self.fx.root/'child.pid').exists():return
   await asyncio.sleep(.01)
  self.fail('Owned test child not started')
 def assert_clean(self):
  self.assertEqual(list(self.service.root.iterdir()),[]);self.assertEqual(self.service._active,{})
  pidfile=self.fx.root/'child.pid'
  if pidfile.exists():
   with self.assertRaises(ProcessLookupError):os.kill(int(pidfile.read_text()),0)
 async def test_transcript_is_untrusted_text_only_and_not_logged(self):
  with self.assertLogs('uvicorn.error.crm_voice',level='INFO') as logs:r=await self.read()
  self.assertEqual(r['transcript'],'Confirm the order and activate it.');self.assertNotIn(r['transcript'],'\n'.join(logs.output));self.assertNotIn('private-session','\n'.join(logs.output));self.assert_clean()
 async def test_duplicate_requires_new_utterance(self):
  key=str(uuid4());await self.read(utterance=key)
  with self.assertRaises(VoiceError) as e:await self.read(utterance=key)
  self.assertEqual(e.exception.code,'VOICE_UTTERANCE_USED')
 async def test_timeout_kills_child_and_removes_audio(self):
  self.service=self.fx.service('SLEEP',timeout=.05)
  with self.assertRaises(VoiceError) as e:await self.read()
  self.assertEqual(e.exception.code,'VOICE_TIMEOUT');self.assert_clean()
 async def test_owned_cancel_foreign_denied_and_global_busy(self):
  self.service=self.fx.service('SLEEP');key=str(uuid4());task=asyncio.create_task(self.read(utterance=key));await self.entered()
  with self.assertRaises(VoiceError) as e:await self.read()
  self.assertEqual(e.exception.status,429)
  with self.assertRaises(VoiceError) as e:self.service.cancel('other-session',key)
  self.assertEqual(e.exception.status,404);self.service.cancel('private-session',key)
  with self.assertRaises(VoiceError) as e:await task
  self.assertEqual(e.exception.code,'VOICE_CANCELLED');self.assert_clean()
 async def test_scope_expiry_and_disconnect_discard_pending_text(self):
  for code in ['VOICE_CONTEXT_CHANGED','SESSION_REQUIRED','DISCONNECT']:
   self.service=self.fx.service('SLEEP');changed=False
   def current():
    if changed and code!='DISCONNECT':raise VoiceError(401 if code=='SESSION_REQUIRED' else 409,code,'changed')
   async def disconnected():return changed and code=='DISCONNECT'
   task=asyncio.create_task(self.read(current=current,disconnected=disconnected));await asyncio.sleep(.15);changed=True
   with self.assertRaises(VoiceError) as e:await task
   self.assertEqual(e.exception.code,'VOICE_CANCELLED' if code=='DISCONNECT' else code);self.assert_clean()
 async def test_cancelled_task_kills_process(self):
  self.service=self.fx.service('SLEEP');task=asyncio.create_task(self.read());await self.entered();task.cancel()
  with self.assertRaises(asyncio.CancelledError):await task
  self.assert_clean()
 async def test_invalid_output_and_process_failure(self):
  for mode,code in [('LONG','VOICE_TRANSCRIPT_LIMIT'),('NUL','VOICE_TRANSCRIPT_LIMIT'),('FAIL','VOICE_RECOGNIZER_UNAVAILABLE')]:
   self.service=self.fx.service(mode)
   with self.assertRaises(VoiceError) as e:await self.read()
   self.assertEqual(e.exception.code,code);self.assert_clean()
