"""Integration-only explicit-input extraction; no expected CRM outcomes supplied."""
import json,re
from decimal import Decimal
from agent.main import create_app
from agent.ollama_client import ModelUnavailable
class ReleaseModel:
    def chat(self,messages,tools,*,timeout=8):
        offered={t['function']['name'] for t in tools}
        if offered=={'submit_needs'}:
            req=json.loads(messages[-1]['content']);text=req['utterance']
            if 'fixture unavailable' in text:raise ModelUnavailable
            data=re.search(r'(\d+)\s*GB',text,re.I);budget=re.search(r'budget\s*(?:is\s*)?(?:₹|rs\.?|INR)?\s*(\d+(?:\.\d{1,2})?)',text,re.I)
            p={'connectionType':'PREPAID' if 'prepaid' in text.lower() else req['selectedAccountType'],'lineCount':1 if data else 0,'dataGbByLine':[int(data[1])] if data else [],'ottTier':'BASIC' if re.search(r'basic\s+OTT',text,re.I) else 'UNKNOWN','budgetBasis':'RECURRING' if re.search(r'monthly|per month',text,re.I) else 'UNKNOWN','budgetAmount':f'{Decimal(budget[1]):.2f}' if budget else 'UNKNOWN','sharedDataAccepted':'UNKNOWN','guaranteedLineQuota':'UNKNOWN','spareDataPreferred':'UNKNOWN','roamingRequired':'UNKNOWN','roamingZone':'UNKNOWN','needsChanged':False}
            name,args='submit_needs',p
        else:
            t=tools[0]['function'];name,args=t['name'],{'changeRef':t['parameters']['properties']['changeRef']['enum'][0]}
        return {'role':'assistant','tool_calls':[{'function':{'name':name,'arguments':args}}]}
app=create_app(model=ReleaseModel())
