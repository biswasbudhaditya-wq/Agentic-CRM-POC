import copy
from threading import Event
from time import monotonic, sleep
import unittest
from uuid import UUID,uuid4
from unittest.mock import Mock
from agent.contextual_assistance import ContextualAssistance, ContextualError, classify
from agent.sessions import CsrSession
from agent.crm_client import CrmUnavailable

C1=UUID('a0000000-0000-4000-8000-000000000001')
C2=UUID('a0000000-0000-4000-8000-000000000002')
A1=UUID('a0000000-0000-4000-8002-000000000001')
A2=UUID('a0000000-0000-4000-8002-000000000002')
CUSTOMER={'id':str(C1),'customerRef':'CRM-000001','fullName':'Hindol Sen','mobileMasked':'••0001','status':'ACTIVE'}
OTHER={**CUSTOMER,'id':str(C2),'customerRef':'CRM-000002','fullName':'Hindol Das'}
ACCOUNT={'id':str(A1),'accountRef':'BA-000001','type':'POSTPAID','status':'ACTIVE','isDefault':True,'version':1}
SECOND={**ACCOUNT,'id':str(A2),'accountRef':'BA-000002','type':'PREPAID','isDefault':False}

class ContextualTests(unittest.TestCase):
    def setUp(self):
        self.crm=Mock()
        self.crm.search.return_value=(200,{'items':[CUSTOMER,OTHER],'hasMore':False})
        self.crm.get_customer.side_effect=lambda cid,*a,**kw:(200,copy.deepcopy(CUSTOMER if cid==C1 else OTHER))
        self.crm.list_accounts.return_value=(200,{'items':[ACCOUNT,SECOND],'nextCursor':None})
        self.before=Mock()
        self.ca=ContextualAssistance(self.crm,self.before)
        self.session=CsrSession('one',monotonic()+1000)
    def tearDown(self):self.ca.close()
    def selected(self,account=True):
        self.session.set_customer_selection(C1,CUSTOMER)
        if account:
            self.session.selected_account_id=A1;self.session.selected_account_summary=copy.deepcopy(ACCOUNT)
    def body(self,message='Suggest a postpaid product with 35 GB and budget 600.',**kw):
        return {'message':message,'contextVersion':self.session.selection_epoch,'clientRequestId':str(uuid4()),**kw}
    def settled(self,run):
        for _ in range(1000):
            with self.session.lock:
                if not self.session.contextual_runs[run['runId']].busy:break
            sleep(.002)
        return self.ca.get(self.session,run['runId'],'trace')
    def start(self,body=None):
        r,_=self.ca.start(self.session,body or self.body(),'trace');return self.settled(r)
    def action(self,run,kind,choice=0):
        action=next(x for x in run['actions'] if x['kind']==kind)
        body={'contextVersion':run['scope']['contextVersion'],'expectedRunVersion':run['version'],
              'clientRequestId':str(uuid4()),'actionId':action['actionId']}
        if action['choices']:body['choiceId']=action['choices'][choice]['choiceId']
        return self.ca.update(self.session,run['runId'],body,'trace',action=True),body

    def test_existing_scope_is_verified_and_reused_without_selection(self):
        self.selected();epoch=self.session.selection_epoch
        result=self.start()
        self.assertEqual(result['state'],'COMPLETED');self.assertEqual(result['scope']['accountRef'],'BA-000001')
        self.assertEqual(self.session.selection_epoch,epoch);self.before.assert_not_called()
        self.assertEqual(result['cards'][0]['data']['code'],'DOMAIN_NOT_CONNECTED')
        self.assertEqual({c[0] for c in self.crm.method_calls},{'get_customer','list_accounts'})

    def test_customer_choice_is_required_even_unique_and_retains_request(self):
        self.crm.search.return_value=(200,{'items':[CUSTOMER],'hasMore':False})
        r=self.start(self.body('Customer Hindol wants a postpaid line with 35 GB.'))
        self.assertIsNone(self.session.selected_customer_id)
        r,_=self.action(r,'SELECT_CUSTOMER');r=self.settled(r)
        self.assertEqual(self.session.selected_customer_id,C1);self.assertIsNone(self.session.selected_account_id)
        self.assertEqual(r['originalMessage'],'Customer Hindol wants a postpaid line with 35 GB.')
        self.assertEqual(len(next(x for x in r['actions'] if x['kind']=='SELECT_ACCOUNT')['choices']),1)
        r,_=self.action(r,'SELECT_ACCOUNT');r=self.settled(r)
        self.assertEqual(r['state'],'COMPLETED');self.assertEqual(self.session.selected_account_id,A1)
        self.assertEqual(self.before.call_count,2)

    def test_missing_identity_followup_keeps_original_need(self):
        r=self.start(self.body('Suggest a postpaid plan with 35 GB.'))
        b=self.body('Hindol',expectedRunVersion=r['version'])
        r=self.ca.update(self.session,r['runId'],b,'trace');r=self.settled(r)
        self.assertEqual(r['cards'][0]['kind'],'CUSTOMER_CHOICES')
        self.assertEqual(self.crm.search.call_args.args[0],{'name':'Hindol'})
        self.assertIn('35 GB',r['originalMessage'])

    def test_name_conflict_never_silently_switches(self):
        self.selected();r=self.start(self.body('Customer Hindol Das wants a postpaid plan.'))
        self.assertTrue(any(a['kind']=='RESOLVE_CONFLICT' for a in r['actions']))
        self.assertEqual(self.session.selected_customer_id,C1)
        self.crm.search.assert_not_called()

    def test_exact_reference_conflict_can_search_without_clearing_current_scope(self):
        self.selected();self.crm.search.return_value=(200,{'items':[OTHER],'hasMore':False})
        r=self.start(self.body('Show invoice for CRM-000002.'))
        r,_=self.action(r,'RESOLVE_CONFLICT',1);r=self.settled(r)
        self.assertEqual(self.session.selected_customer_id,C1)
        self.assertEqual(r['cards'][0]['kind'],'CUSTOMER_CHOICES')

    def test_prepaid_account_not_used_for_postpaid_request(self):
        self.selected();self.session.selected_account_id=A2;self.session.selected_account_summary=SECOND
        r=self.start();self.assertEqual(r['state'],'NEEDS_SCOPE')
        choices=next(a for a in r['actions'] if a['kind']=='SELECT_ACCOUNT')['choices']
        self.assertEqual([x['label'] for x in choices],['BA-000001 · POSTPAID'])

    def test_selected_account_on_second_page_reused(self):
        self.selected();self.crm.list_accounts.side_effect=[(200,{'items':[SECOND],'nextCursor':'page2'}),(200,{'items':[ACCOUNT],'nextCursor':None})]
        r=self.start();self.assertEqual(r['state'],'COMPLETED');self.assertEqual(self.crm.list_accounts.call_count,2)
        self.before.assert_not_called()

    def test_more_accounts_action_and_stale_account_revalidation(self):
        self.selected(False)
        self.crm.list_accounts.side_effect=[(200,{'items':[SECOND],'nextCursor':'page2'}),(200,{'items':[ACCOUNT],'nextCursor':None}),(200,{'items':[SECOND],'nextCursor':None})]
        r=self.start();r,_=self.action(r,'MORE_ACCOUNTS');r=self.settled(r)
        r,_=self.action(r,'SELECT_ACCOUNT');r=self.settled(r)
        self.assertEqual(r['state'],'FAILED');self.assertIsNone(self.session.selected_account_id)

    def test_exact_replay_and_conflicting_request_id(self):
        self.selected();b=self.body();first,created=self.ca.start(self.session,b,'trace');self.settled(first)
        replay,created=self.ca.start(self.session,b,'trace');self.assertFalse(created);self.assertEqual(replay,first)
        with self.assertRaises(ContextualError) as caught:self.ca.start(self.session,{**b,'message':'Different'},'trace')
        self.assertEqual(caught.exception.code,'REQUEST_CONFLICT');self.assertEqual(self.crm.get_customer.call_count,1)

    def test_forged_and_stale_choice_and_foreign_run_rejected(self):
        r=self.start(self.body('Customer Hindol wants a plan.'))
        b={'contextVersion':0,'expectedRunVersion':r['version'],'clientRequestId':str(uuid4()),'actionId':str(uuid4())}
        with self.assertRaises(ContextualError):self.ca.update(self.session,r['runId'],b,'trace',action=True)
        foreign=CsrSession('two',monotonic()+1000)
        with self.assertRaises(ContextualError) as e:self.ca.get(foreign,r['runId'],'trace')
        self.assertEqual(e.exception.status,404)
        action=r['actions'][0];b.update(actionId=action['actionId'],choiceId=str(uuid4()))
        with self.assertRaises(ContextualError):self.ca.update(self.session,r['runId'],b,'trace',action=True)

    def test_write_requests_and_bare_yes_do_not_dispatch(self):
        self.selected()
        for message in ['Activate ORDER-000002 now.','Apply a credit for tax.','Refund the bill.','Retry the order.']:
            r=self.start(self.body(message));self.assertEqual(r['cards'][0]['data']['code'],'UNSUPPORTED_ACTION')
        self.crm.get_customer.assert_not_called()
        r=self.start(self.body('Yes.'));self.assertEqual(r['state'],'NEEDS_DETAILS')
        self.assertEqual({a['kind'] for a in r['actions']},{'CHOOSE_CAPABILITY'})

    def test_linked_request_requires_explicit_workflow_not_silent_drop(self):
        r=self.start(self.body('Show invoice and suggest a cheaper plan.'))
        self.assertEqual(r['state'],'NEEDS_SCOPE');self.assertEqual([s['domain'] for s in r['plan']['steps']],['INVOICE','PRODUCT']);self.crm.get_customer.assert_not_called()

    def test_outage_becomes_explicit_failed_read_and_retry(self):
        self.selected();self.crm.get_customer.side_effect=CrmUnavailable()
        r=self.start();self.assertEqual(r['state'],'FAILED')
        self.assertEqual(r['cards'][0]['data']['code'],'CRM_UNAVAILABLE')
        self.assertTrue(any(a['kind']=='RETRY_READ' for a in r['actions']))

    def test_cancel_during_read_releases_session_lock_and_suppresses_selection(self):
        entered=Event();release=Event()
        self.selected()
        def slow(*a,**k):entered.set();release.wait(2);return 200,CUSTOMER
        self.crm.get_customer.side_effect=slow
        r,_=self.ca.start(self.session,self.body(),'trace');self.assertTrue(entered.wait(1))
        try:
            self.assertTrue(self.session.lock.acquire(timeout=.1));self.session.lock.release()
            r,_=self.action(r,'CANCEL_ASSISTANCE');self.assertEqual(r['state'],'CANCELLED')
        finally:release.set()
        r=self.settled(r);self.assertEqual(r['state'],'CANCELLED');self.crm.list_accounts.assert_not_called()

    def test_scope_change_during_read_blocks_late_output(self):
        entered=Event();release=Event();self.selected()
        def slow(*a,**k):entered.set();release.wait(2);return 200,CUSTOMER
        self.crm.get_customer.side_effect=slow
        r,_=self.ca.start(self.session,self.body(),'trace');self.assertTrue(entered.wait(1))
        with self.session.lock:self.session.set_customer_selection(C2,OTHER)
        release.set()
        with self.assertRaises(ContextualError) as e:self.settled(r)
        self.assertEqual(e.exception.code,'STALE_CONTEXT');self.crm.list_accounts.assert_not_called()

    def test_late_unexpected_error_cannot_overwrite_cancellation(self):
        entered=Event();release=Event();self.selected()
        def slow(*a,**k):entered.set();release.wait(2);raise RuntimeError('not logged')
        self.crm.get_customer.side_effect=slow
        r,_=self.ca.start(self.session,self.body(),'trace');self.assertTrue(entered.wait(1))
        try:r,_=self.action(r,'CANCEL_ASSISTANCE')
        finally:release.set()
        self.assertEqual(self.settled(r)['state'],'CANCELLED')

    def test_session_expiry_and_run_expiry_do_not_publish(self):
        self.selected();r=self.start();stored=self.session.contextual_runs[r['runId']]
        stored.expires=0
        with self.assertRaises(ContextualError) as e:self.ca.get(self.session,r['runId'],'trace')
        self.assertEqual(e.exception.code,'RUN_EXPIRED');self.assertEqual(stored.cards,[])
        self.session.expires_at=0
        with self.assertRaises(ContextualError) as e:self.ca.get(self.session,r['runId'],'trace')
        self.assertEqual(e.exception.status,401)

    def test_queue_saturation_does_not_consume_start_identifier(self):
        for _ in range(4):self.assertTrue(self.ca.slots.acquire(False))
        try:
            with self.assertRaises(ContextualError) as e:self.ca.start(self.session,self.body(),'trace')
            self.assertEqual(e.exception.status,429);self.assertEqual(self.session.contextual_runs,{})
        finally:
            for _ in range(4):self.ca.slots.release()

    def test_invalid_core_payload_not_rendered(self):
        self.selected();self.crm.list_accounts.return_value=(200,{'items':[{'accountRef':'BA-000001'}],'nextCursor':None})
        r=self.start();self.assertEqual(r['state'],'FAILED');self.assertEqual(r['cards'][0]['data']['code'],'INVALID_CORE_RESPONSE')

    def test_no_customer_match_does_not_create_records(self):
        self.crm.search.return_value=(200,{'items':[],'hasMore':False})
        r=self.start(self.body('Customer Nobody wants a postpaid plan.'))
        self.assertEqual(r['cards'][0]['title'],'No customer matched');self.crm.prepare_draft.assert_not_called()

    def test_original_hindol_sentence_does_not_become_false_compound_request(self):
        self.assertEqual(classify('Customer Hindol wants a postpaid line, 35 GB monthly data, one basic OTT and his monthly budget is 600.00 rs, suggest product.'),'PRODUCT')

    def test_consumed_choice_replay_does_not_select_twice(self):
        r=self.start(self.body('Customer Hindol wants a postpaid plan.'))
        result,body=self.action(r,'SELECT_CUSTOMER');settled=self.settled(result)
        epoch=self.session.selection_epoch
        replay=self.ca.update(self.session,r['runId'],body,'trace',action=True)
        self.assertEqual(replay,result);self.assertEqual(self.session.selection_epoch,epoch)
        self.assertEqual(self.before.call_count,1)
        stale={**body,'clientRequestId':str(uuid4())}
        with self.assertRaises(ContextualError) as error:self.ca.update(self.session,r['runId'],stale,'trace',action=True)
        self.assertEqual(error.exception.code,'STALE_CONTEXT')

    def test_changed_customer_summary_is_not_treated_as_verified(self):
        self.selected();self.crm.get_customer.side_effect=None
        self.crm.get_customer.return_value=(200,{**CUSTOMER,'fullName':'Changed upstream'})
        r=self.start();self.assertEqual(r['state'],'FAILED');self.crm.list_accounts.assert_not_called()

    def test_catalog_without_customer_does_not_claim_personal_qualification(self):
        self.crm.catalog_offerings.return_value=(200,{'catalogRevision':'revision-1','items':[],'nextCursor':None})
        r=self.start(self.body('Explain catalog offering POST-499.'))
        self.assertEqual(r['scope']['customerRef'],None)
        self.assertIn('No personal eligibility',r['cards'][0]['summary'])
        self.crm.get_customer.assert_not_called()
        self.crm.catalog_offerings.assert_called_once()

    def test_scope_adapter_cannot_call_business_writes(self):
        self.selected();r=self.start()
        with self.assertRaises(ContextualError) as error:
            self.ca._read(self.session,self.session.contextual_runs[r['runId']],'trace','prepare_draft',{})
        self.assertEqual(error.exception.status,403);self.crm.prepare_draft.assert_not_called()

    def test_changed_account_version_requires_explicit_review(self):
        self.selected();self.crm.list_accounts.return_value=(200,{'items':[{**ACCOUNT,'version':2}],'nextCursor':None})
        r=self.start();self.assertEqual(r['state'],'NEEDS_SCOPE')
        self.assertEqual(self.session.selected_account_summary['version'],1)
        r,_=self.action(r,'SELECT_ACCOUNT');r=self.settled(r)
        self.assertEqual(r['state'],'COMPLETED');self.assertEqual(self.session.selected_account_summary['version'],2)

if __name__=='__main__':unittest.main()
