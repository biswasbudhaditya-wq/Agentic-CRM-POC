import asyncio
import unittest
from uuid import uuid4

import test_contextual_http as http_fixture
import test_contextual_customer_search as search_fixture


class CustomerSearchHttpRegression(unittest.IsolatedAsyncioTestCase):
    asyncSetUp = http_fixture.ContextualHttpTests.asyncSetUp
    asyncTearDown = http_fixture.ContextualHttpTests.asyncTearDown
    request = http_fixture.ContextualHttpTests.request
    parsed = http_fixture.ContextualHttpTests.parsed

    async def settled(self, response):
        status, run, _ = self.parsed(response)
        self.assertIn(status, (200, 201))
        for _ in range(100):
            if run['state'] != 'RUNNING':
                return run
            await asyncio.sleep(.002)
            status, run, _ = self.parsed(await self.request('/api/contextual-assistance/runs/' + run['runId']))
            self.assertEqual(status, 200)
        self.fail('Search did not settle')

    async def test_names_and_full_phrases_through_start_and_turn_routes(self):
        self.crm.search.side_effect = search_fixture.CustomerSearchRegression.search
        path = '/api/contextual-assistance/runs'
        for text in ['Hindol', 'Find customer Hindol']:
            run = await self.settled(await self.request(path, {
                'message': text, 'contextVersion': 0, 'clientRequestId': str(uuid4())}))
            self.assertEqual(run['cards'][0]['title'], 'Choose customer')
            self.assertEqual(self.crm.search.call_args.args[0], {'name': 'Hindol'})
            for reply in ['Find customer Nobody', 'Find customer Hindol', 'Hindol']:
                run = await self.settled(await self.request(path + '/' + run['runId'] + '/turns', {
                    'message': reply, 'contextVersion': 0, 'expectedRunVersion': run['version'],
                    'clientRequestId': str(uuid4())}))
                self.assertEqual(run['cards'][0]['title'],
                                 'No customer matched' if 'Nobody' in reply else 'Choose customer')
            self.assertIsNone(run['scope']['customerRef'])
        self.crm.prepare_draft.assert_not_called()
