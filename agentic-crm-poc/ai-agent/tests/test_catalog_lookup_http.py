import asyncio
import copy
import unittest
from uuid import uuid4

import tests.test_contextual_http as fixture
from tests.test_catalog_lookup import ITEMS


class CatalogLookupHttpTests(unittest.IsolatedAsyncioTestCase):
    request=fixture.ContextualHttpTests.request
    parsed=fixture.ContextualHttpTests.parsed
    asyncTearDown=fixture.ContextualHttpTests.asyncTearDown

    async def asyncSetUp(self):
        await fixture.ContextualHttpTests.asyncSetUp(self)
        self.crm.catalog_offerings.return_value=(200,{'catalogRevision':'CAT-LOOKUP-1','items':copy.deepcopy(ITEMS),'nextCursor':None})

    async def done(self,run):
        for _ in range(100):
            status,value,_=self.parsed(await self.request('/api/contextual-assistance/runs/'+run['runId']))
            self.assertEqual(status,200)
            if value['state']!='RUNNING':return value
            await asyncio.sleep(.002)
        self.fail('Catalog lookup did not settle')

    async def start(self,text):
        status,run,headers=self.parsed(await self.request('/api/contextual-assistance/runs',{
            'message':text,'contextVersion':0,'clientRequestId':str(uuid4())}))
        self.assertEqual(status,201)
        result=await self.done(run)
        self.assertEqual(result['correlationId'],headers[b'x-correlation-id'].decode())
        return result

    async def test_fresh_lookup_and_owner_followup_keep_latest_request(self):
        first=await self.start('Show me the detail of Family-899 product')
        self.assertEqual(first['cards'][0]['kind'],'CATALOG_FACTS')
        body={'message':'Product Family 899','contextVersion':0,'expectedRunVersion':first['version'],'clientRequestId':str(uuid4())}
        path='/api/contextual-assistance/runs/'+first['runId']+'/turns'
        status,value,headers=self.parsed(await self.request(path,body));self.assertEqual(status,200)
        final=await self.done(value)
        self.assertEqual(final['activeMessage'],'Product Family 899')
        self.assertEqual(final['originalMessage'],first['originalMessage'])
        self.assertEqual(final['correlationId'],headers[b'x-correlation-id'].decode())
        self.assertEqual(len(final['cards'][0]['data']['items']),3)
        self.assertIsNone(final['scope']['customerRef']);self.assertIsNone(final['scope']['accountRef'])
        self.assertEqual(self.parsed(await self.request(path,body))[0],200)
        self.assertEqual(self.crm.catalog_offerings.call_count,2)
        self.assertEqual(self.parsed(await self.request(path,{**body,'clientRequestId':str(uuid4())}))[0],409)
        self.crm.get_customer.assert_not_called();self.crm.list_accounts.assert_not_called()

    async def test_catalog_question_escapes_customer_clarification_and_preserves_auth(self):
        first=await self.start('Suggest one postpaid line with 45 GB and budget 899 monthly')
        self.assertEqual(first['cards'][0]['title'],'Which customer?')
        body={'message':'Explain family 1199 members plan.','contextVersion':0,'expectedRunVersion':first['version'],'clientRequestId':str(uuid4())}
        path='/api/contextual-assistance/runs/'+first['runId']+'/turns'
        self.assertEqual(self.parsed(await self.request(path,body,cookie=False))[0],401)
        self.assertEqual(self.parsed(await self.request(path,body,origin='http://foreign.test'))[0],403)
        status,value,_=self.parsed(await self.request(path,body));self.assertEqual(status,200)
        final=await self.done(value)
        self.assertEqual(final['state'],'COMPLETED')
        self.assertEqual({i['offeringRef'] for i in final['cards'][0]['data']['items']},{'FAMILY-1199','F1199-P','F1199-M'})
        self.crm.search.assert_not_called();self.crm.get_customer.assert_not_called()
