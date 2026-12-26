import { RefundPolicyModal } from './RefundPolicyModal'
import { refundListKey } from '../../shared/api/keys'
import { NumberedCursorPager } from '../../components/NumberedPager'
import { refundQueueItemSchema } from '../../shared/api/schemas'
import { useLocalListPage, useNumberedList, pageItems } from '../../shared/ui/useNumberedList'
import { appliedFilters } from '../../shared/ui/appliedFilters'
import { usePageSize } from '../../shared/ui/usePageSize'
import { Select } from '../../components/Select'
import { useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Button, Field, PageHeader, Panel, StateBanner } from '../../components/ui'
import { api, type RefundQueueItem } from '../../shared/api/client'
import { QueryGate } from '../../shared/ui/QueryGate'
import { FormValidationError, parseMemberId, parseTimeWindow } from '../../shared/api/validate'
import { FilterBar, TimeRangeFields } from '../../shared/ui/FilterBar'
import { isoFromSearch } from '../../shared/ui/useAdminListSearch'
import { RefundRows } from './RefundRows'
import { refundLabels } from './refundStatus'

const STATUSES = ['ALL', 'PENDING_APPROVAL', 'READY', 'SUBMITTED', 'SUCCEEDED', 'FAILED', 'REJECTED', 'EXPIRED'] as const
const PRESETS = ['PENDING_APPROVAL', 'SUBMITTED', 'SUCCEEDED', 'EXPIRED', 'ALL'] as const
const statusLabel = (value: typeof STATUSES[number]) => value === 'ALL' ? '全部' : refundLabels[value]

