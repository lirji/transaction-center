"""P8 离线合同核对。只生成脱敏差异请求和封账阻断项，不连接渠道或更新账本。"""
import argparse
from collections import Counter, defaultdict
from datetime import date, datetime
import hashlib
import json
import os
from pathlib import Path
import re
import tempfile
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

MAX = 9007199254740991
HEX = r'[0-9a-f]{64}'
BOUND = ('tenantId', 'channelId', 'channelCode', 'bindingHash')


def require(condition, reason):
    if not condition:
        raise ValueError(reason)


def digest(value):
    if not isinstance(value, bytes):
        value = json.dumps(value, sort_keys=True, ensure_ascii=False, separators=(',', ':'), allow_nan=False).encode()
    return hashlib.sha256(value).hexdigest()


def text(value, limit=128):
    require(isinstance(value, str) and value.strip() == value and 0 < len(value) <= limit, '标识不完整')
    return value


def amount(value, low=-MAX):
    require(type(value) is int and low <= value <= MAX, '金额或计数必须是安全范围内的整数')
    return value


def number(value):
    require(re.fullmatch(r'0|[1-9][0-9]{0,18}', text(value)) and int(value) < 2**63, '编号或游标无效')
    return int(value)


def instant(value):
    stamp = datetime.fromisoformat(text(value).replace('Z', '+00:00'))
    require(stamp.tzinfo is not None, '发生时间缺少时区')
    return stamp


def unique(pairs):
    data = {}
    for key, value in pairs:
        require(key not in data, '重复 JSON 字段')
        data[key] = value
    return data


def load(raw):
    return json.loads(raw.decode('utf-8'), object_pairs_hook=unique)


def rows(items):
    require(isinstance(items, list) and len(items) <= 100000, '集合格式或容量不合法')
    return items


def identity(row):
    direction = row['direction']
    require(direction in ('RECEIPT', 'REFUND'), '未知资金方向')
    original = text(row['providerTransactionNo'], 255)
    amount(row['amount'], 1)
    require(re.fullmatch('[A-Z]{3}', row['currency']), '币种非法')
    if direction == 'REFUND':
        return direction, text(row['providerRefundNo'], 255)
    require(row.get('providerRefundNo') is None, '收款误带退款号')
    return direction, original


def scan(scope, pages):
    """固定每轮上界，按候选游标续扫，不能用空事实页判断结束。"""
    facts, ids = {}, set()
    cursor, upper, more = 0, None, True
    for page in rows(pages):
        require(more and page['coverage'] == 'BOUNDED_SCAN' and
                all(page[k] == scope[k] for k in BOUND), '事实范围或分页终点冲突')
        if upper is None:
            upper = number(page['upper'])
        count = amount(page['scannedCount'], 0)
        end, more = number(page['nextCursor']), page['hasMore']
        require(upper == number(page['upper']) and number(page['after']) == cursor and
                type(more) is bool and len(rows(page['facts'])) <= count <= 100 and
                cursor + count <= end <= upper and (count > 0 or end == cursor) and
                (count > 0 and end < upper if more else end == upper), '分页跳跃、上界变化或扫描不完整')
        last = cursor
        for fact in page['facts']:
            key = text(fact['ledgerNo'], 64)
            lid = number(fact['ledgerId'])
            require(last < lid <= end and lid not in ids and key not in facts, '流水重复或越界')
            identity(fact)
            require(number(fact['orderId']) > 0 and fact['disposition'] in
                    ('NORMAL', 'EXCESS', 'AFTER_TERMINAL', 'AFTER_CLOSE', 'AMOUNT_MISMATCH'), '订单归属或收款分类无效')
            text(fact['receiptNo'], 64)
            if fact['direction'] == 'REFUND':
                text(fact['refundNo'], 64)
            instant(fact['providerOccurredAt'])
            instant(fact['confirmedAt'])
            facts[key], last = fact, lid
            ids.add(lid)
        cursor = end
    require(not more, '未完成整轮扫描')
    return facts


