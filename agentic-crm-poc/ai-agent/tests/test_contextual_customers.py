import copy
from threading import Event
from time import monotonic,sleep
from uuid import UUID,uuid4
from unittest.mock import Mock
import unittest
from agent.contextual_assistance import ContextualAssistance, ContextualError
from agent.contextual_customers import RegistrationCapability
from agent.sessions import CsrSession
from agent.crm_client import CrmUnavailable
from tests.test_contextual_assistance import CUSTOMER,ACCOUNT,C1,A1

DRAFT_ID='60000000-0000-4000-8000-000000000001'
ATTR={'fullName':'Fictional New','mobile':'2025559901','identityRef':'DEMO-CONTEXTNEW','email':None,
      'address':{'line1':'1 Fictional Street','line2':None,'city':'Kolkata','region':None,'postalCode':None,'countryCode':'IN'}}
DRAFT={'draftId':DRAFT_ID,'version':1,'state':'READY','attributes':ATTR,'expiresAt':'2099-01-01T00:00:00Z',
       'validation':{'missingFields':[],'fieldErrors':[],'duplicateStatus':'NONE','matches':[]}}
def proposal(name,args):return {'role':'assistant','tool_calls':[{'function':{'name':name,'arguments':args}}]}

class CustomerCapabilityTests(unittest.TestCase):
    def setUp(self):
        self.crm,self.model=Mock(),Mock();self.session=CsrSession('owner',monotonic()+1000)
        self.crm.get_customer.return_value=(200,{**CUSTOMER,'email':None,'address':None,'defaultBillingAccount':None})
        self.crm.list_accounts.return_value=(200,{'items':[ACCOUNT],'nextCursor':None})
        self.crm.prepare_draft.return_value=(200,copy.deepcopy(DRAFT));self.crm.get_draft.return_value=(200,copy.deepcopy(DRAFT))
        self.model.chat.return_value=proposal('prepare_customer_creation',{'attributes':ATTR})
        self.ca=ContextualAssistance(self.crm,registration=RegistrationCapability(self.crm,self.model))
    def tearDown(self):self.ca.close()
    def body(self,text,**kw):return {'message':text,'contextVersion':self.session.selection_epoch,'clientRequestId':str(uuid4()),**kw}
    def done(self,r):
        for _ in range(1000):
            if not self.session.contextual_runs[r['runId']].busy:break
            sleep(.002)
        return self.ca.get(self.session,r['runId'],'trace')
    def start(self,text):return self.done(self.ca.start(self.session,self.body(text),'trace')[0])
    def select(self,r,kind,index=0):
        a=next(a for a in r['actions'] if a['kind']==kind)
        body=self.body('',expectedRunVersion=r['version']);body.pop('message')
        body.update(actionId=a['actionId'])
        if a['choices']:body['choiceId']=a['choices'][index]['choiceId']
        return self.done(self.ca.update(self.session,r['runId'],body,'trace',action=True))
    def selected(self):
        self.session.set_customer_selection(C1,CUSTOMER);self.session.selected_account_id=A1;self.session.selected_account_summary=ACCOUNT
    def active(self):self.session.active_draft_id=UUID(DRAFT_ID);self.session.active_draft_version=1

    def test_profile_and_accounts_are_real_read_results_without_model(self):
        self.selected();r=self.start('Show customer profile.')
        self.assertEqual(r['cards'][0]['kind'],'CUSTOMER_DETAIL');self.assertEqual(r['cards'][0]['data']['customer']['id'],str(C1))
        r=self.start('Show billing accounts for this customer.')
        self.assertEqual(r['cards'][0]['kind'],'ACCOUNT_LIST');self.model.chat.assert_not_called()

    def test_subscription_empty_is_explicit_without_inference_or_creation(self):
        self.selected();self.crm.list_subscriptions.return_value=(200,{'items':[],'nextCursor':None})
        r=self.start('Show subscriptions.')
        self.assertEqual(r['cards'][0]['kind'],'SUBSCRIPTION_LIST');self.assertEqual(r['cards'][0]['data']['items'],[])
        self.model.chat.assert_not_called();self.crm.prepare_draft.assert_not_called()

    def test_registration_prepares_owned_draft_only_and_replay_no_second_draft(self):
        b=self.body('Register a new customer with fictional details.')
        first=self.ca.start(self.session,b,'trace')[0];r=self.done(first)
        self.assertEqual(r['state'],'NEEDS_REVIEW');self.assertEqual(r['cards'][0]['kind'],'REGISTRATION_REFERENCE')
        self.assertEqual(self.session.active_draft_id,UUID(DRAFT_ID));self.assertEqual(r['scope']['contextVersion'],self.session.selection_epoch)
        self.ca.start(self.session,b,'trace');self.assertEqual(self.crm.prepare_draft.call_count,1)
        tools=self.model.chat.call_args.args[1];self.assertEqual([t['function']['name'] for t in tools],['prepare_customer_creation'])
        self.crm.confirm.assert_not_called();self.assertEqual(r['actualMode'],'AI_ASSISTED')

    def test_registration_status_is_deterministic(self):
        self.active();r=self.start('Show registration draft status.')
        self.assertEqual(r['cards'][0]['data']['draft']['version'],1);self.model.chat.assert_not_called()

    def test_bare_yes_cannot_confirm(self):
        self.active();r=self.start('Yes.')
        self.assertEqual(r['state'],'NEEDS_DETAILS');self.crm.prepare_draft.assert_not_called();self.model.chat.assert_not_called()

    def test_existing_draft_never_silently_replaced(self):
        self.active();r=self.start('Register a new customer.')
        self.assertTrue(any(a['kind']=='RESOLVE_DRAFT' for a in r['actions']));self.crm.prepare_draft.assert_not_called()
        r=self.select(r,'RESOLVE_DRAFT',0);self.assertEqual(r['cards'][0]['data']['draft']['draftId'],DRAFT_ID)
        self.crm.prepare_draft.assert_not_called()

    def test_customer_read_can_keep_active_draft_explicitly(self):
        self.selected();self.active();r=self.start('Show customer profile.')
        r=self.select(r,'RESOLVE_DRAFT',1)
        self.assertEqual(r['cards'][0]['kind'],'CUSTOMER_DETAIL');self.assertEqual(self.session.active_draft_id,UUID(DRAFT_ID))

    def test_illegal_model_tool_cannot_commit_or_search(self):
        self.model.chat.return_value=proposal('confirm_order',{})
        r=self.start('Register a new customer.')
        self.assertEqual(r['state'],'FAILED');self.crm.prepare_draft.assert_not_called();self.crm.confirm.assert_not_called()

    def test_unknown_draft_save_has_no_automatic_retry_offer(self):
        self.crm.prepare_draft.side_effect=CrmUnavailable(True)
        r=self.start('Register a new customer.')
        self.assertEqual(r['cards'][0]['data']['code'],'DRAFT_OUTCOME_UNVERIFIED')
        self.assertEqual([a['kind'] for a in r['actions']],['OPEN_REGISTRATION'])

    def test_cancel_during_inference_prevents_draft_write(self):
        entered,release=Event(),Event()
        def slow(*a,**k):entered.set();release.wait(2);return proposal('prepare_customer_creation',{'attributes':ATTR})
        self.model.chat.side_effect=slow
        r=self.ca.start(self.session,self.body('Register a new customer.'),'trace')[0]
        self.assertTrue(entered.wait(1))
        try:
            self.assertTrue(self.session.lock.acquire(timeout=.1));self.session.lock.release()
            r=self.select(r,'CANCEL_ASSISTANCE')
        finally:release.set()
        self.ca.close()
        self.assertEqual(self.done(r)['state'],'CANCELLED');self.crm.prepare_draft.assert_not_called()

    def test_committed_prior_draft_blocks_separate_new_preparation(self):
        self.active();self.crm.get_draft.return_value=(200,{**DRAFT,'state':'COMMITTED'})
        r=self.start('Register a new customer.');r=self.select(r,'RESOLVE_DRAFT',2)
        self.assertEqual(r['state'],'FAILED');self.crm.prepare_draft.assert_not_called()

    def test_busy_draft_is_not_published_as_terminal_before_version_finalization(self):
        r=self.start('Register a new customer.')
        stored=self.session.contextual_runs[r['runId']]
        with self.session.lock:stored.busy=True
        observed=self.ca.get(self.session,r['runId'],'trace')
        self.assertEqual(observed['state'],'RUNNING');self.assertEqual(observed['cards'],[])
        with self.session.lock:stored.busy=False

    def test_continue_edits_only_current_owned_draft_version(self):
        self.active();self.model.chat.return_value=proposal('update_customer_draft',{'draftId':DRAFT_ID,'version':1,'attributes':{'mobile':'2025559940'}})
        self.crm.update_draft.return_value=(200,{**DRAFT,'version':2,'attributes':{**ATTR,'mobile':'2025559940'}})
        r=self.start('Register a customer.');r=self.select(r,'RESOLVE_DRAFT',1)
        self.assertEqual(r['cards'][0]['data']['draft']['version'],2)
        self.assertEqual(self.session.active_draft_version,2);self.crm.prepare_draft.assert_not_called()

    def test_foreign_draft_proposal_never_invalidates_trusted_review(self):
        self.active();before=Mock();self.ca.registration.before_write=before
        self.model.chat.return_value=proposal('update_customer_draft',{'draftId':str(uuid4()),'version':1,'attributes':{'mobile':'2025559940'}})
        r=self.start('Register a customer.');r=self.select(r,'RESOLVE_DRAFT',1)
        self.assertEqual(r['state'],'FAILED');before.assert_not_called();self.crm.update_draft.assert_not_called()

    def test_cross_customer_subscription_payload_rejected(self):
        self.selected();self.crm.list_subscriptions.return_value=(200,{'items':[{'id':str(uuid4()),'customerId':str(uuid4()),'accountId':str(A1)}],'nextCursor':None})
        r=self.start('Show subscriptions.');self.assertEqual(r['state'],'FAILED');self.model.chat.assert_not_called()

    def test_read_boundary_rejects_foreign_account_before_core_call(self):
        self.selected();r=self.start('Show customer profile.')
        with self.assertRaises(ContextualError) as error:self.ca._read(self.session,self.session.contextual_runs[r['runId']],'trace','list_subscriptions',C1,uuid4())
        self.assertEqual(error.exception.status,403);self.crm.list_subscriptions.assert_not_called()

    def test_product_for_new_customer_does_not_prepare_registration(self):
        r=self.start('Suggest a product for a new customer with 35 GB.')
        self.assertEqual(r['state'],'NEEDS_SCOPE');self.model.chat.assert_not_called();self.crm.prepare_draft.assert_not_called()

    def test_register_and_recommend_combination_requires_explicit_choice(self):
        r=self.start('Register a new customer and suggest a postpaid plan.')
        self.assertEqual(r['state'],'NEEDS_DETAILS');self.model.chat.assert_not_called();self.crm.prepare_draft.assert_not_called()

    def test_open_review_navigation_cannot_retry_an_uncertain_draft_write(self):
        self.crm.prepare_draft.side_effect=CrmUnavailable(True)
        r=self.start('Register a new customer.')
        with self.assertRaises(ContextualError) as error:self.select(r,'OPEN_REGISTRATION')
        self.assertEqual(error.exception.code,'UI_ACTION_ONLY')
        self.assertEqual(self.crm.prepare_draft.call_count,1);self.assertEqual(self.model.chat.call_count,1)

if __name__=='__main__':unittest.main()
