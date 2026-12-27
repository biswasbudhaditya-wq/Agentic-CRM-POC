import copy,json,logging
from time import monotonic
import unittest
from agent.contextual_assistance import ContextualError
from tests import test_contextual_commercial as commercial
NEEDS,P,proposal,CANDIDATE=commercial.NEEDS,commercial.P,commercial.proposal,commercial.CANDIDATE
class ContinuityTests(unittest.TestCase):
 setUp=commercial.ContextualCommercialTests.setUp
 tearDown=commercial.ContextualCommercialTests.tearDown
 body=commercial.ContextualCommercialTests.body
 done=commercial.ContextualCommercialTests.done
 start=commercial.ContextualCommercialTests.start
 action=commercial.ContextualCommercialTests.action
 advice=commercial.ContextualCommercialTests.advice
 def turn(self,r,m):return self.done(self.ca.update(self.session,r['runId'],self.body(m,expectedRunVersion=r['version']),'trace'))
 def linked(self):return self.start('Show latest invoice and suggest a cheaper plan.')
 def alternatives(self):
  r=self.advice();other=copy.deepcopy(CANDIDATE);other.update(candidateRef='CND-fedcba9876543210',rank=2,label='Alternative')
  self.crm.match_products.side_effect=lambda c,a,rev,n,*args,**kw:(200,{'catalogRevision':rev,'needsVersion':n['version'],'status':'MATCHED','candidates':[copy.deepcopy(CANDIDATE),other]})
  return self.action(r,'CONFIRM_NEEDS',copy.deepcopy(NEEDS))
 def test_linked_retains_invoice_and_requires_needs_review(self):
  r=self.linked();self.assertEqual(len(r['plan']['steps']),2);self.assertEqual(r['plan']['steps'][0]['status'],'COMPLETED');self.assertEqual([c['kind'] for c in r['cards']],['INVOICE_DETAIL','PRODUCT_NEEDS']);self.crm.match_products.assert_not_called();self.assertEqual(r['actualMode'],'MIXED')
 def test_linked_confirmation_does_not_replay_invoice(self):
  r=self.linked();before=self.billing.invoice_detail.call_count;r=self.action(r,'CONFIRM_NEEDS',copy.deepcopy(NEEDS));self.assertEqual([s['status'] for s in r['plan']['steps']],['COMPLETED','COMPLETED']);self.assertEqual([c['kind'] for c in r['cards']],['INVOICE_DETAIL','PRODUCT_RESULTS']);self.assertEqual(self.billing.invoice_detail.call_count,before)
 def test_invoice_total_never_becomes_budget(self):
  p=copy.deepcopy(P);p.update(budgetBasis='UNKNOWN',budgetAmount='UNKNOWN',dataGbByLine=[-1],ottTier='UNKNOWN');self.model.chat.return_value=proposal(p);r=self.linked();n=r['cards'][-1]['data']['advisory']['needs'];self.assertIsNone(n['budget']);self.assertNotIn('dataGb',n['lines'][0])
 def test_second_step_failure_retains_first_result(self):
  self.model.chat.side_effect=RuntimeError('fixture failure');r=self.linked();self.assertEqual(r['state'],'PARTIAL');self.assertEqual(r['cards'][0]['kind'],'INVOICE_DETAIL');self.assertEqual(r['plan']['steps'][1]['status'],'FAILED')
 def test_read_and_prohibited_action_is_partial_without_write(self):
  r=self.start('Show latest invoice and refund the bill.');self.assertEqual(r['state'],'PARTIAL');self.assertEqual(r['cards'][0]['kind'],'INVOICE_DETAIL');self.assertEqual(r['cards'][1]['data']['code'],'UNSUPPORTED_ACTION');self.crm.confirm_order.assert_not_called()
 def test_three_intents_require_choice(self):
  r=self.start('Show latest invoice and suggest a plan and show order status.');self.assertEqual(r['state'],'NEEDS_DETAILS');self.billing.invoice_page.assert_not_called()
 def test_registration_cannot_be_hidden_linked_write(self):
  r=self.start('Show latest invoice and register a new customer.');self.assertEqual(r['state'],'NEEDS_DETAILS');self.crm.prepare_draft.assert_not_called();self.billing.invoice_page.assert_not_called()
 def test_make_it_budget_preserves_needs(self):
  r=self.turn(self.advice(),'Make it ₹500');n=r['cards'][0]['data']['advisory']['needs'];self.assertEqual(n['budget']['amount'],'500.00');self.assertEqual(n['lines'][0]['dataGb']['value'],35);self.assertEqual(n['lines'][0]['ott']['value'],'BASIC');self.crm.match_products.assert_not_called()
 def test_pronoun_reuses_verified_scope(self):
  self.crm.list_subscriptions.return_value=(200,{'items':[],'nextCursor':None});r=self.turn(self.start('Show latest invoice.'),'Show his subscriptions.');self.assertEqual(r['cards'][0]['kind'],'SUBSCRIPTION_LIST');self.assertEqual(r['activeMessage'],'Show his subscriptions.')
 def test_topic_change_requires_explicit_choice(self):
  r=self.turn(self.start('Show latest invoice.'),'Show customer profile.');self.assertTrue(any(a['kind']=='RESOLVE_TOPIC' for a in r['actions']));r=self.action(r,'RESOLVE_TOPIC');self.assertEqual(r['cards'][0]['kind'],'CUSTOMER_DETAIL')
 def test_back_rereads_instead_of_replaying(self):
  r=self.action(self.turn(self.start('Show latest invoice.'),'Show customer profile.'),'RESOLVE_TOPIC');before=self.billing.invoice_detail.call_count;r=self.action(self.turn(r,'Go back'),'REVISIT_TASK');self.assertEqual(r['cards'][0]['kind'],'INVOICE_DETAIL');self.assertEqual(self.billing.invoice_detail.call_count,before+2)
 def test_charge_reference_choices_revalidate_invoice(self):
  r=self.start('Show latest invoice.');before=self.billing.invoice_detail.call_count;r=self.action(self.turn(r,'Show that charge.'),'READ_REFERENCED_CHARGE',index=1);self.assertEqual(r['cards'][0]['data']['chargeAnswers'][0]['amount'],'-120.00');self.assertEqual(self.billing.invoice_detail.call_count,before+2)
 def test_charge_without_source_is_ambiguous(self):
  r=self.turn(self.advice(),'Show that charge.');self.assertEqual(r['state'],'NEEDS_DETAILS');self.billing.invoice_detail.assert_not_called()
 def test_other_plan_uses_offered_candidate_and_revision(self):
  r=self.action(self.turn(self.alternatives(),'Show the other plan.'),'READ_PRODUCT_OPTION');self.assertEqual(r['cards'][0]['data']['highlightCandidateRef'],'CND-fedcba9876543210');self.crm.create_quote.assert_not_called()
 def test_changed_catalog_rejects_old_alternative(self):
  r=self.turn(self.alternatives(),'Show the other plan.');self.crm.catalog_offerings.return_value=(200,{'catalogRevision':'changed'});r=self.action(r,'READ_PRODUCT_OPTION');self.assertEqual(r['state'],'FAILED')
 def test_scope_change_invalidates_reference(self):
  r=self.start('Show latest invoice.');self.session.selection_epoch+=1
  with self.assertRaises(ContextualError):self.ca.update(self.session,r['runId'],self.body('Show that charge',expectedRunVersion=r['version']),'trace')
 def test_expiry_invalidates_choices(self):
  r=self.turn(self.start('Show latest invoice.'),'Show that charge.');self.session.contextual_runs[r['runId']].expires=monotonic()-1
  with self.assertRaises(ContextualError):self.action(r,'READ_REFERENCED_CHARGE')
 def test_oversized_result_is_explicit(self):
  r=self.start('Show latest invoice.');self.session.contextual_runs[r['runId']].cards[0]['data']['invoice']['lines'][0]['label']='x'*300000;r=self.ca.get(self.session,r['runId'],'trace');self.assertEqual(r['state'],'FAILED');self.assertEqual(r['cards'][0]['data']['code'],'RESULT_SIZE_LIMIT');self.assertEqual(r['actions'],[])
 def test_disabled_keeps_owned_reads_but_blocks_dispatch(self):
  r=self.start('Show latest invoice.');self.ca.enabled=False;self.assertEqual(self.ca.get(self.session,r['runId'],'trace')['runId'],r['runId'])
  with self.assertRaises(ContextualError) as e:self.ca.start(self.session,self.body('Show latest invoice.'),'trace')
  self.assertEqual(e.exception.code,'CAPABILITY_DISABLED')
 def test_sanitized_processing_telemetry(self):
  with self.assertLogs('uvicorn.error.crm_contextual',level=logging.INFO) as logs:self.start('Show latest invoice for customer Hindol.')
  e=json.loads(logs.output[-1].split(':',2)[-1]);self.assertEqual(e['operation'],'contextual_turn');self.assertNotIn('Hindol',json.dumps(e));self.assertNotIn('customerRef',e);self.assertIsInstance(e['durationMs'],(int,float))
 def test_need_conjunction_does_not_become_extra_step(self):
  r=self.start('Show latest invoice and suggest a postpaid plan with 35 GB and basic OTT, monthly budget 600.');self.assertEqual(len(r['plan']['steps']),2);self.assertIn('basic OTT',r['plan']['steps'][1]['objective'])
 def test_cancel_remains_available_during_terminal_publication(self):
  r=self.start('Show latest invoice.');run=self.session.contextual_runs[r['runId']];run.busy=True;run.state='NEEDS_REVIEW';run.offers={}
  current=self.ca.get(self.session,r['runId'],'trace');self.assertEqual(current['state'],'RUNNING');self.assertEqual(current['cards'],[])
  self.assertEqual(current['actions'][0]['kind'],'CANCEL_ASSISTANCE');a=current['actions'][0]
  body=self.body(expectedRunVersion=current['version']);body.pop('message');body['actionId']=a['actionId'];done=self.ca.update(self.session,r['runId'],body,'trace',action=True);self.assertEqual(done['state'],'CANCELLED')
 def test_data_correction_retains_budget_and_ott(self):
  r=self.turn(self.advice(),'Set data to 40 GB');n=r['cards'][0]['data']['advisory']['needs'];self.assertEqual(n['lines'][0]['dataGb']['value'],40);self.assertEqual(n['budget']['amount'],'600.00');self.assertEqual(n['lines'][0]['ott']['value'],'BASIC')
 def test_ott_correction_keeps_data_and_budget(self):
  r=self.turn(self.advice(),'Set OTT to premium');n=r['cards'][0]['data']['advisory']['needs'];self.assertEqual(n['lines'][0]['ott']['value'],'PREMIUM');self.assertEqual(n['lines'][0]['dataGb']['value'],35);self.assertEqual(n['budget']['amount'],'600.00')
 def test_charge_followup_never_completes_unconfirmed_product_step(self):
  r=self.linked();self.assertEqual(r['plan']['steps'][1]['status'],'NEEDS_REVIEW');r=self.action(self.turn(r,'Show that charge.'),'READ_REFERENCED_CHARGE');self.assertEqual(r['plan']['steps'][1]['status'],'NEEDS_REVIEW');self.assertEqual(r['cards'][-1]['kind'],'PRODUCT_NEEDS');self.crm.match_products.assert_not_called()
 def test_oversized_result_invalidates_previous_choices(self):
  r=self.advice();old=next(a for a in r['actions'] if a['kind']=='CONFIRM_NEEDS');run=self.session.contextual_runs[r['runId']];run.cards[0]['summary']='x'*300000;self.ca.get(self.session,r['runId'],'trace');b=self.body(expectedRunVersion=r['version']);b.pop('message');b.update(actionId=old['actionId'],needs=NEEDS)
  with self.assertRaises(ContextualError):self.ca.update(self.session,r['runId'],b,'trace',action=True)
  self.crm.match_products.assert_not_called()
