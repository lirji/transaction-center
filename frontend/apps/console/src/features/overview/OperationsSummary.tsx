import { WeeklyOrders } from './WeeklyOrders'
import { displayYuan } from './dailyFields'
import { SourceWorkspaces } from './SourceWorkspaces'
import { OperationsAnalysis } from './OperationsAnalysis'
import { NumberedPagePager } from '../../components/NumberedPager'
import { useLocalListPage, useNumberedList, pageProjection } from '../../shared/ui/useNumberedList'
import { usePageSize } from '../../shared/ui/usePageSize'
import { useEffect, useRef, useState } from 'react'
import { GitCompareArrows, RefreshCw, ArrowUpRight, ArrowRight, BarChart3, CalendarDays, ChevronDown, ShoppingBag, Wallet, Receipt, CreditCard } from 'lucide-react'
import { useQuery } from '@tanstack/react-query'
import { Link, useSearchParams } from 'react-router-dom'
import { Button, Field, Panel, StateBanner, DataTable } from '../../components/ui'
import { api, type OperationsRange } from '../../shared/api/client'
import { beijingRange, businessRangeOptions, formatBeijingInput } from '../../shared/api/businessTime'
import { type OperationsScope, operationsFinancialFactSchema } from '../../shared/api/schemas'
import { parseCurrencyCode, parseTimeWindow } from '../../shared/api/validate'
import { FilterBar, TimeRangeFields } from '../../shared/ui/FilterBar'
import { PageQueryGate, QueryGate } from '../../shared/ui/QueryGate'
import { formatBeijingTime, formatInteger } from '../../shared/ui/display'
import { previewPath, type DesignVariant } from '../design-preview/previewRoutes'

const financeLabels = {
  NORMAL_RECEIPT: '正常确认收款',
  ABNORMAL_RECEIPT: '异常确认来款',
  NORMAL_REFUND: '正常实收的已确认退款',
  ABNORMAL_REFUND: '异常实收的已确认退款',
  NET: '期间净收款',
} satisfies Record<OperationsScope, string>
const integerFormat = new Intl.NumberFormat('zh-CN')

function displayAmount(amount: string | number | bigint) {
  return integerFormat.format(BigInt(amount))
}

function YesterdayDelta({ current, previous }: { current: string | number; previous?: string | number }) {
  if (previous === undefined) return null
  const delta = BigInt(current) - BigInt(previous)
  const format = (value: bigint) => typeof current === 'string'
    ? displayYuan(value.toString()) + ' 元' : displayAmount(value) + ' 单'
  return <small className="yesterday-delta">
    昨日同期 {format(BigInt(previous))}
    <b>{delta === 0n ? '持平' : (delta > 0n ? '增加 ' : '减少 ') + format(delta > 0n ? delta : -delta)}</b>
  </small>
}

