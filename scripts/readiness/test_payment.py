"""反例必须不能放过旧构建、缺失报告或被跳过的专项检查。"""
import json
import tempfile
import unittest
from pathlib import Path

from payment import CASES, inspect, report


class PaymentEvidenceTest(unittest.TestCase):
    def test_missing_and_skipped_or_failed(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            folder = root / 'transaction-server/target/surefire-reports'
            folder.mkdir(parents=True)
            path = folder / 'TEST-ConsoleIntegrationIT.xml'
            cls, name = CASES['frontend']['browser'][0]
            xml = (f'<testsuite name="{cls}" tests="1" failures="0" errors="0" skipped="0">'
                   f'<testcase classname="{cls}" name="{name}"></testcase></testsuite>')
            with self.assertRaises(ValueError):
                inspect(root, 'frontend')
            path.write_text(xml)
            self.assertEqual(1, inspect(root, 'frontend'))
            for altered in [xml.replace(name, 'other'), xml.replace('tests="1"', 'tests="2"'),
                            xml.replace('skipped="0"', 'skipped="1"'),
                            *[xml.replace('</testcase>', f'<{tag}/></testcase>')
                              for tag in ['skipped', 'failure', 'error', 'flakyFailure']]]:
                path.write_text(altered)
                with self.assertRaises(ValueError):
                    inspect(root, 'frontend')

    def test_same_run_required_and_green_never_authorizes_production(self):
        jobs = {name: {'result': 'success', 'outputs': {'revision': 'abc', 'run': '1', 'passed': '100'}}
                for name in CASES}
        self.assertFalse(report(jobs, 'abc', '1')['repositoryVerified'])
        sample = dict(concurrency=2, receipts=100, p95Micros=500, p99Micros=700, elapsedMs=40,
                      peakSampledConnections=2, poolLimit=10)
        metrics = dict(baseline=sample, burst=dict(sample, concurrency=4), brokerPauseMs=1000,
                       firingWaitMs=900, resolvedWaitMs=100, correlatedPublishSpans=4,
                       switchThroughFirstNewReceiptMs=500, backlog=600, drainMs=2000, pendingAfterDrain=0,
                       verifiedEventsAtSwitch=50, missingCommittedLedgerRows=0, paidEventsRead=202,
                       verifiedLedgerRowsAtSwitch=6, verifiedFinalLedgerRows=207)
        for invalid in [dict(pendingAfterDrain=1), dict(missingCommittedLedgerRows=1),
                        dict(firingWaitMs=1001), dict(resolvedWaitMs=0), dict(correlatedPublishSpans=3),
                        dict(paidEventsRead=201), dict(burst=sample), dict(baseline=dict(sample, p95Micros=800))]:
            jobs['recovery-drill']['outputs']['metrics'] = json.dumps(dict(metrics, **invalid))
            self.assertFalse(report(jobs, 'abc', '1')['repositoryVerified'])
        jobs['recovery-drill']['outputs']['metrics'] = json.dumps(metrics)
        verified = report(jobs, 'abc', '1')
        self.assertTrue(verified['repositoryVerified'])
        self.assertEqual('BLOCKED', verified['production'])
        self.assertFalse(report(jobs, 'def', '1')['repositoryVerified'])
        self.assertFalse(report(jobs, 'abc', '2')['repositoryVerified'])
        jobs['frontend']['result'] = 'cancelled'
        self.assertFalse(report(jobs, 'abc', '1')['repositoryVerified'])
        del jobs['frontend']
        self.assertFalse(report(jobs, 'abc', '1')['repositoryVerified'])
