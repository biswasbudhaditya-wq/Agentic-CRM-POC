import copy
import json
import unittest
from threading import Event
from time import monotonic
from unittest.mock import Mock, patch
from uuid import UUID, uuid4

from agent.ollama_client import OllamaClient, ModelUnavailable, ModelInvalidResponse
from agent.http_json import UpstreamTransportError
from agent.contextual_assistance import ContextualError
from agent.crm_client import CrmUnavailable
from agent.sessions import CsrSession
import tests.test_contextual_customers as fixture


class RegistrationReadinessTests(unittest.TestCase):
    def setUp(self):
        self.fx=fixture.CustomerCapabilityTests();self.fx.setUp()
        self.model=OllamaClient('http://127.0.0.1:1','gemma4:e4b',manage_readiness=True)
        self.model.loaded=Mock(return_value=True)
        self.model.begin_prepare=Mock()
        self.model.chat=Mock(return_value=fixture.proposal('prepare_customer_creation',{'attributes':{'fullName':'Lionel Messi'}}))
        self.fx.ca.registration.model=self.model
        self.fx.crm.prepare_draft.return_value=(200,{**copy.deepcopy(fixture.DRAFT),'state':'INCOMPLETE',
            'attributes':{**{k:None for k in fixture.ATTR},'fullName':'Lionel Messi'},
            'validation':{'missingFields':['mobile','identityRef','address.line1','address.city','address.countryCode'],
                          'fieldErrors':[],'duplicateStatus':'NONE','matches':[]}})
        self.text='Register a new customer named Lionel Messi.'

    def tearDown(self):self.fx.tearDown()

    def test_cold_preparation_then_one_inference_and_one_incomplete_draft(self):
        self.model.loaded.side_effect=[False,False,True]
        r=self.fx.start(self.text)
        self.assertEqual(r['state'],'NEEDS_REVIEW')
        self.assertEqual(r['cards'][0]['data']['draft']['state'],'INCOMPLETE')
        self.assertEqual(r['cards'][0]['data']['draft']['attributes']['fullName'],'Lionel Messi')
        self.model.begin_prepare.assert_called_once();self.model.chat.assert_called_once()
        self.fx.crm.prepare_draft.assert_called_once();self.fx.crm.confirm.assert_not_called()
        self.assertLessEqual(self.model.chat.call_args.kwargs['timeout'],8)

    def test_warm_model_does_not_prepare(self):
        self.fx.start(self.text)
        self.model.begin_prepare.assert_not_called();self.model.chat.assert_called_once()

    def test_loading_wait_exposes_only_progress_and_keeps_processing_reference(self):
        entered,release=Event(),Event()
        def ready(**kw):
            if self.model.loaded.call_count==1:return False
            entered.set();release.wait(1);return True
        self.model.loaded.side_effect=ready
        r=self.fx.ca.start(self.fx.session,self.fx.body(self.text),'registration-start')[0]
        try:
            self.assertTrue(entered.wait(1))
            progress=self.fx.ca.get(self.fx.session,r['runId'],'poll-reference')
            self.assertEqual(progress['state'],'RUNNING')
            self.assertEqual(progress['cards'][0]['data']['code'],'MODEL_LOADING')
            self.assertEqual(progress['correlationId'],'registration-start')
            self.assertTrue(self.fx.session.lock.acquire(timeout=.1));self.fx.session.lock.release()
            self.fx.crm.prepare_draft.assert_not_called()
        finally:release.set()
        self.assertEqual(self.fx.done(r)['state'],'NEEDS_REVIEW')

    def loading_result(self):
        with patch.object(self.model,'wait_until_ready',side_effect=ModelUnavailable('MODEL_LOADING')):
            return self.fx.start(self.text)

    def test_loading_limit_requires_explicit_retry_and_exact_replay_saves_once(self):
        r=self.loading_result()
        self.assertEqual(r['state'],'NEEDS_DETAILS');self.assertEqual(r['cards'][0]['data']['code'],'MODEL_LOADING')
        self.model.chat.assert_not_called();self.fx.crm.prepare_draft.assert_not_called()
        a=next(a for a in r['actions'] if a['kind']=='RETRY_REGISTRATION_PREPARATION')
        body=self.fx.body('',expectedRunVersion=r['version'],actionId=a['actionId']);body.pop('message')
        first=self.fx.ca.update(self.fx.session,r['runId'],body,'retry-start',action=True)
        result=self.fx.done(first)
        self.fx.ca.update(self.fx.session,r['runId'],body,'replay',action=True)
        self.assertEqual(result['state'],'NEEDS_REVIEW')
        self.assertEqual(result['correlationId'],'retry-start')
        self.model.chat.assert_called_once();self.fx.crm.prepare_draft.assert_called_once()
        self.assertEqual(self.model.chat.call_args.args[0][1]['content'],self.text)

    def test_changed_draft_blocks_preparation_retry_without_inference(self):
        r=self.loading_result();self.fx.active()
        r=self.fx.select(r,'RETRY_REGISTRATION_PREPARATION')
        self.assertEqual(r['cards'][0]['data']['code'],'STALE_DRAFT')
        self.model.chat.assert_not_called();self.fx.crm.prepare_draft.assert_not_called()

    def test_stale_context_and_foreign_session_cannot_retry(self):
        r=self.loading_result()
        a=next(a for a in r['actions'] if a['kind']=='RETRY_REGISTRATION_PREPARATION')
        body=self.fx.body('',expectedRunVersion=r['version'],actionId=a['actionId']);body.pop('message')
        with self.assertRaises(ContextualError) as error:
            self.fx.ca.update(CsrSession('foreign',monotonic()+100),r['runId'],body,'foreign',action=True)
        self.assertEqual(error.exception.status,404)
        self.fx.session.selection_epoch+=1
        with self.assertRaises(ContextualError):self.fx.select(r,'RETRY_REGISTRATION_PREPARATION')
        self.model.chat.assert_not_called();self.fx.crm.prepare_draft.assert_not_called()

    def test_uncertain_write_never_offers_preparation_retry(self):
        self.fx.crm.prepare_draft.side_effect=CrmUnavailable(True)
        r=self.fx.start(self.text)
        self.assertEqual(r['cards'][0]['data']['code'],'DRAFT_OUTCOME_UNVERIFIED')
        self.assertEqual([a['kind'] for a in r['actions']],['OPEN_REGISTRATION'])
        self.fx.crm.prepare_draft.assert_called_once()

    def test_cancellation_during_loading_prevents_inference_and_save(self):
        entered,release=Event(),Event()
        def ready(**kw):
            if self.model.loaded.call_count==1:return False
            entered.set();release.wait(1);return True
        self.model.loaded.side_effect=ready
        r=self.fx.ca.start(self.fx.session,self.fx.body(self.text),'start')[0]
        try:
            self.assertTrue(entered.wait(1));self.fx.select(r,'CANCEL_ASSISTANCE')
        finally:release.set()
        self.fx.ca.close()
        self.assertEqual(self.fx.done(r)['state'],'CANCELLED')
        self.model.chat.assert_not_called();self.fx.crm.prepare_draft.assert_not_called()

    def test_model_failure_codes_and_logs_remain_specific(self):
        for error,code in [(ModelUnavailable('MODEL_TIMEOUT'),'MODEL_TIMEOUT'),
                           (ModelUnavailable('MODEL_READINESS_UNAVAILABLE'),'MODEL_READINESS_UNAVAILABLE'),
                           (ModelInvalidResponse(),'INVALID_MODEL_RESPONSE')]:
            with self.subTest(code=code):
                self.model.chat.side_effect=error
                with self.assertLogs('uvicorn.error.crm_contextual',level='INFO') as log:r=self.fx.start(self.text)
                self.assertEqual(r['cards'][0]['data']['code'],code)
                self.assertEqual(json.loads(log.records[-1].getMessage())['reason'],code)
                self.assertNotIn('RETRY_REGISTRATION_PREPARATION',[a['kind'] for a in r['actions']])
        self.fx.crm.prepare_draft.assert_not_called()

    def test_race_back_to_loading_is_safe_and_has_no_draft_write(self):
        self.model.chat.side_effect=ModelUnavailable('MODEL_LOADING')
        r=self.fx.start(self.text)
        self.assertEqual(r['state'],'NEEDS_DETAILS')
        self.assertIn('RETRY_REGISTRATION_PREPARATION',[a['kind'] for a in r['actions']])
        self.fx.crm.prepare_draft.assert_not_called()


class ReadinessWaitTests(unittest.TestCase):
    def test_bounded_loading_wait_starts_preparation_once_without_inference(self):
        model=OllamaClient('http://127.0.0.1:1','gemma4:e4b',manage_readiness=True)
        with patch.object(model,'loaded',return_value=False),patch.object(model,'begin_prepare') as prepare:
            loading=Mock();start=monotonic()
            with self.assertRaises(ModelUnavailable) as error:
                model.wait_until_ready(timeout=.02,guard=lambda:None,on_loading=loading)
            self.assertEqual(error.exception.reason,'MODEL_LOADING')
            self.assertLess(monotonic()-start,.3);prepare.assert_called_once();loading.assert_called_once()

    def test_readiness_network_failure_is_specific(self):
        model=OllamaClient('http://127.0.0.1:1','gemma4:e4b',manage_readiness=True)
        with patch.object(model,'loaded',side_effect=UpstreamTransportError(False)):
            with self.assertRaises(ModelUnavailable) as error:
                model.wait_until_ready(timeout=1,guard=lambda:None,on_loading=lambda:None)
            self.assertEqual(error.exception.reason,'MODEL_READINESS_UNAVAILABLE')