export function TodaySummary({ enabled }: { enabled: boolean }) {
  const [trend, setTrend] = useState(false)
  const today = beijingRange('today')
  const range = { ...parseTimeWindow(today.from, today.to)!, currency: 'CNY' }
  const query = useQuery({
    queryKey: ['operations-summary', range],
    queryFn: ({ signal }) => api.operationsSummary(range, signal),
    enabled,
    retry: false,
  })
  const [compare, setCompare] = useState(false)
  // 今日汇总按全天查询，昨日只取截至服务端读取时刻的等长区间。
  const observed = Date.parse(query.data?.observedAt ?? '')
  const start = Date.parse(range.createdFrom)
  const comparable = observed > start && observed < Date.parse(range.createdTo)
  const yesterday = comparable ? {
    currency: range.currency,
    createdFrom: new Date(start - 86400000).toISOString(),
    createdTo: new Date(observed - 86400000).toISOString(),
  } : undefined
  const prior = useQuery({
    queryKey: ['operations-summary', yesterday],
    queryFn: ({ signal }) => api.operationsSummary(yesterday!, signal),
    enabled: enabled && compare && query.isSuccess && comparable,
    retry: false,
  })
  const baseline = compare && prior.isSuccess ? prior.data : undefined
  const wide = [query.data, baseline].some(row => row && [
    displayYuan(row.orderPayable), displayYuan(row.netReceipt), formatInteger(row.orderCount), formatInteger(row.paidOrderCount),
  ].some(value => value.length > 12))
  const analysis = '/analytics?' + new URLSearchParams({ ...range, view: 'explore' })
  const orders = '/orders?' + new URLSearchParams({ ...range, sort: 'CREATED_DESC' })
  return <Panel className="today-summary">
    <div className="panel-head">
      <div className="today-caption"><h2>今日经营</h2><small>北京时间 · CNY</small></div>
      <div className="queue-actions">
        <Button tone="ghost" aria-label="刷新今日经营" disabled={!enabled} loading={query.isFetching} onClick={() => void query.refetch()}>
          {!query.isFetching && <RefreshCw size={15} aria-hidden="true" />}
        </Button>
        <Button tone="ghost" aria-pressed={compare} disabled={!query.isSuccess} onClick={() => setCompare(!compare)}>
          <GitCompareArrows size={16} aria-hidden="true" />昨日同期
        </Button>
        <Button tone="ghost" aria-expanded={trend} onClick={() => setTrend(!trend)}>
          <BarChart3 size={16} aria-hidden="true" />{trend ? '收起趋势' : '近 7 天趋势'}
        </Button>
        <Link className="button ghost" to={analysis}>经营分析<ArrowRight size={15} aria-hidden="true" /></Link>
      </div>
    </div>
    {enabled ? <QueryGate query={query} emptyTitle="暂无今日汇总" emptyDetail="请在经营分析中核对统计期间。">
      {(result) => <>
        {compare && <div className="comparison-context" role="status">
          {!yesterday ? '读取时间不在今日有效区间，请刷新今日经营。'
            : prior.isError ? <>昨日同期读取失败<Button tone="ghost" loading={prior.isFetching} onClick={() => void prior.refetch()}>重试同期</Button></>
            : baseline ? <>对比昨日 00:00 至 {formatBeijingInput(observed).slice(11, 19)}（北京时间）
              <Link to={'/analytics?' + new URLSearchParams({ ...yesterday, view: 'explore' })}>查看昨日同期明细</Link></>
            : '正在读取昨日同期…'}
        </div>}
        <div className={wide ? 'today-metrics wide-values' : 'today-metrics'}>
          <Link to={orders}><span><ShoppingBag />新建订单<ArrowUpRight /></span>
            <strong>{formatInteger(result.orderCount)} <small>单</small></strong>
            <YesterdayDelta current={result.orderCount} previous={baseline?.orderCount} /></Link>
          <Link to={orders}><span><Receipt />创建应付额<ArrowUpRight /></span>
            <strong>{displayYuan(result.orderPayable)} <small>元</small></strong>
            <YesterdayDelta current={result.orderPayable} previous={baseline?.orderPayable} /></Link>
          <Link to={analysis}><span><CreditCard />确认付费订单<ArrowUpRight /></span>
            <strong>{formatInteger(result.paidOrderCount)} <small>单</small></strong>
            <YesterdayDelta current={result.paidOrderCount} previous={baseline?.paidOrderCount} /></Link>
          <Link to={analysis}><span><Wallet />净收款<ArrowUpRight /></span>
            <strong>{displayYuan(result.netReceipt)} <small>元</small></strong>
            <YesterdayDelta current={result.netReceipt} previous={baseline?.netReceipt} /></Link>
        </div>
        <small className="read-time">读取于 {formatBeijingTime(result.observedAt)}（北京时间）</small>
      </>}
    </QueryGate> : <p className="panel-note" role="status">正在读取今日经营数据…</p>}
    {trend && <WeeklyOrders />}
  </Panel>
}

