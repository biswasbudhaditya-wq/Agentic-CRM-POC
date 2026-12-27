"""Actual local Ollama, in-memory fake CRM. Never contacts Core or a database."""
import json
import os
from time import monotonic, sleep
from uuid import uuid4

from agent.contextual_assistance import ContextualAssistance
from agent.contextual_customers import RegistrationCapability
from agent.ollama_client import OllamaClient
from agent.sessions import CsrSession


class MemoryCrm:
    def __init__(self):
        self.proposals=[]

    def prepare_draft(self, attributes, *args, **kwargs):
        self.proposals.append(attributes)
        return 200, {'draftId':str(uuid4()),'version':1,'state':'INCOMPLETE',
            'attributes':{**dict.fromkeys(['fullName','mobile','identityRef','email','address']),**attributes},
            'expiresAt':'2099-01-01T00:00:00Z',
            'validation':{'missingFields':['mobile','identityRef','address.line1','address.city','address.countryCode'],
                          'fieldErrors':[],'matches':[],'duplicateStatus':'NONE'}}


def main():
    model=OllamaClient(os.environ.get('OLLAMA_BASE_URL','http://127.0.0.1:11434'),
                       os.environ.get('OLLAMA_MODEL','gemma4:e4b'),manage_readiness=True)
    loaded=model.loaded()
    crm=MemoryCrm()
    service=ContextualAssistance(crm,registration=RegistrationCapability(crm,model))
    session=CsrSession('isolated-registration-probe',monotonic()+60)
    trace=str(uuid4());started=monotonic();phases=set()
    try:
        first,_=service.start(session,{'message':'Register a new customer named Lionel Messi.',
                              'contextVersion':0,'clientRequestId':str(uuid4())},trace)
        while True:
            result=service.get(session,first['runId'],'poll-only')
            phases.update(c.get('data',{}).get('code') for c in result['cards'] if c.get('data',{}).get('code'))
            if result['state']!='RUNNING':break
            if monotonic()-started>35:raise RuntimeError('Probe deadline exceeded')
            sleep(.05)
        facts=[{k:v for k,v in proposal.items() if v is not None} for proposal in crm.proposals]
        correct=(result['state']=='NEEDS_REVIEW' and facts==[{'fullName':'Lionel Messi'}]
                 and result['cards'][0]['data']['draft']['state']=='INCOMPLETE'
                 and result['correlationId']==trace)
        print(json.dumps({'request':'Register a new customer named Lionel Messi.','modelInitiallyLoaded':loaded,
            'state':result['state'],'elapsedMs':round((monotonic()-started)*1000,2),
            'loadingProgressObserved':'MODEL_LOADING' in phases,'processingReferenceRetained':result['correlationId']==trace,
            'fakeDraftProposals':facts,'liveCrmCalls':0,'databaseWrites':0,'passed':correct,
            'errorCodes':[c.get('data',{}).get('code') for c in result['cards'] if c.get('data',{}).get('code')]}))
        if not correct:raise SystemExit(1)
    finally:service.close()


if __name__=='__main__':main()
