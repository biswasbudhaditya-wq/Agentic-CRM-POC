import asyncio,importlib,json,os,unittest
from unittest.mock import Mock,patch
from uuid import uuid4
from test_voice import VoiceFixture,audio

class VoiceHttpTests(unittest.IsolatedAsyncioTestCase):
 async def asyncSetUp(self):
  self.fx=VoiceFixture();self.service=self.fx.service();self.crm=Mock();self.model=Mock();self.cookie=None
  self.env=patch.dict(os.environ,{'CRM_UI_ORIGIN':'http://127.0.0.1:3000','CRM_TOOL_TOKEN':'a'*64,'CRM_TRUSTED_ACTION_TOKEN':'b'*64,'CRM_CONTEXTUAL_ASSISTANCE_ENABLED':'true','CRM_VOICE_ENABLED':'false'});self.env.start()
  self.module=importlib.import_module('agent.main');self.factory=patch('agent.main.CrmClient',return_value=self.crm);self.factory.start();self.voice=patch('agent.voice_http.VoiceService.from_environment',return_value=self.service);self.voice.start();self.app=self.module.create_app(model=self.model)
  status,body,headers=await self.request('/api/session',method='POST');self.assertEqual(status,200);self.cookie=headers[b'set-cookie'].decode().split(';')[0]
 async def asyncTearDown(self):self.app.state.contextual.close();self.voice.stop();self.factory.stop();self.env.stop();self.fx.close()
 async def request(self,path,*,data=b'',method='GET',cookie=True,origin='http://127.0.0.1:3000',extra=None):
  fields={'origin':origin,'content-type':'audio/wav','x-voice-utterance-id':str(uuid4()),'x-workspace-context-version':'0','x-voice-composer':'CONTEXTUAL'};fields.update(extra or {})
  if cookie and self.cookie:fields['cookie']=self.cookie
  headers=[(k.encode(),v.encode()) for k,v in fields.items() if v is not None]
  scope={'type':'http','http_version':'1.1','method':method,'scheme':'http','path':path,'raw_path':path.encode(),'query_string':b'','headers':headers,'server':('127.0.0.1',3000),'client':('127.0.0.1',1234),'root_path':''}
  sent=False;done=asyncio.Event();messages=[]
  async def receive():
   nonlocal sent
   if not sent:sent=True;return {'type':'http.request','body':data,'more_body':False}
   await done.wait();return {'type':'http.disconnect'}
  async def send(m):
   messages.append(m)
   if m['type']=='http.response.body' and not m.get('more_body'):done.set()
  await asyncio.wait_for(self.app(scope,receive,send),4)
  start=next(x for x in messages if x['type']=='http.response.start');body=b''.join(x.get('body',b'') for x in messages if x['type']=='http.response.body')
  return start['status'],json.loads(body),dict(start['headers'])
 async def test_auth_origin_availability_and_cache(self):
  self.assertEqual((await self.request('/api/voice/availability',cookie=False))[0],401)
  self.assertEqual((await self.request('/api/voice/availability',origin='http://attacker.test'))[0],403)
  status,value,headers=await self.request('/api/voice/availability');self.assertEqual(status,200);self.assertTrue(value['available']);self.assertEqual(headers[b'cache-control'],b'no-store');self.assertNotIn('binary',value)
 async def test_valid_transcript_does_not_dispatch_crm_or_llm(self):
  key=str(uuid4());status,value,headers=await self.request('/api/voice/transcriptions',method='POST',data=audio(),extra={'x-voice-utterance-id':key})
  self.assertEqual(status,200,value);self.assertEqual(value['utteranceId'],key);self.assertEqual(value['contextVersion'],0);self.assertEqual(value['transcript'],'Confirm the order and activate it.');self.crm.assert_not_called();self.assertEqual(self.crm.method_calls,[]);self.model.chat.assert_not_called();self.assertEqual(list(self.service.root.iterdir()),[])
  self.assertEqual((await self.request('/api/voice/transcriptions',method='POST',data=audio(),extra={'x-voice-utterance-id':key}))[0],409)
 async def test_header_audio_scope_and_composer_guards(self):
  for headers,status in [({'content-type':'audio/webm'},415),({'x-voice-utterance-id':'bad'},400),({'x-workspace-context-version':'-1'},400),({'x-workspace-context-version':'1'},409),({'x-voice-composer':'ORDER_CONFIRM'},403),({'content-length':'9999999'},413),({'content-length':'12'},400)]:
   with self.subTest(headers=headers):self.assertEqual((await self.request('/api/voice/transcriptions',method='POST',data=audio(),extra=headers))[0],status)
  self.assertEqual((await self.request('/api/voice/transcriptions',method='POST',data=b'x'*960045))[0],413)
  self.assertEqual((await self.request('/api/voice/transcriptions',method='POST',data=audio(silent=True)))[0],422)
  self.assertFalse((self.fx.root/'child.pid').exists())
 async def test_disabled_and_unknown_cancel(self):
  self.service.ready=False;self.service.reason='VOICE_DISABLED';status,value,_=await self.request('/api/voice/availability');self.assertFalse(value['available'])
  self.assertEqual((await self.request('/api/voice/transcriptions',method='POST',data=audio()))[0],503)
  self.assertEqual((await self.request('/api/voice/transcriptions/'+str(uuid4())+'/cancel',method='POST'))[0],404)

 async def test_browser_same_origin_get_omits_origin_header(self):
  status,_,_=await self.request('/api/voice/availability',origin=None,extra={'sec-fetch-site':'same-origin'})
  self.assertEqual(status,200)
  status,_,_=await self.request('/api/voice/availability',origin=None,extra={'sec-fetch-site':'cross-site'})
  self.assertEqual(status,403)
