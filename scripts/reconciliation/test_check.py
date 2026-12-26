"""只使用合成证据验证交易、渠道、银行三层合同。"""
from concurrent.futures import ThreadPoolExecutor
from copy import deepcopy
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from check import archive, digest, reconcile


def example():
    scope = dict(tenantId='101', channelId='7', channelCode='TEST_A', bindingHash='a'*64,
                 environment='test', statementDate='2026-09-07', zone='Asia/Taipei', currency='CNY', revision=0)
    at = '2026-09-06T16:00:00Z'
    payment = dict(providerTransactionNo='P1', direction='RECEIPT', amount=10000, currency='CNY')
    bill = dict(scope=scope.copy(), lines=[dict(payment, lineId='1', occurredAt=at, fee=60)])
    control = dict(scope=scope, count=1, complete=True, expectedFees={'1': 60},
                   totals=dict(receipts=10000, refunds=0, charged=60, returned=0))
    fact = dict(payment, ledgerId='3', ledgerNo='L1', disposition='NORMAL', orderId='1',
                providerOccurredAt=at, confirmedAt=at, receiptNo='R1', refundNo=None, providerRefundNo=None)
    empty = dict(tenantId='101', channelId='7', channelCode='TEST_A', bindingHash='a'*64,
                 coverage='BOUNDED_SCAN', after='0', nextCursor='2', upper='3', scannedCount=1,
                 hasMore=True, observedAt=at, facts=[])
    pages = [empty, dict(empty, after='2', nextCursor='3', hasMore=False, facts=[fact])]
    batch = dict(batchId='S1', currency='CNY', dueDate='2026-09-08', net=9940,
                 allocations=[dict(lineId='1', amount=9940)])
    matches = [dict(matchRef='ERP-'+str(n), bookedOn='2026-09-08', currency='CNY',
                    amount=n, allocations=[dict(batchId='S1', amount=n)]) for n in (4000, 5940)]
    return control, bill, [pages, deepcopy(pages)], dict(scope=scope.copy(), asOf='2026-09-08',
                                                        batches=[batch], matches=matches)


