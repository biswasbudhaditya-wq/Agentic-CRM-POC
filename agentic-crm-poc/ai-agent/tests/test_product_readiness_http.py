import asyncio
import copy
import unittest
from unittest.mock import Mock, patch
from uuid import uuid4

from agent.ollama_client import OllamaClient, ModelUnavailable
from agent.sessions import SessionStore
import tests.test_contextual_http as http_fixture
import tests.test_contextual_commercial as commercial_fixture
from tests.test_product_readiness import TEXT


class ProductReadinessHttpTests(unittest.IsolatedAsyncioTestCase):
    request=http_fixture.ContextualHttpTests.request
    parsed=http_fixture.ContextualHttpTests.parsed
    asyncTearDown=http_fixture.ContextualHttpTests.asyncTearDown

    async def asyncSetUp(self):
        await http_fixture.ContextualHttpTests.asyncSetUp(self)
        self.app.state.contextual.close()
        store=SessionStore(600)
        self.model=OllamaClient('http://127.0.0.1:1','gemma4:e4b',manage_readiness=True)
        self.model.wait_until_ready=Mock(side_effect=ModelUnavailable('MODEL_LOADING'))
        self.model.chat=Mock(return_value=commercial_fixture.proposal({**commercial_fixture.P,'dataGbByLine':[45],'budgetAmount':'899.00'}))
        with patch('agent.main.SessionStore',return_value=store):self.app=self.module.create_app(model=self.model)
        response=await self.request('/api/session',{})
        self.cookie=next(v.decode().split(';')[0] for k,v in response[0]['headers'] if k==b'set-cookie')
        session=store.get(self.cookie.split('=',1)[1])
        customer={**commercial_fixture.CUSTOMER,'fullName':'Avisek'}
        session.set_customer_selection(commercial_fixture.C1,customer)
        session.selected_account_id=commercial_fixture.A1
        session.selected_account_summary=copy.deepcopy(commercial_fixture.ACCOUNT)
        self.context=session.selection_epoch
        self.crm.get_customer.return_value=(200,customer)
        self.crm.list_accounts.return_value=(200,{'items':[copy.deepcopy(commercial_fixture.ACCOUNT)],'nextCursor':None})

    async def done(self,run):
        for _ in range(100):
            status,value,headers=self.parsed(await self.request('/api/contextual-assistance/runs/'+run['runId']))
            self.assertEqual(status,200)
            if value['state']!='RUNNING':return value,headers
            await asyncio.sleep(.002)
        self.fail('Product preparation did not settle')

    async def test_loading_retry_scope_version_receipt_and_processing_reference(self):
        status,run,start_headers=self.parsed(await self.request('/api/contextual-assistance/runs',{
            'message':TEXT,'contextVersion':self.context,'clientRequestId':str(uuid4())}))
        self.assertEqual(status,201)
        result,poll_headers=await self.done(run)
        self.assertEqual(result['cards'][0]['data']['advisory']['needs']['budget']['amount'],'899.00')
        self.assertEqual(result['correlationId'],start_headers[b'x-correlation-id'].decode())
        action=next(a for a in result['actions'] if a['kind']=='RETRY_PRODUCT_PREPARATION')
        path='/api/contextual-assistance/runs/'+run['runId']+'/actions'
        body={'actionId':action['actionId'],'contextVersion':self.context,'expectedRunVersion':result['version'],'clientRequestId':str(uuid4())}
        self.assertEqual(self.parsed(await self.request(path,body,cookie=False))[0],401)
        self.assertEqual(self.parsed(await self.request(path,body,origin='http://foreign.test'))[0],403)
        self.model.wait_until_ready.side_effect=None
        status,next_run,headers=self.parsed(await self.request(path,body));self.assertEqual(status,200)
        final,_=await self.done(next_run)
        self.assertEqual(final['state'],'NEEDS_REVIEW')
        self.assertEqual(final['correlationId'],headers[b'x-correlation-id'].decode())
        self.assertEqual(self.parsed(await self.request(path,body))[0],200)
        self.assertEqual(self.parsed(await self.request(path,{**body,'clientRequestId':str(uuid4())}))[0],409)
        self.model.chat.assert_called_once();self.crm.match_products.assert_not_called()
