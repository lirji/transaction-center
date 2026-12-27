"""核对同一 CI 运行的关键用例，报告仓库证据，不签发上线许可。"""
import argparse
import json
import os
from pathlib import Path
import xml.etree.ElementTree as ET

from checklist import CHECKS, template

SERVER = 'com.lrj.trade.server.'
POLICY = 'com.lrj.trade.payment.statemachine.PaymentAttemptPolicyTest'
FOUNDATION = SERVER + 'FoundationTest'
# 精确匹配类和方法，避免同名测试或单纯总数增长掩盖缺项。
CASES = {
    'verify': {
        'P1': [(POLICY, 'matrixAndGuards'), (POLICY, 'versionPinningAndFailureIsolation'),
               (POLICY, 'shadowCannotBlockCallerOrAuthorizeWrites')],
        'P2': [(FOUNDATION, 'normalPaymentReplayAndExcessRecordEveryFundButFulfillOnce'),
               (FOUNDATION, 'closeAndRealReceiptCompeteWithoutLosingFundsOrDoubleStockEffects'),
               (FOUNDATION, 'checkoutLateQrCannotRevivePaidOrderOrEscapeTenant')],
        'P3': [(FOUNDATION, 'riskMissingProviderNeverMarksSubmittedOrCallsChannel'),
               (FOUNDATION, 'riskWorkerTakeoverDuringEvaluationRollsBackResult'),
               (FOUNDATION, 'riskAllowExpiresForReplayButNeverBlocksQueryOrRealFunds')],
        'P4': [(SERVER + 'checkout.CheckoutPilotQuoteTest', 'preparesOneReferenceAndValidatesTheCallerAndCommerceProof')],
        'P5': [(FOUNDATION, 'alipaySandboxOnlyAcknowledgesDurableSignedReceipt'),
               (FOUNDATION, 'wechatEncryptedNotificationAndQueryConvergeBeforeFrozenPartialRefund(Path)'),
               (FOUNDATION, 'sxfRejectsCrossMerchantAndWalletSwitchCannotRedirectFrozenRefunds')],
        'P6': [(FOUNDATION, 'approvedPartialRefundUnknownRetainsBothBudgetsAndOriginalRoute'),
               (FOUNDATION, 'workflowRetriesFrozenSignedCommandAndRejectsStaleAck'),
               (FOUNDATION, 'refundArchiveRecoversOriginalOperationAndChannelEvidence')],
        'P7': [(FOUNDATION, 'physicalQualificationAndBatchesConserveStockAcrossReplayAndReturn'),
               (FOUNDATION, 'returnReceiptConcurrentAndPermanentReplayRestocksOnlyOnce')],
        'P8': [(FOUNDATION, 'reconciliationFactsIncludeAbnormalAndOnlySucceededRefunds'),
               (FOUNDATION, 'reconciliationConcurrentCorrectionsCannotForkAndOriginalReplayStaysStable')],
        'P9': [(FOUNDATION, 'operationsReviewsEnforceSeparationAndAtomicFreeze'),
               (FOUNDATION, 'operationsReviewsKeepCaseAndReceiptsIndependent')],
        'P10': [(FOUNDATION, 'settlementReceiptsRequireContinuousPrincipalAndIndependentConsumers'),
                (FOUNDATION, 'paidEventKafkaRoundTripAcrossTenants')],
        'P11': [(FOUNDATION, 'paymentRollbackDrillKeepsInFlightMoneyAndOriginalRefundRoute')],
        'catalog': [(SERVER + 'CatalogQueryTest', 'degradedWaitersAreBoundedAndInterruptReleasesCapacity'),
                    (SERVER + 'CatalogQueryTest', 'timeoutDoesNotCancelLeaderOrCreateFallbackReads'),
                    (SERVER + 'CatalogInvalidationsTest', 'burstCoalescesButConcurrentCommitRequiresAnotherRotation'),
                    (SERVER + 'CatalogInvalidationsTest', 'rejectedTaskDoesNotSuppressLaterCommit')],
        'worker': [(FOUNDATION, 'workerWindowMeasuresSparseQueuesAndFindsDueWorkPastHotBoundary'),
                   (FOUNDATION, 'tenantDiscoveryIsInternalBoundedIndexedAndCannotJoinOuterTransaction'),
                   (FOUNDATION, 'runtimeRotatesRealDatabaseLeasesAndCommitsEachTypeWithoutProcessingOtherTests'),
                   (SERVER + 'WorkerRuntimeTest', 'emptyTailAfterFailureCannotMarkBlockedSlotHealthy'),
                   (SERVER + 'WorkerRuntimeTest', 'probeRequiresEverySlotAndSurvivesIdleTenantDiscovery'),
                   (SERVER + 'WorkerRuntimeTest', 'slotsShareOneWindowAndRestartDropsUnconsumedHints')],
        'outbox': [(FOUNDATION, 'outboxBackfillOnlyInsertsMissingKeysAndPreservesLeases'),
                   (FOUNDATION, 'outboxMaintenanceEnqueueFailureDoesNotAdvanceOrPartiallyCommitPage'),
                   (FOUNDATION, 'outboxArchiveVerifiesVersionAndKeepsOriginalEventsAndAcks'),
                   (FOUNDATION, 'outboxPublishAckThenDatabaseFailureRollsBackLocalSuccessAndResendsSameEvent'),
                   (FOUNDATION, 'outboxReplayKeepsPermanentResultAfterCommandEvictionAndConcurrentRetries'),
                   (SERVER + 'auditarchive.OutboxHistoryArchiveTest', 'lostResponseAndBadReadCannotAdvanceArchive')],
        'contracts': [(SERVER + 'MapperContractTest', 'xmlStatementsAndTypedMethodsMatchExactly'),
                      (SERVER + 'OpenApiTest', 'everyControllerEndpointHasExactlyOneDocumentedOperation')],
    },
    'inventory-capacity': {'P12': [(SERVER + 'capacity.HotInventoryIT', 'hotInventoryMatrix'),
                                   (SERVER + 'capacity.HotInventoryIT', 'catalogGenerationAndRedisOutageStayBounded'),
                                   (SERVER + 'capacity.HotInventoryIT', 'fundsProgressDuringOrderSaturation'),
                                   (SERVER + 'capacity.HotInventoryIT', 'busyLastSkuSkipsWritesAndAllowsReplayAndRetry')]},
    'recovery-drill': {'E21-E22': [(SERVER + 'recovery.PaymentRecoveryIT', 'fencedSwitchAndBrokerRecoveryConserveFunds')]},
    'multi-instance': {'recovery': [(SERVER + 'multiprocess.MultiInstanceIT', 'multiProcessCorrectnessAndRecovery')]},
    'frontend': {'browser': [(SERVER + 'console.ConsoleIntegrationIT', 'browserUsesPersistedBusinessDataAndRealJwt')]},
}


