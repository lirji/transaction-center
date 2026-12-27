"""用真实 Alertmanager 接收合成告警，验证通知、分组、抑制和恢复。"""
import json
import re
import time
from collections import Counter
from datetime import datetime, timedelta, timezone
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
from urllib.request import Request, urlopen

API = 'http://127.0.0.1:9093'
ONCALL = 'trade-oncall'
OPS = 'trade-operations'
notifications = []


class WebhookServer(HTTPServer):
    # 多组告警同时触发时，避免演练端监听队列成为瓶颈。
    request_queue_size = 128


class Receiver(BaseHTTPRequestHandler):
    failed_once = False

    def do_POST(self):
        data = json.loads(self.rfile.read(int(self.headers['Content-Length'])))
        if data['commonLabels']['alertname'] == 'TradeUnknownSeverity' and not Receiver.failed_once:
            Receiver.failed_once = True
            self.send_response(503)
            self.end_headers()
            return
        notifications.append((self.path, data))
        self.send_response(200)
        self.end_headers()

    def log_message(self, *args):
        pass


def alert(name, severity, **labels):
    return dict({'environment': 'test', 'cluster': 'east', 'alertname': name,
                 'severity': severity}, **labels)


def post(alerts, resolved=False):
    end = datetime.now(timezone.utc) + timedelta(seconds=-1 if resolved else 180)
    body = [{'labels': labels, 'startsAt': start, 'endsAt': end.isoformat()} for labels in alerts]
    req = Request(API + '/api/v2/alerts', json.dumps(body).encode(), {'Content-Type': 'application/json'})
    with urlopen(req, timeout=4) as response:
        assert response.status == 200


def collect(seconds):
    deadline = time.monotonic() + seconds
    while time.monotonic() < deadline:
        receiver.handle_request()


def check(expected):
    # 逐组核对完整标签、实际 URL 和每条告警状态。重复投递或多余通知都会失败。
    def key(channel, status, group):
        return channel, status, tuple(sorted(tuple(sorted(labels.items())) for labels in group))

    seen = Counter()
    for path, message in notifications:
        assert path == '/' + message['receiver']
        assert all(a['status'] == message['status'] for a in message['alerts'])
        seen[key(message['receiver'], message['status'], [a['labels'] for a in message['alerts']])] += 1
    wanted = Counter(key(*item) for item in expected)
    assert seen == wanted, (seen - wanted, wanted - seen)
    notifications.clear()


with WebhookServer(('127.0.0.1', 18081), Receiver) as receiver:
    receiver.timeout = 0.2
    for _ in range(50):
        try:
            with urlopen(API + '/-/ready', timeout=1):
                break
        except OSError:
            time.sleep(0.2)
    else:
        raise RuntimeError('Alertmanager 未就绪')
    start = (datetime.now(timezone.utc) - timedelta(seconds=30)).isoformat()
    # 对照仓库规则的实际等级，新增告警时必须给出预期接收端。
    critical = {'TradeFinancialDomainBlind', 'TradeFinancialBacklogSaturated', 'TradeAutomaticAdmissionBlocked'}
    warnings = {'TradeOutboxReviewRequired', 'TradeOutboxPublicationDelayed', 'TradeOutboxObservationStale',
                'TradeOutboxObservationMissing', 'TradeFinancialWorkerDegraded', 'TradeFinancialCallbackReview',
                'TradeFinancialBacklogDelayed', 'TradeConnectionPoolPressure', 'TradeHttpThreadPressure',
                'TradeOrderCapacityRejected', 'TradeAdmissionCapacityLow'}
    rules = {}
    for file in Path('/rules').glob('*-alerts.yml'):
        for block in re.split(r'(?m)^\s*- alert: ', file.read_text())[1:]:
            rules[block.splitlines()[0]] = re.search(r'severity: (\w+)', block)[1]
    assert rules == {**dict.fromkeys(critical, 'critical'), **dict.fromkeys(warnings, 'warning')}
    groups = [(ONCALL if name in critical else OPS, [alert(name, severity)])
              for name, severity in rules.items()]
    groups.append((ONCALL, [alert('TradeUnknownSeverity', 'unknown')]))
    # 同组两实例合并为一条，重复发送完全相同的告警不追加通知。
    peers = [alert('TradeHttpThreadPressure', 'warning', job='transaction-center-api', instance=i)
             for i in ('a', 'b')]
    groups.append((OPS, peers))
    saturated = alert('TradeFinancialBacklogSaturated', 'critical', domain='payment', state='callback_review')
    review = dict(saturated, alertname='TradeFinancialCallbackReview', severity='warning')
    groups.append((ONCALL, [saturated]))
    for change in [dict(environment='stage'), dict(cluster='west'), dict(domain='refund'),
                   dict(state='refund_held', alertname='TradeFinancialBacklogDelayed')]:
        groups.append((OPS, [dict(review, **change)]))
    # 仅缺少集群标识时，两条告警也必须送达，避免缺失标签被视为相等。
    for channel, item in [(ONCALL, saturated), (OPS, review)]:
        incomplete = dict(item)
        del incomplete['cluster']
        groups.append((channel, [incomplete]))
    active = [item for _, group in groups for item in group] + [review]
    post(active)
    collect(7)
    # 必须在第二次上报前收到重试，避免把重新上报误判为接收端重试成功。
    assert Receiver.failed_once
    check([(channel, 'firing', group) for channel, group in groups])
    post(active)
    collect(4)
    check([])
    # 高等级消退后低等级仍存在，必须重新通知；不能提前报告业务恢复。
    post([saturated], resolved=True)
    collect(5)
    check([(ONCALL, 'resolved', [saturated]), (OPS, 'firing', [review])])
    post([item for item in active if item != saturated], resolved=True)
    collect(5)
    check([(channel, 'resolved', group) for channel, group in groups if group != [saturated]]
          + [(OPS, 'resolved', [review])])
    print(f'通过 {len(rules)} 条告警的分流、合并、去重、503 重试、抑制解除和恢复通知演练')