type Summary = Awaited<ReturnType<typeof api.operationsSummary>>

const fundingKinds = ['NORMAL_RECEIPT', 'ABNORMAL_RECEIPT', 'NORMAL_REFUND', 'ABNORMAL_REFUND'] as const
const fundingFields = {
  NORMAL_RECEIPT: 'normalReceipt', ABNORMAL_RECEIPT: 'abnormalReceipt',
  NORMAL_REFUND: 'normalRefund', ABNORMAL_REFUND: 'abnormalRefund',
} as const
const fundingColors = {
  NORMAL_RECEIPT: 'receipt', ABNORMAL_RECEIPT: 'abnormal',
  NORMAL_REFUND: 'refund', ABNORMAL_REFUND: 'abnormal',
} as const

function precedingRange(range: OperationsRange): OperationsRange {
  const from = Date.parse(range.createdFrom)
  const duration = Date.parse(range.createdTo) - from
  return { currency: range.currency, createdFrom: new Date(from - duration).toISOString(), createdTo: range.createdFrom }
}

function comparisonText(current: string | number, previous: string | number, displayCny?: boolean) {
  const base = BigInt(previous)
  const delta = BigInt(current) - base
  if (!delta) return '较上期持平'
  const sign = delta > 0n ? '+' : '−'
  const magnitude = delta > 0n ? delta : -delta
  if (base === 0n) return `上期为 0，本期变化 ${sign}${displayCny ? `${displayYuan(magnitude.toString())} 元` : displayAmount(magnitude)}`
  const tenths = magnitude * 1000n / (base > 0n ? base : -base)
  if (tenths === 0n) return `较上期 ${sign}<0.1%`
  return `较上期 ${sign}${displayAmount(tenths / 10n)}.${tenths % 10n}%`
}

function FundingBars({ result, select, active }: {
  result: Summary
  select: (scope: OperationsScope) => void
  active?: OperationsScope
}) {
  const amounts = fundingKinds.map((kind) => BigInt(result[fundingFields[kind]]))
  const peak = amounts.reduce((max, amount) => amount > max ? amount : max, 0n)
  return (
    <div className="funding-breakdown">
      <div className="funding-heading"><h3>确认收付款项</h3><span>{result.currency} · 最小单位</span></div>
      <ul className="funding-bars">
        {fundingKinds.map((kind, index) => (
          <li key={kind}>
            <button type="button" className="funding-bar-button" aria-expanded={active === kind}
              aria-label={`查看${financeLabels[kind]}明细`} onClick={() => select(kind)}>
              <span>{financeLabels[kind]}</span>
              <span className="funding-bar-track" aria-hidden="true"><i className={`funding-bar ${fundingColors[kind]}`}
                style={{ width: peak ? `${Number(amounts[index] * 10000n / peak) / 100}%` : '0%' }} /></span>
              <strong>{displayAmount(amounts[index].toString())}</strong><ArrowRight size={15} aria-hidden="true" />
            </button>
          </li>
        ))}
      </ul>
    </div>
  )
}

function MetricValue({ name, value, unit, baseline, displayCny }: {
  name: string; value: string | number; unit: string; baseline?: string | number; displayCny?: boolean
}) {
  const comparison = baseline === undefined ? undefined : comparisonText(value, baseline, displayCny)
  return <>
    <span className="metric-label">{name}<ArrowUpRight size={15} aria-hidden="true" /></span>
    <strong className="metric-value">{displayCny ? displayYuan(value) : displayAmount(value)} <small>{displayCny ? '元' : unit}</small></strong>
    {comparison && <span className="metric-comparison">{comparison}</span>}
  </>
}

