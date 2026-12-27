import csv
import io
import unittest
from unittest.mock import patch

from agent.evaluation_client import EvaluationClient, EvaluationReadError, export_csv
from agent.http_json import UpstreamTransportError


class EvaluationClientTests(unittest.TestCase):
    def test_fixed_read_route_credentials_and_dependency_failure(self):
        client = EvaluationClient('http://127.0.0.1:8080/api', 'ordinary')
        with patch('agent.evaluation_client.read_json', side_effect=UpstreamTransportError(False)) as read:
            with self.assertRaises(EvaluationReadError) as caught:
                client.read('', {'limit': '20'}, 'csr', 'trace')
            self.assertEqual(caught.exception.status, 503)
            request = read.call_args.args[1]
            self.assertEqual(request.full_url, 'http://127.0.0.1:8080/api/evaluations?limit=20')
            self.assertEqual(request.get_method(), 'GET')
            self.assertEqual(request.get_header('Authorization'), 'Bearer ordinary')
        with self.assertRaises(EvaluationReadError): client.read('/../../customers', {}, 'csr', 'trace')

    def test_invalid_upstream_data_does_not_become_empty_success(self):
        client = EvaluationClient('http://127.0.0.1:8080/api', 'ordinary')
        malformed = [{'items': [{'password': 'not-data'}]}, {'items': [{'batchId': '00000000-0000-4000-8000-000000000000',
            'reportingVersion': 4, 'datasetClassification': 'DEVELOPMENT_REEVALUATION_NOT_HOLDOUT', 'isHoldout': False, 'status': []}]}]
        for body in malformed:
            with patch('agent.evaluation_client.read_json', return_value=(200, body)):
                with self.assertRaises(EvaluationReadError) as caught: client.read('', {}, 'csr', 'trace')
                self.assertEqual(caught.exception.status, 502)

    def test_csv_keeps_provisional_and_missing_metric_labels_and_escapes_formulas(self):
        data = {'summary': {'batch': {'batchId': 'batch', 'reportingVersion': 4,
            'datasetClassification': 'DEVELOPMENT_REEVALUATION_NOT_HOLDOUT', 'measurementKind': 'LOCAL_SYNTHETIC_AUTOMATED',
            'status': 'COMPLETED', 'startedTrials': 1}, 'groups': [{'workflow': 'BILLING', 'correct': 0,
            'correctnessDenominator': 0, 'rawCorrect': 1, 'provisional': True}], 'latencyDistribution': [{'bucket': 0, 'count': 1}]},
            'trials': [{'runId': 'run', 'formalIncluded': False, 'correct': True, 'reason': '=bad'}]}
        rows = list(csv.DictReader(io.StringIO(export_csv(data))))
        self.assertEqual([row['recordType'] for row in rows], ['BATCH', 'GROUP', 'DISTRIBUTION', 'TRIAL'])
        self.assertTrue(all(row['datasetClassification'] == 'DEVELOPMENT_REEVALUATION_NOT_HOLDOUT' for row in rows))
        self.assertEqual(rows[1]['correctnessDenominator'], '0')
        self.assertEqual(rows[1]['provisional'], 'True')
        self.assertEqual(rows[-1]['reason'], "'=bad")
        self.assertIn('Human handling time', rows[0]['unavailableMeasurements'])


if __name__ == '__main__': unittest.main()
