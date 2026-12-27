import assert from 'node:assert/strict';
import test from 'node:test';
import { readWorkspaceRoute, workspacePath, customerTab } from '../chatbot-ui/src/customerRoutes.ts';
const id = '60000000-0000-4000-8000-000000000101';
test('customer tabs have canonical routes and distinct owned detail intent', () => {
  for(const screen of ['customer','accounts','subscriptions','orders','billing','quote','new-subscription']) {
    const detail=screen==='quote'?id:undefined;
    const path=workspacePath(screen,detail,'CRM-000001','BA-000001');
    const url=new URL(path,'http://127.0.0.1');const parsed=readWorkspaceRoute(url.pathname,url.search);
    assert.equal(parsed.screen,screen);assert.equal(parsed.invalid,false);
    assert.equal(parsed.customerRef,'CRM-000001');assert.equal(parsed.accountRef,'BA-000001');
  }
  for(const [domain,key] of [['subscriptions','subscriptionId'],['orders','orderId'],['billing','invoiceId'],['quotes','quoteId']]) {
    const parsed=readWorkspaceRoute('/poc3/customers/CRM-000001/'+domain+'/'+id);
    assert.equal(parsed[key],id);assert.equal(parsed.invalid,false);
  }
  assert.equal(customerTab('quote'),'subscriptions');assert.equal(customerTab('analytics'),null);
});
test('legacy URLs retain their existing screen and detail interpretation', () => {
  for(const [path,screen] of [['/poc3','home'],['/poc3/customers','customers'],['/poc3/customers/new','new-customer'],
    ['/poc3/accounts','accounts'],['/poc3/subscriptions','subscriptions'],['/poc3/orders/'+id,'orders'],
    ['/poc3/billing/'+id,'billing'],['/poc3/quotes/'+id,'quote'],['/poc3/match','matching'],['/poc3/advisor','advisor'],
    ['/poc3/catalog/POST-499','catalog'],['/poc3/resources','resources'],['/poc3/analytics','analytics']]) {
    const parsed=readWorkspaceRoute(path);assert.equal(parsed.screen,screen,path);assert.equal(parsed.invalid,false,path);
  }
});
test('malformed paths and ambiguous account intent cannot resolve to record content', () => {
  for(const path of ['/poc3/customers/CRM-000001/subscriptions/new/extra','/poc3/customers/CRM-000001/orders/bad',
    '/poc3/customers/CRM-000001/orders/'+id+'/extra','/poc3/customers/%00/orders','/poc3/catalog/%2Fprivate',
    '/poc3/%ZZ','/poc3/accounts/private','/poc3/quotes','/poc3/customers/CRM-000001/unknown'])
    assert.equal(readWorkspaceRoute(path).invalid,true,path);
  for(const query of ['?account=','?account=bad','?account=BA-000001&account=BA-000002'])
    assert.equal(readWorkspaceRoute('/poc3/subscriptions',query).invalid,true,query);
});

test('new subscription precedes generic inventory ID parsing and remains scoped intent', () => {
  for (const path of ['/poc3/subscriptions/new','/poc3/customers/CRM-000001/subscriptions/new']) {
    const route=readWorkspaceRoute(path,'?account=BA-000001');
    assert.equal(route.screen,'new-subscription'); assert.equal(route.subscriptionId,null); assert.equal(route.invalid,false);
    assert.equal(customerTab(route.screen),'subscriptions');
  }
});
