import { ReviewNavigation } from '../../components/ReviewNavigation'
import { SavedFilters } from '../../components/SavedFilters'
import { appliedFilters } from '../../shared/ui/appliedFilters'
import { NumberedPager } from '../../components/NumberedPager'
import { Select } from '../../components/Select'
import { useEffect, useRef, useState } from 'react'
import { ArrowDown, ArrowDownUp, ArrowUpRight, Download, PanelRightOpen } from 'lucide-react'
import { Link, useLocation } from 'react-router-dom'
import { useMutation, useQuery } from '@tanstack/react-query'
import { Badge, Button, DataTable, Field, PageHeader, PagePager, Panel, Modal, CopyValue } from '../../components/ui'
import { api, type AdminOrderView } from '../../shared/api/client'
import { formatMinor, formatMinorAmount } from '../../shared/api/money'
import { FormValidationError, parseCurrencyCode, parseMemberId, parseTimeWindow } from '../../shared/api/validate'
import { MutationBanner, PageQueryGate } from '../../shared/ui/QueryGate'
import { EmptySelect, FilterBar, TimeRangeFields } from '../../shared/ui/FilterBar'
import { isoFromSearch, useAdminListSearch } from '../../shared/ui/useAdminListSearch'
import { dash, formatBeijingTime, formatInteger, statusTone } from '../../shared/ui/display'
import { financialStatusSchema, orderStatusSchema } from '../../shared/api/schemas'
import { financialLabels, orderLabels } from './orderStatus'
import { previewPath, type DesignVariant } from '../design-preview/previewRoutes'

const sortOptions = { ID_ASC: '编号升序', CREATED_DESC: '创建时间最新优先' } as const
const ORDER_STATUSES = orderStatusSchema.options
const FINANCIAL_STATUSES = financialStatusSchema.options

function OrderRows({ rows, recent, onSort, orderBase, onPreview, selected }: {
  rows: AdminOrderView[]; recent: boolean; onSort: () => void; orderBase: string
  onPreview?: (orderNo: string) => void; selected?: string
}) {
  const location = useLocation()
  const returnedOrder = location.state?.returnedOrder as string | undefined
  useEffect(() => {
    if (returnedOrder && !location.state?.restoreListScroll) document.getElementById(`order-row-${returnedOrder}`)?.scrollIntoView?.({ block: 'nearest' })
  }, [returnedOrder, rows, location.state?.restoreListScroll])

  return (
    <DataTable label="订单列表" className="trade-list-table pin-key">
      <thead>
        <tr>
          <th className="key-cell">订单号</th>{onPreview && <th>速览</th>}<th>订单状态</th><th>资金状态</th><th className="numeric-cell">应付金额</th><th>币种</th><th className="time-cell" aria-sort={recent ? 'descending' : 'none'}><button type="button" className="column-sort"
            title={recent ? '恢复订单编号顺序' : '按创建时间最新优先'} onClick={onSort}>创建时间（北京时间）
            {recent ? <ArrowDown size={14} aria-hidden="true" /> : <ArrowDownUp size={14} aria-hidden="true" />}</button></th><th>会员 ID</th><th>仓库 ID</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={row.orderNo} id={`order-row-${row.orderNo}`} className={selected === row.orderNo ? 'selected-order' : undefined}>
            <td>
              <CopyValue value={row.businessNo ?? row.orderNo} name="订单号"><Link to={`${orderBase}/${encodeURIComponent(row.orderNo)}`}
                state={{ ordersSearch: location.search, listOrderRef: row.orderNo, orderPreview: selected }} className="mono"
                title={row.businessNo ?? row.orderNo}>{row.businessNo ?? row.orderNo}</Link></CopyValue>
            </td>
            {onPreview && <td><Button tone="ghost" className="order-preview-button" data-order-preview={row.orderNo}
              aria-haspopup="dialog" aria-label={`速览订单 ${row.businessNo ?? row.orderNo}`}
              onClick={() => onPreview(row.orderNo)}><PanelRightOpen size={16} aria-hidden="true" /></Button></td>}
            <td><Badge tone={statusTone(row.status)}>{orderLabels[row.status]}</Badge>
              {row.status === orderStatusSchema.enum.PENDING_PAYMENT && Date.parse(row.expiresAt) <= Date.now() &&
                <small><Badge tone="warn">已到付款截止</Badge></small>}
            </td>
            <td><Badge tone={statusTone(row.financialStatus)}>{financialLabels[row.financialStatus]}</Badge></td>
            <td className="numeric-cell">{formatMinorAmount(row.payableAmount)}</td>
            <td className="order-currency">{row.currency}</td>
            <td className="time-cell">{formatBeijingTime(row.createdAt)}</td>
            <td className="mono">{row.memberId}</td>
            <td className="mono">{dash(row.warehouseId)}</td>
          </tr>
        ))}
      </tbody>
    </DataTable>
  )
}