def settlement(scope, net, proof, blockers):
    """渠道行净额可拆分到多个批次，ERP 脱敏核销结果可合并多个批次。"""
    if proof is None:
        blockers.add('MISSING_SETTLEMENT')
        return
    require(proof['scope'] == scope, '结算范围冲突')
    as_of = date.fromisoformat(proof['asOf'])
    require(as_of >= date.fromisoformat(scope['statementDate']), '结算时间早于账期')
    allocated, due, expected = Counter(), {}, {}
    for batch in rows(proof['batches']):
        key = text(batch['batchId'])
        require(key not in due and batch['currency'] == scope['currency'], '重复批次或跨币种结算')
        due[key] = date.fromisoformat(batch['dueDate'])
        expected[key] = amount(batch['net'])
        total, seen = 0, set()
        for part in rows(batch['allocations']):
            line, value = text(part['lineId']), amount(part['amount'])
            require(line in net and line not in seen and value * net[line] >= 0, '分配对象重复、未知或方向不符')
            seen.add(line)
            total += value
            allocated[line] += value
        require(seen, '结算批次缺少分配')
        if total != expected[key]:
            blockers.add('BATCH_NET')
    if dict(allocated) != net:
        blockers.add('LINE_ALLOCATION')
    matched, vouchers = Counter(), set()
    for match in rows(proof['matches']):
        ref = text(match['matchRef'])
        require(ref not in vouchers and match['currency'] == scope['currency'], '重复核销或币种不符')
        vouchers.add(ref)
        require(date.fromisoformat(match['bookedOn']) <= as_of, '银行核销日期超出观察日')
        value = amount(match['amount'])
        total, seen = 0, set()
        for part in rows(match['allocations']):
            key, part_value = text(part['batchId']), amount(part['amount'])
            require(key in due and key not in seen and part_value * value > 0 and
                    part_value * expected[key] > 0, '核销分配重复、无对应批次或方向不符')
            seen.add(key)
            matched[key] += part_value
            total += part_value
        require(seen and total == value, '银行匹配结果分配不守恒')
    for key, target in expected.items():
        if target != matched[key]:
            pending = as_of < due[key] and abs(matched[key]) < abs(target)
            blockers.add('NOT_DUE' if pending else 'BANK_DIFFERENCE')


def reconcile(control, raw, rounds, proof=None):
    scope = control['scope']
    require(set(scope) == {*BOUND, 'environment', 'currency', 'zone', 'statementDate', 'revision'}, '账单范围字段不完整')
    require(number(scope['tenantId']) and number(scope['channelId']) and
            re.fullmatch(HEX, scope['bindingHash']) and re.fullmatch('[A-Z]{3}', scope['currency']), '账单绑定非法')
    text(scope['environment'])
    text(scope['channelCode'])
    amount(scope['revision'], 0)
    day, zone = date.fromisoformat(scope['statementDate']), ZoneInfo(scope['zone'])
    require(day.isoformat() == scope['statementDate'], '账日格式不规范')
    sha = digest(raw)
    require(sha == control['sha256'], '账单摘要不一致')
    statement = load(raw)
    require(statement['scope'] == scope and control['complete'] is True, '未取得完整账单或范围不一致')
    lines = rows(statement['lines'])
    require(len(lines) == amount(control['count'], 0), '账单行数不符')
    require(len(rows(rounds)) == 2, '须从零扫描两轮')
    first, facts = [scan(scope, pages) for pages in rounds]
    blockers, reports = set(), []
    if first != facts:
        blockers.add('UNSTABLE_SCAN')
    local, external, net = defaultdict(list), defaultdict(list), {}
    totals = dict(receipts=0, refunds=0, charged=0, returned=0)
    for fact in facts.values():
        local[identity(fact)].append(fact)
    for line in lines:
        key = identity(line)
        instant(line['occurredAt'])
        line_id = text(line['lineId'])
        require(line_id not in net and line['currency'] == scope['currency'], '账单行号重复或币种越界')
        incoming = key[0] == 'RECEIPT'
        gross = line['amount']
        fee = amount(line['fee'])
        totals['receipts' if incoming else 'refunds'] += gross
        totals['charged' if fee >= 0 else 'returned'] += abs(fee)
        net[line_id] = (gross if incoming else -gross) - fee
        external[key].append(line)
    require(set(control['totals']) == set(totals) and all(
        amount(control['totals'][k], 0) == v for k, v in totals.items()), '账单控制金额不符')
    fees = control['expectedFees']
    require(set(fees) == set(net), '手续费依据不完整')
    for value in fees.values():
        amount(value)
    fee_digest = digest(fees)
    for key in sorted(set(local) | set(external)):
        group, bill = local[key], external[key]
        in_day = [f for f in group if instant(f['providerOccurredAt']).astimezone(zone).date() == day]
        if not bill and not in_day:
            continue
        issues = set()
        fact = group[0] if len(group) == 1 else None
        if len(group) > 1 or len(bill) > 1:
            issues.add('DUPLICATE')
        elif not bill:
            issues.add('SHORT')
        elif not fact:
            issues.add('EXCESS')
        else:
            line = bill[0]
            if not in_day or instant(line['occurredAt']).astimezone(zone).date() != day:
                issues.add('CROSS_DAY')
            if line['providerTransactionNo'] != fact['providerTransactionNo']:
                issues.add('ORIGINAL_RECEIPT')
            if fact['currency'] != line['currency']:
                issues.add('CURRENCY')
            if fact['amount'] != line['amount']:
                issues.add('AMOUNT')
            if line['fee'] != fees[line['lineId']]:
                issues.add('FEE')
        if fact and fact['disposition'] != 'NORMAL':
            blockers.add('ABNORMAL_RECEIPT')
        blockers.update(issues)
        # 同一行同一类别只生成一个报告，保留所有细分原因供核对。
        line_key = digest([scope['environment'], scope['bindingHash'], key])
        kinds = {i if i in ('AMOUNT','FEE','SHORT','EXCESS') else 'STATUS' for i in issues}
        for kind in sorted(kinds):
            evidence = digest([scope, sha, key, group, sorted(issues), fee_digest])
            report = dict(channelId=scope['channelId'], statementDate=scope['statementDate'],
                          externalLineKey=line_key, revision=scope['revision'], differenceType=kind,
                          evidenceHash=evidence, evidenceRef='recon:sha256:'+evidence)
            if fact:
                report.update(referenceType=key[0], businessRef=fact['receiptNo' if key[0]=='RECEIPT' else 'refundNo'])
            prior = control.get('priorCases', {}).get(line_key+':'+kind)
            if prior is not None:
                report['priorCaseNo'] = text(prior, 36)
            report['eventId'] = digest([scope, report])
            reports.append(report)
    settlement(scope, net, proof, blockers)
    if 'UNSTABLE_SCAN' in blockers:
        # 迟到提交可能让本轮单边差异消失，暂不生成会被永久去重的请求。
        reports.clear()
    return dict(scope=scope, sha256=sha, totals=totals, expectedNet=sum(net.values()),
                scanDigest=digest(facts), reports=reports, blockers=sorted(blockers),
                status='BLOCKED' if blockers else 'FINANCE_REVIEW_REQUIRED')


