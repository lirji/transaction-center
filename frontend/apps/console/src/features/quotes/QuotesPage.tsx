import { NumberedPagePager } from '../../components/NumberedPager'
import { useNumberedList, pageProjection } from '../../shared/ui/useNumberedList'
import { adminQuoteViewSchema } from '../../shared/api/schemas'
import { appliedFilters } from '../../shared/ui/appliedFilters'
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { Badge, Field, PageHeader, Panel, DataTable, CopyValue } from '../../components/ui'
import { api, type AdminQuoteView } from '../../shared/api/client'
import { formatMinorAmount } from '../../shared/api/money'
import { FormValidationError, parseMemberId, parseTimeWindow } from '../../shared/api/validate'
import { PageQueryGate } from '../../shared/ui/QueryGate'
import { FilterBar, TimeRangeFields } from '../../shared/ui/FilterBar'
import { formatBeijingTime } from '../../shared/ui/display'
import { isoFromSearch, useAdminListSearch, useListLinkState } from '../../shared/ui/useAdminListSearch'

export function QuoteRows({ rows, observedAt }: { rows: AdminQuoteView[]; observedAt?: string }) {
  const listState = useListLinkState('/quotes')
  return (
    <DataTable label="报价列表" className="trade-list-table pin-key">
      <thead><tr><th>报价号</th><th>会员 ID</th><th className="numeric-cell">应付金额</th><th className="currency-cell">币种</th><th>报价策略</th><th className="time-cell">创建时间（北京时间）</th><th className="time-cell">有效至（北京时间）</th><th>有效性</th></tr></thead>
      <tbody>
        {rows.map((row) => {
          const expired = observedAt ? Date.parse(observedAt) >= Date.parse(row.expiresAt) : undefined
          return (
            <tr key={row.quoteId}>
              <td><CopyValue value={row.businessNo ?? row.quoteId} name="报价号"><Link to={`/quotes/${encodeURIComponent(row.quoteId)}`} state={listState} className="mono">{row.businessNo ?? row.quoteId}</Link></CopyValue></td>
              <td className="mono">{row.memberId}</td>
              <td className="numeric-cell">{formatMinorAmount(row.payableAmount)}</td>
              <td className="currency-cell">{row.currency}</td>
              <td className="mono">{row.pricingPolicy}</td>
              <td className="time-cell">{formatBeijingTime(row.createdAt)}</td>
              <td className="time-cell">{formatBeijingTime(row.expiresAt)}</td>
              <td>{expired === undefined ? '—' : <Badge tone={expired ? 'warn' : 'good'}>{expired ? '已过期' : '有效'}</Badge>}</td>
            </tr>
          )
        })}
      </tbody>
    </DataTable>
  )
}

export function QuotesPage() {
  const { params, after, page, setPage, apply, remove, setAfter, pageSize, setPageSize } = useAdminListSearch()
  const [quoteId, setQuoteId] = useState(() => params.get('quoteId') ?? '')
  const [memberId, setMemberId] = useState(() => params.get('memberId') ?? '')
  const [from, setFrom] = useState(() => isoFromSearch(params, 'createdFrom'))
  const [to, setTo] = useState(() => isoFromSearch(params, 'createdTo'))
  const [formError, setFormError] = useState('')
  const filters = {
    quoteId: params.get('quoteId') || undefined,
    memberId: params.get('memberId') || undefined,
    createdFrom: params.get('createdFrom') || undefined,
    createdTo: params.get('createdTo') || undefined,
  }
  const memberUrlError = filters.memberId ? (() => {
    try { parseMemberId(filters.memberId); return '' } catch { return 'memberId 须为正整数文本' }
  })() : ''
  const incompleteWindow = Boolean(filters.createdFrom) !== Boolean(filters.createdTo)
  const query = useNumberedList({
    queryKey: ['admin-quotes', after, pageSize, filters],
    queryFn: ({ signal }) => api.quotes({ after, limit: pageSize, ...filters }, signal),
    retry: false,
    enabled: !memberUrlError && !incompleteWindow,
  }, { path: 'numbered-pages/quotes', schema: adminQuoteViewSchema, after: after, page: page, pageSize: pageSize, filters: filters }, pageProjection)

  function submit() {
    setFormError('')
    try {
      const window = parseTimeWindow(from, to)
      apply({
        quoteId: quoteId.trim() || undefined,
        memberId: memberId.trim() ? parseMemberId(memberId) : undefined,
        createdFrom: window?.createdFrom,
        createdTo: window?.createdTo,
      })
    } catch (cause) {
      setFormError(cause instanceof FormValidationError || cause instanceof Error ? cause.message : '筛选无效')
    }
  }

  function resetFilters() {
    setQuoteId('')
    setMemberId('')
    setFrom('')
    setTo('')
    setFormError('')
    apply({})
  }

  const activeFilters = appliedFilters(params, remove, [
    ['报价号', 'quoteId', () => setQuoteId('')],
    ['会员 ID', 'memberId', () => setMemberId('')],
    ['创建时间', ['createdFrom', 'createdTo'], () => { setFrom(''); setTo('') }],
  ])

  return (
    <div className="workspace queue-workspace">
      <PageHeader
        title="报价"
        description="按读取时刻核对报价是否过期。下单时仍需校验库存和交易条件。"
      />
      <Panel className="table-panel queue-results">
        <div className="queue-heading"><h2 className="table-title">报价列表</h2><p>按报价号核对冻结价格和有效时间。</p></div>
        <div className="queue-filter">
          <FilterBar applied={activeFilters}
            onSubmit={submit} onReset={resetFilters} invalid={Boolean(formError) || incompleteWindow}
            activeAdvanced={[filters.createdFrom || filters.createdTo].filter(Boolean).length}
            advanced={<>
              <TimeRangeFields from={from} to={to} onFrom={setFrom} onTo={setTo} error={formError} />
            </>}>
            <Field label="报价号"><input value={quoteId} onChange={(event) => setQuoteId(event.target.value)} /></Field>
            <Field label="会员 ID"><input value={memberId} onChange={(event) => setMemberId(event.target.value)} /></Field>
          </FilterBar>
        </div>
        {memberUrlError || incompleteWindow ? (
          <p className="invalid-filter" role="alert">当前筛选无效，请检查或清空筛选条件。</p>
        ) : (
          <>
            <PageQueryGate query={query} onResetFilters={activeFilters.length ? resetFilters : undefined} emptyTitle="没有报价" emptyDetail="当前筛选没有报价记录。">
              {(page) => <QuoteRows rows={page.items} observedAt={page.observedAt} />}
            </PageQueryGate>
            <NumberedPagePager numbered={query.numbered} onNumber={setPage} scope={['quotes', filters]} after={after} onPage={setAfter} pageSize={pageSize} onPageSize={setPageSize}
              result={query.isSuccess ? query.data : undefined} />
          </>
        )}
      </Panel>
    </div>
  )
}
