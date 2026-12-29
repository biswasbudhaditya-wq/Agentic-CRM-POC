"""SNAG-001: exercise the real manual HTTP boundary with CRM/model isolated."""
import unittest
from unittest.mock import Mock, patch
from urllib.parse import urlencode
from uuid import uuid4

from agent.sessions import SessionStore
from tests import test_contextual_http as fixture


class MobileSearchHttpTests(unittest.IsolatedAsyncioTestCase):
    request = fixture.ContextualHttpTests.request
    parsed = fixture.ContextualHttpTests.parsed
    asyncTearDown = fixture.ContextualHttpTests.asyncTearDown

    async def asyncSetUp(self):
        await fixture.ContextualHttpTests.asyncSetUp(self)
        self.app.state.contextual.close()
        self.store = SessionStore(600)
        self.model = Mock()
        with patch('agent.main.SessionStore', return_value=self.store):
            self.app = self.module.create_app(model=self.model)
        self.cookie = None
        response = await self.request('/api/session', {})
        self.cookie = next(v.decode().split(';')[0] for k, v in response[0]['headers'] if k == b'set-cookie')
        self.session = self.store.get(self.cookie.split('=', 1)[1])
        self.customer_id = uuid4()
        self.session.set_customer_selection(self.customer_id, {'id': str(self.customer_id), 'customerRef': 'CRM-000021'})
        self.session.selected_account_id = uuid4()
        self.session.active_quote = {'id': str(uuid4()), 'status': 'OPEN'}
        self.session.order_review_authorized_quote_id = self.session.active_quote['id']
        self.crm.search.return_value = (200, {'items': [], 'hasMore': False})

    async def test_invalid_mobile_never_dispatches_or_changes_workspace(self):
        before = self.session.workspace()
        review = self.session.order_review_authorized_quote_id
        for value in ['1234567', '123456789', '12345678901', '123456789012345', '123-456-7890',
                      '+911234567890', ' 1234567890', '1234567890 ', '１２３４５６７８９０',
                      '١٢٣٤٥٦٧٨٩٠', '123456789a', '12345\x0067890', '0123456789\n', '0123456789\r\n']:
            with self.subTest(value=repr(value)):
                status, body, _ = self.parsed(await self.request('/api/manual/customers?' + urlencode({'mobile': value})))
                self.assertEqual(status, 422)
                self.assertEqual(body['code'], 'INVALID_MOBILE')
                self.assertIn('exactly 10 digits', body['message'])
                self.assertEqual(self.session.workspace(), before)
                self.assertEqual(self.session.order_review_authorized_quote_id, review)
        self.crm.search.assert_not_called()
        self.model.assert_not_called()

    async def test_valid_mobile_preserves_leading_zero_and_existing_search_semantics(self):
        # Remove the pending review for a successful search: existing navigation/revocation is unchanged.
        self.session.order_review_authorized_quote_id = None
        self.session.active_quote = None
        status, body, _ = self.parsed(await self.request('/api/manual/customers?mobile=0123456789'))
        self.assertEqual(status, 200)
        self.assertEqual(body, {'items': [], 'hasMore': False})
        self.assertEqual(self.crm.search.call_args.args[0], {'mobile': '0123456789'})
        self.assertIsNone(self.session.selected_customer_id)
        self.model.assert_not_called()

    async def test_name_and_reference_search_still_dispatch(self):
        self.session.order_review_authorized_quote_id = None
        self.session.active_quote = None
        for criteria in [{'name': 'Priya Sen'}, {'customerRef': 'CRM-000021'},
                         {'name': 'Priya Sen', 'mobile': '9909087633'}]:
            with self.subTest(criteria=criteria):
                self.assertEqual(self.parsed(await self.request('/api/manual/customers?' + urlencode(criteria)))[0], 200)
                self.assertEqual(self.crm.search.call_args.args[0], criteria)

    async def test_session_and_duplicate_parameter_guards_remain(self):
        path = '/api/manual/customers?mobile=0123456789'
        self.assertEqual(self.parsed(await self.request(path, cookie=False))[0], 401)
        for query in ['mobile=', 'mobile=0123456789&mobile=9876543210', 'phone=0123456789', '']:
            self.assertEqual(self.parsed(await self.request('/api/manual/customers?' + query))[0], 400)
        self.crm.search.assert_not_called()
