"""Disposable integration fixture only. Extracts input, never supplies Core outcomes.
Not a live-model quality experiment and not the production application entry point.
"""
import json
import re
from agent.main import create_app
from agent.ollama_client import ModelUnavailable

class ExplicitNeedsModel:
    def chat(self,messages,tools,*,timeout=8):
        assert {x['function']['name'] for x in tools}=={'submit_needs'}
        request=json.loads(messages[-1]['content']);text=request['utterance']
        if 'fixture unavailable' in text:raise ModelUnavailable
        data=re.search(r'(\d+)\s*GB',text,re.I)
        budget=re.search(r'(?:budget\s*(?:is\s*)?(?:₹|rs\.?|INR)?\s*)(\d+(?:\.\d{1,2})?)',text,re.I)
        p={'connectionType':'PREPAID' if 'prepaid' in text.lower() else request['selectedAccountType'],
           'lineCount':1 if data else 0,'dataGbByLine':[int(data[1])] if data else [],
           'ottTier':'BASIC' if re.search(r'basic\s+OTT',text,re.I) else 'UNKNOWN',
           'budgetBasis':'RECURRING' if re.search(r'monthly|per month',text,re.I) else 'UNKNOWN',
           'budgetAmount':f'{float(budget[1]):.2f}' if budget else 'UNKNOWN',
           'sharedDataAccepted':'UNKNOWN','guaranteedLineQuota':'UNKNOWN','spareDataPreferred':'UNKNOWN',
           'roamingRequired':'UNKNOWN','roamingZone':'UNKNOWN','needsChanged':False}
        return {'role':'assistant','tool_calls':[{'function':{'name':'submit_needs','arguments':p}}]}

app=create_app(model=ExplicitNeedsModel())
