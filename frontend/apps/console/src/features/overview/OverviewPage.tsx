import { FlowLines } from '../../components/Identity'
import { useState } from 'react'
import { ArrowUpRight, Building2, ClipboardList, Search, ShieldCheck, RotateCcw, Banknote, Scale, Send, type LucideIcon } from 'lucide-react'
import { useQuery, type UseQueryResult } from '@tanstack/react-query'
import { Link, useNavigate } from 'react-router-dom'
import { Badge, Button, DataTable, PageHeader, Panel } from '../../components/ui'
import { api, ApiProblem } from '../../shared/api/client'
import { merchantSchema } from '../../shared/api/schemas'
import { formatBeijingTime } from '../../shared/ui/display'
import { dispositionLabels } from '../receipts/receiptDisposition'
import { OperationsSummary, TodaySummary } from './OperationsSummary'
import { previewPath, type DesignVariant } from '../design-preview/previewRoutes'

const SAMPLE_LIMIT = 1
const PENDING_REFUND = { status: 'PENDING_APPROVAL', limit: SAMPLE_LIMIT } as const
const ABNORMAL_RECEIPT = { abnormalOnly: true, limit: SAMPLE_LIMIT } as const
const OPEN_CASE = 'OPEN'
const PUBLICATION_REVIEW = 'REVIEW'
const WORKBENCH_FRESHNESS_MS = 30_000

function QueueRow<T>({ icon: Icon, label, href, query, sampleDetails }: {
  icon: LucideIcon
  label: string
  href: string
  query: UseQueryResult<T[]>
  sampleDetails: (item: T) => { reference: string; note?: string }
}) {
  const row = query.isSuccess ? query.data[0] : undefined
  const sample = row ? sampleDetails(row) : undefined
  return (
    <tr data-active={!!sample} data-empty={query.isSuccess && !sample}>
      <th scope="row"><span className="queue-topic"><Icon aria-hidden="true" size={17} />{label}</span></th>
      <td>{sample ? <span className="mono">{sample.reference}</span> : '—'}</td>
      <td>{query.isPending ? '读取中' : query.isError ? <>
        <Badge tone="warn">暂不可读</Badge>
        <Button tone="ghost" aria-label={`重试${label}`} loading={query.isFetching} onClick={() => void query.refetch()}>重试</Button>
      </> : sample ? sample.note ?? '—' : '当前无事项'}</td>
      <td><Link to={href} aria-label={`查看队列 · ${label}`}>查看队列<ArrowUpRight size={14} aria-hidden="true" /></Link></td>
    </tr>
  )
}

