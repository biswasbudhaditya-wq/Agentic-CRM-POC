import copy
import unittest
from threading import Event
from unittest.mock import Mock, patch
from uuid import uuid4

from agent.explicit_needs import explicit_needs
from agent.ollama_client import OllamaClient, ModelUnavailable
from agent.product_advisor import ProductAdvisor
from agent.contextual_assistance import ContextualError
from agent.sessions import CsrSession
import tests.test_contextual_commercial as fixture
import tests.test_product_advisor as advisor_fixture

TEXT = ('Customer AVisek needs a postpaid line. He needs 45 GB of monthly data and a basic OTT. '
        'And his monthly budget is within 899 rupees. Suggest a product.')


class BudgetCeilingTests(unittest.TestCase):
    def test_owner_wording_and_ceiling_variants(self):
        for phrase in ['is within 899', 'up to INR 899', 'is not more than ₹899',
                       'of no more than rs. 899', 'at most 899.00', '899.']:
            with self.subTest(phrase=phrase):
                needs = explicit_needs('One postpaid line, 45 GB, Basic OTT. Monthly budget ' + phrase)
                self.assertEqual(needs['budget'], {'amount':'899.00','basis':'RECURRING','hard':True})
                self.assertEqual(needs['lines'][0]['dataGb']['value'],45)

    def test_ambiguous_ranges_invalid_precision_and_foreign_currency_stay_unknown(self):
        for phrase in ['within -899', 'within 899.123', '899 to 999', '899–999',
                       'within 899 and budget within 699', 'within USD 899', 'within 899 dollars',
                       'between 699 and 899', 'within 8,999']:
            with self.subTest(phrase=phrase):
                self.assertIsNone(explicit_needs('One postpaid line, 45 GB monthly. Budget '+phrase)['budget'])

    def test_direct_advisor_start_and_followup_keep_unconfirmed_needs(self):
        crm,model=Mock(),Mock();model.chat.side_effect=ModelUnavailable('MODEL_LOADING')
        engine=ProductAdvisor(crm,model);session=advisor_fixture.session()
        value=engine.start(session,3,TEXT,None,'start')
        for value in [value,engine.answer(session,value['runId'],value['version'],3,TEXT,None,'answer')]:
            self.assertEqual(value['needs']['budget']['amount'],'899.00')
            self.assertEqual(value['needs']['lines'][0]['ott']['value'],'BASIC')
            self.assertFalse(session.advisory.confirmed)
        crm.match_products.assert_not_called()


