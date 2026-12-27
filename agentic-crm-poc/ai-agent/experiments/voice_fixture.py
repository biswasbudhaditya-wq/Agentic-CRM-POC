"""Disposable browser/API fixture. SCRIPTED transcription, not ASR quality evidence."""
import atexit,json,sys,tempfile
from pathlib import Path
from unittest.mock import Mock,patch
from agent.main import create_app
from agent.voice import VoiceService
private=tempfile.TemporaryDirectory(prefix='crm-voice-integration-');atexit.register(private.cleanup);root=Path(private.name)
binary=root/'recognizer';model=root/'model';model.write_text('SCRIPTED_NOT_LIVE_ASR')
binary.write_text('#!'+sys.executable+'''\nimport json,pathlib,sys,time
args=sys.argv;time.sleep(1)
pathlib.Path(args[args.index('-of')+1]+'.json').write_text(json.dumps({'transcription':[{'text':'Find customer CRM-000031.'}]}))
''');binary.chmod(0o700)
service=VoiceService({'binary':str(binary),'binarySha256':VoiceService.digest(binary),'model':str(model),'modelSha256':VoiceService.digest(model),'modelId':'whisper-small','language':'en','backend':'CPU'},enabled=True)
service.root=root/'transient';service.root.mkdir(mode=0o700)
with patch('agent.voice_http.VoiceService.from_environment',return_value=service):app=create_app(model=Mock())
