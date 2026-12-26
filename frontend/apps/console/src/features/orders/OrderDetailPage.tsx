import { refundListKey } from '../../shared/api/keys'
import type { AdminOrderDetail } from '../../shared/api/schemas'
import { AuditReturn } from '../../components/WorkspaceNavigation'
import { NumberedPagePager, NumberedCursorPager } from '../../components/NumberedPager'
import { useLocalListPage, useNumberedList, pageProjection, pageItems } from '../../shared/ui/useNumberedList'
import type { ZodType } from 'zod'
import { usePageSize } from '../../shared/ui/usePageSize'
import { useState, type ReactNode } from 'react'
import { Link, useLocation, useParams, useSearchParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { Badge, Button, DataTable, PageHeader, Panel, StateBanner } from '../../components/ui'
import { api } from '../../shared/api/client'
import { formatMinor } from '../../shared/api/money'
import { PageQueryGate, QueryError, QueryGate } from '../../shared/ui/QueryGate'
import { dash, formatBeijingTime, statusTone } from '../../shared/ui/display'
import { financialStatusSchema, orderStatusSchema, adminPaymentViewSchema, adminReceiptViewSchema, adminReturnViewSchema, refundQueueItemSchema } from '../../shared/api/schemas'
import { useAuth } from '../../shared/auth/useAuth'
import { TRADE_ADMIN_EVIDENCE_READ, TRADE_FULFILLMENT_WRITE } from '../../shared/auth/auth-context'
import { PaymentRows } from '../payments/PaymentsPage'
import { ReceiptRows } from '../receipts/ReceiptsPage'
import { RefundRows } from '../refunds/RefundRows'
import { ReturnRows } from '../returns/ReturnRows'
import { financialLabels, orderLabels } from './orderStatus'
import { previewPath, type DesignVariant } from '../design-preview/previewRoutes'

const sections = [
  { id: 'items', label: '商品明细' },
  { id: 'fulfillment', label: '履约' },
  { id: 'payments', label: '支付意图' },
  { id: 'receipts', label: '实收' },
  { id: 'refunds', label: '退款' },
  { id: 'returns', label: '退货' },
  { id: 'evidence', label: '交易证据' },
] as const

const sectionGroups = [
  { title: '订单概况', children: ['items'] },
  { title: '资金', children: ['payments', 'receipts'] },
  { title: '履约与售后', children: ['fulfillment', 'returns', 'refunds'] },
  { title: '交易证据', children: ['evidence'] },
] as const

export function OrderDetailPage({ preview }: { preview?: DesignVariant } = {}) {
  const { orderNo = '' } = useParams()
  return <OrderDetail key={orderNo} orderNo={orderNo} preview={preview} />
}

function OrderDetail({ orderNo, preview }: { orderNo: string; preview?: DesignVariant }) {
  const [copyResult, setCopyResult] = useState('')
  const auth = useAuth()
  const location = useLocation()
  const [params, setParams] = useSearchParams()
  const canFulfill = auth.hasScope(TRADE_FULFILLMENT_WRITE)
  const canEvidence = auth.hasScope(TRADE_ADMIN_EVIDENCE_READ)
  const visibleSections = sections.filter(({ id }) => id !== 'evidence' || canEvidence)
  const active = visibleSections.find(({ id }) => id === params.get('section'))?.id ?? 'items'
  const allowedGroups = sectionGroups.filter(({ children }) => canEvidence || children[0] !== 'evidence')
  const activeGroup = allowedGroups.find(({ children }) => children.some((id) => id === active))
  const listPath = preview ? previewPath(preview, 'orders') : '/orders'
  const listSearch = typeof location.state?.ordersSearch === 'string' ? location.state.ordersSearch : ''
  const detail = useQuery({
    queryKey: ['admin-order', orderNo],
    queryFn: ({ signal }) => api.order(orderNo, signal),
    retry: false,
    enabled: Boolean(orderNo),
  })
  const returnLink = <Link className="button secondary" to={{ pathname: listPath, search: listSearch }}
    state={{ returnedOrder: orderNo, orderPreview: location.state?.orderPreview, returnPath: location.pathname,
      restoreListScroll: typeof location.state?.ordersSearch === 'string' }}>返回订单列表</Link>
  if (detail.isLoading || detail.isError || !detail.data) {
    return <div className="workspace">
      <PageHeader title="订单详情" description="核对订单状态、冻结商品与关联交易。"
        actions={<>{returnLink}<AuditReturn /></>} />
      {detail.isLoading
        ? <StateBanner tone="loading" title="正在读取订单" detail="正在读取订单摘要及商品明细。" />
        : <QueryError query={detail} />}
    </div>
  }

  const order = detail.data
  const noPayment = order.financialStatus === financialStatusSchema.enum.NO_PAYMENT_REQUIRED
  const showFulfill = canFulfill && !order.fulfillment && order.status === orderStatusSchema.enum.PAID &&
    (noPayment || Boolean(order.paidAt))

  function selectSection(id: typeof active) {
    const next = new URLSearchParams(params)
    if (id === 'items') next.delete('section')
    else next.set('section', id)
    setParams(next, { replace: true, preventScrollReset: true, state: location.state })
  }

  return (
    <div className="workspace order-detail-workspace">
      <PageHeader
        title={order.businessNo ?? order.orderNo}
        description="查看订单状态、冻结商品与关联交易记录。"
        actions={<>
          <button type="button" className="button ghost" onClick={async () => {
            try {
              await navigator.clipboard.writeText(order.businessNo ?? order.orderNo)
              setCopyResult('已复制订单号')
            } catch {
              setCopyResult('复制失败，可选中订单号手动复制')
            }
          }}>复制订单号</button>
          {returnLink}
          <AuditReturn />
          {showFulfill ? <Link className="button primary" to={`/fulfillment?orderNo=${encodeURIComponent(order.orderNo)}`}>声明履约</Link> : null}
        </>}
      />
      <div className="copy-feedback" role="status" aria-live="polite">{copyResult}</div>
      <div className="section-gap">
        <Panel className="order-detail-summary">
          <h2>订单摘要</h2>
          <dl className="summary-fields">
            <div><dt>订单状态</dt><dd><Badge tone={statusTone(order.status)}>{orderLabels[order.status]}</Badge></dd></div>
            <div><dt>资金状态</dt><dd><Badge tone={statusTone(order.financialStatus)}>{financialLabels[order.financialStatus]}</Badge></dd></div>
            <div><dt>应付金额</dt><dd className="summary-amount">{formatMinor(order.payableAmount, order.currency)}</dd></div>
            <div><dt>创建时间（北京时间）</dt><dd>{formatBeijingTime(order.createdAt)}</dd></div>
            <div><dt>支付确认时间（北京时间）</dt><dd>{noPayment ? '无需支付' : formatBeijingTime(order.paidAt)}</dd></div>
            <div><dt>有效至（北京时间）</dt><dd>{formatBeijingTime(order.expiresAt)}</dd></div>
            <div><dt>会员 ID</dt><dd className="mono">{order.memberId}</dd></div>
            <div><dt>报价编号</dt><dd><Link className="mono" to={`/quotes/${encodeURIComponent(order.quoteId)}`}>{order.quoteBusinessNo ?? order.quoteId}</Link></dd></div>
            <div><dt>仓库 ID</dt><dd className="mono">{dash(order.warehouseId)}</dd></div>
          </dl>
          <OrderTimeline order={order} />
          <OrderFunds orderNo={order.orderNo} />
          <details className="order-metadata">
            <summary>更多订单信息</summary>
            <dl className="kv">
              {order.businessNo && order.businessNo !== order.orderNo
                ? <><dt>原订单号</dt><dd className="mono">{order.orderNo}</dd></> : null}
              <dt>内部订单编号</dt><dd className="mono">{order.orderId}</dd>
              <dt>商户号</dt><dd className="mono">{order.merchantNo}</dd>
              <dt>完成时间（北京时间）</dt><dd>{formatBeijingTime(order.completedAt)}</dd>
              <dt>取消时间（北京时间）</dt><dd>{formatBeijingTime(order.cancelledAt)}</dd>
              <dt>版本</dt><dd className="mono">{order.version}</dd>
              <dt>读取时间（北京时间）</dt><dd>{formatBeijingTime(order.observedAt)}</dd>
            </dl>
          </details>
        </Panel>
        <div className="order-detail-navigation">
          <nav aria-label="订单业务分组" className="detail-tabs">
            {allowedGroups.map(({ title, children }) => <Button key={title} tone="ghost"
              aria-pressed={activeGroup?.title === title} onClick={() => selectSection(children[0])}>{title}</Button>)}
          </nav>
          {activeGroup && activeGroup.children.length > 1 && <nav aria-label="当前业务明细" className="order-detail-subnavigation">
            {visibleSections.filter(({ id }) => activeGroup.children.some((child) => child === id)).map(({ id, label }) =>
              <Button key={id} tone="ghost" aria-pressed={active === id} onClick={() => selectSection(id)}>{label}</Button>)}
          </nav>}
        </div>
        {active === 'fulfillment' ? (
          <Panel>
            <h2>履约摘要</h2>
            {order.fulfillment ? (
              <dl className="kv">
                <dt>履约单</dt><dd className="mono">{order.fulfillment.businessNo ?? order.fulfillment.fulfillmentNo}</dd>
                <dt>交付时间（北京时间）</dt><dd>{formatBeijingTime(order.fulfillment.deliveredAt)}</dd>
                <dt>完成时间（北京时间）</dt><dd>{formatBeijingTime(order.fulfillment.completedAt)}</dd>
                <dt>版本</dt><dd className="mono">{order.fulfillment.version}</dd>
              </dl>
            ) : <p>尚无履约记录。</p>}
          </Panel>
        ) : null}
        {active === 'items' ? <Panel className="table-panel">
          <h2 className="table-title">冻结商品</h2>
          <DataTable label="冻结商品明细" refreshing={detail.isFetching} onRefresh={() => void detail.refetch()}>
            <thead><tr><th>商品快照标题</th><th>SKU</th><th className="numeric-cell">数量</th><th className="numeric-cell">已验收退货量</th><th className="numeric-cell">冻结单价</th><th className="numeric-cell">行应付</th><th>SKU 修订</th><th>明细编号</th></tr></thead>
            <tbody>
              {order.items.map((item) => (
                <tr key={item.itemId}>
                  <td>{item.title}</td>
                  <td className="mono">{item.skuId}</td>
                  <td className="numeric-cell">{item.quantity}</td>
                  <td className="numeric-cell">{item.returnedQuantity}</td>
                  <td className="numeric-cell">{formatMinor(item.unitPrice, order.currency)}</td>
                  <td className="numeric-cell">{formatMinor(item.payableAmount, order.currency)}</td>
                  <td className="mono">{item.skuRevision}</td>
                  <td className="mono">{item.itemId}</td>
                </tr>
              ))}
            </tbody>
          </DataTable>
        </Panel> : null}
        {active === 'payments' && !detail.isFetching ? (
          <OrderRecords key="payments" orderNo={order.orderNo} resource="admin-payments" numberedPath="numbered-pages/payments" schema={adminPaymentViewSchema} title="支付意图" emptyTitle="本单无支付意图" read={api.payments}>
            {(rows) => <PaymentRows rows={rows} />}
          </OrderRecords>
        ) : null}
        {active === 'receipts' && !detail.isFetching ? (
          <OrderRecords key="receipts" orderNo={order.orderNo} resource="admin-receipts" numberedPath="numbered-pages/payment-receipts" schema={adminReceiptViewSchema} title="实收" emptyTitle="本单无实收" read={api.paymentReceipts}>
            {(rows) => <ReceiptRows rows={rows} />}
          </OrderRecords>
        ) : null}
        {active === 'refunds' && !detail.isFetching ? <OrderRefunds orderNo={order.orderNo} /> : null}
        {active === 'returns' && !detail.isFetching ? (
          <OrderRecords key="returns" orderNo={order.orderNo} resource="admin-returns" numberedPath="numbered-pages/returns" schema={adminReturnViewSchema} title="退货" emptyTitle="本单无退货" read={api.returns}>
            {(rows) => <ReturnRows rows={rows} />}
          </OrderRecords>
        ) : null}
        {active === 'evidence' && !detail.isFetching ? <OrderEvidence orderNo={order.orderNo} /> : null}
      </div>
    </div>
  )
}

// 只挂载当前分区，关闭时由查询层取消不再需要的读取。
function OrderRecords<T>({ orderNo, resource, numberedPath, schema, title, emptyTitle, read, children }: {
  orderNo: string
  resource: string
  numberedPath: string
  schema: ZodType<T>
  title: string
  emptyTitle: string
  read: (query: { orderNo: string; after: string; limit: number }, signal: AbortSignal) => Promise<{
    items: T[]; nextAfter: string | null; hasMore: boolean; observedAt: string
  }>
  children: (rows: T[]) => ReactNode
}) {
  const [after, setAfter, page, setPage] = useLocalListPage<string>('0')
  const [pageSize, setPageSize] = usePageSize('order-detail-records', 20, () => setAfter('0'))
  const query = useNumberedList({
    queryKey: [resource, orderNo, after, pageSize],
    queryFn: ({ signal }) => read({ orderNo, after, limit: pageSize }, signal),
    retry: false,
  }, { path: numberedPath, schema: schema, after: after, page: page, pageSize: pageSize, filters: { orderNo } }, pageProjection)
  return (
    <Panel className="table-panel">
      <h2 className="table-title">{title}</h2>
      <PageQueryGate query={query} emptyTitle={emptyTitle} emptyDetail="当前订单没有匹配记录。">
        {(page) => children(page.items)}
      </PageQueryGate>
      <NumberedPagePager numbered={query.numbered} onNumber={setPage} scope={[`order-detail-${resource}`, orderNo]} after={after} onPage={setAfter} pageSize={pageSize} onPageSize={setPageSize}
        result={query.isSuccess ? query.data : undefined} />
    </Panel>
  )
}

function OrderRefunds({ orderNo }: { orderNo: string }) {
  const [after, setAfter, refundPage, setRefundPage] = useLocalListPage<string>('0')
  const [pageSize, setPageSize] = usePageSize('order-detail-refunds', 20, () => setAfter('0'))
  const query = useNumberedList({
    queryKey: refundListKey({ orderNo, status: 'ALL' }, after, pageSize),
    queryFn: ({ signal }) => api.refunds({ orderNo, status: 'ALL', after, limit: pageSize }, signal),
    retry: false,
  }, { path: 'numbered-pages/refunds', schema: refundQueueItemSchema, after: after, page: refundPage, pageSize: pageSize, filters: { orderNo, status: 'ALL' } }, pageItems)
  return (
    <Panel className="table-panel">
      <h2 className="table-title">退款</h2>
      <QueryGate query={query} emptyTitle="本单无退款" emptyDetail="当前订单没有退款记录。">
        {(rows) => <RefundRows rows={rows} />}
      </QueryGate>
      <NumberedCursorPager numbered={query.numbered} onNumber={setRefundPage} scope={['order-detail-refunds', orderNo]} after={after} onPage={setAfter} pageSize={pageSize} onPageSize={setPageSize}
        rows={query.isSuccess ? query.data : undefined} getCursor={(row) => row.cursor} />
    </Panel>
  )
}

function OrderEvidence({ orderNo }: { orderNo: string }) {
  const query = useQuery({
    queryKey: ['admin-evidence', orderNo],
    queryFn: ({ signal }) => api.orderReferralEvidence(orderNo, signal),
    retry: false,
  })
  return (
    <Panel>
      <h2>交易证据</h2>
      <p>资格核验以对应业务流程的结果为准。</p>
      <QueryGate query={query} emptyTitle="无交易证据" emptyDetail="当前订单没有可展示的交易证据。">
        {(data) => (
          <dl className="kv">
            <dt>政策</dt><dd className="mono">{data.firstOrderPolicy}</dd>
            <dt>首笔已确认支付</dt><dd>{data.isFirstConfirmedPaidOrder ? '是' : '否'}</dd>
            <dt>实付</dt><dd>{formatMinor(data.paidAmount, data.currency)}</dd>
            <dt>已退</dt><dd>{formatMinor(data.refundedAmount, data.currency)}</dd>
            <dt>在途退款</dt><dd>{formatMinor(data.pendingRefundAmount, data.currency)}</dd>
            <dt>净付</dt><dd>{formatMinor(data.netPaidAmount, data.currency)}</dd>
            <dt>保守可计</dt><dd>{formatMinor(data.conservativeEligibleAmount, data.currency)}</dd>
            <dt>读取时间（北京时间）</dt><dd>{formatBeijingTime(data.asOf)}</dd>
          </dl>
        )}
      </QueryGate>
    </Panel>
  )
}

// 只展示已发生且有时间的订单事件，避免将当前状态推测为历史记录。
function OrderTimeline({ order }: { order: AdminOrderDetail }) {
  const events = [
    { name: '创建订单', time: order.createdAt },
    { name: '确认支付', time: order.paidAt },
    { name: '交付商品', time: order.fulfillment?.deliveredAt },
    { name: '完成订单', time: order.completedAt },
    { name: '取消订单', time: order.cancelledAt },
  ].flatMap(({ name, time }) => time ? [{ name, time }] : [])
    .sort((a, b) => Date.parse(a.time) - Date.parse(b.time))
  return <section className="order-timeline" aria-label="订单进程">
    <h3>订单进程 <small>北京时间</small></h3>
    <ol>{events.map(event => <li key={event.name}>
      <strong>{event.name}</strong>
      <time dateTime={event.time}>{formatBeijingTime(event.time)}</time>
    </li>)}</ol>
  </section>
}

function OrderFunds({ orderNo }: { orderNo: string }) {
  const [open, setOpen] = useState(false)
  const auth = useAuth()
  const query = useQuery({
    queryKey: ['order-funds', auth.tenantId, auth.subject, orderNo],
    queryFn: ({ signal }) => api.orderFunds(orderNo, signal),
    enabled: open, retry: false, staleTime: 0,
  })
  const row = query.data
  const labels = { normal: '正常实收', abnormal: '异常实收', refunded: '累计已退', reserved: '退款占用', available: '正常收款可退余额' }
  return <details className="order-metadata" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>核对实收与退款余额</summary>
    {open && (query.isFetching ? <p>正在核对全部收款…</p> : query.isError || !row
      ? <p>资金汇总暂未获取，请重新展开。</p>
      : <><dl className="summary-fields">{(Object.keys(labels) as Array<keyof typeof labels>).map(key => {
        const amount = row[key].padStart(3, '0')
        return <div key={key}><dt>{labels[key]}</dt><dd>{row.currency} {amount.slice(0, -2)}.{amount.slice(-2)}</dd></div>
      })}</dl>
      {BigInt(row.abnormal) > 0n && <p>含异常实收。请核对原收款、补偿任务及原路退款记录，不要补发商品。</p>}</>)}
  </details>
}