class ProductReadinessTests(unittest.TestCase):
    def setUp(self):
        self.fx=fixture.ContextualCommercialTests();self.fx.setUp()
        customer={**fixture.CUSTOMER,'fullName':'Avisek'}
        self.fx.crm.get_customer.return_value=(200,customer)
        self.fx.session.set_customer_selection(fixture.C1,customer)
        self.fx.session.selected_account_id=fixture.A1
        self.fx.session.selected_account_summary=copy.deepcopy(fixture.ACCOUNT)
        self.model=OllamaClient('http://127.0.0.1:1','gemma4:e4b',manage_readiness=True)
        self.model.loaded=Mock(return_value=True);self.model.begin_prepare=Mock()
        self.model.chat=Mock(return_value=fixture.proposal({**fixture.P,'dataGbByLine':[45],'budgetAmount':'899.00'}))
        self.fx.advisor._model=self.model

    def tearDown(self):self.fx.tearDown()

    def loading(self):
        with patch.object(self.model,'wait_until_ready',side_effect=ModelUnavailable('MODEL_LOADING')):
            return self.fx.start(TEXT)

    def test_cold_prepares_once_then_extracts_without_matching(self):
        self.model.loaded.side_effect=[False,True]
        result=self.fx.start(TEXT)
        self.assertEqual(result['cards'][0]['data']['advisory']['executionMode'],'AI_ASSISTED')
        self.model.begin_prepare.assert_called_once();self.model.chat.assert_called_once()
        self.fx.crm.match_products.assert_not_called()

    def test_warm_skips_preparation(self):
        self.fx.start(TEXT)
        self.model.begin_prepare.assert_not_called();self.model.chat.assert_called_once()

    def test_loading_retains_full_needs_and_has_explicit_retry(self):
        result=self.loading();value=result['cards'][0]['data']['advisory']
        self.assertEqual(value['needs']['budget']['amount'],'899.00')
        self.assertEqual(value['needs']['budget']['basis'],'RECURRING')
        self.assertEqual(value['needs']['lines'][0]['dataGb']['value'],45)
        self.assertEqual(value['needs']['lines'][0]['ott']['value'],'BASIC')
        self.assertIn('still loading',result['cards'][0]['title'])
        self.assertEqual({a['kind'] for a in result['actions']},{'CONFIRM_NEEDS','RETRY_PRODUCT_PREPARATION'})
        self.model.chat.assert_not_called();self.fx.crm.match_products.assert_not_called()

    def test_retry_replays_once_and_still_needs_confirmation(self):
        result=self.loading();action=next(a for a in result['actions'] if a['kind']=='RETRY_PRODUCT_PREPARATION')
        body=self.fx.body(expectedRunVersion=result['version'],actionId=action['actionId']);body.pop('message')
        next_run=self.fx.ca.update(self.fx.session,result['runId'],body,'retry',action=True)
        final=self.fx.done(next_run)
        self.fx.ca.update(self.fx.session,result['runId'],body,'repeat',action=True)
        self.assertEqual(final['state'],'NEEDS_REVIEW')
        self.assertEqual(final['cards'][0]['data']['advisory']['version'],2)
        self.assertFalse(self.fx.session.advisory.confirmed)
        self.model.chat.assert_called_once();self.fx.crm.match_products.assert_not_called()
        with self.assertRaises(ContextualError):
            self.fx.ca.update(self.fx.session,result['runId'],{**body,'clientRequestId':str(uuid4())},'stale',action=True)

    def test_loading_again_on_retry_retains_budget_without_inference(self):
        result=self.loading()
        with patch.object(self.model,'wait_until_ready',side_effect=ModelUnavailable('MODEL_LOADING')):
            final=self.fx.action(result,'RETRY_PRODUCT_PREPARATION')
        self.assertEqual(final['cards'][0]['data']['advisory']['needs']['budget']['amount'],'899.00')
        self.model.chat.assert_not_called()

    def test_changed_advisory_rejects_retry(self):
        result=self.loading();self.fx.session.advisory.version+=1
        final=self.fx.action(result,'RETRY_PRODUCT_PREPARATION')
        self.assertEqual(final['state'],'FAILED');self.model.chat.assert_not_called()

    def test_foreign_or_changed_context_cannot_retry(self):
        result=self.loading();action=next(a for a in result['actions'] if a['kind']=='RETRY_PRODUCT_PREPARATION')
        body=self.fx.body(expectedRunVersion=result['version'],actionId=action['actionId']);body.pop('message')
        with self.assertRaises(ContextualError):
            self.fx.ca.update(CsrSession('foreign',10**12),result['runId'],body,'foreign',action=True)
        self.fx.session.selection_epoch+=1
        with self.assertRaises(ContextualError):self.fx.action(result,'RETRY_PRODUCT_PREPARATION')
        self.model.chat.assert_not_called()

    def test_loading_progress_is_pollable_lock_free_and_cancellable(self):
        entered,release=Event(),Event()
        def loaded(**kw):
            if self.model.loaded.call_count==1:return False
            entered.set();release.wait(2);return True
        self.model.loaded.side_effect=loaded
        result=self.fx.ca.start(self.fx.session,self.fx.body(TEXT),'product-start')[0]
        try:
            self.assertTrue(entered.wait(1))
            progress=self.fx.ca.get(self.fx.session,result['runId'],'poll')
            self.assertEqual(progress['cards'][0]['data']['code'],'MODEL_LOADING')
            self.assertEqual(progress['correlationId'],'product-start')
            self.assertTrue(self.fx.session.lock.acquire(timeout=.1));self.fx.session.lock.release()
            self.fx.action(progress,'CANCEL_ASSISTANCE')
        finally:release.set()
        self.fx.ca.close();self.assertEqual(self.fx.done(result)['state'],'CANCELLED')
        self.model.chat.assert_not_called();self.fx.crm.match_products.assert_not_called()

    def test_scope_change_while_loading_suppresses_inference(self):
        def readiness(**kw):
            kw['on_loading']();self.fx.session.selection_epoch+=1;kw['guard']()
        self.model.wait_until_ready=Mock(side_effect=readiness)
        with self.assertRaises(ContextualError):self.fx.start(TEXT)
        self.fx.ca.close()
        self.assertTrue(all(not r.cards for r in self.fx.session.contextual_runs.values()))
        self.model.chat.assert_not_called()

    def test_structured_confirmation_bypasses_model_and_matches(self):
        result=self.loading();needs=copy.deepcopy(fixture.NEEDS)
        needs['budget']['amount']='899.00';needs['lines'][0]['dataGb']['value']=45
        final=self.fx.action(result,'CONFIRM_NEEDS',needs)
        self.assertEqual(final['cards'][0]['kind'],'PRODUCT_RESULTS')
        self.model.chat.assert_not_called();self.fx.crm.match_products.assert_called_once()