export function OrdersPage({ preview }: { preview?: DesignVariant } = {}) {
  const location = useLocation()
  const layout = preview ?? 'operations'
  const orderBase = preview ? previewPath(preview, 'orders') : '/orders'
  const { params, after, page, setPage, apply, remove, setAfter, pageSize, setPageSize } = useAdminListSearch()
  const [sort, setSort] = useState(() => params.get('sort') ?? 'ID_ASC')
  const [orderNo, setOrderNo] = useState(() => params.get('orderNo') ?? '')
  const [memberId, setMemberId] = useState(() => params.get('memberId') ?? '')
  const [status, setStatus] = useState(() => params.get('status') ?? '')
  const [financialStatus, setFinancialStatus] = useState(() => params.get('financialStatus') ?? '')
  const [currency, setCurrency] = useState(() => params.get('currency') ?? '')
  const [warehouseId, setWarehouseId] = useState(() => params.get('warehouseId') ?? '')
  const [from, setFrom] = useState(() => isoFromSearch(params, 'createdFrom'))
  const [to, setTo] = useState(() => isoFromSearch(params, 'createdTo'))
  const [formError, setFormError] = useState('')
  const [previewOrderNo, setPreviewOrderNo] = useState<string | undefined>(() => location.state?.orderPreview)

  const memberDraftError = memberId.trim() && (() => {
    try { parseMemberId(memberId); return '' } catch (cause) { return cause instanceof Error ? cause.message : '无效' }
  })()

  const filters = {
    sort: params.get('sort') || undefined,
    orderNo: params.get('orderNo') || undefined,
    memberId: params.get('memberId') || undefined,
    status: params.get('status') || undefined,
    financialStatus: params.get('financialStatus') || undefined,
    currency: params.get('currency') || undefined,
    warehouseId: params.get('warehouseId') || undefined,
    createdFrom: params.get('createdFrom') || undefined,
    createdTo: params.get('createdTo') || undefined,
  }
  const memberUrlError = filters.memberId ? (() => {
    try { parseMemberId(filters.memberId); return '' } catch { return '会员 ID 须为正整数' }
  })() : ''
  const incompleteWindow = Boolean(filters.createdFrom) !== Boolean(filters.createdTo)

  const query = useQuery({
    queryKey: ['admin-orders', after, page, pageSize, filters],
    queryFn: async (context) => {
      const numbered = after === '0' ? await api.numberedOrders(page, pageSize, filters, context.signal) : undefined
      return numbered ?? api.orders({ after, limit: pageSize, ...filters }, context.signal)
    },
    retry: false,
    enabled: !memberUrlError && !incompleteWindow,
  })

  const exportOrders = useMutation({
    mutationFn: () => api.exportOrders(filters),
    onSuccess: (file) => {
      const url = URL.createObjectURL(file)
      const link = document.createElement('a')
      link.href = url
      link.download = 'orders.csv'
      link.click()
      window.setTimeout(() => URL.revokeObjectURL(url), 1000)
    },
  })

  const result = query.isSuccess ? query.data : undefined
  const numberedResult = result && 'totalCount' in result ? result : undefined
  const cursorResult = result && 'nextAfter' in result ? result : undefined
  const rows = result?.items ?? []
  const previewIndex = layout === 'operations' ? rows.findIndex(item => item.orderNo === previewOrderNo) : -1
  const selectedOrder = rows[previewIndex]

  const presets = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const strip = presets.current
    const current = strip?.querySelector<HTMLElement>('[aria-pressed="true"]')
    if (!strip || !current || strip.scrollWidth <= strip.clientWidth) return
    // 仅滚动本行，避免筛选状态改变时把恢复的列表位置带回页首。
    const offset = current.getBoundingClientRect().left - strip.getBoundingClientRect().left
    strip.scrollLeft += offset - (strip.clientWidth - current.offsetWidth) / 2
  }, [filters.status])

  function applyStatus(value: string) {
    setStatus(value)
    apply({ ...filters, status: value || undefined })
  }

  function toggleSort() {
    const next = filters.sort === 'CREATED_DESC' ? 'ID_ASC' : 'CREATED_DESC'
    setSort(next)
    apply({ ...filters, sort: next === 'ID_ASC' ? undefined : next })
  }

  function submit() {
    setFormError('')
    try {
      const window = parseTimeWindow(from, to)
      apply({
        sort: sort === 'ID_ASC' ? undefined : sort,
        orderNo: orderNo.trim() || undefined,
        memberId: memberId.trim() ? parseMemberId(memberId) : undefined,
        status: status || undefined,
        financialStatus: financialStatus || undefined,
        currency: currency.trim() ? parseCurrencyCode(currency) : undefined,
        warehouseId: warehouseId.trim() || undefined,
        createdFrom: window?.createdFrom,
        createdTo: window?.createdTo,
      })
    } catch (cause) {
      setFormError(cause instanceof FormValidationError || cause instanceof Error ? cause.message : '筛选无效')
    }
  }

  function reset() {
    setSort('ID_ASC')
    setOrderNo('')
    setMemberId('')
    setStatus('')
    setFinancialStatus('')
    setCurrency('')
    setWarehouseId('')
    setFrom('')
    setTo('')
    setFormError('')
    apply({})
  }

  const activeFilters = appliedFilters(params, remove, [
    ['订单号', 'orderNo', () => setOrderNo('')],
    ['会员 ID', 'memberId', () => setMemberId('')],
    ['订单状态', 'status', () => setStatus(''), (value) => orderLabels[value as keyof typeof orderLabels] ?? value],
    ['资金状态', 'financialStatus', () => setFinancialStatus(''), (value) => financialLabels[value as keyof typeof financialLabels] ?? value],
    ['币种', 'currency', () => setCurrency('')],
    ['仓库 ID', 'warehouseId', () => setWarehouseId('')],
    ['排序', 'sort', () => setSort('ID_ASC'), (value) => sortOptions[value as keyof typeof sortOptions] ?? value],
    ['创建时间', ['createdFrom', 'createdTo'], () => { setFrom(''); setTo('') }],
  ])

  const queryPanel = (
    <Panel className="orders-query">
      {layout === 'operations'
        ? <div ref={presets} className="status-presets" role="group" aria-label="订单状态快捷筛选">
          {['', ...ORDER_STATUSES].map((value) => (
            <Button key={value} tone="ghost" aria-pressed={(filters.status ?? '') === value}
              onClick={() => applyStatus(value)}>{value ? orderLabels[orderStatusSchema.parse(value)] : '全部订单'}</Button>
          ))}
        </div>
        : <div className="queue-actions" role="group" aria-label="订单状态快捷筛选">
          {[orderStatusSchema.enum.PENDING_PAYMENT, orderStatusSchema.enum.PAID].map((value) => (
            <Button key={value} aria-pressed={filters.status === value} onClick={() => applyStatus(value)}>{orderLabels[value]}</Button>
          ))}
        </div>}
      <FilterBar applied={activeFilters}
        onSubmit={submit} onReset={reset} invalid={Boolean(formError) || incompleteWindow || Boolean(memberUrlError)}
        activeAdvanced={[filters.financialStatus, filters.currency, filters.warehouseId, filters.sort, filters.createdFrom || filters.createdTo].filter(Boolean).length}
        advanced={<>
          <Field label="资金状态"><EmptySelect value={financialStatus} onChange={setFinancialStatus} options={FINANCIAL_STATUSES} optionLabel={(value) => financialLabels[value as keyof typeof financialLabels]} /></Field>
          <Field label="币种"><input value={currency} onChange={(event) => setCurrency(event.target.value)} maxLength={3} /></Field>
          <Field label="仓库 ID"><input value={warehouseId} onChange={(event) => setWarehouseId(event.target.value)} /></Field>
          <Field label="排序">
            <Select value={sort} onChange={(value) => setSort(value)}>
              {Object.entries(sortOptions).map(([value, label]) => <option value={value} key={value}>{label}</option>)}
            </Select>
          </Field>
          <TimeRangeFields from={from} to={to} onFrom={setFrom} onTo={setTo} error={formError} />
        </>}>
        <Field label="订单号" hint="支持完整编号、旧编号及日期加四位尾号"><input placeholder="例如 261126-1634" value={orderNo} onChange={(event) => setOrderNo(event.target.value)} /></Field>
        <Field label="会员 ID" error={memberDraftError || undefined}><input value={memberId} onChange={(event) => setMemberId(event.target.value)} /></Field>
        <Field label="订单状态"><EmptySelect value={status} onChange={setStatus} options={ORDER_STATUSES} optionLabel={(value) => orderLabels[value as keyof typeof orderLabels]} /></Field>
      </FilterBar>
    </Panel>
  )
  const resultPanel = (
    <Panel className="table-panel">
      <div className="list-heading"><h2 className="table-title">订单列表</h2>
        {numberedResult && <span>筛选范围共 {formatInteger(numberedResult.totalCount)} 条</span>}
      </div>
      {memberUrlError || incompleteWindow ? (
        <p className="invalid-filter" role="alert">当前筛选无效，未向服务器发送请求。</p>
      ) : (
        <>
          <PageQueryGate query={query} onResetFilters={activeFilters.length ? reset : undefined} emptyTitle="当前筛选无订单" emptyDetail="可以调整查询条件或清空筛选后重试。">
            {(page) => <OrderRows rows={page.items} recent={filters.sort === 'CREATED_DESC'} onSort={toggleSort}
              orderBase={orderBase} selected={selectedOrder?.orderNo} onPreview={layout === 'operations'
                ? (number) => setPreviewOrderNo(previewOrderNo === number ? undefined : number) : undefined} />}
          </PageQueryGate>
          {numberedResult
            ? <NumberedPager result={numberedResult} onPage={setPage} onPageSize={setPageSize} />
            : <PagePager scope={['orders', filters]} after={after} onPage={setAfter} pageSize={pageSize} onPageSize={setPageSize}
                result={cursorResult} />}
        </>
      )}
    </Panel>
  )
  const quickView = selectedOrder && (
    <Modal variant="drawer" title="订单速览" onClose={() => setPreviewOrderNo(undefined)}>
      <div className="drawer-body order-preview">
        <ReviewNavigation index={previewIndex} count={rows.length} select={index => setPreviewOrderNo(rows[index].orderNo)} />
        <div className="preview-key" key={selectedOrder.orderNo}>
          <span>订单号</span>
          <strong><CopyValue value={selectedOrder.businessNo ?? selectedOrder.orderNo} name="订单号" /></strong>
        </div>
        <dl key={selectedOrder.orderNo}>
          <div><dt>应付金额</dt><dd>{formatMinor(selectedOrder.payableAmount, selectedOrder.currency)}</dd></div>
          <div><dt>订单状态</dt><dd><Badge tone={statusTone(selectedOrder.status)}>{orderLabels[selectedOrder.status]}</Badge></dd></div>
          <div><dt>资金状态</dt><dd><Badge tone={statusTone(selectedOrder.financialStatus)}>{financialLabels[selectedOrder.financialStatus]}</Badge></dd></div>
          <div><dt>创建时间（北京时间）</dt><dd>{formatBeijingTime(selectedOrder.createdAt)}</dd></div>
          <div><dt>会员 ID</dt><dd>{selectedOrder.memberId}</dd></div>
          <div><dt>仓库 ID</dt><dd>{dash(selectedOrder.warehouseId)}</dd></div>
        </dl>
      </div>
      <footer className="modal-actions drawer-footer">
        <Button onClick={() => setPreviewOrderNo(undefined)}>关闭订单速览</Button>
        <Link className="button primary" to={`${orderBase}/${encodeURIComponent(selectedOrder.orderNo)}`}
          state={{ ordersSearch: location.search, listOrderRef: selectedOrder.orderNo, orderPreview: selectedOrder.orderNo }}>打开完整详情 <ArrowUpRight size={15} aria-hidden="true" /></Link>
      </footer>
    </Modal>
  )

  return (
    <div className="workspace orders-workspace">
      <PageHeader
        title={preview ? '订单管理' : '订单'}
        description="按订单号、会员或状态查询，可按创建时间查看最近订单。"
        actions={<>
          <SavedFilters fields="订单状态、资金状态、币种和排序"
            labels={{ status: orderLabels, financialStatus: financialLabels, currency: {}, sort: sortOptions }}
            onApply={values => {
              setStatus(values.status ?? '')
              setFinancialStatus(values.financialStatus ?? '')
              setCurrency(values.currency ?? '')
              setSort(values.sort ?? 'ID_ASC')
              setFormError('')
              apply({ ...filters, status: values.status, financialStatus: values.financialStatus,
                currency: values.currency, sort: values.sort })
            }} />
          <Button loading={exportOrders.isPending} disabled={Boolean(memberUrlError) || incompleteWindow}
          onClick={() => exportOrders.mutate()}><Download size={16} aria-hidden="true" />导出筛选结果</Button></>}
      />
      {layout === 'analytics' && <OrderReadout rows={result?.items} total={numberedResult?.totalCount}
        status={filters.status} onStatus={applyStatus} />}
      <div className="orders-surface">
        {queryPanel}
        <MutationBanner readOnly error={exportOrders.error} />
        {resultPanel}
        {quickView}
      </div>
    </div>
  )
}

