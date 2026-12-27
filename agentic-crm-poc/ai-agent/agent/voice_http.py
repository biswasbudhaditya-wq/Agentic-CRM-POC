"""Session/origin-bound audio upload; never dispatches text to an assistant."""
import asyncio
import re
from threading import BoundedSemaphore
from uuid import UUID
from fastapi import Request
from fastapi.responses import JSONResponse
from starlette.requests import ClientDisconnect
from .voice import VoiceError,VoiceService,MAX_AUDIO_BYTES,fail

def install_voice_routes(app,settings,require_session,require_ui_origin):
 service=VoiceService.from_environment();app.state.voice=service;uploads=BoundedSemaphore(2)
 @app.exception_handler(VoiceError)
 async def voice_error(request,error):
  return JSONResponse(status_code=error.status,content={'code':error.code,'message':error.message,'correlationId':request.state.correlation_id},headers={'Cache-Control':'no-store'})
 def identity(value):
  try:
   if str(UUID(value))!=value:raise ValueError
  except (ValueError,TypeError,AttributeError):fail(400,'VOICE_INVALID_REQUEST','Supply a canonical recording UUID.')
  return value
 def availability():
  value=service.availability()
  if not settings.contextual_assistance_enabled:value.update(available=False,reason='VOICE_DISABLED')
  return value
 @app.get('/api/voice/availability')
 def voice_availability(request:Request):
  # Same-origin browser GETs omit Origin but carry Sec-Fetch-Site.
  origin=request.headers.get('origin');site=request.headers.get('sec-fetch-site')
  if origin is not None:require_ui_origin(request)
  elif site not in {None,'same-origin','none'}:fail(403,'FORBIDDEN','The browser origin is not allowed.')
  require_session(request);return availability()
 @app.post('/api/voice/transcriptions/{utterance_id}/cancel')
 def cancel(utterance_id:str,request:Request):
  require_ui_origin(request);session=require_session(request)
  return service.cancel(session.reference,identity(utterance_id))
 @app.post('/api/voice/transcriptions')
 async def transcribe(request:Request):
  require_ui_origin(request);session=require_session(request)
  if not availability()['available']:fail(503,availability()['reason'],'Voice input is unavailable. Type your request.')
  if request.headers.get('content-type','').split(';')[0].strip().lower()!='audio/wav':fail(415,'VOICE_AUDIO_FORMAT','Upload browser-recorded WAV audio.')
  utterance=identity(request.headers.get('x-voice-utterance-id'));version=request.headers.get('x-workspace-context-version','');composer=request.headers.get('x-voice-composer')
  if not re.fullmatch(r'0|[1-9][0-9]{0,15}',version):fail(400,'VOICE_INVALID_REQUEST','Supply the current workspace version.')
  version=int(version)
  if composer!='CONTEXTUAL':fail(403,'VOICE_COMPOSER_UNSUPPORTED','Voice input belongs to Contextual Assistance only.')
  def current():
   import time
   with session.lock:
    if session.expires_at<=time.monotonic():fail(401,'SESSION_REQUIRED','Your session expired. Reopen it and record again.')
    if session.selection_epoch!=version:fail(409,'VOICE_CONTEXT_CHANGED','Customer or account changed. The recording was discarded; record again in the current context.')
  current()
  length=request.headers.get('content-length')
  if length is not None:
   if not re.fullmatch(r'[0-9]{1,10}',length):fail(400,'VOICE_INVALID_REQUEST','Invalid audio size.')
   if int(length)>MAX_AUDIO_BYTES:fail(413,'VOICE_AUDIO_TOO_LARGE','Recording exceeds the30second limit.')
  if not uploads.acquire(blocking=False):fail(429,'VOICE_BUSY','Voice upload is busy. Use typing or try later.')
  audio=bytearray()
  try:
   async with asyncio.timeout(5):
    async for chunk in request.stream():
     if len(audio)+len(chunk)>MAX_AUDIO_BYTES:fail(413,'VOICE_AUDIO_TOO_LARGE','Recording exceeds the30second limit.')
     audio.extend(chunk)
  except TimeoutError:fail(504,'VOICE_UPLOAD_TIMEOUT','Audio upload timed out. Record again or type your request.')
  except ClientDisconnect:fail(409,'VOICE_CANCELLED','Recording upload was disconnected.')
  finally:uploads.release()
  if length is not None and int(length)!=len(audio):fail(400,'VOICE_INVALID_REQUEST','Audio upload was incomplete.')
  current()
  return await service.transcribe(bytes(audio),session.reference,utterance,version,composer,current,request.is_disconnected,request.state.correlation_id)