export function OverviewPage({ preview }: { preview?: DesignVariant } = {}) {
  const navigate = useNavigate()
  const [onlyActive, setOnlyActive] = useState(false)
  const layout = preview ?? 'modern'
  const orderPath = preview ? previewPath(preview, 'orders') : '/orders'
  // 待办按优先顺序读取，避免首屏同时拉取多张队列占满租户并发额度。
  const queueOptions = { retry: false, staleTime: WORKBENCH_FRESHNESS_MS }
  const merchant = useQuery({ queryKey: ['merchant'], queryFn: api.merchant, ...queueOptions })
  const admission = useQuery({ queryKey: ['admission'], queryFn: api.admissionPolicy, ...queueOptions })
  const refunds = useQuery({
    queryKey: ['refunds', 'overview', PENDING_REFUND],
    queryFn: ({ signal }) => api.refunds(PENDING_REFUND, signal),
    ...queueOptions, enabled: admission.isFetched && !admission.isFetching,
  })
  const receipts = useQuery({
    queryKey: ['admin-receipts', 'overview', ABNORMAL_RECEIPT],
    queryFn: ({ signal }) => api.paymentReceipts(ABNORMAL_RECEIPT, signal),
    select: (page) => page.items,
    ...queueOptions, enabled: refunds.isFetched && !refunds.isFetching,
  })
  const reconciliation = useQuery({
    queryKey: ['recon-cases', OPEN_CASE, '0', SAMPLE_LIMIT],
    queryFn: ({ signal }) => api.reconciliationCases(OPEN_CASE, '0', SAMPLE_LIMIT, undefined, signal),
    ...queueOptions, enabled: receipts.isFetched && !receipts.isFetching,
  })
  const publications = useQuery({
    queryKey: ['outbox', PUBLICATION_REVIEW, '0', SAMPLE_LIMIT],
    queryFn: ({ signal }) => api.outboxPublications(PUBLICATION_REVIEW, '0', SAMPLE_LIMIT, signal),
    ...queueOptions, enabled: reconciliation.isFetched && !reconciliation.isFetching,
  })

  const queues = [refunds, receipts, reconciliation, publications]
  const active = queues.filter(query => query.isSuccess && query.data.length > 0).length
  const failed = queues.filter(query => query.isError).length
  const loading = queues.some(query => query.isPending || query.isFetching)
  const summaryText = loading ? '正在核对队列' : failed === queues.length ? '全部队列暂不可读'
    : `${active} 个队列有事项${failed ? ' · ' + failed + ' 个暂不可读' : ''}`
  const missingMerchant = merchant.error instanceof ApiProblem && merchant.error.status === 404
  const activeMerchant = merchant.data?.status === merchantSchema.shape.status.enum.ACTIVE
  const merchantName = merchant.isPending ? '读取中' : merchant.data?.name ?? (missingMerchant ? '尚未配置' : '暂不可读')
  const refundPath = `/refunds?status=${PENDING_REFUND.status}`
  const receiptPath = '/receipts?abnormalOnly=true'
  const intakeStatus = (enabled?: boolean) => admission.isPending ? '读取中'
    : enabled === undefined ? '暂不可读' : enabled ? '接收中' : '已暂停'
  function intake(label: string, enabled?: boolean) {
    const known = !admission.isPending && !admission.isError
    return <div><span>{label}</span><strong data-enabled={known ? enabled : undefined}>
      {intakeStatus(known ? enabled : undefined)}
    </strong></div>
  }
  const summary = preview ? <OperationsSummary preview={preview} />
    : <TodaySummary enabled={merchant.isFetched && !merchant.isFetching} />

  const layoutClass = layout === 'analytics' ? ' analytics-workspace' : layout === 'operations' ? ' operations-preview-workspace' : ''
  return <div className={`workspace workbench-workspace${layoutClass}`}>
    <PageHeader title={preview ? '经营工作台' : '交易运营工作台'}
      description={layout === 'analytics' ? '按期间核对订单与确认资金，查看变化对应的交易明细。' : '处理交易待办、检查受理状态，或按编号查单。'}
      actions={preview ? <Link className="button primary" to={orderPath}><ClipboardList size={16} aria-hidden="true" />查订单</Link> :
        <form className="quick-order" role="search" aria-label="快速查单" onSubmit={event => {
          event.preventDefault()
          const orderNo = String(new FormData(event.currentTarget).get('orderNo') ?? '').trim()
          navigate({ pathname: orderPath, search: orderNo ? new URLSearchParams({ orderNo }).toString() : '' })
        }}>
          <label htmlFor="quick-order">订单号</label>
          <input id="quick-order" name="orderNo" autoComplete="off" placeholder="例如 261126-1634" />
          <Button type="submit" tone="primary"><Search size={15} aria-hidden="true" />查订单</Button>
        </form>} />
    {layout === 'modern' && <section className="workbench-banner" aria-label="交易运营入口">
      <FlowLines />
      <div className="merchant-identity">
        <p><Building2 size={16} aria-hidden="true" />逻辑商户
          {merchant.data && !merchant.isError && <Badge tone={activeMerchant ? 'good' : 'danger'}>{activeMerchant ? '正常' : '冻结'}</Badge>}
        </p>
        <h2><Link to="/merchant">{merchant.isError && !missingMerchant ? '暂不可读' : merchantName} <ArrowUpRight size={19} aria-hidden="true" /></Link></h2>
        {merchant.isError && !missingMerchant && <button type="button" disabled={merchant.isFetching} onClick={() => void merchant.refetch()}>重试读取商户</button>}
      </div>
      <div className="workbench-intake">
        {intake('订单受理', admission.data?.orderEnabled)}
        {intake('支付受理', admission.data?.paymentEnabled)}
        {admission.isError && <button type="button" onClick={() => void admission.refetch()} disabled={admission.isFetching}>重试</button>}
      </div>
      <Link className="intake-link" to="/admission"><ShieldCheck size={16} aria-hidden="true" />查看准入策略</Link>
    </section>}

    {layout === 'analytics' && summary}
    <div className="workbench-top">
      <Panel className={onlyActive ? 'table-panel active-queues' : 'table-panel'}>
        <div className="queue-heading">
          <h2 className="table-title">当前待处理</h2>
          <span className="queue-count" data-warning={failed > 0} role="status">
            {summaryText}
          </span>
          <div className="workbench-shortcuts">
            <Link to={refundPath}>待审批退款 <ArrowUpRight size={14} aria-hidden="true" /></Link>
            <Link to={receiptPath}>异常实收 <ArrowUpRight size={14} aria-hidden="true" /></Link>
          </div>
          <label className="queue-toggle">
            <input type="checkbox" checked={onlyActive} onChange={event => setOnlyActive(event.target.checked)} />
            隐藏空队列
          </label>
        </div>
        {onlyActive && queues.every(query => query.isSuccess && !query.data?.length) &&
          <p className="queue-clear" role="status">四个队列均无待处理事项</p>}
        <DataTable tools={false} label="当前待处理事项" className="queue-table overview-queue-table">
          <thead><tr><th scope="col">事项</th><th scope="col">样本编号</th><th scope="col">说明</th><th scope="col">处理入口</th></tr></thead>
          <tbody>
            <QueueRow icon={RotateCcw} label="待审批退款" href={refundPath} query={refunds} sampleDetails={(item) => ({
              reference: item.businessNo ?? item.refundNo,
              note: item.approvalDeadline ? `${formatBeijingTime(item.approvalDeadline)}（北京时间）截止` : undefined,
            })} />
            <QueueRow icon={Banknote} label="异常实收" href={receiptPath} query={receipts} sampleDetails={(item) => ({
              reference: item.businessNo ?? item.receiptNo, note: dispositionLabels[item.disposition],
            })} />
            <QueueRow icon={Scale} label="未结对账差异" href={`/reconciliation?state=${OPEN_CASE}`} query={reconciliation} sampleDetails={(item) => ({
              reference: item.businessNo ?? item.caseNo, note: item.differenceType,
            })} />
            <QueueRow icon={Send} label="发布异常" href={`/outbox?state=${PUBLICATION_REVIEW}`} query={publications} sampleDetails={(item) => ({
              reference: item.eventId, note: item.eventType,
            })} />
          </tbody>
        </DataTable>
      </Panel>
      {layout !== 'modern' && <Panel className="merchant-overview">
        <h2>交易受理</h2>
        <dl className="summary-fields admission-summary">
          <div><dt>逻辑商户</dt><dd><Link to="/merchant">{merchantName}</Link></dd></div>
          <div><dt>商户状态</dt><dd>{merchant.data
            ? <Badge tone={activeMerchant ? 'good' : 'danger'}>{activeMerchant ? '正常' : '冻结'}</Badge> : '—'}</dd></div>
          <div><dt>新订单</dt><dd>{intakeStatus(admission.data?.orderEnabled)}</dd></div>
          <div><dt>新支付</dt><dd>{intakeStatus(admission.data?.paymentEnabled)}</dd></div>
        </dl>
      </Panel>}
    </div>
    {layout !== 'analytics' && summary}
  </div>
}
