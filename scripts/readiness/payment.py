"""核对同一 CI 运行的关键用例，报告仓库证据，不签发上线许可。"""
import argparse
import json
import os
from pathlib import Path
import xml.etree.ElementTree as ET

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
        'contracts': [(SERVER + 'MapperContractTest', 'xmlStatementsAndTypedMethodsMatchExactly'),
                      (SERVER + 'OpenApiTest', 'everyControllerEndpointHasExactlyOneDocumentedOperation')],
    },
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
    return {'commit': sha, 'run': run, 'jobs': jobs, 'repositoryVerified': all(j['verified'] for j in jobs.values()),
            'externalIntegration': 'NOT_RUN', 'production': 'BLOCKED'}


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('mode', choices=[*CASES, 'report'])
    args = parser.parse_args()
    sha, run = os.environ['GITHUB_SHA'], os.environ['GITHUB_RUN_ID']
    if args.mode != 'report':
        count = inspect(Path.cwd(), args.mode)
        with open(os.environ['GITHUB_OUTPUT'], 'a') as out:
            print(f'passed={count}\nrevision={sha}\nrun={run}', file=out)
        return
    result = report(json.loads(os.environ['PAYMENT_JOBS']), sha, run)
    Path('payment-readiness.json').write_text(json.dumps(result, indent=2) + '\n')
    with open(os.environ['GITHUB_STEP_SUMMARY'], 'a') as out:
        print(f'## P11 交易侧联验\n\n提交 `{sha}`\n\n| 作业 | 已核对 JUnit 用例数 | 覆盖 |\n|---|---|---|', file=out)
        for name, job in result['jobs'].items():
            print(f"| {name} | {job['passed'] or '未通过核对'} | {', '.join(job['groups'])} |", file=out)
        print('\n外部联调未执行。生产准入仍阻断，须另行核对商户限额、值班、容灾和审批。', file=out)
    if not result['repositoryVerified']:
        raise SystemExit('联验证据不完整，详见作业报告')


if __name__ == '__main__':
    main()
