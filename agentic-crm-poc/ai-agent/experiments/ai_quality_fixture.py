"""Disposable integration model only: input extraction/allowed read proposals, never Core outcomes."""
import json,re
from agent.main import create_app
from experiments.contextual_commercial_fixture import ExplicitNeedsModel

class QualityFixtureModel:
 def chat(self,messages,tools,*,timeout=8):
  names={t['function']['name'] for t in tools}
  if names=={'submit_needs'}:
   request=json.loads(messages[-1]['content'])
   request['utterance']=re.sub(r'\bpay\s+(\d+(?:\.\d{1,2})?)\s*rs',r'budget \1 rs',request['utterance'],flags=re.I)
   return ExplicitNeedsModel().chat([*messages[:-1],{'role':'user','content':json.dumps(request)}],tools,timeout=timeout)
  if names <= {'read_roaming_usage','read_discount','read_subscription_history','read_order_change'}:
   data=json.loads(messages[-1]['content']);offered={t['function']['name']:t['function']['parameters']['properties']['changeRef']['enum'] for t in tools}
   ref=next(c['changeRef'] for c in sorted(data['changes'],key=lambda c:c['priorityRank']) if any(c['changeRef'] in refs for refs in offered.values()))
   tool=next(n for n,refs in offered.items() if ref in refs)
   return {'role':'assistant','tool_calls':[{'function':{'name':tool,'arguments':{'changeRef':ref}}}]}
  raise AssertionError('Unexpected model registry')
app=create_app(model=QualityFixtureModel())