function initialPeriod(params: URLSearchParams) {
  const fallback = { ...beijingRange('last7'), currency: 'CNY' }
  if (!params.has('createdFrom') || !params.has('createdTo')) return fallback
  const from = Date.parse(params.get('createdFrom') ?? '')
  const to = Date.parse(params.get('createdTo') ?? '')
  if (!Number.isFinite(from) || !Number.isFinite(to)) return fallback
  try {
    const start = formatBeijingInput(from)
    const end = formatBeijingInput(to)
    if (!parseTimeWindow(start, end)) return fallback
    return { from: start, to: end, currency: parseCurrencyCode(params.get('currency') || 'CNY') }
  } catch {
    return fallback
  }
}

export function OperationsSummary({ preview, enhanced = false }: { preview?: DesignVariant; enhanced?: boolean } = {}) {
  const [params, setParams] = useSearchParams()
  const [initial] = useState(() => initialPeriod(params))
  const [from, setFrom] = useState(initial.from)
  const [to, setTo] = useState(initial.to)
  const [currency, setCurrency] = useState(initial.currency)
  const [range, setRange] = useState<OperationsRange>(() => ({ ...parseTimeWindow(initial.from, initial.to)!, currency: initial.currency }))
  const [scope, setScope] = useState<OperationsScope>()
  const [contrast, setContrast] = useState(false)
  const [error, setError] = useState('')
  const [showFilters, setShowFilters] = useState(false)
  const showTrend = !preview || preview === 'analytics'
  const orderPath = preview ? previewPath(preview, 'orders') : '/orders'
  const factSection = useRef<HTMLElement>(null)
  const priorRange = precedingRange(range)
  const summary = useQuery({
    queryKey: ['operations-summary', range],
    queryFn: ({ signal }) => api.operationsSummary(range, signal),
    retry: false,
  })
  const prior = useQuery({
    queryKey: ['operations-summary', priorRange],
    queryFn: ({ signal }) => api.operationsSummary(priorRange, signal),
    enabled: contrast && summary.isSuccess,
    retry: false,
  })
  useEffect(() => {
    if (scope) factSection.current?.scrollIntoView?.({ block: 'start' })
  }, [scope])

  function run(input = { from, to, currency }) {
    setError('')
    try {
      const window = parseTimeWindow(input.from, input.to)
      if (!window) throw new Error('请选择统计起止时间')
      const next = { ...window, currency: parseCurrencyCode(input.currency) }
      if (enhanced) setShowFilters(false)
      setScope(undefined)
      if (range && range.createdFrom === next.createdFrom && range.createdTo === next.createdTo && range.currency === next.currency) {
        void summary.refetch()
      } else {
        setRange(next)
        setParams(enhanced ? { ...next, view: 'explore' } : next, { replace: true, preventScrollReset: true })
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '筛选无效')
    }
  }

  const start = formatBeijingInput(Date.parse(range.createdFrom))
  const end = formatBeijingInput(Date.parse(range.createdTo))
  const calendarDays = start.slice(11) === '00:00:00' && end.slice(11) === '00:00:00'
  const periodText = calendarDays
    ? `${start.slice(0, 10)} 至 ${formatBeijingInput(Date.parse(range.createdTo) - 1).slice(0, 10)}`
    : `${start.replace('T', ' ')} 至 ${end.replace('T', ' ')}（不含结束）`

  return (
    <div className="section-gap">
      <Panel className="period-summary period-overview" aria-label="期间经营汇总">
        <div className="panel-head">{enhanced ? <div className="period-options">
          <div role="group" aria-label="快捷统计期间">
            {businessRangeOptions.filter(([key]) => key !== 'yesterday').map(([key, label]) => {
              const preset = beijingRange(key)
              const window = parseTimeWindow(preset.from, preset.to)!
              return <button key={key} type="button"
                aria-pressed={window.createdFrom === range.createdFrom && window.createdTo === range.createdTo}
                onClick={() => {
                  setFrom(preset.from)
                  setTo(preset.to)
                  setCurrency(range.currency)
                  run({ ...preset, currency: range.currency })
                }}>{label}</button>
            })}
          </div>
          <Button aria-expanded={showFilters} onClick={() => {
            setFrom(start)
            setTo(end)
            setCurrency(range.currency)
            setError('')
            setShowFilters(!showFilters)
          }}><CalendarDays size={16} />{periodText} · {range.currency}<ChevronDown size={14} /></Button>
        </div> : <h2>期间经营汇总</h2>}
          <div className="queue-actions">
          {!showTrend && <Button aria-expanded={showFilters}
            onClick={() => setShowFilters(!showFilters)}>统计期间</Button>}
          <Button aria-pressed={contrast} disabled={!summary.isSuccess} onClick={() => setContrast(!contrast)}>
            <BarChart3 size={16} aria-hidden="true" />{contrast ? '关闭上期对比' : '对比上一期'}
          </Button>
          </div>
        </div>
        {((showTrend && !enhanced) || showFilters) && <FilterBar onSubmit={() => run()}>
          <Field label="统计币种"><input value={currency} onChange={(event) => setCurrency(event.target.value)} maxLength={3} required /></Field>
          <TimeRangeFields labelPrefix="统计" from={from} to={to} onFrom={setFrom} onTo={setTo} />
        </FilterBar>}
        {error && <StateBanner tone="warn" title="筛选条件无效" detail={error} />}
        <QueryGate query={summary} emptyTitle="暂无汇总" emptyDetail="请选择统计期间后重新读取。">
          {(result) => {
            const orderQuery = new URLSearchParams({ ...range, sort: 'CREATED_DESC' })
            const baseline = contrast ? prior.data : undefined
            return (
              <>
                {!enhanced && <div className="metrics-context">
                  <span>{formatBeijingTime(result.from)} 至 {formatBeijingTime(result.to)}（北京时间，含起始、不含结束）</span>
                  <span>读取于 {formatBeijingTime(result.observedAt)}</span>
                </div>}
                {contrast && prior.isLoading && <p className="panel-note" role="status">正在读取上一期…</p>}
                {contrast && prior.isError && <div className="metric-error">
                  <span role="status">上一期读取失败</span><Button tone="ghost" onClick={() => void prior.refetch()}>重试上期</Button>
                </div>}
                {baseline && <p className="panel-note">上期 {formatBeijingTime(baseline.from)} 至 {formatBeijingTime(baseline.to)}（北京时间）</p>}
                <div className="metric-grid">
                  <Link className="metric" to={`${orderPath}?${orderQuery}`} aria-label="查看创建订单">
                    {enhanced && <ShoppingBag className="metric-icon" aria-hidden="true" />}<MetricValue name="新建订单" value={result.orderCount} unit="单" baseline={baseline?.orderCount} />
                  </Link>
                  <Link className="metric" to={`${orderPath}?${orderQuery}`} aria-label="查看创建应付额关联订单">
                    {enhanced && <Receipt className="metric-icon" aria-hidden="true" />}<MetricValue name="创建应付额" value={result.orderPayable} unit="最小单位" baseline={baseline?.orderPayable}
                      displayCny={result.currency === 'CNY'} />
                  </Link>
                  <button type="button" className="metric" aria-expanded={scope === 'NORMAL_RECEIPT'}
                    aria-label="查看确认付费订单的收款" onClick={() => setScope('NORMAL_RECEIPT')}>
                    {enhanced && <CreditCard className="metric-icon" aria-hidden="true" />}<MetricValue name="确认付费订单" value={result.paidOrderCount} unit="单" baseline={baseline?.paidOrderCount} />
                  </button>
                  <button type="button" className="metric metric-primary" aria-expanded={scope === 'NET'}
                    aria-label="查看期间净收款明细" onClick={() => setScope('NET')}>
                    {enhanced && <Wallet className="metric-icon" aria-hidden="true" />}<MetricValue name="期间净收款" value={result.netReceipt} unit="最小单位" baseline={baseline?.netReceipt}
                      displayCny={result.currency === 'CNY'} />
                  </button>
                </div>
                {showTrend
                  ? <details className="funding-details"><summary>查看确认收付款项（{result.currency}）</summary>
                    <FundingBars result={result} select={setScope} active={scope} />
                  </details>
                  : <FundingBars result={result} select={setScope} active={scope} />}
                {enhanced && <span className="period-read">北京时间 · 读取于 {formatBeijingTime(result.observedAt)}</span>}
                {enhanced ? <details className="metric-notes"><summary>统计口径</summary>
                  <p>新建订单含取消及零元订单。资金按本地确认时间归期，期间净收款为正常确认收款减去正常实收的已确认退款。</p>
                </details> : <p className="panel-note">新建订单含取消及零元订单。资金按本地确认时间归期，期间净收款为正常确认收款减去正常实收的已确认退款。</p>}
              </>
            )
          }}
        </QueryGate>
      </Panel>
      <OperationsAnalysis enhanced={enhanced} range={range} orderPath={orderPath} showTrend={showTrend} periodReady={summary.isFetched} />
      {scope && <section ref={factSection} id="financial-facts"><FinancialFacts key={scope} range={range} scope={scope} /></section>}
      <SourceWorkspaces range={range} />
    </div>
  )
}

