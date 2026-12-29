import copy
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, patch
from uuid import uuid4
from agent.crm_client import CrmUnavailable
from agent.sessions import SessionStore
from tests import test_contextual_http as fixture
from tests.test_contextual_assistance import C1, A1, CUSTOMER, ACCOUNT


class RegistrationDiscardHttpTests(unittest.IsolatedAsyncioTestCase):
    request = fixture.ContextualHttpTests.request
    parsed = fixture.ContextualHttpTests.parsed

    async def asyncSetUp(self):
        await fixture.ContextualHttpTests.asyncSetUp(self)
        self.app.state.contextual.close()
        self.store = SessionStore(600)
        self.trusted = Mock()
        self.trusted_patch = patch('agent.main.TrustedCrmClient', return_value=self.trusted)
        self.trusted_patch.start()
        with patch('agent.main.SessionStore', return_value=self.store):
            self.app = self.module.create_app(model=Mock())
        self.cookie = None
        response = await self.request('/api/session', {})
        self.cookie = next(v.decode().split(';')[0] for k, v in response[0]['headers'] if k == b'set-cookie')
        self.session = self.store.get(self.cookie.split('=', 1)[1])
        self.id = uuid4()
        self.session.set_customer_selection(C1, CUSTOMER)
        self.session.selected_account_id = A1
        self.session.selected_account_summary = copy.deepcopy(ACCOUNT)
        self.session.active_draft_id, self.session.active_draft_version = self.id, 3
        self.bound = SimpleNamespace(busy=False, draft_binding=(str(self.id), 3), state='NEEDS_REVIEW',
            cards=[{'kind': 'REGISTRATION_REFERENCE'}], offers={'old': {}}, receipts={'old': {}}, completed_cards=[{}], history=[{}], pending_task={}, version=2)
        self.session.contextual_runs['registration'] = self.bound
        self.payload = {'draftId': str(self.id), 'version': 4, 'state': 'CANCELLED', 'attributes': {},
            'validation': {'missingFields': [], 'fieldErrors': [], 'matches': [], 'duplicateStatus': 'NONE'}, 'expiresAt': '2030-01-01T00:00:00Z'}
        self.trusted.discard_draft.return_value = (200, self.payload)

    async def asyncTearDown(self):
        await fixture.ContextualHttpTests.asyncTearDown(self)
        self.trusted_patch.stop()

    async def discard(self, **options):
        return self.parsed(await self.request('/api/drafts/' + str(self.id) + '/discard', {'version': 3}, **options))

    async def test_discard_clears_only_registration_and_old_references(self):
        epoch = self.session.selection_epoch
        status, body, _ = await self.discard()
        self.assertEqual(status, 200)
        self.assertIsNone(self.session.active_draft_id)
        self.assertIsNone(body['workspace']['draft'])
        self.assertEqual(body['draft']['state'], 'CANCELLED')
        self.assertEqual(self.session.selection_epoch, epoch + 1)
        self.assertEqual(self.session.selected_customer_id, C1)
        self.assertEqual(self.session.selected_account_id, A1)
        self.assertEqual(self.bound.state, 'CANCELLED')
        self.assertEqual(self.bound.cards, [])
        self.assertEqual(self.bound.receipts, {})
        self.crm.assert_not_called()
        # Retrying the exact discard after a lost response does not advance context again.
        self.assertEqual((await self.discard())[0], 200)
        self.assertEqual(self.session.selection_epoch, epoch + 1)

    async def test_origin_session_and_body_guards(self):
        self.assertEqual((await self.discard(cookie=False))[0], 401)
        self.assertEqual((await self.discard(origin='http://foreign.test'))[0], 403)
        for body in [{'version': 0}, {'version': 3, 'confirm': True}]:
            self.assertEqual(self.parsed(await self.request('/api/drafts/' + str(self.id) + '/discard', body))[0], 400)
        self.trusted.discard_draft.assert_not_called()

    async def test_busy_and_different_active_draft_do_not_dispatch(self):
        self.bound.busy = True
        self.assertEqual((await self.discard())[0], 409)
        self.bound.busy = False
        self.session.active_draft_id = uuid4()
        self.assertEqual((await self.discard())[0], 409)
        self.trusted.discard_draft.assert_not_called()

    async def test_rejections_transport_and_malformed_success_preserve_binding(self):
        epoch = self.session.selection_epoch
        for status, code in [(409, 'STALE_DRAFT'), (409, 'DRAFT_ALREADY_COMMITTED'), (404, 'DRAFT_NOT_FOUND')]:
            self.trusted.discard_draft.return_value = (status, {'code': code, 'message': code})
            self.assertEqual((await self.discard())[0], status)
            self.assertEqual(self.session.active_draft_id, self.id)
        self.trusted.discard_draft.return_value = (200, {**self.payload, 'state': 'READY'})
        self.assertEqual((await self.discard())[0], 502)
        self.trusted.discard_draft.side_effect = CrmUnavailable
        self.assertEqual((await self.discard())[0], 503)
        self.assertEqual(self.session.active_draft_id, self.id)
        self.assertEqual(self.session.selection_epoch, epoch)
        self.assertEqual(self.bound.state, 'NEEDS_REVIEW')
