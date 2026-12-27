import copy
from threading import Event
from time import monotonic,sleep
from uuid import uuid4
from unittest.mock import Mock
import unittest
from agent.contextual_assistance import ContextualAssistance, ContextualError, classify
from agent.product_advisor import ProductAdvisor
from agent.billing_crm import InvoicePage, InvoiceDetail, BillingUnavailable
from agent.sessions import CsrSession
from agent.ollama_client import ModelUnavailable
from tests.test_contextual_assistance import CUSTOMER,ACCOUNT,C1,A1
from tests.test_product_advisor import CANDIDATE
NEEDS={'connectionType':'POSTPAID','budget':{'amount':'600.00','basis':'RECURRING','hard':True},'allowSharedData':False,'guaranteedLineQuotaRequired':False,'lines':[{'lineKey':'L1','dataGb':{'value':35,'hard':True},'ott':{'value':'BASIC','hard':True}}]}
I={'id':'a0000000-0000-4000-8003-000000000001','customerId':str(C1),'accountId':str(A1),'invoiceRef':'P2-INV-01-202610','periodStart':'2026-10-01','periodEndExclusive':'2026-11-01','totalAmount':'480.00','currency':'INR','status':'FINALIZED'}
LINES=[{'id':'a0000000-0000-4000-8004-000000000001','componentId':'a0000000-0000-4000-8005-000000000001','category':'RECURRING','label':'Duplicate-looking description','amount':'600.00'},{'id':'a0000000-0000-4000-8004-000000000002','componentId':'a0000000-0000-4000-8005-000000000002','category':'DISCOUNT','label':'Duplicate-looking description','amount':'-120.00'}]
P={'connectionType':'POSTPAID','lineCount':1,'dataGbByLine':[35],'ottTier':'BASIC','budgetBasis':'RECURRING','budgetAmount':'600.00','sharedDataAccepted':'UNKNOWN','guaranteedLineQuota':'UNKNOWN','spareDataPreferred':'UNKNOWN','roamingRequired':'UNKNOWN','roamingZone':'UNKNOWN','needsChanged':False}
def proposal(p):return {'role':'assistant','tool_calls':[{'function':{'name':'submit_needs','arguments':p}}]}
class ContextualCommercialTests(unittest.TestCase):
 def setUp(self):
  self.crm,self.model,self.billing,self.before=Mock(),Mock(),Mock(),Mock()
  self.crm.get_customer.return_value=(200,copy.deepcopy(CUSTOMER));self.crm.list_accounts.return_value=(200,{'items':[copy.deepcopy(ACCOUNT)],'nextCursor':None})
  self.model.chat.return_value=proposal(copy.deepcopy(P));self.billing.invoice_page.return_value=InvoicePage(items=[I],nextCursor=None);self.billing.invoice_detail.return_value=InvoiceDetail(**I,lines=LINES)
  self.crm.catalog_offerings.return_value=(200,{'catalogRevision':'revision-1','items':[],'nextCursor':None})
  self.crm.match_products.side_effect=lambda c,a,r,n,*args,**kw:(200,{'catalogRevision':r,'needsVersion':n['version'],'status':'MATCHED','candidates':[copy.deepcopy(CANDIDATE)]})
  self.session=CsrSession('ca78',monotonic()+1000);self.session.set_customer_selection(C1,CUSTOMER);self.session.selected_account_id=A1;self.session.selected_account_summary=copy.deepcopy(ACCOUNT)
  self.advisor=ProductAdvisor(self.crm,self.model);self.ca=ContextualAssistance(self.crm,self.before,billing=self.billing,advisor=self.advisor)
 def tearDown(self):self.ca.close()
 def body(self,text='',**kw):return {'message':text,'contextVersion':self.session.selection_epoch,'clientRequestId':str(uuid4()),**kw}
 def done(self,r):
  for _ in range(1000):
   if not self.session.contextual_runs[r['runId']].busy:break
   sleep(.002)
  return self.ca.get(self.session,r['runId'],'trace')
 def start(self,text):return self.done(self.ca.start(self.session,self.body(text),'trace')[0])
 def action(self,r,kind,needs=None,index=0):
  a=next(x for x in r['actions'] if x['kind']==kind);b=self.body(expectedRunVersion=r['version']);b.pop('message');b['actionId']=a['actionId']
  if a['choices']:b['choiceId']=a['choices'][index]['choiceId']
  if needs is not None:b['needs']=needs
  return self.done(self.ca.update(self.session,r['runId'],b,'trace',action=True))
 def advice(self):return self.start('Customer Hindol wants a postpaid line, 35 GB monthly data, one basic OTT and monthly budget 600 rs, suggest product.')
 def test_latest_exact_deterministic_signed_duplicate_labels(self):
  r=self.start('Show latest invoice.');self.assertEqual(r['cards'][0]['kind'],'INVOICE_DETAIL');self.assertEqual(r['cards'][0]['data']['invoice']['lines'],LINES);self.assertIn('not amount due',r['cards'][0]['summary']);self.model.chat.assert_not_called()
 def test_missing_period_never_substitutes_latest(self):
  r=self.start('Show invoice for 2025-10.');self.assertEqual(r['cards'][0]['data']['items'],[]);self.billing.invoice_detail.assert_not_called()
 def test_reference_and_period_both_match(self):
  r=self.start('Show P2-INV-01-202610 invoice for 2025-10.');self.assertEqual(r['cards'][0]['data']['items'],[])
 def test_supported_named_month(self):
  r=self.start('Show invoice for October 2026.');self.assertEqual(r['cards'][0]['data']['invoice']['invoiceRef'],I['invoiceRef'])
 def test_no_invoice(self):
  self.billing.invoice_page.return_value=InvoicePage(items=[],nextCursor=None);r=self.start('Show latest bill.');self.assertEqual(r['cards'][0]['data']['items'],[])
 def test_charge_read_not_causal_investigation(self):
  self.assertEqual(classify('Explain invoice charges and tax.'),'INVOICE');r=self.start('Explain invoice charges and tax.');self.assertEqual(r['cards'][0]['kind'],'INVOICE_DETAIL');self.model.chat.assert_not_called()
 def test_list_offered_choice(self):
  r=self.action(self.start('List all invoices.'),'READ_INVOICE');self.assertEqual(r['cards'][0]['kind'],'INVOICE_DETAIL')
 def test_changed_invoice_summary(self):
  self.billing.invoice_detail.return_value=InvoiceDetail(**{**I,'totalAmount':'481.00'},lines=[{**LINES[0],'amount':'601.00'},LINES[1]])
  r=self.start('Show latest invoice.');self.assertEqual(r['cards'][0]['data']['code'],'INVOICE_CHANGED')
 def test_changed_same_total_lines(self):
  self.billing.invoice_detail.side_effect=[InvoiceDetail(**I,lines=LINES),InvoiceDetail(**I,lines=[{**LINES[0],'amount':'601.00'},{**LINES[1],'amount':'-121.00'}])]
  r=self.start('Show latest invoice.');self.assertEqual(r['cards'][0]['data']['code'],'INVOICE_CHANGED')
 def test_foreign_invoice(self):
  self.billing.invoice_detail.return_value=InvoiceDetail(**{**I,'accountId':str(uuid4())},lines=LINES);r=self.start('Show latest invoice.');self.assertEqual(r['state'],'FAILED')
 def test_ambiguous_periods_never_read(self):
  for text in ['Show bill for October.','Show previous invoice.','Show invoice 2026-10-12.','Show invoices 2026-10 and 2026-09.']:
   with self.subTest(text=text):self.assertEqual(self.start(text)['state'],'FAILED')
  self.billing.invoice_page.assert_not_called()
 def test_payment_never_claimed(self):
  r=self.start('Is the invoice paid?');self.assertEqual(r['cards'][0]['data']['code'],'UNSUPPORTED_ACTION');self.billing.invoice_page.assert_not_called()
 def test_unavailable_invoice(self):
  self.billing.invoice_page.side_effect=BillingUnavailable;self.assertEqual(self.start('Show latest invoice.')['state'],'FAILED');self.model.chat.assert_not_called()
 def test_hindol_retained_and_explicit_confirmation(self):
  r=self.advice();self.assertEqual(r['cards'][0]['kind'],'PRODUCT_NEEDS');self.assertEqual(r['cards'][0]['data']['advisory']['needs']['lines'][0]['dataGb']['value'],35);self.crm.match_products.assert_not_called()
  r=self.action(r,'CONFIRM_NEEDS',copy.deepcopy(NEEDS));self.assertEqual(r['cards'][0]['kind'],'PRODUCT_RESULTS');self.assertIn('35 GB',r['originalMessage']);self.assertEqual(self.model.chat.call_count,1)
 def test_incomplete_needs_rejected(self):
  r=self.action(self.advice(),'CONFIRM_NEEDS',{'connectionType':'POSTPAID'});self.assertEqual(r['state'],'FAILED');self.crm.match_products.assert_not_called()
 def test_type_mismatch(self):
  n=copy.deepcopy(NEEDS);n['connectionType']='PREPAID';r=self.action(self.advice(),'CONFIRM_NEEDS',n);self.assertEqual(r['state'],'FAILED');self.crm.match_products.assert_not_called()
 def test_bare_yes_not_confirmation(self):
  r=self.advice();r=self.done(self.ca.update(self.session,r['runId'],self.body('yes',expectedRunVersion=r['version']),'trace'));self.crm.match_products.assert_not_called();self.assertEqual(r['state'],'NEEDS_DETAILS')
 def test_budget_correction_preserves_needs_and_invalidates(self):
  r=self.action(self.advice(),'CONFIRM_NEEDS',copy.deepcopy(NEEDS));self.session.active_quote={'id':'old'}
  r=self.done(self.ca.update(self.session,r['runId'],self.body('Make budget 500',expectedRunVersion=r['version']),'trace'));a=r['cards'][0]['data']['advisory']
  self.assertEqual(a['needs']['budget']['amount'],'500.00');self.assertEqual(a['needs']['lines'],NEEDS['lines']);self.assertEqual(a['candidates'],[]);self.assertIsNone(self.session.active_quote);self.assertFalse(self.session.advisory.confirmed);self.assertEqual(self.crm.match_products.call_count,1)
 def test_remove_ott_no_exclusion(self):
  r=self.advice();r=self.done(self.ca.update(self.session,r['runId'],self.body('Remove OTT',expectedRunVersion=r['version']),'trace'));self.assertNotIn('ott',r['cards'][0]['data']['advisory']['needs']['lines'][0])
 def test_advisory_continuity_explicit(self):
  self.advice();r=self.advice();self.assertTrue(any(a['kind']=='RESOLVE_ADVISORY' for a in r['actions']));self.assertEqual(self.model.chat.call_count,1);r=self.action(r,'RESOLVE_ADVISORY');self.assertEqual(r['cards'][0]['kind'],'PRODUCT_NEEDS');self.assertEqual(self.model.chat.call_count,1)
 def test_model_unavailable_structured_fallback(self):
  self.model.chat.side_effect=ModelUnavailable;r=self.advice();self.assertEqual(r['cards'][0]['data']['advisory']['status'],'INCONCLUSIVE');r=self.action(r,'CONFIRM_NEEDS',copy.deepcopy(NEEDS));self.assertEqual(r['cards'][0]['kind'],'PRODUCT_RESULTS');self.assertEqual(r['actualMode'],'DETERMINISTIC')
 def test_budget_boundary(self):
  for patch in [{'amount':'500.00'},{'basis':'FIRST_PERIOD'}]:
   with self.subTest(patch=patch):
    self.session.advisory=None;n=copy.deepcopy(NEEDS);n['budget'].update(patch);r=self.action(self.advice(),'CONFIRM_NEEDS',n);self.assertEqual(r['cards'][0]['data']['advisory']['status'],'INCONCLUSIVE');self.assertEqual(r['cards'][0]['data']['advisory']['candidates'],[])
 def test_shared_guaranteed_conflict(self):
  n=copy.deepcopy(NEEDS);n['allowSharedData']=n['guaranteedLineQuotaRequired']=True;r=self.action(self.advice(),'CONFIRM_NEEDS',n);self.assertEqual(r['state'],'FAILED');self.crm.match_products.assert_not_called()
 def test_cancel_during_extraction_suppresses_result(self):
  entered,release=Event(),Event()
  def slow(*a,**k):entered.set();release.wait(2);return proposal(P)
  self.model.chat.side_effect=slow;r=self.ca.start(self.session,self.body('Suggest a postpaid line with 35 GB and monthly budget 600.'),'trace')[0];self.assertTrue(entered.wait(1));r=self.ca.get(self.session,r['runId'],'trace');r=self.action(r,'CANCEL_ASSISTANCE');release.set();self.ca.close();self.assertEqual(self.ca.get(self.session,r['runId'],'trace')['state'],'CANCELLED');self.crm.match_products.assert_not_called()
 def test_scope_change_blocks_invoice(self):
  def read(*a,**k):self.session.selection_epoch+=1;return InvoicePage(items=[I],nextCursor=None)
  self.billing.invoice_page.side_effect=read;r=self.ca.start(self.session,self.body('Show invoice.'),'trace')[0]
  for _ in range(1000):
   if not self.session.contextual_runs[r['runId']].busy:break
   sleep(.002)
  with self.assertRaises(ContextualError):self.ca.get(self.session,r['runId'],'trace')
  self.assertEqual(self.session.contextual_runs[r['runId']].cards,[])
 def test_no_match_no_relaxation(self):
  self.crm.match_products.side_effect=lambda c,a,r,n,*args,**kw:(200,{'catalogRevision':r,'needsVersion':n['version'],'status':'NO_MATCH','candidates':[]});r=self.action(self.advice(),'CONFIRM_NEEDS',copy.deepcopy(NEEDS));self.assertEqual(r['cards'][0]['data']['advisory']['status'],'NO_MATCH')
 def test_stale_advisory(self):
  r=self.advice();self.session.advisory.version+=1;r=self.action(r,'CONFIRM_NEEDS',copy.deepcopy(NEEDS));self.assertEqual(r['state'],'FAILED');self.crm.match_products.assert_not_called()
 def test_catalog_without_scope_or_model(self):
  self.session.selected_customer_id=self.session.selected_account_id=None;self.session.selected_customer_summary=self.session.selected_account_summary=None;r=self.start('Show catalog POST-499.');self.assertEqual(r['cards'][0]['kind'],'CATALOG_FACTS');self.model.chat.assert_not_called()
 def test_general_router_not_promoted(self):
  self.advice();self.assertEqual([t['function']['name'] for t in self.model.chat.call_args.args[1]],['submit_needs'])
 def test_paginated_exact_invoice_requires_explicit_older_page(self):
  older={**I,'id':'a0000000-0000-4000-8003-000000000002','invoiceRef':'P2-INV-01-202609','periodStart':'2026-09-01','periodEndExclusive':'2026-10-01'}
  self.billing.invoice_page.side_effect=[InvoicePage(items=[I],nextCursor='2026-10-01'),InvoicePage(items=[older],nextCursor=None)]
  self.billing.invoice_detail.return_value=InvoiceDetail(**older,lines=LINES)
  r=self.start('Show invoice for 2026-09.');self.assertEqual(r['cards'][0]['data']['items'],[]);self.billing.invoice_detail.assert_not_called()
  r=self.action(r,'MORE_INVOICES');self.assertEqual(r['cards'][0]['data']['invoice']['invoiceRef'],older['invoiceRef'])
 def test_nonconfirmation_action_cannot_smuggle_needs(self):
  r=self.start('List invoices.');a=r['actions'][0];b=self.body(expectedRunVersion=r['version']);b.pop('message');b.update(actionId=a['actionId'],needs=NEEDS)
  with self.assertRaises(ContextualError):self.ca.update(self.session,r['runId'],b,'trace',action=True)
  self.crm.match_products.assert_not_called()
 def test_multiline_needs_not_inferred_from_total(self):
  p=copy.deepcopy(P);p.update(lineCount=3,dataGbByLine=[70,-1,-1],sharedDataAccepted='UNKNOWN',guaranteedLineQuota='UNKNOWN');self.model.chat.return_value=proposal(p)
  r=self.advice();n=r['cards'][0]['data']['advisory']['needs'];self.assertEqual(len(n['lines']),3);self.assertNotIn('dataGb',n['lines'][1]);self.crm.match_products.assert_not_called()
 def test_catalog_revision_changes_reject_page(self):
  r=self.start('Show catalog.');run=self.session.contextual_runs[r['runId']];run.busy=True
  with self.assertRaises(Exception):self.ca._catalog(self.session,run,'trace',{'cursor':'opaque','revision':'different'})
 def test_late_extraction_not_published(self):
  def late(*a,**k):
   next(iter(self.session.contextual_runs.values())).deadline=monotonic()-1
   return proposal(P)
  self.model.chat.side_effect=late;r=self.advice();self.assertEqual(r['state'],'FAILED');self.assertFalse(any(c['kind']=='PRODUCT_NEEDS' for c in r['cards']))
 def test_unsupported_invoice_selector_never_falls_back_latest(self):
  for text in ['Show invoice 1234.','Show draft invoice.','Show invoice outstanding balance.','Show invoice a0000000-0000-4000-8003-000000000001.']:
   with self.subTest(text=text):self.assertEqual(self.start(text)['state'],'FAILED')
  self.billing.invoice_page.assert_not_called()
 def test_partial_budget_keeps_amount_until_basis_is_confirmed(self):
  p=copy.deepcopy(P);p['budgetBasis']='UNKNOWN';self.model.chat.return_value=proposal(p)
  r=self.start('Suggest a postpaid line with 35 GB and budget 600.00.')
  n=r['cards'][0]['data']['advisory']['needs'];self.assertEqual(n['budget']['amount'],'600.00');self.assertIsNone(n['budget']['basis']);self.crm.match_products.assert_not_called()
 def test_partial_budget_keeps_explicit_period_when_amount_unknown(self):
  p=copy.deepcopy(P);p['budgetAmount']='UNKNOWN';self.model.chat.return_value=proposal(p)
  r=self.start('Suggest a postpaid line with 35 GB and monthly budget.')
  n=r['cards'][0]['data']['advisory']['needs'];self.assertEqual(n['budget']['basis'],'RECURRING');self.assertIsNone(n['budget']['amount']);self.crm.match_products.assert_not_called()
 def test_charge_subtotal_is_signed_and_links_exact_lines(self):
  r=self.start('Explain invoice discount charges.');a=r['cards'][0]['data']['chargeAnswers'][0]
  self.assertEqual(a['amount'],'-120.00');self.assertEqual(a['lineIds'],[LINES[1]['id']]);self.model.chat.assert_not_called()
 def test_missing_category_is_unknown_not_zero_usage(self):
  r=self.start('Show invoice roaming charges.');a=r['cards'][0]['data']['chargeAnswers'][0];self.assertIsNone(a['amount']);self.assertEqual(a['lineIds'],[])
 def test_tax_never_reconstructed_from_current_catalog(self):
  r=self.start('Show invoice tax.');a=r['cards'][0]['data']['chargeAnswers'][0];self.assertIsNone(a['amount']);self.crm.catalog_offerings.assert_not_called()
