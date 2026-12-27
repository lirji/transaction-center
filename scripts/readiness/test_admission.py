"""仅使用合成材料验证离线核对，确保不产生上线许可。"""
import json
import subprocess
import sys
import tempfile
import unittest
from copy import deepcopy
from datetime import datetime, timezone
from pathlib import Path

from admission import evaluate, unique
from checklist import CHECKS, template
from payment import CASES, report


class AdmissionTest(unittest.TestCase):
    def setUp(self):
        self.now = datetime(2026, 12, 27, tzinfo=timezone.utc)
        self.sha = 'a' * 40
        self.run = '321'
        jobs = {name: {'result': 'success', 'outputs': {'revision': self.sha, 'run': self.run, 'passed': '100'}}
                for name in CASES}
        sample = dict(concurrency=2, receipts=100, p95Micros=500, p99Micros=700, elapsedMs=40,
                      peakSampledConnections=2, poolLimit=10)
        metrics = dict(baseline=sample, burst=dict(sample, concurrency=4), brokerPauseMs=1000,
                       firingWaitMs=900, resolvedWaitMs=100, correlatedPublishSpans=4,
                       switchThroughFirstNewReceiptMs=500, backlog=600, drainMs=2000, pendingAfterDrain=0,
                       verifiedEventsAtSwitch=50, missingCommittedLedgerRows=0, paidEventsRead=202,
                       verifiedLedgerRowsAtSwitch=6, verifiedFinalLedgerRows=207)
        jobs['recovery-drill']['outputs']['metrics'] = json.dumps(metrics)
        self.report = report(jobs, self.sha, self.run)
        self.packet = template(self.sha, self.run)
        self.scope = dict(tenantRef='tenant-A', merchantRef='merchant-A', channel='TEST', product='QR',
                          environmentRef='test', artifactDigest='sha256:'+'1'*64, rollbackDigest='sha256:'+'2'*64,
                          currency='CNY', singleLimitMinor=100, dailyLimitMinor=500, peakRps=30, rtoSeconds=90,
                          rpoSeconds=0, windowStart='2026-12-28T00:00:00Z', windowEnd='2026-12-29T00:00:00Z',
                          approvalRef='approval-1')
        self.packet['scope'] = self.scope.copy()
        self.packet['measures'].update(unexplainedDifferences=0, missingCommittedLedgerRows=0,
                                       peakRps=30, burstRps=60, rtoSeconds=90, rpoSeconds=0)
        for key, item in self.packet['checks'].items():
            item.update(status='PASSED', ownerRef='team-A', evidenceRef='record-'+key,
                        reviewedAt='2026-12-26T00:00:00Z')

    def errors(self, packet):
        return evaluate(self.report, self.scope, packet, self.sha, self.run, self.now)

    def test_complete_and_blank(self):
        self.assertEqual([], self.errors(self.packet))
        self.assertEqual('BLOCKED', self.report['production'])
        blank = template(self.sha, self.run)
        self.assertTrue(set(CHECKS) <= set(self.errors(blank)))
        for key in CHECKS:
            packet = deepcopy(self.packet)
            del packet['checks'][key]
            self.assertIn(key, self.errors(packet))

    def test_revision_and_repository(self):
        for change in [dict(commit='b'*40), dict(run='322'), dict(extra='secret')]:
            self.assertIn('REVISION', self.errors(dict(self.packet, **change)))
        self.report['jobs']['recovery-drill']['metrics']['pendingAfterDrain'] = 1
        self.assertIn('REPOSITORY', self.errors(self.packet))
        self.report['jobs'] = {}
        self.assertIn('REPOSITORY', self.errors(self.packet))

    def test_limits_and_scope(self):
        for field in ['merchantRef', 'tenantRef', 'product', 'channel', 'environmentRef', 'approvalRef',
                      'artifactDigest', 'rollbackDigest', 'dailyLimitMinor']:
            packet = deepcopy(self.packet)
            packet['scope'][field] = 'B' if field.endswith('Ref') else 'wrong'
            self.assertIn('SCOPE', self.errors(packet))
        for change in [dict(singleLimitMinor=True), dict(singleLimitMinor=501), dict(rpoSeconds=-1),
                       dict(peakRps=0), dict(windowEnd='2026-12-26T00:00:00Z'), dict(windowStart='2026-12-30T00:00:00Z')]:
            scope = dict(self.scope, **change)
            self.assertIn('SCOPE', evaluate(self.report, scope, dict(self.packet, scope=scope),
                                             self.sha, self.run, self.now))

    def test_measures_and_review(self):
        for change in [dict(unexplainedDifferences=1), dict(missingCommittedLedgerRows=1), dict(rtoSeconds=91),
                       dict(rpoSeconds=1), dict(burstRps=59), dict(peakRps=29), dict(rpoSeconds=False)]:
            packet = deepcopy(self.packet)
            packet['measures'].update(change)
            self.assertIn('MEASURES', self.errors(packet))
        for change in [dict(status='FAILED'), dict(evidenceRef='https://invalid'), dict(ownerRef=''),
                       dict(reviewedAt='2026-12-28T01:00:00Z'), dict(rawPayload='secret')]:
            packet = deepcopy(self.packet)
            packet['checks']['REFUND'].update(change)
            self.assertIn('REFUND', self.errors(packet))

    def test_cli_and_duplicate_keys(self):
        with self.assertRaises(ValueError):
            json.loads('{"status":"FAILED","status":"PASSED"}', object_pairs_hook=unique)
        with tempfile.TemporaryDirectory() as folder:
            args = [sys.executable, str(Path(__file__).with_name('admission.py')),
                    '--commit', self.sha, '--run', self.run]
            self.scope['windowEnd'] = self.packet['scope']['windowEnd'] = '2099-12-29T00:00:00Z'
            for item in self.packet['checks'].values():
                item['reviewedAt'] = '2020-01-01T00:00:00Z'
            for key, value in [('report', self.report), ('scope', self.scope), ('evidence', self.packet)]:
                path = Path(folder) / key
                path.write_text(json.dumps(value))
                args.extend(['--'+key, str(path)])
            result = subprocess.run(args, capture_output=True, text=True, check=True)
            self.assertEqual(dict(materials='READY_FOR_REVIEW', production='BLOCKED', blockers=[]),
                             json.loads(result.stdout))
            path.write_text('{"owner":"secret","owner":"invalid"}')
            result = subprocess.run(args, capture_output=True, text=True)
            self.assertEqual(1, result.returncode)
            self.assertNotIn('secret', result.stdout + result.stderr)
            self.assertEqual(['INPUT'], json.loads(result.stdout)['blockers'])
