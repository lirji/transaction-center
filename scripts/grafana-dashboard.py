"""生成或核对可直接导入的 Grafana 交易中心看板。"""
import argparse
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1] / 'deploy/monitoring/grafana'
TOKENS = json.loads((ROOT / 'tokens.json').read_text())
COLOR = TOKENS['colors']
SOURCE = {'type': 'prometheus', 'uid': 'trade-prometheus'}
COUNT = 'trade:financial_backlog_lower_bound:max'
AGE = 'trade:financial_oldest_age_seconds:max'
STATES = [
    ('payment', 'payment_unknown', '支付结果未知'),
    ('payment', 'refund_held', '退款预占'),
    ('payment', 'refund_submitted', '退款已提交'),
    ('payment', 'callback_pending', '支付回调待处理'),
    ('payment', 'callback_review', '支付回调待复核'),
    ('refund', 'callback_pending', '退款回调待处理'),
    ('refund', 'callback_review', '退款回调待复核'),
    ('reconciliation', 'difference_open', '对账差异待处理'),
    ('reconciliation', 'difference_processing', '对账差异处理中'),
]


def thresholds(*steps):
    return dict(mode='absolute', steps=[dict(value=value, color=COLOR[color]) for value, color in steps])


def mapping(values):
    return [dict(type='value', options={str(n): dict(text=text, color=COLOR[color])
                                      for n, text, color in values})]


