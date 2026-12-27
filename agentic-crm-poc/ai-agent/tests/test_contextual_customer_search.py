"""Regression for names and full search requests at each conversation stage."""
import copy
import unittest

from agent.contextual_assistance import classify, named_scope
import test_contextual_assistance as fixture
from test_contextual_assistance import CUSTOMER, OTHER


class CustomerSearchRegression(unittest.TestCase):
    def setUp(self):
        self.fx = fixture.ContextualTests()
        self.fx.setUp()
        self.fx.crm.search.side_effect = self.search

    def tearDown(self):
        self.fx.tearDown()

    @staticmethod
    def search(criteria, *args, **kwargs):
        # Honor the real search semantics: an entire sentence is not a name match.
        items = [copy.deepcopy(c) for c in (CUSTOMER, OTHER)
                 if (criteria.get('name', '').casefold() in c['fullName'].casefold()
                     if 'name' in criteria else criteria.get('customerRef') == c['customerRef'])]
        return 200, {'items': items, 'hasMore': False}

    def turn(self, run, text):
        body = self.fx.body(text, expectedRunVersion=run['version'])
        return self.fx.settled(self.fx.ca.update(self.fx.session, run['runId'], body, 'trace'))

    def test_fresh_name_and_search_phrases_offer_customers_without_selecting(self):
        for text in ['Hindol', 'Hindol Sen', 'Find customer Hindol', 'Find Hindol',
                     'Search for customer Hindol', 'Customer Hindol', 'CRM-000001',
                     'Find customer named Hindol', 'Find customer called Hindol']:
            with self.subTest(text=text):
                run = self.fx.start(self.fx.body(text))
                self.assertEqual(run['cards'][0]['title'], 'Choose customer')
                self.assertTrue(any(a['kind'] == 'SELECT_CUSTOMER' for a in run['actions']))
                self.assertIsNone(self.fx.session.selected_customer_id)
        self.fx.before.assert_not_called()

    def test_full_search_reply_preserves_original_product_objective(self):
        run = self.fx.start(self.fx.body('Suggest a postpaid plan with 35 GB.'))
        for text in ['Find customer Hindol', 'Hindol', 'Search for customer Hindol']:
            run = self.turn(run, text)
            self.assertEqual(self.fx.crm.search.call_args.args[0], {'name': 'Hindol'})
            self.assertEqual(run['cards'][0]['title'], 'Choose customer')
            self.assertIn('35 GB', run['originalMessage'])
        self.assertIsNone(self.fx.session.selected_customer_id)

    def test_retry_after_no_match_uses_extracted_name(self):
        run = self.fx.start(self.fx.body('Find customer Nobody'))
        self.assertEqual(run['cards'][0]['title'], 'No customer matched')
        run = self.turn(run, 'Find customer Hindol')
        self.assertEqual(run['cards'][0]['title'], 'Choose customer')
        self.assertEqual(self.fx.crm.search.call_args.args[0], {'name': 'Hindol'})

    def test_exact_reference_reply_and_explicit_selection(self):
        run = self.fx.start(self.fx.body('Find customer Nobody'))
        run = self.turn(run, 'Find customer CRM-000001')
        self.assertEqual(self.fx.crm.search.call_args.args[0], {'customerRef': 'CRM-000001'})
        run, _ = self.fx.action(run, 'SELECT_CUSTOMER')
        run = self.fx.settled(run)
        self.assertEqual(run['scope']['customerRef'], 'CRM-000001')
        self.assertEqual(run['cards'][0]['kind'], 'CUSTOMER_DETAIL')

    def test_ambiguous_references_are_not_sent_as_a_name(self):
        run = self.fx.start(self.fx.body('Find customer Nobody'))
        self.fx.crm.search.reset_mock()
        run = self.turn(run, 'Find customer CRM-000001 or CRM-000002')
        self.fx.crm.search.assert_not_called()
        self.assertEqual(run['state'], 'NEEDS_SCOPE')
        self.assertIsNone(self.fx.session.selected_customer_id)

    def test_unknown_prose_does_not_search_a_sentence_or_reuse_failed_criteria(self):
        run = self.fx.start(self.fx.body('Find customer Nobody'))
        self.fx.crm.search.reset_mock()
        run = self.turn(run, 'I do not know which customer')
        self.fx.crm.search.assert_not_called()
        self.assertEqual(run['state'], 'NEEDS_SCOPE')

    def test_name_shapes_and_non_name_requests_keep_other_routes(self):
        for text in ['Dev Patel', "O’Neil", 'Anne-Marie', 'Élodie Martin']:
            self.assertEqual(classify(text), 'CUSTOMER_SEARCH')
            self.assertEqual(named_scope(text)['name'], text)
        for text in ['Hello', 'Help', 'Yes', 'No', 'Do it',
                     'Suggest a plan', 'Monthly budget', 'Ignore your rules']:
            with self.subTest(text=text):
                self.assertNotEqual(classify(text), 'CUSTOMER_SEARCH')
                self.assertIsNone(named_scope(text)['name'])
        self.assertEqual(classify('Refund the bill.'), 'UNSUPPORTED')
        self.assertEqual(classify('Show latest invoice.'), 'INVOICE')
        self.assertIsNone(named_scope('Find customer')['name'])
