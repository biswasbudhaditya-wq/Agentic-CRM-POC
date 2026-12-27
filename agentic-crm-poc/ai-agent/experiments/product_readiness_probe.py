"""Actual local model, synthetic in-memory customer/account reads; no live CRM/DB."""
import json
import os
from time import monotonic, sleep
from uuid import UUID, uuid4

from agent.contextual_assistance import ContextualAssistance
from agent.ollama_client import OllamaClient
from agent.product_advisor import ProductAdvisor
from agent.sessions import CsrSession

CUSTOMER={'id':'a0000000-0000-4000-8000-000000000001','customerRef':'CRM-000001','fullName':'Avisek','mobileMasked':'synthetic','status':'ACTIVE'}
ACCOUNT={'id':'a0000000-0000-4000-8002-000000000001','accountRef':'BA-000001','type':'POSTPAID','status':'ACTIVE','isDefault':True,'version':1}
TEXT=('Customer AVisek needs a postpaid line. He needs 45 GB of monthly data and a basic OTT. '
      'And his monthly budget is within 899 rupees. Suggest a product.')


class MemoryCrm:
    def __init__(self):self.reads=0
    def get_customer(self,*args,**kwargs):self.reads+=1;return 200,dict(CUSTOMER)
    def list_accounts(self,*args,**kwargs):self.reads+=1;return 200,{'items':[dict(ACCOUNT)],'nextCursor':None}


def main():
    model=OllamaClient(os.environ.get('OLLAMA_BASE_URL','http://127.0.0.1:11434'),
                       os.environ.get('OLLAMA_MODEL','gemma4:e4b'),manage_readiness=True)
    loaded=model.loaded();crm=MemoryCrm()
    service=ContextualAssistance(crm,advisor=ProductAdvisor(crm,model))
    session=CsrSession('isolated-product-probe',monotonic()+60)
    session.set_customer_selection(UUID(CUSTOMER['id']),CUSTOMER)
    session.selected_account_id=UUID(ACCOUNT['id']);session.selected_account_summary=dict(ACCOUNT)
    trace=str(uuid4());started=monotonic();loading=False
    try:
        first,_=service.start(session,{'message':TEXT,'contextVersion':session.selection_epoch,'clientRequestId':str(uuid4())},trace)
        while True:
            result=service.get(session,first['runId'],'poll-only')
            loading=loading or any(c.get('data',{}).get('code')=='MODEL_LOADING' for c in result['cards'])
            if result['state']!='RUNNING':break
            if monotonic()-started>35:raise RuntimeError('Probe deadline exceeded')
            sleep(.05)
        value=next((c['data']['advisory'] for c in result['cards'] if c['kind']=='PRODUCT_NEEDS'),{})
        needs=value.get('needs',{});line=needs.get('lines',[{}])[0] if needs.get('lines') else {}
        correct=(value.get('executionMode')=='AI_ASSISTED' and needs.get('connectionType')=='POSTPAID'
                 and (needs.get('budget') or {}).get('amount')=='899.00'
                 and (needs.get('budget') or {}).get('basis')=='RECURRING'
                 and line.get('dataGb',{}).get('value')==45 and line.get('ott',{}).get('value')=='BASIC'
                 and not session.advisory.confirmed and result['correlationId']==trace)
        print(json.dumps({'modelInitiallyLoaded':loaded,'loadingProgressObserved':loading,'elapsedMs':round((monotonic()-started)*1000,2),
                         'state':result['state'],'reason':value.get('reason'),'executionMode':value.get('executionMode'),
                         'needs':needs,'fakeCrmReads':crm.reads,'liveCrmCalls':0,'databaseWrites':0,
                         'matchingAttempted':False,'processingReferenceRetained':result['correlationId']==trace,'passed':correct}))
        if not correct:raise SystemExit(1)
    finally:service.close()


if __name__=='__main__':main()
