import asyncio
import importlib
import json
import os
from unittest.mock import Mock,patch
import unittest
from uuid import uuid4
from urllib.parse import urlsplit

class ContextualHttpTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.env=patch.dict(os.environ,{'CRM_UI_ORIGIN':'http://127.0.0.1:3000','CRM_TOOL_TOKEN':'a'*64,'CRM_TRUSTED_ACTION_TOKEN':'b'*64})
        self.env.start()
        self.module=importlib.import_module('agent.main')
        self.crm=Mock()
        self.patch=patch('agent.main.CrmClient',return_value=self.crm);self.patch.start()
        self.app=self.module.create_app(model=Mock())
        self.cookie=None
        response=await self.request('/api/session',{})
        self.cookie=next(v.decode().split(';')[0] for k,v in response[0]['headers'] if k==b'set-cookie')
    async def asyncTearDown(self):
        self.app.state.contextual.close();self.patch.stop();self.env.stop()
    async def request(self,path,body=None,*,origin='http://127.0.0.1:3000',cookie=True,raw=None):
        data=raw if raw is not None else json.dumps(body).encode() if body is not None else b''
        headers=[(b'origin',origin.encode()),(b'content-type',b'application/json')]
        if cookie and self.cookie:headers.append((b'cookie',self.cookie.encode()))
        url=urlsplit(path)
        scope={'type':'http','http_version':'1.1','method':'POST' if body is not None or raw is not None else 'GET','scheme':'http',
          'path':url.path,'raw_path':url.path.encode(),'query_string':url.query.encode(),'headers':headers,'server':('127.0.0.1',3000),'client':('127.0.0.1',1234),'root_path':''}
        sent=False;done=asyncio.Event();messages=[]
        async def receive():
            nonlocal sent
            if not sent:sent=True;return {'type':'http.request','body':data,'more_body':False}
            await done.wait();return {'type':'http.disconnect'}
        async def send(m):
            messages.append(m)
            if m['type']=='http.response.body' and not m.get('more_body'):done.set()
        await asyncio.wait_for(self.app(scope,receive,send),3)
        return messages
    def parsed(self,response):
        start=next(x for x in response if x['type']=='http.response.start')
        body=b''.join(x.get('body',b'') for x in response if x['type']=='http.response.body')
        return start['status'],json.loads(body),dict(start['headers'])
    def start(self,message='Yes.'):
        return {'message':message,'contextVersion':0,'clientRequestId':str(uuid4())}
    async def test_start_get_and_owned_resource(self):
        status,run,headers=self.parsed(await self.request('/api/contextual-assistance/runs',self.start()))
        self.assertEqual(status,201);self.assertEqual(headers[b'cache-control'],b'no-store')
        self.assertIn(b'x-correlation-id',headers)
        for _ in range(20):
            status,current,_=self.parsed(await self.request('/api/contextual-assistance/runs/'+run['runId']))
            if current['state']!='RUNNING':break
            await asyncio.sleep(.01)
        self.assertEqual(current['state'],'NEEDS_DETAILS');self.crm.search.assert_not_called()
        self.assertEqual(self.parsed(await self.request('/api/contextual-assistance/runs/'+str(uuid4())))[0],404)
    async def test_missing_session_wrong_origin_and_extra_field(self):
        path='/api/contextual-assistance/runs'
        self.assertEqual(self.parsed(await self.request(path,self.start(),cookie=False))[0],401)
        self.assertEqual(self.parsed(await self.request(path,self.start(),origin='http://foreign.test'))[0],403)
        self.assertEqual(self.parsed(await self.request(path,{**self.start(),'tool':'activate'}))[0],400)
    async def test_invalid_uuid_control_and_size_bounds(self):
        path='/api/contextual-assistance/runs'
        for body in [{**self.start(),'clientRequestId':'x'*36},self.start('\x00'),self.start(' '*3),self.start('x'*4001)]:
            self.assertEqual(self.parsed(await self.request(path,body))[0],400)
        response=await self.request(path,raw=b' '*32769)
        self.assertEqual(self.parsed(response)[0],413)
    async def test_duplicate_json_and_invalid_unicode_rejected(self):
        path='/api/contextual-assistance/runs'
        self.assertEqual(self.parsed(await self.request(path,raw=b'{"message":"a","message":"b"}'))[0],400)
        self.assertEqual(self.parsed(await self.request(path,self.start('\ud800')))[0],400)

if __name__=='__main__':unittest.main()

class ContextualBoundaryTests(unittest.IsolatedAsyncioTestCase):
    asyncSetUp=ContextualHttpTests.asyncSetUp
    asyncTearDown=ContextualHttpTests.asyncTearDown
    request=ContextualHttpTests.request
    parsed=ContextualHttpTests.parsed
    start=ContextualHttpTests.start
    async def test_deep_json_nonfinite_and_nested_controls_rejected(self):
        path='/api/contextual-assistance/runs'
        for raw in [b'{"x":'+b'['*100+b'0'+b']'*100+b'}',b'{"x":NaN}',b'{"x":{"secret":"\\u0000"}}',b'[]']:
            with self.subTest(raw=raw[:16]):self.assertEqual(self.parsed(await self.request(path,raw=raw))[0],400)
    async def test_disabled_status_and_legacy_chat_session_available(self):
        self.app.state.contextual.enabled=False
        status,value,_=self.parsed(await self.request('/api/contextual-assistance/status'))
        self.assertEqual(status,200);self.assertFalse(value['enabled'])
        self.assertEqual(self.parsed(await self.request('/api/contextual-assistance/runs',self.start()))[0],503)
        self.assertEqual(self.parsed(await self.request('/api/workspace'))[0],200)
    async def test_status_requires_own_session(self):
        self.assertEqual(self.parsed(await self.request('/api/contextual-assistance/status',cookie=False))[0],401)
