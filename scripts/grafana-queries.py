"""为 promtool 生成看板查询用例，独立核对九种状态与失联语义。"""
import json
from pathlib import Path

board = json.loads(Path('grafana/dashboards/trade-finance.json').read_text())
panels = board['panels']
queries = [target['expr'] for panel in panels for target in panel['targets']]
domains = {
    'payment': 'payment_unknown refund_held refund_submitted callback_pending callback_review',
    'refund': 'callback_pending callback_review',
    'reconciliation': 'difference_open difference_processing',
}
series = []
for d, states in domains.items():
    for state in states.split():
        for metric in ('backlog_lower_bound', 'oldest_age_seconds'):
            name = f'trade:financial_{metric}:max{{domain="{d}",state="{state}"}}'
            n = 10001 if metric == 'backlog_lower_bound' else 300
            # 退款域丢失，支付域单独丢失一项年龄指标，对账观测始终完整。
            absent = d == 'refund' or state == 'payment_unknown' and metric == 'oldest_age_seconds'
            series.append(dict(series=name, values=f'0 {n} {"stale" if absent else 0}'))

tests = []


def expect(index, value, minute):
    samples = [] if value is None else [dict(labels='{}', value=value)]
    tests.append(dict(expr=queries[index], eval_time=f'{minute}m', exp_samples=samples))


# 空库中所有趋势必须无样本，当前值明确区分无数据和真实零。
empty = [dict(expr=q, eval_time='0m', exp_samples=[]) for q in queries[21:]]
for i in range(21):
    expect(i, 1 if i < 3 else 0, 0)
    expect(i, 1 if i < 3 else 10001 if i < 12 else 300, 1)
    expect(i, [0, 0, 1][i] if i < 3 else -1 if i in (8, 9, 12, 17, 18) else 0, 2)
print(json.dumps(dict(evaluation_interval='1m', tests=[
    dict(name='trade-dashboard-current', interval='1m', input_series=series, promql_expr_test=tests),
    dict(name='trade-dashboard-no-history', interval='1m', promql_expr_test=empty)])))
