"""外部联调材料仅在受控环境离线核对。结果不改变仓库报告或生产授权。"""
import argparse
import json
import re
from datetime import datetime, timezone
from pathlib import Path

from checklist import CHECKS, MEASURES, SCOPE, template
from payment import CASES, recovery_metrics


def verified_jobs(jobs):
    if not isinstance(jobs, dict) or jobs.keys() != CASES.keys():
        return False
    for key, groups in CASES.items():
        job = jobs[key]
        if (not isinstance(job, dict) or job.get('result') != 'success' or job.get('verified') is not True
                or job.get('groups') != list(groups) or not number(job.get('passed'), sum(map(len, groups.values())))):
            return False
    try:
        recovery_metrics(jobs['recovery-drill'].get('metrics'))
    except (ValueError, TypeError, KeyError, AttributeError):
        return False
    return True


def unique(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError('JSON 存在重复字段')
        result[key] = value
    return result


def read(path):
    with path.open(encoding='utf-8') as source:
        return json.load(source, object_pairs_hook=unique)


def reference(value):
    return isinstance(value, str) and re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9_.-]{0,127}', value)


def number(value, minimum=0):
    return type(value) is int and value >= minimum


def instant(value):
    if not isinstance(value, str) or not re.fullmatch(r'\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ', value):
        raise ValueError('时间必须为 UTC 秒精度')
    return datetime.strptime(value, '%Y-%m-%dT%H:%M:%SZ').replace(tzinfo=timezone.utc)


def valid_scope(scope, now):
    if not isinstance(scope, dict) or scope.keys() != SCOPE.keys():
        return False
    for key in ('tenantRef', 'merchantRef', 'channel', 'product', 'environmentRef', 'approvalRef'):
        if not reference(scope[key]):
            return False
    for key in ('artifactDigest', 'rollbackDigest'):
        if not isinstance(scope[key], str) or not re.fullmatch('sha256:[0-9a-f]{64}', scope[key]):
            return False
    return (isinstance(scope['currency'], str) and re.fullmatch('[A-Z]{3}', scope['currency'])
            and all(number(scope[k], 1) for k in ('singleLimitMinor', 'dailyLimitMinor', 'peakRps', 'rtoSeconds'))
            and scope['singleLimitMinor'] <= scope['dailyLimitMinor'] and number(scope['rpoSeconds'])
            and instant(scope['windowStart']) < instant(scope['windowEnd'])
            and now < instant(scope['windowEnd']))


def evaluate(report, scope, packet, commit, run, now):
    """调用方从可信 CI 和审批记录独立取得基线，不以联调材料声明的范围替代。"""
    errors = []
    if (not re.fullmatch('[0-9a-f]{40}', commit) or not re.fullmatch('[1-9][0-9]*', run)
            or report.get('commit') != commit or report.get('run') != run
            or report.get('repositoryVerified') is not True or report.get('production') != 'BLOCKED'
            or report.get('externalIntegration') != 'NOT_RUN'
            or not verified_jobs(report.get('jobs'))
            or report.get('requiredExternalChecks') != list(CHECKS)):
        errors.append('REPOSITORY')
    form = template(commit, run)
    if packet.keys() != form.keys() or packet.get('commit') != commit or packet.get('run') != run:
        errors.append('REVISION')
    if not valid_scope(scope, now) or not valid_scope(packet.get('scope'), now) or packet['scope'] != scope:
        errors.append('SCOPE')
    else:
        m = packet.get('measures')
        if (not isinstance(m, dict) or m.keys() != MEASURES.keys() or not all(number(v) for v in m.values())
                or m['unexplainedDifferences'] or m['missingCommittedLedgerRows']
                or m['peakRps'] < scope['peakRps'] or m['burstRps'] < 2 * scope['peakRps']
                or m['rtoSeconds'] > scope['rtoSeconds'] or m['rpoSeconds'] > scope['rpoSeconds']):
            errors.append('MEASURES')
    checks = packet.get('checks')
    if not isinstance(checks, dict) or checks.keys() - CHECKS.keys():
        errors.append('CHECKLIST')
    else:
        for key, expected in form['checks'].items():
            item = checks.get(key)
            if (not isinstance(item, dict) or item.keys() != expected.keys() or item['status'] != 'PASSED'
                    or not reference(item['ownerRef']) or not reference(item['evidenceRef'])
                    or instant(item['reviewedAt']) > now):
                errors.append(key)
    return errors


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ('report', 'scope', 'evidence'):
        parser.add_argument('--' + name, type=Path, required=True)
    parser.add_argument('--commit', required=True)
    parser.add_argument('--run', required=True)
    args = parser.parse_args()
    try:
        report, scope, packet = map(read, (args.report, args.scope, args.evidence))
        if not all(isinstance(obj, dict) for obj in (report, scope, packet)):
            raise ValueError('输入必须是对象')
        errors = evaluate(report, scope, packet, args.commit, args.run, datetime.now(timezone.utc))
    except (OSError, ValueError, RecursionError):
        # 材料可能包含敏感值，错误输出不回显内容或路径。
        errors = ['INPUT']
    print(json.dumps(dict(materials='INCOMPLETE' if errors else 'READY_FOR_REVIEW',
                          blockers=errors, production='BLOCKED')))
    return int(bool(errors))


if __name__ == '__main__':
    raise SystemExit(main())
