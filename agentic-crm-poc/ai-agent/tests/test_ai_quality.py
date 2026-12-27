import copy,json,unittest
from unittest.mock import Mock,patch
from agent.contextual_assistance import classify,named_scope
from agent.billing_crm import Comparison,BillingRejected,ComparisonSnapshot
from agent.billing_investigation import BillingInvestigations
from agent.billing_evidence import EvidenceLedger
import test_billing_evidence as fixture

class IntentQuality(unittest.TestCase):
 def test_owner_tax_budget_and_spaced_postpaid_requests(self):
  cases=[('Customer Hindol wants postpaid line, 35 GB monthly data and one basic OTT. his monthly budget is 499 rs including tax.','Hindol'),
    ('suggest a suitable product for dev patel, who wants a post paid line with 45 GB of monthly data and one basic OTT. She want to pay 599 rs monthly including the tax.','dev patel')]
  for text,name in cases:
   with self.subTest(text=text):self.assertEqual(classify(text),'PRODUCT');self.assertEqual(named_scope(text)['name'],name);self.assertEqual(named_scope(text)['type'],'POSTPAID')
 def test_affordability_does_not_hide_separate_payment_or_activation(self):
  base='Suggest a post-paid product for dev patel who wants to pay 599 rs monthly.'
  self.assertEqual(classify(base),'PRODUCT')
  for action in ['Pay my bill now.','Refund the invoice.','Apply a credit.','Activate my line.','Retry the order.','Submit the order.']:
   with self.subTest(action=action):self.assertEqual(classify(base+' '+action),'UNSUPPORTED')
 def test_actual_billing_read_and_payment_status_are_preserved(self):
  for text,want in [('Show invoice tax.','INVOICE'),('Why is tax incorrect on my bill?','BILLING'),('Is the invoice paid?','UNSUPPORTED'),('Customer dev patel needs a pre paid line.','PRODUCT')]:
   self.assertEqual(classify(text),want)
 def test_explicit_scope_never_copies_a_selected_context(self):
  self.assertIsNone(named_scope('Suggest a postpaid product with a monthly budget.')['name'])
  self.assertEqual(named_scope('Suggest a product for meera shah, who needs 35 GB.')['name'],'meera shah')

class BillingRevisionQuality(unittest.TestCase):
 def setup_run(self):
  self.fx=fixture.BillingEvidenceTests();self.fx.setUp();self.service=self.fx.service
  original=copy.deepcopy(self.fx.crm.comparison.return_value);original.revision='9'
  self.fx.crm.comparison.return_value=original
  self.fx.script(fixture.DISCOUNT,fixture.USAGE)
  return original
 def test_version_bound_evidence_and_final_check(self):
  self.setup_run();r=self.fx.run_billing();self.assertEqual(r['status'],'EXPLAINED');self.assertEqual(r['comparisonRevision'],'9')
  self.assertEqual(self.fx.crm.usage.call_args.kwargs['revision'],'9');self.assertEqual(self.fx.crm.discount.call_args.kwargs['revision'],'9');self.assertEqual(self.fx.crm.comparison.call_count,2)
 def test_same_contents_new_revision_rejects_aba_and_discards_findings(self):
  first=self.setup_run();second=first.model_copy(deep=True);second.revision='11';self.fx.crm.comparison.side_effect=[first,second]
  r=self.fx.run_billing();self.assertEqual(r['reason'],'COMPARISON_CHANGED');self.assertIsNone(r['comparison']);self.assertEqual(r['evidence'],[])
 def test_changed_revision_before_followup_discards_prior_confirmed_evidence(self):
  self.setup_run();self.fx.crm.usage.side_effect=BillingRejected('BILLING_COMPARISON_CHANGED')
  r=self.fx.run_billing();self.assertEqual(r['reason'],'COMPARISON_CHANGED');self.assertEqual(r['findings'],[])
 def test_final_read_failure_never_publishes_explained(self):
  original=self.setup_run();from agent.billing_crm import BillingUnavailable
  self.fx.crm.comparison.side_effect=[original,BillingUnavailable()];r=self.fx.run_billing();self.assertEqual(r['reason'],'COMPARISON_RECHECK_UNAVAILABLE');self.assertIsNone(r['comparison'])
 def test_priority_hint_follows_amount_not_category_and_all_tools_remain(self):
  original=self.setup_run();ledger=EvidenceLedger(original,{str(i):c for i,c in enumerate(original.changes)})
  rows=ledger.model_data()['changes'];top=min(rows,key=lambda c:c['priorityRank'])
  self.assertEqual(top['category'],'ROAMING_USAGE');self.assertEqual(set(ledger.offers()),{fixture.USAGE,fixture.DISCOUNT})
 def test_revision_schema_cannot_be_missing_or_negative(self):
  original=self.setup_run()
  for value in [None,'-1','1.0',True]:
   with self.assertRaises(Exception):ComparisonSnapshot.model_validate({'comparison':original.model_dump(),'revision':value})

