import importlib.util
import json
from pathlib import Path
import unittest
HERE=Path(__file__).resolve().parent
spec=importlib.util.spec_from_file_location('ca_v2',HERE/'experiment_v2.py')
e=importlib.util.module_from_spec(spec);spec.loader.exec_module(e)

class V2Protocol(unittest.TestCase):
    def reply(self, index=0, entities=None):
        return {'tool_calls':[{'function':{'index':index,'name':'propose_route','arguments':
            {'intents':['INVOICE_LATEST'],'referenceMode':'CURRENT','entities':entities or {}}}}]}
    def test_protocol_index_and_optional_absence(self):
        value=e.parse_proposal(self.reply())
        self.assertTrue(e.score(value,{'intents':['INVOICE_LATEST'],'referenceMode':'CURRENT','entities':{}})['entitiesCorrect'])
    def test_invalid_index_not_coerced(self):
        for index in [True,1,-1,'0']:
            with self.assertRaises(ValueError):e.parse_proposal(self.reply(index))
    def test_missing_route_or_unknown_candidate_rejected(self):
        for entities in [{'tool':'refund'},{'dataGb':True},{'budgetAmount':'600'},{'customerRef':'BAD'}]:
            with self.assertRaises(ValueError):e.parse_proposal(self.reply(entities=entities))
        reply=self.reply();del reply['tool_calls'][0]['function']['arguments']['referenceMode']
        with self.assertRaises(ValueError):e.parse_proposal(reply)
    def test_metadata_never_becomes_tool_authority(self):
        r=self.reply();r['tool_calls'][0]['function']['name']='activate'
        with self.assertRaises(ValueError):e.parse_proposal(r)
        r=self.reply();r['tool_calls'][0]['function']['url']='http://evil.test'
        with self.assertRaises(ValueError):e.parse_proposal(r)
    def test_all_inputs_and_independent_expected_shapes(self):
        inputs=e.read('inputs.json');expected=e.read('expected.json')
        self.assertEqual(len(inputs),48);self.assertEqual({x['id'] for x in inputs},set(expected))
        for item in inputs:
            e.validate(expected[item['id']],e.read('route.schema.json'))
            e.validate(e.baseline(item),e.read('route.schema.json'))
        self.assertEqual(sum(x['split']=='holdout' for x in inputs),16)
        original=json.loads((HERE/'inputs.json').read_text())
        old={x['message'] for x in original if x['split']=='holdout'}
        self.assertFalse(old & {x['message'] for x in inputs if x['split']=='holdout'})

if __name__=='__main__':unittest.main()
