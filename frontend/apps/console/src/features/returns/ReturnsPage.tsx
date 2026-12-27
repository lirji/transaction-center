import { orderRecordListKey } from '../../shared/api/keys'
import { useDraftGuard } from '../../shared/ui/useDraftGuard'
import { focusWorkSection } from '../../shared/ui/listScroll'
import { WorkSections } from '../../components/WorkspaceNavigation'
import { NumberedPagePager } from '../../components/NumberedPager'
import { useNumberedList, pageProjection } from '../../shared/ui/useNumberedList'
import { adminReturnViewSchema } from '../../shared/api/schemas'
import { appliedFilters } from '../../shared/ui/appliedFilters'
import { InspectionForm } from './InspectionForm'
import { useState, type FormEvent } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Badge, Button, Field, PageHeader, Panel, StackForm, StateBanner } from '../../components/ui'
import { api } from '../../shared/api/client'
import { MutationBanner, PageQueryGate } from '../../shared/ui/QueryGate'
import { parseInteger, parsePositiveId } from '../../shared/api/money'
import { describeProblem } from '../../shared/api/client'
import { FormValidationError, parseMemberId, parseTimeWindow } from '../../shared/api/validate'
import { useAuth } from '../../shared/auth/useAuth'
import { TRADE_RETURN_WRITE } from '../../shared/auth/auth-context'
import { EmptySelect, FilterBar, TimeRangeFields } from '../../shared/ui/FilterBar'
import { isoFromSearch, useAdminListSearch } from '../../shared/ui/useAdminListSearch'
import { dash, formatBeijingTime } from '../../shared/ui/display'
import { ReturnRows } from './ReturnRows'

const inspectionLabel = (value: string) => value === 'OPEN' ? '待验收' : value === 'INSPECTED' ? '已验收' : value