def inspect(root, job):
    """每组证据来自本次全新工作目录，已跳过、失败或重跑才通过均需复核。"""
    passed = set()
    for path in sorted(root.glob('transaction-*/target/surefire-reports/TEST-*.xml')):
        suite = ET.parse(path).getroot()
        rows = suite.findall('testcase')
        if (suite.tag != 'testsuite' or int(suite.get('tests', '-1')) != len(rows)
                or any(suite.get(field) != '0' for field in ('errors', 'failures', 'skipped'))):
            raise ValueError(f'{path.name} 数量不符或存在失败、跳过')
        for row in rows:
            case = (row.attrib['classname'], row.attrib['name'])
            if case[0] != suite.get('name') or case in passed or any(
                    child.tag not in ('system-out', 'system-err', 'properties') for child in row):
                raise ValueError(f'{case} 重复、归属不符或未一次通过')
            passed.add(case)
    missing = [method for group in CASES[job].values() for cls, method in group if (cls, method) not in passed]
    if missing:
        raise ValueError(f'{job} 缺少通过证据 {missing}')
    return len(passed)


def recovery_metrics(data):
    """只接收本演练的汇总数字，任何金额缺失、未清积压或样本不足都不能签收。"""
    def integer(row, name, minimum=1):
        value = row.get(name)
        if type(value) is not int or value < minimum:
            raise ValueError(f'无效演练指标 {name}')
        return value

    for key in ('switchThroughFirstNewReceiptMs', 'verifiedLedgerRowsAtSwitch', 'verifiedEventsAtSwitch',
                'brokerPauseMs', 'drainMs', 'firingWaitMs', 'resolvedWaitMs', 'backlog', 'verifiedFinalLedgerRows', 'paidEventsRead'):
        integer(data, key)
    if integer(data, 'correlatedPublishSpans') != 4 or data['firingWaitMs'] > data['brokerPauseMs']:
        raise ValueError('同一发布故障的告警或链路证据不完整')
    if integer(data, 'missingCommittedLedgerRows', 0) or integer(data, 'pendingAfterDrain', 0):
        raise ValueError('存在已提交账本缺口或待发布事件')
    for key, workers in [('baseline', 2), ('burst', 4)]:
        sample = data[key]
        if integer(sample, 'concurrency') != workers or integer(sample, 'receipts') != 100:
            raise ValueError('并发档位或收款样本不完整')
        if integer(sample, 'p95Micros') > integer(sample, 'p99Micros'):
            raise ValueError('延迟分位数倒置')
        if integer(sample, 'peakSampledConnections', 0) > integer(sample, 'poolLimit'):
            raise ValueError('采样连接数超过池上限')
        integer(sample, 'elapsedMs')
    if (data['paidEventsRead'] != 202 or data['backlog'] < data['paidEventsRead']
            or data['verifiedFinalLedgerRows'] != data['verifiedLedgerRowsAtSwitch'] + 201):
        raise ValueError('资金流水或已回读事件数不符')
    return data


