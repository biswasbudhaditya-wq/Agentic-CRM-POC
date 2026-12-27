import copy
import unittest
from time import monotonic, sleep
from uuid import uuid4, uuid5, NAMESPACE_URL
from unittest.mock import Mock

from agent.contextual_assistance import ContextualAssistance, ContextualError, classify
from agent.sessions import CsrSession
from agent.crm_client import CrmUnavailable


def offering(ref,name,characteristics=None,net=None,role='BASE_PLAN'):
    return {'id':str(uuid5(NAMESPACE_URL,'catalog-regression/'+ref)),'offeringRef':ref,'revision':1,
            'name':name,'catalogRevision':'CAT-LOOKUP-1','specificationRef':'PLAN-POST','specificationRevision':1,
            'specificationValidFrom':'2026-12-01','specificationValidTo':None,'role':role,'connectionType':'POSTPAID',
            'lifecycle':'ACTIVE','validFrom':'2026-12-01','validTo':None,'characteristics':characteristics or {},
            'charges':[] if net is None else [{'chargeCode':'RENTAL','kind':'RECURRING','applicableConnectionType':'POSTPAID',
             'netAmount':net,'currency':'INR','period':'MONTH','taxRateBps':1800,'validFrom':'2026-12-01','validTo':None}]}


def family(number,count,data,tier):
    group='FAMILY-'+str(number);base={'familyGroupRef':group,'familyLineCount':count,'familySharedDataGb':data}
    return [offering(group,f'Family {number}',base,role='SUBSCRIPTION'),
            offering(f'F{number}-P',f'Family {number} primary',{**base,'familyMemberRole':'PRIMARY','ottTier':tier},f'{number}.00'),
            offering(f'F{number}-M',f'Family {number} member',{**base,'familyMemberRole':'MEMBER'},'0.00')]


ITEMS=family(899,3,150,'BASIC')+family(1199,4,250,'PREMIUM')+[
    offering('POST-499','Connect 499',{'dataGb':75,'ottTier':'BASIC'},'499.00'),
    offering('POST-399','Smart 399',{'dataGb':50},'399.00'),
    offering('OTT-P','Premium OTT',{'ottTier':'PREMIUM'},'149.00','ADDON')]


