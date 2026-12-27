import { ReviewDrawer } from '../../components/ReviewDrawer'
import { operationLabel } from '../../shared/ui/operationLabels'
import { NumberedPagePager } from '../../components/NumberedPager'
import { useNumberedList, pageProjection } from '../../shared/ui/useNumberedList'
import { appliedFilters } from '../../shared/ui/appliedFilters'
import { Select } from '../../components/Select'
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { Badge, Button, Field, PageHeader, Panel, DataTable, CopyValue } from '../../components/ui'
import { api, type AdminJobView } from '../../shared/api/client'
import { FormValidationError, parseTimeWindow } from '../../shared/api/validate'
import { PageQueryGate } from '../../shared/ui/QueryGate'
import { EmptySelect, FilterBar, TimeRangeFields } from '../../shared/ui/FilterBar'
import { isoFromSearch, useAdminListSearch, useListLinkState } from '../../shared/ui/useAdminListSearch'
import { statusTone, formatBeijingTime } from '../../shared/ui/display'
import { jobStatusSchema, jobTypeSchema, adminJobViewSchema } from '../../shared/api/schemas'

const JOB_TYPES = jobTypeSchema.options
const JOB_STATUSES = jobStatusSchema.options

export function JobRows({ rows }: { rows: AdminJobView[] }) {
  const listState = useListLinkState('/jobs')
  const [preview, setPreview] = useState<string>()
  const index = rows.findIndex(row => row.jobId === preview)
  const current = rows[index]
  return (
    <>
    <div className="channel-counts">
      <span>本页 {rows.length} 条</span>
      <Badge tone="warn">待复核 {rows.filter(row => row.status === 'REVIEW').length}</Badge>
      <Badge>租约过期 {rows.filter(row => row.leaseExpired).length}</Badge>
    </div>
    <DataTable label="任务列表" className="trade-list-table pin-key">
      <thead><tr><th>任务编号</th><th>任务类型</th><th>状态</th><th>尝试次数</th><th>租约过期</th><th className="time-cell">下次运行（北京时间）</th><th>最近错误</th><th className="time-cell">更新时间（北京时间）</th><th>操作</th></tr></thead>
      <tbody>
        {rows.map((row) => (
          <tr key={row.jobId} className={current === row ? 'selected-order' : undefined}>
            <td><CopyValue value={row.jobId} name="任务编号"><Link to={`/jobs/${encodeURIComponent(row.jobId)}`} state={listState} className="mono">{row.jobId}</Link></CopyValue></td>
            <td className="mono">{operationLabel(row.jobType)}</td>
            <td><Badge tone={statusTone(row.status)}>{operationLabel(row.status)}</Badge></td>
            <td>{row.attempts}</td>
            <td>{row.leaseExpired ? '是' : '否'}</td>
            <td className="time-cell">{formatBeijingTime(row.nextRunAt)}</td><td>{row.lastError ?? '—'}</td><td className="time-cell">{formatBeijingTime(row.updatedAt)}</td>
            <td className="row-action-cell"><Button tone="ghost" aria-haspopup="dialog" onClick={() => setPreview(row.jobId)}>任务速览</Button></td>
          </tr>
        ))}
      </tbody>
    </DataTable>
    {current && <ReviewDrawer title={operationLabel(current.jobType)} description="任务速览"
      index={index} count={rows.length} select={i => setPreview(rows[i].jobId)} close={() => setPreview(undefined)}
      footer={<Link className="button primary" to={`/jobs/${encodeURIComponent(current.jobId)}`} state={listState}>查看任务详情</Link>}>
      <div><dt>任务状态</dt><dd><Badge tone={statusTone(current.status)}>{operationLabel(current.status)}</Badge></dd></div>
      <div><dt>任务编号</dt><dd><CopyValue value={current.jobId} name="任务编号" /></dd></div>
      <div><dt>尝试次数</dt><dd>{current.attempts}</dd></div>
      <div><dt>最近错误</dt><dd>{current.lastError ?? '—'}</dd></div>
      <div><dt>租约到期（北京时间）</dt><dd>{formatBeijingTime(current.leaseUntil)} {current.leaseExpired && <Badge tone="warn">已过期</Badge>}</dd></div>
      <div><dt>更新时间（北京时间）</dt><dd>{formatBeijingTime(current.updatedAt)}</dd></div>
    </ReviewDrawer>}
    </>
  )
}

