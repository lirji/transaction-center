"""从 Grafana 代理反查演练数据，校验 Tempo 父子关系和 Loki 摘要逐条对应。"""
import base64
import json
import os
import re
import sys
import time
from pathlib import Path
from urllib.error import URLError
from urllib.parse import urlencode
from urllib.request import Request, build_opener, ProxyHandler

if not __debug__:
    raise RuntimeError('演练必须启用 Python 断言')
port = int(sys.argv[1])
url = f'http://127.0.0.1:{port}'
auth = base64.b64encode(('admin:' + os.environ['TRADE_DRILL_PASSWORD']).encode()).decode()
client = build_opener(ProxyHandler({}))


def get(path):
    request = Request(url + path, headers={'Authorization': 'Basic ' + auth, 'Accept': 'application/json'})
    with client.open(request, timeout=4) as response:
        return json.load(response)


def await_data(query, ready):
    deadline = time.monotonic() + 120
    while time.monotonic() < deadline:
        try:
            data = get('/api/datasources/proxy/uid/trade-' + query)
            if ready(data):
                return data
        except (URLError, ConnectionError, TimeoutError):
            pass
        time.sleep(2)
    raise RuntimeError('演练数据未就绪，请检查采集器与数据源 ' + query.split('/')[0])


def spans(data):
    return [span for batch in data['batches'] for scope in batch['scopeSpans'] for span in scope['spans']]


def hex_id(value):
    return base64.b64decode(value, validate=True).hex()


if sys.argv[2:] == ['--ready']:
    # 首次启动先等待实际查询后端，避免首批日志在 Loki 就绪之前丢失。
    await_data('loki/loki/api/v1/labels', lambda data: data.get('status') == 'success')
    await_data('tempo/api/search?limit=1', lambda data: 'traces' in data or 'metrics' in data)
    sys.exit(0)

def verify_recovery():
    directory = Path('transaction-server/target/recovery')
    trace, failed, recovered = (directory / 'correlation.txt').read_text().splitlines()
    assert re.fullmatch('[0-9a-f]{32}', trace)
    assert failed != recovered and all(re.fullmatch('[0-9a-f]{16}', i) for i in (failed, recovered))

    def attempts(data):
        # 同一轮种子会产生多条事件，必须按实际发布尝试定位，不能只匹配操作名。
        rows = spans(data)
        selected = []
        for attempt, result in [(failed, 'error'), (recovered, 'completed')]:
            workers = [s for s in rows if hex_id(s['spanId']) == attempt and s['name'] == 'OUTBOX_PUBLISH']
            sends = [s for s in rows if hex_id(s.get('parentSpanId', '')) == attempt and s['name'] == 'KAFKA_PUBLISH']
            if len(workers) != 1 or len(sends) != 1:
                return []
            for span in workers + sends:
                assert hex_id(span['traceId']) == trace
                code = span.get('status', {}).get('code', 'STATUS_CODE_UNSET')
                assert code == ('STATUS_CODE_ERROR' if result == 'error' else 'STATUS_CODE_UNSET')
                selected.append((span, result))
        assert selected[0][0]['parentSpanId'] == selected[2][0]['parentSpanId']
        return selected

    selected = attempts(await_data('tempo/api/traces/' + trace, attempts))
    expected = {f"traceId={trace} spanId={hex_id(s['spanId'])} operation={s['name']} result={result}"
                for s, result in selected}
    assert len(expected) == 4
    query = urlencode({'query': '{service_name="transaction-center"} |= "' + trace + '"', 'limit': 1000})
    await_data('loki/loki/api/v1/query_range?' + query,
               lambda data: expected <= {v[1] for stream in data['data']['result'] for v in stream['values']})
    report = directory / 'payment.json'
    metrics = json.loads(report.read_text())
    metrics['correlatedPublishSpans'] = len(expected)
    report.write_text(json.dumps(metrics, indent=2))
    print('已核对同一事件失败和恢复的发布任务、Kafka 调用及对应日志')


if sys.argv[2:] == ['--recovery']:
    verify_recovery()
    sys.exit(0)

trace = Path('transaction-server/target/otlp-drill-id').read_text()
assert re.fullmatch('[0-9a-f]{32}', trace)
data = await_data('tempo/api/traces/' + trace, lambda data: len(spans(data)) >= 4)
items = {s['name']: s for s in spans(data)}
assert len(items) == len(spans(data)) == 4
assert all(hex_id(s['traceId']) == trace for s in items.values())
assert not items['HTTP_SERVER'].get('parentSpanId')
for child, parent in [('REFUND_RECOVER', 'HTTP_SERVER'), ('RISK', 'HTTP_SERVER'), ('WECHAT', 'REFUND_RECOVER')]:
    assert items[child]['parentSpanId'] == items[parent]['spanId']
assert items['WECHAT']['status']['code'] == 'STATUS_CODE_ERROR'
query = urlencode({'query': '{service_name="transaction-center"} |= "' + trace + '"'})
logs = await_data('loki/loki/api/v1/query_range?' + query,
                  lambda data: sum(len(r['values']) for r in data['data']['result']) >= 4)
lines = [v[1] for stream in logs['data']['result'] for v in stream['values']]
assert len(lines) == 4
sources = {s['uid']: s['jsonData'] for s in get('/api/datasources')}
link = sources['trade-loki']['derivedFields'][0]
assert link['datasourceUid'] == 'trade-tempo' and link['url'] == '${__value.raw}'
back = sources['trade-tempo']['tracesToLogsV2']
assert back['datasourceUid'] == 'trade-loki' and back['filterByTraceID']
for name, span in items.items():
    result = 'error' if name == 'WECHAT' else 'completed'
    line = f"traceId={trace} spanId={hex_id(span['spanId'])} operation={name} result={result}"
    assert line in lines and re.search(link['matcherRegex'], line)[1] == trace
print('已通过 Grafana 核对四个跨度、四条脱敏日志及双向定位配置')
