import asyncio
import copy
import unittest
from unittest.mock import Mock
from uuid import uuid4

from agent.ollama_client import OllamaClient, ModelUnavailable
from agent.crm_client import CrmUnavailable
import tests.test_contextual_http as http_fixture
import tests.test_contextual_customers as customer_fixture


class RegistrationReadinessHttpTests(unittest.IsolatedAsyncioTestCase):
    request=http_fixture.ContextualHttpTests.request
    parsed=http_fixture.ContextualHttpTests.parsed
    asyncTearDown=http_fixture.ContextualHttpTests.asyncTearDown

    async def asyncSetUp(self):
        await http_fixture.ContextualHttpTests.asyncSetUp(self)
        self.model=OllamaClient('http://127.0.0.1:1','gemma4:e4b',manage_readiness=True)
        self.model.wait_until_ready=Mock(side_effect=ModelUnavailable('MODEL_LOADING'))
        self.model.chat=Mock(return_value=customer_fixture.proposal('prepare_customer_creation',{'attributes':{'fullName':'Lionel Messi'}}))
        self.app.state.contextual.registration.model=self.model
        draft=copy.deepcopy(customer_fixture.DRAFT)
        draft.update(state='INCOMPLETE',attributes={**dict.fromkeys(draft['attributes']),'fullName':'Lionel Messi'})
        draft['validation']['missingFields']=['mobile','identityRef','address.line1','address.city','address.countryCode']
        self.crm.prepare_draft.return_value=(200,draft)

    async def done(self, run):
        for _ in range(100):
            status,current,headers=self.parsed(await self.request('/api/contextual-assistance/runs/'+run['runId']))
            self.assertEqual(status,200)
            if current['state']!='RUNNING':return current,headers
            await asyncio.sleep(.002)
        self.fail('Registration did not settle')

    async def start_registration(self):
        status,run,headers=self.parsed(await self.request('/api/contextual-assistance/runs',{
            'message':'Register a new customer named Lionel Messi.','contextVersion':0,'clientRequestId':str(uuid4())}))
        self.assertEqual(status,201)
        return run,headers

    async def test_loading_retry_poll_reference_and_replay(self):
        first,start_headers=await self.start_registration()
        run,poll_headers=await self.done(first)
        self.assertEqual(run['state'],'NEEDS_DETAILS')
        self.assertEqual(run['correlationId'],start_headers[b'x-correlation-id'].decode())
        self.assertNotEqual(run['correlationId'],poll_headers[b'x-correlation-id'].decode())
        self.crm.prepare_draft.assert_not_called()
        action=next(a for a in run['actions'] if a['kind']=='RETRY_REGISTRATION_PREPARATION')
        self.model.wait_until_ready.side_effect=None
        body={'actionId':action['actionId'],'contextVersion':0,'expectedRunVersion':run['version'],'clientRequestId':str(uuid4())}
        path='/api/contextual-assistance/runs/'+run['runId']+'/actions'
        status,next_run,headers=self.parsed(await self.request(path,body));self.assertEqual(status,200)
        final,_=await self.done(next_run)
        self.assertEqual(final['state'],'NEEDS_REVIEW')
        self.assertEqual(final['correlationId'],headers[b'x-correlation-id'].decode())
        self.assertEqual(final['cards'][0]['data']['draft']['attributes']['fullName'],'Lionel Messi')
        self.assertEqual(self.parsed(await self.request(path,body))[0],200)
        self.assertEqual(self.parsed(await self.request(path,{**body,'clientRequestId':str(uuid4())}))[0],409)
        self.crm.prepare_draft.assert_called_once();self.model.chat.assert_called_once()

    async def test_uncertain_save_does_not_expose_preparation_replay(self):
        self.model.wait_until_ready.side_effect=None
        self.crm.prepare_draft.side_effect=CrmUnavailable(True)
        first,_=await self.start_registration();run,_=await self.done(first)
        self.assertEqual(run['cards'][0]['data']['code'],'DRAFT_OUTCOME_UNVERIFIED')
        self.assertEqual([a['kind'] for a in run['actions']],['OPEN_REGISTRATION'])
        status,_,_=self.parsed(await self.request('/api/contextual-assistance/runs/'+run['runId']+'/actions',{
            'actionId':str(uuid4()),'contextVersion':run['scope']['contextVersion'],
            'expectedRunVersion':run['version'],'clientRequestId':str(uuid4())}))
        self.assertEqual(status,422);self.crm.prepare_draft.assert_called_once()
