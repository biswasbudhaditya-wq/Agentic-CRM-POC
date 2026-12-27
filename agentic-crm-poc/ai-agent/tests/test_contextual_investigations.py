import copy
from threading import Event
from time import monotonic,sleep
from uuid import UUID,uuid4
from unittest.mock import Mock
import unittest
from agent.contextual_assistance import ContextualAssistance,ContextualError,classify
from agent.contextual_investigations import ScopedReads,billing_request
from agent.billing_crm import Comparison,InvoiceDetail,Usage,BillingRejected,BillingUnavailable
from agent.ollama_client import ModelUnavailable
from agent.sessions import CsrSession
from tests.test_billing_intake import COMPARISON,CHANGE,CUSTOMER,ACCOUNT
from experiments.poc3_order_diagnostic import fixture

C1,A1=UUID(CUSTOMER['id']),UUID(ACCOUNT['id'])
DETAIL={'customerId':str(C1),'accountId':str(A1),'status':'FINALIZED','currency':'INR',**COMPARISON['current'],
 'lines':[{'id':str(UUID(int=90)),'componentId':str(UUID(int=91)),'category':'OTHER','label':'Base','amount':'600.00'},
          {'id':CHANGE['currentLineId'],'componentId':CHANGE['componentId'],'category':'ROAMING_USAGE','label':'Roaming','amount':'120.00'}]}