class CatalogLookupTests(unittest.TestCase):
    def setUp(self):
        self.crm,self.model=Mock(),Mock()
        self.crm.catalog_offerings.return_value=(200,{'catalogRevision':'CAT-LOOKUP-1','items':copy.deepcopy(ITEMS),'nextCursor':None})
        self.service=ContextualAssistance(self.crm,model=self.model)
        self.session=CsrSession('catalog-lookup',monotonic()+600)

    def tearDown(self):self.service.close()

    def body(self,message,**kw):
        return {'message':message,'contextVersion':self.session.selection_epoch,'clientRequestId':str(uuid4()),**kw}

    def done(self,first):
        for _ in range(1000):
            if not self.session.contextual_runs[first['runId']].busy:return self.service.get(self.session,first['runId'],'poll')
            sleep(.002)
        self.fail('Catalog request did not settle')

    def start(self,text):return self.done(self.service.start(self.session,self.body(text),str(uuid4()))[0])
    def turn(self,run,text):return self.done(self.service.update(self.session,run['runId'],self.body(text,expectedRunVersion=run['version']),str(uuid4())))
    def refs(self,run):return {i['offeringRef'] for i in run['cards'][0]['data']['items']}

    def test_owner_phrases_resolve_without_customer_account_or_model(self):
        for text in ['Product Family 899','Show me the detail of Family-899 product','Explain family 1199 members plan.','Explain F899-M','Show Family 899 primary plan']:
            with self.subTest(text=text):
                result=self.start(text);self.assertEqual(result['state'],'COMPLETED')
                expected=1199 if '1199' in text else 899
                self.assertEqual(self.refs(result),{f'FAMILY-{expected}',f'F{expected}-P',f'F{expected}-M'})
                self.assertIsNone(result['scope']['customerRef']);self.assertIsNone(result['scope']['accountRef'])
        self.assertTrue(all(c[0]=='catalog_offerings' for c in self.crm.mock_calls))
        self.model.chat.assert_not_called()

    def test_exact_reference_and_natural_published_name(self):
        for text in ['POST-499','Show postpaid 499 plan','Show Connect 499 product details','Explain Premium OTT product']:
            with self.subTest(text=text):
                self.assertEqual(self.refs(self.start(text)),{'OTT-P'} if 'OTT' in text else {'POST-499'})

    def test_unknown_product_has_no_match_without_customer_question(self):
        for text in ['Product Family 999','Explain Unicorn Premium plan']:
            result=self.start(text)
            self.assertEqual(result['cards'][0]['title'],'No active catalog product matched')
            self.assertEqual(self.refs(result),set());self.assertEqual(result['actions'],[])

    def test_partial_name_lists_ambiguity_without_guessing(self):
        result=self.start('Show Family product details')
        self.assertIn('Multiple definitions match',result['cards'][0]['summary'])
        self.assertEqual(len(self.refs(result)),6)

    def test_compare_family_groups_from_same_catalog_revision(self):
        result=self.start('Compare Family 899 and Family 1199 products')
        self.assertEqual(result['cards'][0]['title'],'Catalog comparison');self.assertEqual(len(self.refs(result)),6)
        self.assertEqual(result['cards'][0]['data']['catalogRevision'],'CAT-LOOKUP-1')

    def test_compare_two_named_products(self):
        self.assertEqual(self.refs(self.start('Compare Smart 399 and Connect 499 plans')),{'POST-399','POST-499'})

    def test_excess_comparison_does_not_silently_drop_a_product(self):
        result=self.start('Compare POST-399 and POST-499 and FAMILY-899')
        self.assertEqual(result['cards'][0]['data']['code'],'CATALOG_SELECTION_REQUIRED')
        self.crm.catalog_offerings.assert_not_called()

    def test_exact_owner_followup_changes_active_message(self):
        original='Show me the detail of Family-899 product'
        result=self.turn(self.start(original),'Product Family 899')
        self.assertEqual(result['originalMessage'],original)
        self.assertEqual(result['activeMessage'],'Product Family 899')
        self.assertEqual(result['state'],'COMPLETED');self.assertEqual(len(self.refs(result)),3)

    def test_catalog_leaves_objective_clarification_immediately(self):
        result=self.turn(self.start('Help me with a task please'),'Product Family 899')
        self.assertEqual(result['state'],'COMPLETED');self.assertEqual(result['activeMessage'],'Product Family 899')
        self.assertFalse(any(a['kind']=='CHOOSE_CAPABILITY' for a in result['actions']))

    def test_catalog_leaves_customer_clarification_and_preserves_task_history(self):
        original='Suggest one postpaid line with 45 GB and budget 899 monthly'
        first=self.start(original);self.assertEqual(first['cards'][0]['title'],'Which customer?')
        result=self.turn(first,'Product Family 899')
        self.assertEqual(result['state'],'COMPLETED')
        run=self.session.contextual_runs[result['runId']]
        self.assertEqual(run.history[-1],{'domain':'PRODUCT','message':original})
        self.assertIsNone(self.session.selected_customer_id)

    def test_catalog_preserves_session_advisory_quote_and_draft(self):
        self.session.advisory=object();self.session.active_quote={'id':'existing-quote'}
        self.session.active_draft_id=uuid4();self.session.active_draft_version=4
        before=(self.session.advisory,self.session.active_quote.copy(),self.session.active_draft_id)
        self.start('Product Family 899')
        self.assertEqual((self.session.advisory,self.session.active_quote,self.session.active_draft_id),before)

    def test_unrecognized_followup_does_not_show_old_request_as_active(self):
        result=self.turn(self.start('Help me with a task please'),'Could you handle something else unclear')
        self.assertEqual(result['activeMessage'],'Could you handle something else unclear')
        self.assertEqual(result['cards'][0]['title'],'Which objective should we handle?')

    def test_personal_workflow_and_write_boundaries(self):
        for text,expected in [('Suggest Family 899 product for customer Hindol','PRODUCT'),
                              ('Is customer Hindol eligible for FAMILY-899?','PRODUCT'),
                              ('Show latest invoice for POST-499','INVOICE'),
                              ('Activate FAMILY-899','UNSUPPORTED'),('Show subscriptions for customer Hindol','SUBSCRIPTIONS')]:
            with self.subTest(text=text):self.assertEqual(classify(text),expected)
        self.assertNotEqual(classify('Show the other plan.'),'CATALOG')

    def test_catalog_dependency_failure_is_not_no_match(self):
        for failure in [CrmUnavailable(),None]:
            self.crm.catalog_offerings.side_effect=failure
            self.crm.catalog_offerings.return_value=(503,{})
            result=self.start('Product Family 899');self.assertEqual(result['state'],'FAILED')
            self.assertNotEqual(result['cards'][0]['title'],'No active catalog product matched')

    def test_paginated_search_pins_revision_and_asof(self):
        self.crm.catalog_offerings.side_effect=[(200,{'catalogRevision':'CAT-LOOKUP-1','items':copy.deepcopy(ITEMS[:2]),'nextCursor':'next'}),
                                               (200,{'catalogRevision':'CAT-LOOKUP-1','items':copy.deepcopy(ITEMS[2:]),'nextCursor':None})]
        result=self.start('Product Family 899');self.assertEqual(len(self.refs(result)),3)
        first,second=[c.args[0] for c in self.crm.catalog_offerings.call_args_list]
        self.assertEqual(second['catalogRevision'],'CAT-LOOKUP-1');self.assertEqual(second['asOf'],first['asOf'])

    def test_changed_revision_rejects_combined_facts(self):
        self.crm.catalog_offerings.side_effect=[(200,{'catalogRevision':'CAT-LOOKUP-1','items':[],'nextCursor':'next'}),
                                               (200,{'catalogRevision':'changed','items':[],'nextCursor':None})]
        self.assertEqual(self.start('Product Family 899')['state'],'FAILED')

    def test_repeated_cursor_and_duplicate_records_are_rejected(self):
        self.crm.catalog_offerings.return_value=(200,{'catalogRevision':'CAT-LOOKUP-1','items':[],'nextCursor':'repeat'})
        self.assertEqual(self.start('Product Family 899')['state'],'FAILED')
        self.crm.catalog_offerings.return_value=(200,{'catalogRevision':'CAT-LOOKUP-1','items':[ITEMS[0],ITEMS[0]],'nextCursor':None})
        self.assertEqual(self.start('Product Family 899')['state'],'FAILED')

    def test_bounded_search_is_not_a_false_no_match(self):
        self.crm.catalog_offerings.side_effect=lambda *args,**kw:(200,{'catalogRevision':'CAT-LOOKUP-1','items':[],'nextCursor':str(uuid4())})
        result=self.start('Product Family 899')
        self.assertEqual(result['cards'][0]['data']['code'],'CATALOG_SEARCH_LIMIT');self.assertEqual(self.crm.catalog_offerings.call_count,4)

    def test_stale_context_during_read_cannot_publish(self):
        def changed(*args,**kw):
            self.session.selection_epoch+=1
            return 200,{'catalogRevision':'CAT-LOOKUP-1','items':ITEMS,'nextCursor':None}
        self.crm.catalog_offerings.side_effect=changed
        with self.assertRaises(ContextualError):self.start('Product Family 899')
        self.service.close();self.assertTrue(all(not run.cards for run in self.session.contextual_runs.values()))
