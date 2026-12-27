"""Integration-only scripted extraction of explicit synthetic JSON, never production.

No expected Core outcomes are supplied to the model fixture. The real gateway,
Core, duplicate validation and trusted transaction endpoints remain in use.
"""
import json
from agent.main import create_app

class ExplicitFixtureModel:
    def chat(self,messages,tools,*,timeout=8):
        text=messages[-1]['content'];system=messages[0]['content']
        offered={x['function']['name'] for x in tools}
        if 'Details: ' in text and 'prepare_customer_creation' in offered:
            name,args='prepare_customer_creation',{'attributes':json.loads(text.split('Details: ',1)[1])}
        elif 'Changes: ' in text and 'update_customer_draft' in offered:
            refs=json.loads(system.split('supplied draft references: ',1)[1])
            name,args='update_customer_draft',{'draftId':refs['draftId'],'version':refs['draftVersion'],'attributes':json.loads(text.split('Changes: ',1)[1])}
        else:return {'role':'assistant','tool_calls':[]}
        return {'role':'assistant','tool_calls':[{'function':{'name':name,'arguments':args}}]}

app=create_app(model=ExplicitFixtureModel())
