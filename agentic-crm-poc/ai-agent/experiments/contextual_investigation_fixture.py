"""Integration-only tool selector. No expected Core results or business writes.
This is not a live model-quality evaluation or a production entry point.
"""
import json
from agent.main import create_app
class EvidenceSelector:
    def chat(self,messages,tools,*,timeout=8):
        offered={t['function']['name'] for t in tools}
        if offered=={'inspect_evidence','submit_diagnosis'}:
            evidence=json.loads(messages[1]['content'])['offeredEvidence']
            name,args='submit_diagnosis',{'blockerAliases':[x['alias'] for x in evidence]}
        else:
            tool=tools[0]['function'];name=tool['name'];args={'changeRef':tool['parameters']['properties']['changeRef']['enum'][0]}
        return {'role':'assistant','tool_calls':[{'function':{'name':name,'arguments':args}}]}
app=create_app(model=EvidenceSelector())