def panels():
    result = []
    x = y = 0

    def add(kind, title, description, queries, unit, options, **fields):
        nonlocal x, y
        width, height = TOKENS['grid'][kind]
        history = kind == 'history'
        targets = [dict(refId=chr(65+i), expr=query, legendFormat=label, datasource=SOURCE,
                        instant=not history, range=history) for i, (label, query) in enumerate(queries)]
        defaults = dict(unit=unit, noValue='无数据', **fields)
        result.append(dict(id=len(result)+1, title=title, description=description, datasource=SOURCE,
                           type={'health': 'stat', 'distribution': 'bargauge', 'history': 'timeseries'}[kind],
                           gridPos=dict(x=x, y=y, w=width, h=height), targets=targets, options=options,
                           fieldConfig=dict(defaults=defaults, overrides=[])))
        x += width
        if x == TOKENS['columns']:
            x, y = 0, y + height

    reduce = dict(calcs=['last'], fields='', values=False)
    for domain, name in [('payment', '支付与退款资金'), ('refund', '退款回调'), ('reconciliation', '对账差异')]:
        # 两个指标都必须有完整的同一组状态，只有观测健康度允许缺失映射为 0。
        names = [key for d, key, _ in STATES if d == domain]
        selector = '{domain="' + domain + '",state=~"' + '|'.join(names) + '"}'
        expr = f'(count(({COUNT}{selector} >= 0) and on(domain,state) ({AGE}{selector} >= 0)) == bool {len(names)}) or vector(0)'
        add('health', name + ' · 观测', '至少一个 Worker 提供新鲜样本，且每个预期状态都有有效计数和年龄。',
            [(name, expr)], 'none', dict(reduceOptions=reduce, colorMode='value', graphMode='none', textMode='value'),
            mappings=mapping([(0, '失联或缺项', 'danger'), (1, '数据完整', 'ok')]))

    for metric, title, unit in [(COUNT, '当前积压 · 条数下界', 'none'), (AGE, '最早一笔等待时长 · 秒', 'none')]:
        # -1 仅用于当前值的缺测映射。历史曲线绝不补零。
        queries = [(label, f'max({metric}{{domain="{d}",state="{key}"}} >= 0) or vector(-1)')
                   for d, key, label in STATES]
        values = [(-1, '无数据', 'missing')]
        if metric == COUNT:
            values.append((10001, '≥ 10001', 'danger'))
        add('distribution', title, '横条为本列相对大小。橙色表示待复核或越过等待阈值，尚未计入告警持续时间。退款预占包含审批等待。',
            queries, unit, dict(reduceOptions=reduce, orientation='horizontal', displayMode='basic',
                                namePlacement='left', showUnfilled=True),
            min=0, decimals=0, color=dict(mode='thresholds'), mappings=mapping(values),
            thresholds=thresholds((None, 'normal'), (10001, 'danger')) if metric == COUNT
            else thresholds((None, 'normal'), (301, 'warning')))
        # 按各状态的告警阈值标色，避免把审批等待视为普通回调延迟。
        for i, (_, state, _) in enumerate(STATES):
            if state == 'callback_review':
                steps = [(None, 'normal'), (1, 'warning')]
                if metric == COUNT:
                    steps.append((10001, 'danger'))
            elif metric == AGE and (state == 'refund_held' or state.startswith('difference_')):
                steps = [(None, 'normal'), (86401 if state == 'refund_held' else 3601, 'warning')]
            else:
                continue
            result[-1]['fieldConfig']['overrides'].append(dict(
                matcher=dict(id='byFrameRefID', options=chr(65+i)),
                properties=[dict(id='thresholds', value=thresholds(*steps))]))

    def history(title, description, queries, unit='short'):
        add('history', title, description, queries, unit,
            dict(legend=dict(displayMode='list', placement='bottom', showLegend=True),
                 tooltip=dict(mode='multi', sort='desc')), min=0, color=dict(mode=COLOR['series']),
            custom=dict(spanNulls=False, drawStyle='line', fillOpacity=8, showPoints='never'))

    def series(index):
        d, key, label = STATES[index]
        return label, f'{COUNT}{{domain="{d}",state="{key}"}}'

    history('支付与退款 · 积压趋势', '按状态展示全局计数下界，不跨实例求和。', [series(i) for i in range(3)])
    history('回调复核与对账 · 积压趋势', '缺失处断线，不能推断为已清空。', [series(i) for i in (4, 6, 7, 8)])
    worker = 'job="transaction-center-worker"'
    fresh = f'trade_outbox_queue_observed_at_seconds{{{worker}}}'
    history('Outbox · 发布队列', '仅取在线 Worker 最近 60 秒的样本，显示各状态计数下界。',
            [(name, f'max(trade_outbox_queue_count_lower_bound{{{worker},status="{state}"}} '
              f'and on(job,instance) ({fresh} >= time()-60) and on(job,instance) ({fresh} <= time()) '
              f'and on(job,instance) (up{{{worker}}} == 1))')
             for state, name in [('READY', '待发布'), ('RUNNING', '发布中'), ('REVIEW', '人工复核')]])
    history('资源压力 · 最高占用率', '先按同实例同池求占用率，再取最高值。线程指标需启用 Tomcat MBean。',
            [('数据库连接池', 'max(hikaricp_connections_active{job=~"transaction-center-(api|worker)"} / (hikaricp_connections_max > 0))'),
             ('API 工作线程', 'max(tomcat_threads_busy_threads{job="transaction-center-api"} / (tomcat_threads_config_max_threads > 0))')],
            'percentunit')
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--check', action='store_true')
    args = parser.parse_args()
    if TOKENS['columns'] != 24 or TOKENS['grid'] != {'health': [8, 3], 'distribution': [12, 11], 'history': [12, 9]}:
        raise SystemExit('网格令牌与 DESIGN.md 不符')
    if COLOR != dict(normal='blue', ok='green', warning='orange', danger='red', missing='gray', series='palette-classic'):
        raise SystemExit('颜色令牌与 DESIGN.md 不符')
    dashboard = dict(uid='trade-finance', title='交易中心 · 资金与运行状态', schemaVersion=41,
                     tags=['transaction-center'], timezone='browser', refresh='30s',
                     time={'from': 'now-1h', 'to': 'now'}, panels=panels())
    output = ROOT / 'dashboards/trade-finance.json'
    raw = json.dumps(dashboard, ensure_ascii=False, indent=2) + '\n'
    if args.check:
        if output.read_text() != raw:
            raise SystemExit('看板与生成器不一致，请重新生成')
        print('Grafana 令牌及看板一致')
    else:
        output.parent.mkdir(exist_ok=True)
        output.write_text(raw)


if __name__ == '__main__':
    main()