def report(needs, sha, run):
    """结果由当前工作流直接传入，失败或空输出一律阻断内部验收。"""
    jobs = {}
    for name, groups in CASES.items():
        job = needs.get(name, {})
        outputs = job.get('outputs', {})
        ok = (job.get('result') == 'success' and outputs.get('revision') == sha
              and outputs.get('run') == run and outputs.get('passed', '').isdigit()
              and int(outputs['passed']) >= sum(map(len, groups.values())))
        jobs[name] = {'result': job.get('result', 'missing'), 'verified': ok,
                      'passed': int(outputs['passed']) if ok else None, 'groups': list(groups)}
    recovery = jobs['recovery-drill']
    if recovery['verified']:
        try:
            recovery['metrics'] = recovery_metrics(json.loads(needs['recovery-drill']['outputs']['metrics']))
        except (KeyError, TypeError, ValueError, AttributeError):
            recovery.update(verified=False, passed=None)
    return {'commit': sha, 'run': run, 'jobs': jobs, 'repositoryVerified': all(j['verified'] for j in jobs.values()),
            'externalIntegration': 'NOT_RUN', 'production': 'BLOCKED', 'requiredExternalChecks': list(CHECKS)}


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('mode', choices=[*CASES, 'report'])
    args = parser.parse_args()
    sha, run = os.environ['GITHUB_SHA'], os.environ['GITHUB_RUN_ID']
    if args.mode != 'report':
        count = inspect(Path.cwd(), args.mode)
        with open(os.environ['GITHUB_OUTPUT'], 'a') as out:
            print(f'passed={count}\nrevision={sha}\nrun={run}', file=out)
            if args.mode == 'recovery-drill':
                path = Path('transaction-server/target/recovery/payment.json')
                metrics = recovery_metrics(json.loads(path.read_text()))
                print('metrics=' + json.dumps(metrics, separators=(',', ':')), file=out)
        return
    result = report(json.loads(os.environ['PAYMENT_JOBS']), sha, run)
    Path('payment-readiness.json').write_text(json.dumps(result, indent=2) + '\n')
    Path('payment-admission-template.json').write_text(json.dumps(template(sha, run), indent=2) + '\n')
    with open(os.environ['GITHUB_STEP_SUMMARY'], 'a') as out:
        print(f'## P11 交易侧联验\n\n提交 `{sha}`\n\n| 作业 | 已核对 JUnit 用例数 | 覆盖 |\n|---|---|---|', file=out)
        for name, job in result['jobs'].items():
            print(f"| {name} | {job['passed'] or '未通过核对'} | {', '.join(job['groups'])} |", file=out)
        metrics = result['jobs']['recovery-drill'].get('metrics')
        if metrics:
            print(f"\n隔离切换至首次新收款 {metrics['switchThroughFirstNewReceiptMs']} ms，"
                  f"清空 {metrics['backlog']} 条积压耗时 {metrics['drainMs']} ms。", file=out)
            for key in ('baseline', 'burst'):
                row = metrics[key]
                print(f"\n本地收款 {row['concurrency']} 并发，P95 {row['p95Micros']} μs，"
                      f"P99 {row['p99Micros']} μs，连接池采样峰值 {row['peakSampledConnections']}。", file=out)
        print('\n## P13 外部验收清单\n\n| 编号 | 责任方 | 待核对内容 | 状态 |\n|---|---|---|---|', file=out)
        for key, (owner, requirement) in CHECKS.items():
            print(f'| {key} | {owner} | {requirement} | NOT_RUN |', file=out)
        print('\n外部联调未执行。生产准入仍阻断，须另行核对商户限额、值班、容灾和审批。', file=out)
    if not result['repositoryVerified']:
        raise SystemExit('联验证据不完整，详见作业报告')


if __name__ == '__main__':
    main()