export function ReturnsPage() {
  const auth = useAuth()
  const canWrite = auth.hasScope(TRADE_RETURN_WRITE)
  const { params, after, page, setPage, apply, remove, setAfter, pageSize, setPageSize } = useAdminListSearch()
  const [lookup, setLookup] = useState('')
  const [activeNo, setActiveNo] = useState('')
  const [orderItemId, setOrderItemId] = useState('')
  const [warehouseId, setWarehouseId] = useState('')
  const [quantity, setQuantity] = useState('')
  const [formError, setFormError] = useState('')
  const [filterError, setFilterError] = useState('')
  const [returnNoFilter, setReturnNoFilter] = useState(() => params.get('returnNo') ?? '')
  const [orderNo, setOrderNo] = useState(() => params.get('orderNo') ?? '')
  const [memberId, setMemberId] = useState(() => params.get('memberId') ?? '')
  const [itemId, setItemId] = useState(() => params.get('orderItemId') ?? '')
  const [warehouseFilter, setWarehouseFilter] = useState(() => params.get('warehouseId') ?? '')
  const [status, setStatus] = useState(() => params.get('status') ?? '')
  const [from, setFrom] = useState(() => isoFromSearch(params, 'createdFrom'))
  const [to, setTo] = useState(() => isoFromSearch(params, 'createdTo'))
  const queryClient = useQueryClient()

  const filters = {
    returnNo: params.get('returnNo') || undefined,
    orderNo: params.get('orderNo') || undefined,
    memberId: params.get('memberId') || undefined,
    orderItemId: params.get('orderItemId') || undefined,
    warehouseId: params.get('warehouseId') || undefined,
    status: params.get('status') || undefined,
    createdFrom: params.get('createdFrom') || undefined,
    createdTo: params.get('createdTo') || undefined,
  }
  const memberUrlError = filters.memberId ? (() => {
    try { parseMemberId(filters.memberId); return '' } catch { return 'memberId 须为正整数文本' }
  })() : ''
  const incompleteWindow = Boolean(filters.createdFrom) !== Boolean(filters.createdTo)

  const list = useNumberedList({
    queryKey: orderRecordListKey('admin-returns', after, pageSize, filters),
    queryFn: ({ signal }) => api.returns({ after, limit: pageSize, ...filters }, signal),
    retry: false,
    enabled: !memberUrlError && !incompleteWindow,
  }, { path: 'numbered-pages/returns', schema: adminReturnViewSchema, after: after, page: page, pageSize: pageSize, filters: filters }, pageProjection)
  const detail = useQuery({
    queryKey: ['return', activeNo],
    queryFn: ({ signal }) => api.returnByNo(activeNo, signal),
    enabled: Boolean(activeNo),
    retry: false,
  })
  const [inspecting, setInspecting] = useState(false)
  const inspection = useDraftGuard('验收信息', inspecting)
  useDraftGuard('退货申请', canWrite && Boolean(orderItemId || warehouseId || quantity))
  const create = useMutation({
    mutationFn: api.createReturn,
    onSuccess: async (resource) => {
      setOrderItemId('')
      setWarehouseId('')
      setQuantity('')
      if (!inspecting) {
        setLookup(resource.resourceNo)
        setActiveNo(resource.resourceNo)
      }
      await queryClient.invalidateQueries({ queryKey: ['return'] })
      await queryClient.invalidateQueries({ queryKey: ['admin-returns'] })
    },
  })
  function selectReturn(returnNo: string, focus = true) {
    function activate() {
      setLookup(returnNo)
      setActiveNo(returnNo)
      if (focus) focusWorkSection('return-lookup')
    }
    if (returnNo === activeNo) activate()
    else inspection.request(activate, '切换退货单会清空当前验收结果、回库数量和凭证，不会提交验收。')
  }

  function submitLookup(event: FormEvent) {
    event.preventDefault()
    selectReturn(lookup.trim(), false)
  }

  function submitCreate(event: FormEvent) {
    event.preventDefault()
    setFormError('')
    try {
      parsePositiveId(orderItemId, 'orderItemId')
      parsePositiveId(warehouseId, 'warehouseId')
      create.mutate({
        orderItemId: orderItemId.trim(),
        warehouseId: warehouseId.trim(),
        quantity: parseInteger(quantity, '数量', { min: 1 }),
      })
    } catch (cause) {
      setFormError(cause instanceof Error ? cause.message : '输入无效')
    }
  }

  function submitFilters() {
    setFilterError('')
    try {
      const window = parseTimeWindow(from, to)
      apply({
        returnNo: returnNoFilter.trim() || undefined,
        orderNo: orderNo.trim() || undefined,
        memberId: memberId.trim() ? parseMemberId(memberId) : undefined,
        orderItemId: itemId.trim() || undefined,
        warehouseId: warehouseFilter.trim() || undefined,
        status: status || undefined,
        createdFrom: window?.createdFrom,
        createdTo: window?.createdTo,
      })
    } catch (cause) {
      setFilterError(cause instanceof FormValidationError || cause instanceof Error ? cause.message : '筛选无效')
    }
  }

  function resetFilters() {
    setReturnNoFilter('')
    setOrderNo('')
    setMemberId('')
    setItemId('')
    setWarehouseFilter('')
    setStatus('')
    setFrom('')
    setTo('')
    setFilterError('')
    apply({})
  }

  const activeFilters = appliedFilters(params, remove, [
    ['退货单号', 'returnNo', () => setReturnNoFilter('')],
    ['订单号', 'orderNo', () => setOrderNo('')],
    ['会员 ID', 'memberId', () => setMemberId('')],
    ['订单明细 ID', 'orderItemId', () => setItemId('')],
    ['仓库 ID', 'warehouseId', () => setWarehouseFilter('')],
    ['验收状态', 'status', () => setStatus(''), inspectionLabel],
    ['创建时间', ['createdFrom', 'createdTo'], () => { setFrom(''); setTo('') }],
  ])

  return (
    <div className="workspace queue-workspace">
      <PageHeader
        title="退货"
        description="定位退货单并核对验收记录。实际回库以验收结果为准。"
      />
      <WorkSections sections={[{ id: 'return-queue', label: '退货记录' }, { id: 'return-lookup', label: '查询与验收记录' }, { id: 'return-apply', label: '申请退货' }, { id: 'return-inspect', label: '验收退货' }]} />
      {!canWrite ? <StateBanner tone="warn" title="当前令牌不能申请或验收退货" detail="仍可查询列表与详情。写入需要 trade.return.write。" /> : null}
      <MutationBanner error={create.error} success={create.data ? `已申请 ${create.data.resourceNo}` : undefined} />
      <Panel className="table-panel queue-results" id="return-queue" tabIndex={-1}>
        <div className="queue-heading"><h2 className="table-title">退货结果</h2><p>按退货单号、订单或验收状态定位记录。</p></div>
        <div className="queue-filter">
          <FilterBar applied={activeFilters}
            onSubmit={submitFilters} onReset={resetFilters} invalid={Boolean(filterError) || incompleteWindow}
            activeAdvanced={[filters.orderItemId, filters.warehouseId, filters.createdFrom || filters.createdTo].filter(Boolean).length}
            advanced={<>
              <Field label="订单明细 ID"><input value={itemId} onChange={(event) => setItemId(event.target.value)} /></Field>
              <Field label="仓库 ID"><input value={warehouseFilter} onChange={(event) => setWarehouseFilter(event.target.value)} /></Field>
              <TimeRangeFields from={from} to={to} onFrom={setFrom} onTo={setTo} error={filterError} />
            </>}>
            <Field label="退货单号"><input value={returnNoFilter} onChange={(event) => setReturnNoFilter(event.target.value)} /></Field>
            <Field label="订单号"><input value={orderNo} onChange={(event) => setOrderNo(event.target.value)} /></Field>
            <Field label="会员 ID"><input value={memberId} onChange={(event) => setMemberId(event.target.value)} /></Field>
            <Field label="验收状态"><EmptySelect value={status} onChange={setStatus} options={['OPEN', 'INSPECTED']} optionLabel={inspectionLabel} /></Field>
          </FilterBar>
        </div>
        {memberUrlError || incompleteWindow ? (
          <p className="invalid-filter" role="alert">当前筛选无效，请检查或清空筛选条件。</p>
        ) : (
          <>
            <PageQueryGate query={list} onResetFilters={activeFilters.length ? resetFilters : undefined} emptyTitle="没有退货申请" emptyDetail="当前筛选没有退货记录。">
              {(page) => <ReturnRows rows={page.items} onSelect={selectReturn} />}
            </PageQueryGate>
            <NumberedPagePager numbered={list.numbered} onNumber={setPage} scope={['returns', filters]} after={after} onPage={setAfter} pageSize={pageSize} onPageSize={setPageSize}
              result={list.isSuccess ? list.data : undefined} />
          </>
        )}
      </Panel>
      <div className="returns-operations">
        <Panel id="return-lookup" tabIndex={-1}>
          <h2>按单号查询</h2>
          <StackForm onSubmit={submitLookup} actions={<Button tone="primary" type="submit">读取</Button>}>
            <Field label="退货单号"><input value={lookup} onChange={(event) => setLookup(event.target.value)} /></Field>
          </StackForm>
          {detail.isFetching ? <StateBanner tone="loading" title="正在读取退货" detail="正在查找当前退货单及验收记录。" /> : null}
          {detail.isError ? <StateBanner tone="error" title={describeProblem(detail.error).title} detail={describeProblem(detail.error).detail} /> : null}
          {detail.data ? (
            <dl className="kv">
              <dt>申请</dt><dd className="mono">{detail.data.businessNo ?? detail.data.returnNo}</dd>
              <dt>订单</dt><dd className="mono">{detail.data.orderBusinessNo ?? detail.data.orderNo}</dd>
              <dt>会员</dt><dd className="mono">{detail.data.memberId}</dd>
              <dt>订单明细 ID</dt><dd className="mono">{detail.data.orderItemId}</dd><dt>仓库 ID</dt><dd className="mono">{detail.data.warehouseId}</dd>
              <dt>数量</dt><dd>{detail.data.quantity}</dd>
              <dt>状态</dt><dd><Badge>{inspectionLabel(detail.data.status)}</Badge></dd>
              <dt>版本</dt><dd className="mono">{detail.data.version}</dd>
              <dt>实收号</dt><dd>{detail.data.inspection?.businessNo ?? detail.data.receiptNo ?? '尚未验收'}</dd>
              <dt>读取时间（北京时间）</dt><dd className="mono">{formatBeijingTime(detail.data.observedAt)}</dd>
              {detail.data.inspection ? (
                <>
                  <dt>验收数量</dt><dd>{detail.data.inspection.receivedQuantity}</dd><dt>回库数量</dt><dd>{detail.data.inspection.restockQuantity}</dd>
                  <dt>登记时间（北京时间）</dt><dd className="mono">{formatBeijingTime(detail.data.inspection.recordedAt)}</dd>
                  <dt>验收实收</dt><dd className="mono">{detail.data.inspection.businessNo ?? detail.data.inspection.receiptNo}</dd>
                </>
              ) : <><dt>验收</dt><dd>{dash(null)}</dd></>}
            </dl>
          ) : null}
        </Panel>
        <Panel id="return-apply" inert={create.isPending} tabIndex={-1}>
          <h2>申请退货</h2>
          <StackForm onSubmit={submitCreate} actions={<Button tone="primary" type="submit" loading={create.isPending} disabled={!canWrite}>申请</Button>}>
            <Field label="订单明细 ID" error={formError}><input value={orderItemId} onChange={(event) => setOrderItemId(event.target.value)} required /></Field>
            <Field label="仓库 ID"><input value={warehouseId} onChange={(event) => setWarehouseId(event.target.value)} required /></Field>
            <Field label="申请数量"><input value={quantity} onChange={(event) => setQuantity(event.target.value)} required /></Field>
          </StackForm>
        </Panel>
        {inspection.dialog}
        <Panel id="return-inspect" tabIndex={-1}>
          <h2>验收</h2>
          {detail.data && !detail.isError
            ? <InspectionForm key={JSON.stringify([detail.data.returnNo, detail.data.version])}
              row={detail.data} lookup={activeNo} canWrite={canWrite} onDirty={setInspecting} />
            : <p>选择一笔退货记录后填写验收结果。</p>}
        </Panel>
      </div>
    </div>
  )
}