class ModelReadinessQuality(unittest.TestCase):
 def test_cold_request_does_not_spend_inference_budget_or_retry(self):
  from agent.ollama_client import OllamaClient,ModelUnavailable
  client=OllamaClient('http://127.0.0.1:12345','gemma4:e4b',manage_readiness=True)
  with patch.object(client,'loaded',return_value=False),patch.object(client,'begin_prepare') as prepare,patch('agent.ollama_client.read_json') as read:
   with self.assertRaises(ModelUnavailable) as error:client.chat([],[],timeout=8)
   self.assertEqual(error.exception.reason,'MODEL_LOADING');prepare.assert_called_once();read.assert_not_called()
 def test_prepare_matches_the_application_context_and_has_no_tools_or_user_data(self):
  from agent.ollama_client import OllamaClient,CHAT_OPTIONS
  client=OllamaClient('http://127.0.0.1:12345','gemma4:e4b')
  with patch('agent.ollama_client.read_json',return_value=(200,{'done':True})) as read,patch.object(client,'loaded',return_value=True):
   self.assertTrue(client.prepare());request=read.call_args.args[1];body=json.loads(request.data)
   self.assertEqual(body['options'],CHAT_OPTIONS);self.assertEqual(body['prompt'],'');self.assertNotIn('tools',body);self.assertNotIn('messages',body)
 def test_unavailable_readiness_is_explicit_without_chat_dispatch(self):
  from agent.ollama_client import OllamaClient,ModelUnavailable
  from agent.http_json import UpstreamTransportError
  client=OllamaClient('http://127.0.0.1:12345','gemma4:e4b',manage_readiness=True)
  with patch.object(client,'loaded',side_effect=UpstreamTransportError(False)):
   with self.assertRaises(ModelUnavailable) as error:client.chat([],[],timeout=8)
   self.assertEqual(error.exception.reason,'MODEL_READINESS_UNAVAILABLE')

class ExplicitNeedsFallbackQuality(unittest.TestCase):
 def test_owner_request_retains_facts_but_never_confirms_needs(self):
  from agent.explicit_needs import explicit_needs
  value=explicit_needs('Suggest one post paid line with 45 GB and basic OTT. She wants to pay 599 rs monthly including tax.')
  self.assertEqual(value['connectionType'],'POSTPAID');self.assertEqual(value['budget']['amount'],'599.00');self.assertEqual(value['budget']['basis'],'RECURRING');self.assertEqual(value['lines'][0]['dataGb']['value'],45)
 def test_conflicting_budget_group_data_and_non_inr_are_not_invented(self):
  from agent.explicit_needs import explicit_needs
  self.assertIsNone(explicit_needs('One line 35 GB, budget 500 monthly and budget 600 monthly.')['budget'])
  self.assertEqual(explicit_needs('Three lines share 150 GB, budget 1000 monthly.')['lines'],[])
  self.assertIsNone(explicit_needs('One line 35 GB, budget USD500 monthly.')['budget'])

class HybridBillingPriorityQuality(unittest.TestCase):
 def test_largest_read_precedes_model_and_offsets_remain_available(self):
  fx=fixture.BillingEvidenceTests();fx.setUp();fx.script(fixture.DISCOUNT)
  fx.service=BillingInvestigations(fx.crm,fx.model,prioritize_first=True)
  result=fx.run_billing()
  self.assertEqual([n for n,_,_ in fx.crm.method_calls],['accounts','comparison','usage','discount'])
  self.assertEqual(result['status'],'EXPLAINED');self.assertEqual(result['modelRequests'],1)
  self.assertEqual(result['executionPolicy'],'LARGEST_SUPPORTED_FIRST_V1')
 def test_policy_uses_amount_when_discount_is_larger(self):
  fx=fixture.BillingEvidenceTests();fx.setUp();credit=fixture.change(12,'DISCOUNT','-90.00',None);roam=fixture.change(11,'ROAMING_USAGE',None,'30.00');fx.compare(credit,roam)
  fx.crm.discount.side_effect=fixture.BillingRejected('BILLING_EVIDENCE_UNAVAILABLE');fx.script(None)
  fx.service=BillingInvestigations(fx.crm,fx.model,prioritize_first=True);result=fx.run_billing()
  self.assertEqual([n for n,_,_ in fx.crm.method_calls][:3],['accounts','comparison','discount']);self.assertNotEqual(result['status'],'EXPLAINED')
 def test_recurring_cause_keeps_linked_order_read_under_model_control(self):
  fx=fixture.BillingEvidenceTests();fx.setUp();fx.compare(fixture.PLAN)
  fx.service=BillingInvestigations(fx.crm,fx.model,prioritize_first=True);fx.script(fixture.ORDER)
  result=fx.run_billing();self.assertEqual(result['modelRequests'],1)
 def test_absent_ott_preference_cannot_become_explicit_none(self):
  from agent.product_advisor import guard_budget_basis
  proposal={'ottTier':'NONE','budgetBasis':'RECURRING'}
  self.assertEqual(guard_budget_basis(proposal,'No OTT preference. Monthly budget 490.')['ottTier'],'UNKNOWN')