function OrderReadout({ rows, total, status, onStatus }: {
  rows?: AdminOrderView[]; total?: number; status?: string; onStatus: (status: string) => void
}) {
  const statuses = new Map<AdminOrderView['status'], number>()
  for (const row of rows ?? []) statuses.set(row.status, (statuses.get(row.status) ?? 0) + 1)
  return <section className="order-readout" aria-label="订单数据摘要">
    <div><span>当前筛选订单</span><strong>{total === undefined ? '—' : formatInteger(total)}</strong></div>
    <div><span>当前页订单</span><strong>{rows ? formatInteger(rows.length) : '—'}</strong></div>
    <div className="order-distribution">
      <span>当前页订单状态分布</span>
      {statuses.size ? <><div className="distribution-bars" aria-hidden="true">
        {[...statuses].map(([status, count]) => <i key={status} data-status={status} style={{ flexGrow: count }} />)}
      </div><ul>{[...statuses].map(([value, count]) =>
        <li key={value}><Button tone="ghost" aria-pressed={status === value} onClick={() => onStatus(status === value ? '' : value)}>
          <i data-status={value} aria-hidden="true" />{orderLabels[value]} {formatInteger(count)}
        </Button></li>)}</ul></> : <span>—</span>}
    </div>
  </section>
}