def put_once(path, raw):
    """完整写入后用硬链接原子占位，并发重导不得覆盖原凭证。"""
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as tmp:
        name = Path(tmp.name)
        try:
            tmp.write(raw)
            tmp.flush()
            os.fsync(tmp.fileno())
            try:
                os.link(name, path)
            except FileExistsError:
                require(path.read_bytes() == raw, '同一修订已有不同凭证')
        finally:
            name.unlink(missing_ok=True)


def archive(root, result):
    root.mkdir(mode=0o700, parents=True, exist_ok=True)
    # 首次声明的账单摘要永久绑定该账期、渠道和修订。复扫、到账变化另存核对结果。
    scope = digest({k: v for k, v in result['scope'].items() if k != 'zone'})
    put_once(root / (scope+'.sha256'), result['sha256'].encode())
    target = root / (digest(result)+'.json')
    put_once(target, json.dumps(result, sort_keys=True, indent=2, ensure_ascii=False).encode())
    return target


def read_file(path):
    with path.open('rb') as stream:
        data = stream.read(32*1024*1024+1)
    require(0 < len(data) <= 32*1024*1024, '文件为空或超过 32 MiB')
    return data


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for arg in ('control', 'statement', 'scans', 'archive'):
        parser.add_argument(arg, type=Path)
    parser.add_argument('--settlement', type=Path)
    args = parser.parse_args()
    try:
        result = reconcile(load(read_file(args.control)), read_file(args.statement),
                           load(read_file(args.scans)), load(read_file(args.settlement)) if args.settlement else None)
        target = archive(args.archive, result)
    except (OSError, ValueError, TypeError, KeyError, OverflowError, RecursionError, ZoneInfoNotFoundError):
        parser.error('输入不完整、范围或金额不符、修订冲突或归档失败。未形成封账依据。')
    print(result['status'], target.name)
    return 1 if result['blockers'] else 0


if __name__ == '__main__':
    raise SystemExit(main())
