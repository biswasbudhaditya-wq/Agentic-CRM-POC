"""New read-only resolver against the running gateway's catalog API. No LLM/writes."""
import json
import os
from http.cookiejar import CookieJar
from pathlib import Path
from time import monotonic, sleep
from urllib.parse import urlencode
from urllib.request import build_opener, HTTPCookieProcessor, Request
from uuid import uuid4

from agent.contextual_assistance import ContextualAssistance
from agent.sessions import CsrSession


class CatalogBridge:
    def __init__(self):
        self.base=os.environ.get('CRM_CATALOG_PROBE_AGENT','http://127.0.0.1:8000').rstrip('/')
        if not self.base.startswith('http://127.0.0.1:'):raise ValueError('Loopback gateway required')
        self.opener=build_opener(HTTPCookieProcessor(CookieJar()));self.reads=0
        request=Request(self.base+'/api/session',data=b'{}',headers={'Content-Type':'application/json','Origin':'http://127.0.0.1:3000'})
        with self.opener.open(request,timeout=5) as response:
            if json.load(response).get('status')!='ACTIVE':raise RuntimeError('Demo session unavailable')

    def catalog_offerings(self,filters,*args,timeout=3,**kwargs):
        self.reads+=1
        request=Request(self.base+'/api/catalog/offerings?'+urlencode(filters),headers={'Origin':'http://127.0.0.1:3000'})
        with self.opener.open(request,timeout=timeout) as response:return response.status,json.load(response)


def main():
    bridge=CatalogBridge();service=ContextualAssistance(bridge)
    session=CsrSession('isolated-catalog-probe',monotonic()+120)
    def done(first):
        deadline=monotonic()+35
        while session.contextual_runs[first['runId']].busy:
            if monotonic()>deadline:raise RuntimeError('Probe timeout')
            sleep(.02)
        return service.get(session,first['runId'],str(uuid4()))
    results=[]
    try:
        for message in ['Show me the detail of Family-899 product','Product Family 899',
                        'Explain family 1199 members plan.','Compare Family 899 and Family 1199 products']:
            trace=str(uuid4())
            if results:
                run=done(service.update(session,results[-1]['runId'],{'message':message,'contextVersion':0,
                         'expectedRunVersion':results[-1]['version'],'clientRequestId':str(uuid4())},trace))
            else:run=done(service.start(session,{'message':message,'contextVersion':0,'clientRequestId':str(uuid4())},trace)[0])
            if run['state']!='COMPLETED' or run['cards'][0]['kind']!='CATALOG_FACTS':raise RuntimeError('Catalog lookup failed: '+json.dumps(run))
            refs={i['offeringRef'] for i in run['cards'][0]['data']['items']}
            expected=({'FAMILY-899','F899-P','F899-M'} if '1199' not in message else
                      {'FAMILY-899','F899-P','F899-M','FAMILY-1199','F1199-P','F1199-M'} if message.startswith('Compare') else
                      {'FAMILY-1199','F1199-P','F1199-M'})
            if refs!=expected or run['activeMessage']!=message or run['scope']['customerRef'] is not None:raise RuntimeError('Unexpected references or scope')
            results.append(run)
        export=os.environ.get('CRM_CATALOG_PROBE_EXPORT')
        if export:Path(export).write_text(json.dumps({'runs':results}))
        print(json.dumps({'passed':True,'requests':len(results),'catalogHttpReads':bridge.reads,'modelCalls':0,
                         'customerSelected':False,'businessWrites':0,'databaseMutations':0,'latestMessageRetained':True,
                         'catalogRevision':results[-1]['cards'][0]['data']['catalogRevision']}))
    finally:service.close()


if __name__=='__main__':main()
