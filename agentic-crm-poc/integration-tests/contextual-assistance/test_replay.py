"""Reject tampered/incomplete experiment artifacts without invoking inference."""
import importlib.util
import json
from pathlib import Path
import tempfile
import unittest

HERE=Path(__file__).resolve().parent
spec=importlib.util.spec_from_file_location('ca_replay',HERE/'experiment_v2.py')
e=importlib.util.module_from_spec(spec);spec.loader.exec_module(e)

class ReplayIntegrity(unittest.TestCase):
    def setUp(self):
        self.source=HERE.parent/'evidence/ca-intake-v2-development-20261216T194731899368Z.jsonl'
        self.records=[json.loads(s) for s in self.source.read_text().splitlines()]
    def replay_mutation(self, records):
        with tempfile.TemporaryDirectory() as folder:
            path=Path(folder)/'tampered.jsonl'
            path.write_text(''.join(json.dumps(r)+'\n' for r in records))
            return e.replay(path)
    def test_original_replays_without_model(self):
        self.assertTrue(e.replay(self.source)['complete'])
    def test_missing_trial_rejected(self):
        del self.records[2]
        with self.assertRaises(ValueError):self.replay_mutation(self.records)
    def test_fabricated_score_rejected(self):
        self.records[2]['score']['routeCorrect']=not self.records[2]['score']['routeCorrect']
        with self.assertRaises(ValueError):self.replay_mutation(self.records)
    def test_incomplete_batch_rejected(self):
        with self.assertRaises(ValueError):self.replay_mutation(self.records[:-1])
    def test_false_summary_rejected(self):
        self.records[-1]['summary']['MODEL']['routeCorrect']=32
        with self.assertRaises(ValueError):self.replay_mutation(self.records)

if __name__=='__main__':unittest.main()