function FinancialFacts({ range, scope }: { range: OperationsRange; scope: OperationsScope }) {
  const [after, setAfter, page, setPage] = useLocalListPage<string>('0')
  const [pageSize, setPageSize] = usePageSize('operations-financial-facts', 20, () => setAfter('0'))
  const query = useNumberedList({
    queryKey: ['operations-financial-facts', range, scope, after, pageSize],
    queryFn: ({ signal }) => api.operationsFinancialFacts({ ...range, scope, after, limit: pageSize }, signal),
    retry: false,
  }, { path: 'operations/financial-fact-pages', schema: operationsFinancialFactSchema, after: after, page: page, pageSize: pageSize, filters: { ...range, scope } }, pageProjection)

  return (
    <Panel className="table-panel">
      <h2 className="table-title">{financeLabels[scope]}明细</h2>
      <PageQueryGate query={query} emptyTitle="期间无资金记录" emptyDetail="当前币种、期间和资金范围没有匹配的确认记录。">
        {(result) => (
          <>
            <DataTable label="资金流水明细" className="operations-facts-table">
              <thead><tr><th>账本流水</th><th>资金类型</th><th>最小单位金额</th><th>币种</th><th>订单号</th><th>实收号</th><th>退款单号</th><th className="time-cell">确认时间（北京时间）</th></tr></thead>
              <tbody>
                {result.items.map((row) => (
                  <tr key={row.ledgerNo}>
                    <td className="mono">{row.businessNo ?? row.ledgerNo}</td>
                    <td>{financeLabels[row.kind]}</td>
                    <td className="numeric-cell">{displayAmount(row.amount)}</td>
                    <td>{row.currency}</td>
                    <td><Link to={`/orders/${encodeURIComponent(row.orderNo)}`}>{row.orderBusinessNo ?? row.orderNo}</Link></td>
                    <td><Link to={`/receipts/${encodeURIComponent(row.receiptNo)}`}>{row.receiptBusinessNo ?? row.receiptNo}</Link></td>
                    <td>{row.refundNo ? <Link to={`/refunds/${encodeURIComponent(row.refundNo)}`}>{row.refundBusinessNo ?? row.refundNo}</Link> : '—'}</td>
                    <td className="time-cell">{formatBeijingTime(row.confirmedAt)}</td>
                  </tr>
                ))}
              </tbody>
            </DataTable>
          </>
        )}
      </PageQueryGate>
      <NumberedPagePager numbered={query.numbered} onNumber={setPage} scope={['operations-financial-facts', range, scope]} after={after} onPage={setAfter} pageSize={pageSize} onPageSize={setPageSize}
        result={query.isSuccess ? query.data : undefined} />
    </Panel>
  )
}