class Checks(unittest.TestCase):
    def setUp(self):
        self.control, self.bill, self.rounds, self.proof = example()

    def run_check(self):
        raw = json.dumps(self.bill).encode()
        self.control['sha256'] = digest(raw)
        return reconcile(self.control, raw, self.rounds, self.proof)

    def test_e19_split_and_reimport(self):
        clean = self.run_check()
        self.assertEqual('FINANCE_REVIEW_REQUIRED', clean['status'])
        self.assertEqual(9940, clean['expectedNet'])
        with TemporaryDirectory() as folder, ThreadPoolExecutor(max_workers=6) as pool:
            files = list(pool.map(lambda _: archive(Path(folder), clean), range(20)))
            self.assertEqual(1, len(set(files)))
            with self.assertRaises(ValueError):
                archive(Path(folder), dict(clean, sha256='b'*64))
        second = self.proof['matches'][1]
        second['amount'] = second['allocations'][0]['amount'] = 5939
        self.assertEqual(['BANK_DIFFERENCE'], self.run_check()['blockers'])
        self.proof['matches'].append(second)
        with self.assertRaises(ValueError):
            self.run_check()

    def test_refund_and_returned_fee_with_original_payment(self):
        extra = dict(providerTransactionNo='P1', providerRefundNo='F1', direction='REFUND', amount=2000, currency='CNY')
        at = '2026-09-07T00:00:00Z'
        self.bill['lines'].append(dict(extra, lineId='2', occurredAt=at, fee=-10))
        self.control.update(count=2, expectedFees={'1': 60, '2': -10})
        self.control['totals'].update(refunds=2000, returned=10)
        for pages in self.rounds:
            pages[0]['upper'] = '4'
            pages[1].update(scannedCount=2, upper='4', nextCursor='4')
            pages[1]['facts'].append(dict(extra, ledgerId='4', ledgerNo='L2', orderId='1', disposition='NORMAL',
                receiptNo='R1', refundNo='RF1', confirmedAt=at, providerOccurredAt=at))
        self.proof['batches'][0].update(net=7950, allocations=[
            dict(lineId='1', amount=10000-60), dict(lineId='2', amount=-1990)])
        self.proof['matches'][1].update(amount=3950, allocations=[dict(batchId='S1', amount=3950)])
        self.assertEqual([], self.run_check()['blockers'])
        self.bill['lines'][1]['providerTransactionNo'] = 'other'
        mismatch = self.run_check()
        self.assertEqual(['ORIGINAL_RECEIPT'], mismatch['blockers'])
        self.assertEqual('RF1', mismatch['reports'][0]['businessRef'])

    def test_e07_cross_day_fee_amount_and_immutable_report(self):
        self.bill['lines'][0]['occurredAt'] = '2026-09-07T16:00:00Z'
        self.control['expectedFees']['1'] = 61
        for pages in self.rounds:
            pages[1]['facts'][0]['amount'] = 9999
        result = self.run_check()
        self.assertEqual(['AMOUNT', 'CROSS_DAY', 'FEE'], result['blockers'])
        self.assertEqual(result, self.run_check())
        self.assertEqual({'AMOUNT', 'STATUS', 'FEE'}, {r['differenceType'] for r in result['reports']})
        self.assertTrue(all(r['businessRef'] == 'R1' for r in result['reports']))
        self.assertNotIn('P1', json.dumps(result))

    def test_same_amount_does_not_match_different_references(self):
        self.bill['lines'][0]['providerTransactionNo'] = 'other'
        reports = {r['differenceType']: r for r in self.run_check()['reports']}
        self.assertEqual({'EXCESS', 'SHORT'}, set(reports))
        self.assertNotIn('referenceType', reports['EXCESS'])
        self.assertEqual('RECEIPT', reports['SHORT']['referenceType'])

    def test_missing_proof_and_not_due(self):
        self.proof.update(matches=[], asOf='2026-09-07')
        self.assertEqual(['NOT_DUE'], self.run_check()['blockers'])
        self.proof = None
        self.assertEqual(['MISSING_SETTLEMENT'], self.run_check()['blockers'])

    def test_incomplete_tampered_or_spliced_rejected(self):
        with self.assertRaises(ValueError):
            reconcile(dict(self.control, sha256='0'*64), b'{}', self.rounds)
        for change in [dict(after='0'), dict(tenantId='999'), dict(bindingHash='b'*64),
                       dict(hasMore=True), dict(upper='4'), dict(scannedCount=0)]:
            self.setUp()
            self.rounds[0][1].update(change)
            with self.assertRaises(ValueError):
                self.run_check()
        for change in [dict(complete=False), dict(count=2), dict(expectedFees={})]:
            self.setUp()
            self.control.update(change)
            with self.assertRaises(ValueError):
                self.run_check()

    def test_late_commit_cannot_pass_and_duplicate_cannot_be_netted(self):
        self.rounds[0][1]['facts'] = []
        self.assertIn('UNSTABLE_SCAN', self.run_check()['blockers'])
        self.bill['lines'].append(dict(self.bill['lines'][0], lineId='2'))
        self.control.update(count=2, expectedFees={'1': 60, '2': 60})
        self.control['totals'].update(receipts=20000, charged=120)
        result = self.run_check()
        self.assertIn('DUPLICATE', result['blockers'])
        self.assertIn('LINE_ALLOCATION', result['blockers'])

    def test_stale_scan_does_not_create_permanent_reports(self):
        self.rounds[1][1]['facts'] = []
        result = self.run_check()
        self.assertIn('UNSTABLE_SCAN', result['blockers'])
        self.assertEqual([], result['reports'])

    def test_combined_settlement_and_overallocation(self):
        self.proof['batches'] = [dict(batchId=k, currency='CNY', dueDate='2026-09-08', net=n,
            allocations=[dict(lineId='1', amount=n)]) for k,n in [('A',5000),('B',4940)]]
        self.proof['matches'] = [dict(matchRef='ERP-1', bookedOn='2026-09-09', currency='CNY', amount=9940,
            allocations=[dict(batchId='A', amount=5000),dict(batchId='B', amount=4940)])]
        self.proof['asOf'] = '2026-09-09'
        self.assertEqual([], self.run_check()['blockers'])
        self.proof['batches'][0]['allocations'][0]['amount'] += 1
        self.assertEqual(['BATCH_NET','LINE_ALLOCATION'], self.run_check()['blockers'])

    def test_report_revision_carries_prior_case(self):
        self.control['expectedFees']['1'] = 61
        report = self.run_check()['reports'][0]
        case = 'd900c34e-78fa-4514-8780-75a0b0ba4825'
        self.control['priorCases'] = {report['externalLineKey']+':FEE': case}
        for document in (self.control,self.bill,self.proof):
            document['scope']['revision'] = 1
        corrected = self.run_check()['reports'][0]
        self.assertEqual(case, corrected['priorCaseNo'])
        self.assertEqual(report['externalLineKey'], corrected['externalLineKey'])
        self.assertNotEqual(report['eventId'], corrected['eventId'])