export function RefundsPage() {
  const [params, setParams] = useSearchParams()
  const status = STATUSES.find((value) => value === params.get('status')) ?? 'PENDING_APPROVAL'
  const [after, setAfter, page, setPage] = useLocalListPage<string>('0')
  const [pageSize, setPageSize] = usePageSize('refunds', 20, () => setAfter('0'))
  const [approvalNo, setApprovalNo] = useState(() => params.get('approvalNo') ?? '')
  const [refundNo, setRefundNo] = useState(() => params.get('refundNo') ?? '')
  const [orderNo, setOrderNo] = useState(() => params.get('orderNo') ?? '')
  const [memberId, setMemberId] = useState(() => params.get('memberId') ?? '')
  const [from, setFrom] = useState(() => isoFromSearch(params, 'createdFrom'))
  const [to, setTo] = useState(() => isoFromSearch(params, 'createdTo'))
  const [businessFrom, setBusinessFrom] = useState(() => isoFromSearch(params, 'approvalDeadlineFrom'))
  const [businessTo, setBusinessTo] = useState(() => isoFromSearch(params, 'approvalDeadlineTo'))
  const [policyOpen, setPolicyOpen] = useState(false)
  const [filterError, setFilterError] = useState('')

  const filters = {
    status,
    approvalNo: params.get('approvalNo') || undefined,
    refundNo: params.get('refundNo') || undefined,
    orderNo: params.get('orderNo') || undefined,
    memberId: params.get('memberId') || undefined,
    createdFrom: params.get('createdFrom') || undefined,
    createdTo: params.get('createdTo') || undefined,
    approvalDeadlineFrom: params.get('approvalDeadlineFrom') || undefined,
    approvalDeadlineTo: params.get('approvalDeadlineTo') || undefined,
  }
  const memberUrlError = filters.memberId ? (() => {
    try { parseMemberId(filters.memberId); return '' } catch { return 'memberId 须为正整数文本' }
  })() : ''
  const incompleteWindow = Boolean(filters.createdFrom) !== Boolean(filters.createdTo) ||
    Boolean(filters.approvalDeadlineFrom) !== Boolean(filters.approvalDeadlineTo)

  const queue = useNumberedList({
    queryKey: refundListKey(filters, after, pageSize),
    queryFn: ({ signal }) => api.refunds({ ...filters, after, limit: pageSize }, signal),
    retry: false,
    enabled: !memberUrlError && !incompleteWindow,
  }, { path: 'numbered-pages/refunds', schema: refundQueueItemSchema, after: after, page: page, pageSize: pageSize, filters: filters }, pageItems)

  function submitFilters() {
    setFilterError('')
    try {
      const window = parseTimeWindow(from, to)
      const businessWindow = parseTimeWindow(businessFrom, businessTo)
      const search = new URLSearchParams()
      search.set('status', status)
      if (approvalNo.trim()) search.set('approvalNo', approvalNo.trim())
      if (refundNo.trim()) search.set('refundNo', refundNo.trim())
      if (orderNo.trim()) search.set('orderNo', orderNo.trim())
      if (memberId.trim()) search.set('memberId', parseMemberId(memberId))
      if (window) {
        search.set('createdFrom', window.createdFrom)
        search.set('createdTo', window.createdTo)
      }
      if (businessWindow) {
        search.set('approvalDeadlineFrom', businessWindow.createdFrom)
        search.set('approvalDeadlineTo', businessWindow.createdTo)
      }
      setAfter('0')
      setParams(search, { replace: true })
    } catch (cause) {
      setFilterError(cause instanceof FormValidationError || cause instanceof Error ? cause.message : '筛选无效')
    }
  }

  function changeStatus(next: string) {
    const search = new URLSearchParams(params)
    search.set('status', next)
    search.delete('after')
    setAfter('0')
    setParams(search, { replace: true })
  }

  function remove(keys: string[]) {
    const next = new URLSearchParams(params)
    keys.forEach((key) => next.delete(key))
    setAfter('0')
    setParams(next, { replace: true })
  }

  function resetFilters() {
    setApprovalNo('')
    setRefundNo('')
    setOrderNo('')
    setMemberId('')
    setFrom('')
    setTo('')
    setBusinessFrom('')
    setBusinessTo('')
    setFilterError('')
    setAfter('0')
    setParams({}, { replace: true })
  }

  const activeFilters = appliedFilters(params, remove, [
    ['状态', 'status', () => setFilterError(''), (value) => STATUSES.includes(value as typeof status) ? statusLabel(value as typeof status) : value],
    ['审批单号', 'approvalNo', () => setApprovalNo('')],
    ['退款单号', 'refundNo', () => setRefundNo('')],
    ['订单号', 'orderNo', () => setOrderNo('')],
    ['会员 ID', 'memberId', () => setMemberId('')],
    ['申请时间', ['createdFrom', 'createdTo'], () => { setFrom(''); setTo(''); setFilterError('') }],
    ['审批截止', ['approvalDeadlineFrom', 'approvalDeadlineTo'], () => { setBusinessFrom(''); setBusinessTo(''); setFilterError('') }],
  ])

  return (
    <div className="workspace queue-workspace">
      <PageHeader
        title="退款"
        description="查询退款进度、审批截止时间及关联订单。"
        actions={<Button aria-haspopup="dialog" onClick={() => setPolicyOpen(true)}>退款政策</Button>}
      />
      <StateBanner tone="info" title="不能在此批准退款" detail="审批结果由独立审批流程签收，可在此查询退款进度。" />
      <div className="section-gap">
        <Panel className="table-panel queue-results">
          <div className="queue-heading"><h2 className="table-title">退款列表</h2><p>按阶段追踪退款和审批结果。</p></div>
          <div className="queue-filter">
            <div className="queue-actions" role="group" aria-label="退款队列">
              {PRESETS.map((value) => <Button key={value} aria-pressed={status === value} onClick={() => changeStatus(value)}>{statusLabel(value)}</Button>)}
            </div>
            <FilterBar applied={activeFilters} onSubmit={submitFilters} onReset={resetFilters} invalid={Boolean(filterError) || incompleteWindow}
              activeAdvanced={[filters.approvalNo, filters.memberId, filters.createdFrom || filters.createdTo, filters.approvalDeadlineFrom || filters.approvalDeadlineTo].filter(Boolean).length}
              advanced={<>
                <Field label="审批单号"><input value={approvalNo} onChange={(event) => setApprovalNo(event.target.value)} /></Field>
                <Field label="会员 ID"><input value={memberId} onChange={(event) => setMemberId(event.target.value)} /></Field>
                <TimeRangeFields labelPrefix="申请" from={from} to={to} onFrom={setFrom} onTo={setTo} error={filterError} />
                  <TimeRangeFields labelPrefix="审批截止" from={businessFrom} to={businessTo} onFrom={setBusinessFrom} onTo={setBusinessTo} />
              </>}>
              <Field label="状态">
                <Select value={status} onChange={(value) => changeStatus(value)}>
                  {STATUSES.map((item) => <option key={item} value={item}>{statusLabel(item)}</option>)}
                </Select>
              </Field>
              <Field label="退款单号"><input value={refundNo} onChange={(event) => setRefundNo(event.target.value)} /></Field>
              <Field label="订单号"><input value={orderNo} onChange={(event) => setOrderNo(event.target.value)} /></Field>
            </FilterBar>
          </div>
          {memberUrlError || incompleteWindow ? (
            <p className="invalid-filter" role="alert">当前筛选无效，请检查或清空筛选条件。</p>
          ) : (
            <>
              <QueryGate query={queue} onResetFilters={activeFilters.length ? resetFilters : undefined} emptyTitle="队列为空" emptyDetail="当前状态下没有退款单。">
                {(rows: RefundQueueItem[]) => <RefundRows rows={rows} />}
              </QueryGate>
              <NumberedCursorPager numbered={queue.numbered} onNumber={setPage} scope={['refunds', filters]} after={after} onPage={setAfter} pageSize={pageSize} onPageSize={setPageSize}
                rows={queue.isSuccess ? queue.data : undefined} getCursor={(row) => row.cursor} />
            </>
          )}
        </Panel>
      </div>
      {policyOpen && <RefundPolicyModal onClose={() => setPolicyOpen(false)} />}
    </div>
  )
}