class ContextualInvestigationTests(unittest.TestCase):
 def setUp(self):
  self.crm,self.billing,self.model=Mock(),Mock(),Mock()
  self.customer={**CUSTOMER,'status':'ACTIVE'};self.account={**ACCOUNT,'type':'POSTPAID','isDefault':True,'version':1}
  self.crm.get_customer.return_value=(200,self.customer);self.crm.list_accounts.return_value=(200,{'items':[self.account],'nextCursor':None})
  self.billing.comparison.return_value=Comparison.model_validate(COMPARISON)
  self.billing.usage.return_value=Usage.model_validate({'previous':[],'current':[{'id':str(UUID(int=99)),'invoiceLineId':CHANGE['currentLineId'],'occurredOn':'2026-10-10','usageType':'ROAMING','billedAmount':'120.00'}]})
  self.billing.invoice_detail.return_value=InvoiceDetail.model_validate(DETAIL)
  self.session=CsrSession('owner',monotonic()+1000);self.session.set_customer_selection(C1,self.customer);self.session.selected_account_id=A1;self.session.selected_account_summary=self.account
  self.ca=ContextualAssistance(self.crm,billing=self.billing,model=self.model)
  self.set_order('single')
  def model(messages,tools,*,timeout):
   self.assertLessEqual(timeout,8)
   if tools[0]['function']['name']=='inspect_evidence':name,args='submit_diagnosis',{'blockerAliases':['E1']}
   else:
    t=tools[0]['function'];name,args=t['name'],{'changeRef':t['parameters']['properties']['changeRef']['enum'][0]}
   return {'role':'assistant','tool_calls':[{'function':{'name':name,'arguments':args}}]}
  self.model.chat.side_effect=model
 def tearDown(self):self.ca.close()
 def set_order(self,case):
  s,_=fixture(case);s['customerId'],s['accountId']=str(C1),str(A1);self.snapshot=s
  self.order={**copy.deepcopy(s),'quoteId':str(UUID(int=800)),'quoteRef':'QUO-000001','submittedAt':'2026-12-17T00:00:00Z','configuration':{},'price':{},'items':[],'history':[]}
  self.summary={k:self.order[k] for k in ['id','orderRef','quoteId','version','status','submittedAt']}
  self.crm.list_orders.return_value=(200,{'items':[self.summary],'nextCursor':None});self.crm.get_order.return_value=(200,self.order);self.crm.get_order_diagnostic.return_value=(200,s)
 def body(self,text='',**kw):return {'message':text,'contextVersion':self.session.selection_epoch,'clientRequestId':str(uuid4()),**kw}
 def done(self,r):
  for _ in range(1500):
   if not self.session.contextual_runs[r['runId']].busy:break
   sleep(.001)
  return self.ca.get(self.session,r['runId'],'trace')
 def start(self,text):return self.done(self.ca.start(self.session,self.body(text),'trace')[0])
 def action(self,r,kind,index=0):
  a=next(a for a in r['actions'] if a['kind']==kind);b=self.body(expectedRunVersion=r['version']);b.pop('message');b['actionId']=a['actionId']
  if a['choices']:b['choiceId']=a['choices'][index]['choiceId']
  return self.done(self.ca.update(self.session,r['runId'],b,'trace',action=True))
 def test_billing_full_exact_reconciliation_model_free(self):
  r=self.start('Why did the bill increase?');d=r['cards'][0]['data'];self.assertEqual(d['analysis']['explainedDelta'],'120.00');self.assertEqual(d['analysis']['unexplainedDelta'],'0.00');self.model.chat.assert_not_called();self.assertEqual(r['cards'][0]['status'],'VERIFIED')
 def test_wrong_bill_requires_objective_not_assumed_increase(self):
  r=self.start('This bill is wrong.');self.assertEqual(r['state'],'NEEDS_DETAILS');self.billing.comparison.assert_not_called();self.assertTrue(any(a['kind']=='RUN_BILLING' for a in r['actions']))
 def test_hypothetical_signed_arithmetic_not_invoice_adjustment(self):
  r=self.start('What would the bill be without roaming?');a=r['cards'][0]['data']['analysis'];self.assertEqual(a['hypothetical']['hypotheticalCurrentTotal'],'600.00');self.assertIn('not an actual invoice',a['hypothetical']['label']);self.model.chat.assert_not_called()
 def test_targeted_dispute_has_recorded_charges(self):
  r=self.start('Investigate wrong roaming charges on the bill.');d=r['cards'][0]['data'];self.assertEqual(d['analysis']['category'],'ROAMING_USAGE');self.assertEqual(d['currentCharges']['recordedTotal'],'120.00');self.assertLessEqual(self.session.contextual_runs[r['runId']].reads,8)
 def test_unchanged_total_does_not_close_unchanged_charge_dispute(self):
  c=copy.deepcopy(COMPARISON);c.update(delta='0.00',changes=[]);c['previous']['totalAmount']='720.00';self.billing.comparison.return_value=Comparison.model_validate(c)
  r=self.start('Investigate wrong roaming charges on the bill.');d=r['cards'][0]['data'];self.assertEqual(d['analysis']['status'],'NO_INCREASE');self.assertEqual(d['currentCharges']['recordedTotal'],'120.00');self.assertIn('does not close',d['currentCharges']['note'])
 def test_zero_delta_offsetting_changes_are_reconciled(self):
  c=copy.deepcopy(COMPARISON);c.update(delta='0.00');c['previous']['totalAmount']='720.00';c['changes'].append({'componentId':str(UUID(int=101)),'category':'OTHER','label':'Removed charge','previousLineId':str(UUID(int=102)),'currentLineId':None,'previousAmount':'120.00','currentAmount':'0.00','changeAmount':'-120.00'});c['changes'].sort(key=lambda x:(x['category'],x['componentId']));self.billing.comparison.return_value=Comparison.model_validate(c)
  r=self.start('Why is the bill unchanged?');a=r['cards'][0]['data']['analysis'];self.assertEqual(a['explainedDelta'],'120.00');self.assertEqual(a['unexplainedDelta'],'-120.00');self.assertEqual(r['cards'][0]['status'],'PARTIAL')
 def test_foreign_requested_pair_needs_explicit_supported_switch(self):
  r=self.start('Compare invoices for 2025-09 and 2025-10.');self.assertEqual(r['state'],'NEEDS_DETAILS');self.billing.usage.assert_not_called();r=self.action(r,'USE_SUPPORTED_COMPARISON');self.assertEqual(r['cards'][0]['kind'],'BILLING_ANALYSIS')
 def test_single_previous_period_not_relabelled_as_current(self):
  r=self.start('Explain invoice increase for September 2026.');self.assertEqual(r['state'],'NEEDS_DETAILS');self.billing.usage.assert_not_called()
 def test_same_id_comparison_revision_not_published(self):
  changed=copy.deepcopy(COMPARISON);changed['changes'][0]['label']='Corrected';self.billing.comparison.side_effect=[Comparison.model_validate(COMPARISON),Comparison.model_validate(changed)]
  r=self.start('Why did bill increase?');a=r['cards'][0]['data']['analysis'];self.assertIsNone(a['comparison']);self.assertEqual(a['reason'],'COMPARISON_CHANGED')
 def test_same_total_charge_correction_is_rejected(self):
  changed=copy.deepcopy(DETAIL);changed['lines'][0]['amount']='601.00';changed['lines'][1]['amount']='119.00';self.billing.invoice_detail.side_effect=[InvoiceDetail.model_validate(DETAIL),InvoiceDetail.model_validate(changed)]
  r=self.start('Investigate wrong roaming bill charges.');self.assertEqual(r['state'],'FAILED');self.assertEqual(r['cards'][0]['data']['code'],'COMPARISON_CHANGED')
 def test_missing_evidence_preserved_as_gap(self):
  self.billing.usage.side_effect=BillingRejected('BILLING_EVIDENCE_UNAVAILABLE');r=self.start('Why is the bill higher?');d=r['cards'][0]['data'];self.assertTrue(d['analysis']['gaps']);self.assertNotEqual(r['cards'][0]['status'],'VERIFIED')
 def test_no_history_is_explicit_inconclusive(self):
  self.billing.comparison.side_effect=BillingRejected('BILLING_COMPARISON_UNAVAILABLE','MISSING_INVOICE');r=self.start('Why is the bill higher?');self.assertEqual(r['cards'][0]['data']['analysis']['reason'],'MISSING_INVOICE')
 def test_ai_is_bounded_and_explicitly_provisional(self):
  r=self.start('Use AI to investigate the bill increase.');d=r['cards'][0]['data'];self.assertEqual(d['quality'],'PROVISIONAL_LEGACY_LIMITS');self.assertEqual(d['analysis']['mode'],'AGENTIC');self.assertEqual(d['analysis']['explainedDelta'],'120.00');self.assertEqual(r['cards'][0]['status'],'PARTIAL');self.assertIsNone(self.session.investigation)
 def test_ai_final_comparison_recheck(self):
  changed=copy.deepcopy(COMPARISON);changed['changes'][0]['label']='Corrected';self.billing.comparison.side_effect=[Comparison.model_validate(COMPARISON),Comparison.model_validate(changed)];r=self.start('Use AI to investigate bill increase.');self.assertEqual(r['state'],'FAILED')
 def test_ai_failure_has_explicit_rules_choice(self):
  self.model.chat.side_effect=ModelUnavailable;r=self.start('Use AI to investigate bill increase.');self.assertTrue(any(a['kind']=='RUN_BILLING' for a in r['actions']));self.assertEqual(r['cards'][0]['data']['quality'],'PROVISIONAL_LEGACY_LIMITS')
 def test_tax_never_mapped_silently_to_other(self):
  r=self.start('Investigate wrong tax on invoice.');self.assertEqual(r['state'],'NEEDS_DETAILS');self.billing.comparison.assert_not_called()
 def test_two_hypothetical_categories_clarify(self):
  r=self.start('What is the bill without roaming and discount?');self.assertEqual(r['state'],'NEEDS_DETAILS');self.billing.comparison.assert_not_called()
 def test_order_status_and_timeline_without_inference(self):
  r=self.start('Show status of ORD-000001.');self.assertEqual(r['cards'][0]['kind'],'ORDER_ASSISTANCE');self.assertIsNone(r['cards'][0]['data']['diagnosis']);self.assertEqual(r['cards'][0]['sourceRevision'],'4');self.model.chat.assert_not_called()
 def test_held_order_uses_historical_attempt_cause(self):
  r=self.start('Explain why ORD-000001 is stuck.');d=r['cards'][0]['data']['diagnosis'];self.assertEqual(d['findings'][0]['reasonCode'],'SIM_UNAVAILABLE');self.assertTrue(d['findings'][0]['verified']);self.assertEqual(d['suggestedAction'],'REFER_RESOURCE_TEAM')
 def test_missing_attempt_remains_partial(self):
  self.set_order('missing_attempt');r=self.start('Explain why ORD-000001 is stuck.');self.assertEqual(r['cards'][0]['data']['diagnosis']['status'],'PARTIAL')
 def test_completed_order_not_fabricated_failure(self):
  self.set_order('completed');r=self.start('Explain order ORD-000001.');self.assertEqual(r['cards'][0]['data']['order']['status'],'COMPLETED');self.assertEqual(r['cards'][0]['data']['diagnosis']['status'],'NO_BLOCKER')
 def test_pending_predecessor_is_not_a_failure(self):
  self.set_order('completed');self.snapshot['status']=self.order['status']=self.summary['status']='ACKNOWLEDGED'
  for t in self.snapshot['tasks']:t['state']='PENDING'
  self.order['tasks']=copy.deepcopy(self.snapshot['tasks']);r=self.start('Explain order ORD-000001.');self.assertEqual(r['cards'][0]['data']['diagnosis']['status'],'NO_BLOCKER')
 def test_multiple_orders_require_choice(self):
  other={**self.summary,'id':str(uuid4()),'orderRef':'ORD-000002'};self.crm.list_orders.return_value=(200,{'items':[self.summary,other],'nextCursor':None})
  r=self.start('Show order status.');self.assertEqual(r['cards'][0]['kind'],'ORDER_LIST');self.crm.get_order.assert_not_called();r=self.action(r,'READ_ORDER');self.assertEqual(r['cards'][0]['kind'],'ORDER_ASSISTANCE')
 def test_unknown_explicit_order_never_substitutes(self):
  r=self.start('Show ORD-000099 status.');self.assertEqual(r['cards'][0]['data']['items'],[]);self.crm.get_order.assert_not_called()
 def test_foreign_order_payload_rejected(self):
  self.order['accountId']=str(uuid4());r=self.start('Show order status.');self.assertEqual(r['state'],'FAILED')
 def test_stale_order_summary_rejected(self):
  self.order['version']=5;r=self.start('Show order status.');self.assertEqual(r['cards'][0]['data']['code'],'STALE_ORDER')
 def test_diagnosis_revision_changes_before_publish(self):
  self.crm.get_order.side_effect=[(200,self.order),(200,self.order),(200,{**self.order,'version':5})];r=self.start('Explain order ORD-000001.');self.assertEqual(r['state'],'FAILED')
 def test_order_ai_offline_explicit_rules_fallback(self):
  self.model.chat.side_effect=ModelUnavailable;r=self.start('Use AI to explain order ORD-000001.');self.assertEqual(r['cards'][0]['data']['diagnosis']['executionMode'],'DETERMINISTIC_FALLBACK');self.assertEqual(r['actualMode'],'DETERMINISTIC')
 def test_order_ai_preserves_isolated_registry(self):
  r=self.start('Use AI to explain order ORD-000001.');self.assertEqual(r['cards'][0]['data']['diagnosis']['executionMode'],'AI_ASSISTED');self.assertEqual({t['function']['name'] for t in self.model.chat.call_args.args[1]},{'inspect_evidence','submit_diagnosis'})
 def test_order_ai_cannot_retry(self):
  self.model.chat.side_effect=None;self.model.chat.return_value={'role':'assistant','tool_calls':[{'function':{'name':'retry_order','arguments':{}}}]};r=self.start('Use AI to explain order ORD-000001.');self.assertEqual(r['cards'][0]['data']['diagnosis']['executionMode'],'DETERMINISTIC_FALLBACK');self.assertNotIn('confirm_order',[c[0] for c in self.crm.method_calls])
 def test_cancel_during_order_model_blocks_late_reads(self):
  entered,release=Event(),Event()
  def slow(*a,**k):entered.set();release.wait(2);raise ModelUnavailable
  self.model.chat.side_effect=slow;r=self.ca.start(self.session,self.body('Use AI to explain order ORD-000001.'),'trace')[0];self.assertTrue(entered.wait(1));r=self.ca.get(self.session,r['runId'],'trace');r=self.action(r,'CANCEL_ASSISTANCE');before=self.crm.get_order.call_count;release.set();self.ca.close();self.assertEqual(self.crm.get_order.call_count,before);self.assertEqual(self.ca.get(self.session,r['runId'],'trace')['state'],'CANCELLED')
 def test_scope_change_suppresses_billing(self):
  def change(*a,**k):self.session.selection_epoch+=1;return Comparison.model_validate(COMPARISON)
  self.billing.comparison.side_effect=change;r=self.ca.start(self.session,self.body('Why did bill increase?'),'trace')[0]
  for _ in range(1500):
   if not self.session.contextual_runs[r['runId']].busy:break
   sleep(.001)
  with self.assertRaises(ContextualError):self.ca.get(self.session,r['runId'],'trace')
  self.assertEqual(self.session.contextual_runs[r['runId']].cards,[])
 def test_no_order_retry_cancel_activation_dispatch(self):
  for text in ['Retry ORD-000001 order.','Cancel order ORD-000001.','Activate order ORD-000001.']:
   with self.subTest(text=text):self.assertEqual(self.start(text)['cards'][0]['data']['code'],'UNSUPPORTED_ACTION')
  self.crm.list_orders.assert_not_called()
 def test_arbitrary_order_id_no_latest_substitution(self):
  r=self.start('Show order '+str(uuid4())+'.');self.assertEqual(r['state'],'FAILED');self.crm.list_orders.assert_not_called()
 def test_cross_scope_read_rejected_before_core(self):
  r=self.start('Show order status.');run=self.session.contextual_runs[r['runId']];run.busy=True
  with self.assertRaises(Exception):ScopedReads(self.ca,self.session,run,self.crm).list_orders(str(uuid4()),A1,self.session.reference,'trace')
 def test_other_session_cannot_read_investigation(self):
  r=self.start('Why did bill increase?');other=CsrSession('other',monotonic()+1000)
  with self.assertRaises(ContextualError):self.ca.get(other,r['runId'],'trace')
 def test_ai_category_requires_explicit_supported_mode_choice(self):
  r=self.start('Use AI to investigate wrong roaming bill charges.');self.assertEqual(r['state'],'NEEDS_DETAILS');self.billing.comparison.assert_not_called();self.model.chat.assert_not_called()
 def test_latest_comparison_changes_after_category_detail(self):
  changed=copy.deepcopy(COMPARISON);changed['changes'][0]['label']='Corrected';self.billing.comparison.side_effect=[Comparison.model_validate(COMPARISON),Comparison.model_validate(COMPARISON),Comparison.model_validate(changed)];r=self.start('Investigate wrong roaming bill charges.');self.assertEqual(r['state'],'FAILED')
 def test_order_filter_persists_across_pages(self):
  other={**self.summary,'id':str(uuid4()),'orderRef':'ORD-000002'};self.crm.list_orders.side_effect=[(200,{'items':[other],'nextCursor':'ORD-000002'}),(200,{'items':[self.summary],'nextCursor':None})]
  r=self.start('Show ORD-000001 status.');self.assertEqual(r['cards'][0]['data']['items'],[]);self.crm.get_order.assert_not_called();r=self.action(r,'MORE_ORDERS');self.assertEqual(r['cards'][0]['data']['order']['orderRef'],'ORD-000001')
 def test_foreign_order_at_final_recheck_is_rejected(self):
  self.crm.get_order.side_effect=[(200,self.order),(200,self.order),(200,{**self.order,'customerId':str(uuid4())})];r=self.start('Explain order ORD-000001.');self.assertEqual(r['state'],'FAILED')
 def test_read_budget_rejects_before_another_upstream_call(self):
  r=self.start('Show order status.');run=self.session.contextual_runs[r['runId']];run.busy=True;run.reads=8;before=self.crm.list_orders.call_count
  with self.assertRaises(Exception):ScopedReads(self.ca,self.session,run,self.crm).list_orders(C1,A1,self.session.reference,'trace')
  self.assertEqual(self.crm.list_orders.call_count,before)
 def test_one_invoice_can_offer_explicit_facts_not_a_different_investigation(self):
  self.billing.comparison.side_effect=BillingRejected('BILLING_COMPARISON_UNAVAILABLE','MISSING_INVOICE');r=self.start('Why did the bill increase?');self.assertTrue(any(a['kind']=='READ_LATEST_INVOICE_FACTS' for a in r['actions']));self.billing.invoice_page.assert_not_called()
 def test_generic_billing_issue_requires_choice(self):
  for text in ['My bill is incorrect.','There is a billing problem.','Investigate an unexpected invoice charge.']:
   with self.subTest(text=text):self.assertEqual(self.start(text)['state'],'NEEDS_DETAILS')
  self.billing.comparison.assert_not_called()
 def test_unexplained_bill_maps_to_evidence_gaps(self):
  r=self.start('Show unexplained bill amounts.');self.assertEqual(r['cards'][0]['data']['analysis']['objective'],'EVIDENCE_GAPS')
 def test_missing_selected_order_never_switches_implicitly(self):
  self.session.active_order={'id':str(uuid4())};r=self.start('Show current order status.');self.assertEqual(r['cards'][0]['kind'],'ORDER_LIST');self.crm.get_order.assert_not_called()
 def test_activation_question_reads_evidence_without_activation_action(self):
  r=self.start('Why is order ORD-000001 not activated?');self.assertEqual(r['cards'][0]['kind'],'ORDER_ASSISTANCE');self.assertEqual(r['cards'][0]['data']['diagnosis']['findings'][0]['reasonCode'],'SIM_UNAVAILABLE')
 def test_activation_question_cannot_hide_a_write(self):
  r=self.start('Explain why order ORD-000001 is not activated and activate it.');self.assertEqual(r['state'],'PARTIAL');self.assertTrue(any(c['data'].get('code')=='UNSUPPORTED_ACTION' for c in r['cards']));self.assertNotIn('confirm_order',[c[0] for c in self.crm.method_calls])