export function JobsPage() {
  const { params, after, page, setPage, apply, remove, setAfter, pageSize, setPageSize } = useAdminListSearch()
  const [callbackNo, setCallbackNo] = useState(() => params.get('callbackNo') ?? '')
  const [jobType, setJobType] = useState(() => params.get('jobType') ?? '')
  const [status, setStatus] = useState(() => params.get('status') ?? '')
  const [leaseExpired, setLeaseExpired] = useState(() => params.get('leaseExpired') ?? '')
  const [from, setFrom] = useState(() => isoFromSearch(params, 'createdFrom'))
  const [to, setTo] = useState(() => isoFromSearch(params, 'createdTo'))
  const [formError, setFormError] = useState('')
  const filters = {
    callbackNo: params.get('callbackNo') || undefined,
    jobType: params.get('jobType') || undefined,
    status: params.get('status') || undefined,
    leaseExpired: params.get('leaseExpired') === 'true' ? true : params.get('leaseExpired') === 'false' ? false : undefined,
    createdFrom: params.get('createdFrom') || undefined,
    createdTo: params.get('createdTo') || undefined,
  }
  const incompleteWindow = Boolean(filters.createdFrom) !== Boolean(filters.createdTo)
  const query = useNumberedList({
    queryKey: ['admin-jobs', after, pageSize, filters],
    queryFn: ({ signal }) => api.jobs({ after, limit: pageSize, ...filters }, signal),
    retry: false,
    enabled: !incompleteWindow,
  }, { path: 'numbered-pages/jobs', schema: adminJobViewSchema, after: after, page: page, pageSize: pageSize, filters: filters }, pageProjection)

  function submit() {
    setFormError('')
    try {
      const window = parseTimeWindow(from, to)
      apply({
        callbackNo: callbackNo.trim() || undefined,
        jobType: jobType || undefined,
        status: status || undefined,
        leaseExpired: leaseExpired || undefined,
        createdFrom: window?.createdFrom,
        createdTo: window?.createdTo,
      })
    } catch (cause) {
      setFormError(cause instanceof FormValidationError || cause instanceof Error ? cause.message : '筛选无效')
    }
  }

  function resetFilters() {
    setCallbackNo('')
    setJobType('')
    setStatus('')
    setLeaseExpired('')
    setFrom('')
    setTo('')
    setFormError('')
    apply({})
  }

  const activeFilters = appliedFilters(params, remove, [
    ['回调接收号', 'callbackNo', () => setCallbackNo('')],
    ['任务类型', 'jobType', () => setJobType(''), operationLabel],
    ['状态', 'status', () => setStatus(''), operationLabel],
    ['租约过期', 'leaseExpired', () => setLeaseExpired(''), (value) => value === 'true' ? '已过期' : '未过期'],
    ['创建时间', ['createdFrom', 'createdTo'], () => { setFrom(''); setTo('') }],
  ])

  return (
    <div className="workspace queue-workspace">
      <PageHeader
        title="任务"
        description="查看任务执行、回调来源和租约。此处仅支持查询。"
      />
      <Panel className="table-panel queue-results">
        <div className="queue-heading"><h2 className="table-title">任务列表</h2><p>核对任务执行、回调来源和租约状态。</p></div>
        <div className="queue-filter">
          <div className="queue-actions" role="group" aria-label="任务租约">
            <Button aria-pressed={filters.leaseExpired === undefined} onClick={() => {
              setLeaseExpired('')
              setFormError('')
              apply({ ...filters, leaseExpired: undefined })
            }}>全部任务</Button>
            <Button aria-pressed={filters.leaseExpired === true} onClick={() => {
              setLeaseExpired('true')
              setFormError('')
              apply({ ...filters, leaseExpired: 'true' })
            }}>租约已过期</Button>
          </div>
          <div className="queue-actions" role="group" aria-label="任务状态">
            {['', ...JOB_STATUSES].map(value => <Button key={value} aria-pressed={(filters.status ?? '') === value}
              onClick={() => {
                setStatus(value)
                setFormError('')
                apply({ ...filters, status: value || undefined, leaseExpired: params.get('leaseExpired') ?? undefined })
              }}>{value ? operationLabel(value) : '全部状态'}</Button>)}
          </div>
          <FilterBar applied={activeFilters}
            onSubmit={submit} onReset={resetFilters} invalid={Boolean(formError) || incompleteWindow}
            activeAdvanced={[params.get('leaseExpired'), filters.createdFrom || filters.createdTo].filter(Boolean).length}
            advanced={<>
              <Field label="租约过期">
              <Select value={leaseExpired} onChange={(value) => setLeaseExpired(value)}>
                <option value="">全部</option>
                <option value="true">已过期</option>
                <option value="false">未过期</option>
              </Select>
            </Field>
              <TimeRangeFields from={from} to={to} onFrom={setFrom} onTo={setTo} error={formError} />
            </>}>
            <Field label="回调接收号"><input value={callbackNo} onChange={(event) => setCallbackNo(event.target.value)} /></Field>
            <Field label="任务类型"><EmptySelect value={jobType} onChange={setJobType} options={JOB_TYPES} optionLabel={operationLabel} /></Field>
            <Field label="状态"><EmptySelect value={status} onChange={setStatus} options={JOB_STATUSES} optionLabel={operationLabel} /></Field>
          </FilterBar>
        </div>
        {incompleteWindow ? (
          <p className="invalid-filter" role="alert">当前筛选无效，请检查或清空筛选条件。</p>
        ) : (
          <>
            <PageQueryGate query={query} onResetFilters={activeFilters.length ? resetFilters : undefined} emptyTitle="没有任务" emptyDetail="当前筛选没有任务记录。">
              {(page) => <JobRows rows={page.items} />}
            </PageQueryGate>
            <NumberedPagePager numbered={query.numbered} onNumber={setPage} scope={['jobs', filters]} after={after} onPage={setAfter} pageSize={pageSize} onPageSize={setPageSize}
              result={query.isSuccess ? query.data : undefined} />
          </>
        )}
      </Panel>
    </div>
  )
}