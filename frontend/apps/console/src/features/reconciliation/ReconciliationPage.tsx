import { useDraftGuard } from '../../shared/ui/useDraftGuard'
import { OperationsReview } from '../OperationsReview'
import { operationLabel } from '../../shared/ui/operationLabels'
import { WorkSections } from '../../components/WorkspaceNavigation'
import { NumberedCursorPager } from '../../components/NumberedPager'
import { reconciliationCaseSchema, reconciliationOperationSchema } from '../../shared/api/schemas'
import { useNumberedList, pageItems } from '../../shared/ui/useNumberedList'
import { useQueueSearch } from '../../shared/ui/useQueueSearch'
import { Select } from '../../components/Select'
import { useState } from 'react'
import { AuditRowNotice, HistoryLink } from '../../components/AuditNavigation'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Badge, Button, Field, Modal, PageHeader, Panel, StateBanner, DataTable } from '../../components/ui'
import { api, isVersionConflict, isUncertainWrite, type ReconciliationCase } from '../../shared/api/client'
import { MutationBanner, QueryGate } from '../../shared/ui/QueryGate'
import { useAuth } from '../../shared/auth/useAuth'
import { TRADE_RECONCILIATION_QUERY } from '../../shared/auth/auth-context'
import { formatBeijingTime } from '../../shared/ui/display'

const queueStates = ['OPEN', 'PROCESSING', 'CLOSED'] as const

export function ReconciliationPage() {
  const auth = useAuth()
  const canQuery = auth.hasScope(TRADE_RECONCILIATION_QUERY)
  const { state, setState, number, setNumber, after, setAfter, page, setPage, pageSize, setPageSize } =
    useQueueSearch('recon-cases', queueStates)
  const { state: opState, setState: setOpState, number: operationNumber, setNumber: setOperationNumber,
    after: opAfter, setAfter: setOpAfter, page: operationPage, setPage: setOperationPage,
    pageSize: operationSize, setPageSize: setOperationSize } =
    useQueueSearch('recon-operations', ['REVIEW', 'QUEUED', 'RUNNING', 'RESULT_ACCEPTED'], 'op')
  const [queryNumber, setQueryNumber] = useState(number)
  const [operationInput, setOperationInput] = useState(operationNumber)
  const [selected, setSelected] = useState<ReconciliationCase>()
  const [action, setAction] = useState<'QUERY_PAYMENT' | 'QUERY_REFUND'>('QUERY_PAYMENT')
  const [reason, setReason] = useState('')
  const [ticketRef, setTicketRef] = useState('')
  const queryClient = useQueryClient()
  const cases = useNumberedList({ refetchOnMount: 'always', queryKey: ['recon-cases', state, after, pageSize, number], queryFn: ({ signal }) => api.reconciliationCases(state, after, pageSize, number || undefined, signal) }, { path: 'numbered-operations/reconciliation-cases', schema: reconciliationCaseSchema, after: after, page: page, pageSize: pageSize, filters: { state, number: number || undefined } }, pageItems)
  const operations = useNumberedList({ queryKey: ['recon-ops', opState, opAfter, operationSize, operationNumber], enabled: cases.isFetched, queryFn: ({ signal }) => api.reconciliationOperations(opState, opAfter, operationSize, operationNumber || undefined, signal) }, { path: 'numbered-operations/reconciliation-operations', schema: reconciliationOperationSchema, after: opAfter, page: operationPage, pageSize: operationSize, filters: { state: opState, number: operationNumber || undefined } }, pageItems)
  const queryCase = useMutation({
    mutationFn: (payload: { caseNo: string; expectedVersion: number; action: 'QUERY_PAYMENT' | 'QUERY_REFUND'; reason: string; ticketRef: string }) =>
      api.queryReconciliationCase(payload.caseNo, { expectedVersion: payload.expectedVersion, action: payload.action, reason: payload.reason, ticketRef: payload.ticketRef }),
    onSuccess: async () => {
      setSelected(undefined)
      setReason('')
      setTicketRef('')
      await queryClient.invalidateQueries({ queryKey: ['recon-ops'] })
      await queryClient.invalidateQueries({ queryKey: ['recon-cases'] })
    },
    onError: async error => {
      if (isVersionConflict(error) || isUncertainWrite(error)) {
        await Promise.all(['recon-cases', 'recon-ops'].map(key => queryClient.invalidateQueries({ queryKey: [key] })))
      }
    },
  })

  const live = cases.data?.find(row => row.caseNo === selected?.caseNo)
  const stale = !live || live.version !== selected?.version || live.status !== selected?.status || live.status === 'CLOSED'
  const checkFirst = stale || isVersionConflict(queryCase.error) || isUncertainWrite(queryCase.error)
  const blocked = !canQuery || checkFirst || cases.isError || cases.isFetching || queryCase.isPending || !reason.trim() || !ticketRef.trim()
  const guard = useDraftGuard('查单申请', Boolean(selected && (reason || ticketRef || action !== 'QUERY_PAYMENT')))
  function closeAction() {
    if (queryCase.isPending) return
    guard.request(() => {
      setSelected(undefined)
      setReason('')
      setTicketRef('')
    })
  }

  return (
    <div className="workspace queue-workspace">
      <PageHeader
        title="对账差异"
        description="核对账务差异，追踪原渠道只查单的受理和执行结果。"
      />
      <WorkSections sections={[{ id: 'reconciliation-queue', label: '差异队列' }, { id: 'reconciliation-history', label: '查单作业' }]} />
      {!canQuery ? <StateBanner tone="warn" title="当前令牌不能只查单" detail="仍可浏览差异列表。写入需要 trade.reconciliation.query。" /> : null}
      <MutationBanner accepted error={queryCase.error} success={queryCase.data ? `查询已排队，操作编号 ${queryCase.data.businessNo ?? queryCase.data.operationNo}` : undefined} />
      <Panel className="table-panel queue-results" id="reconciliation-queue" tabIndex={-1}>
        <div className="queue-heading"><h2 className="table-title">差异队列</h2><p>按差异状态查看待处置记录，或使用编号精确定位。</p></div>
        <div className="queue-filter queue-filter-inline">
          <form className="action-bar" onSubmit={(event) => {
            event.preventDefault()
            setNumber(queryNumber.trim())
          }}>
            <Field label="差异编号">
              <input value={queryNumber} maxLength={64} onChange={(event) => setQueryNumber(event.target.value)} />
            </Field>
            <Button type="submit">精确查询</Button>
          </form>
          <Field label="差异状态">
            <Select value={state} onChange={setState}>
              <option value="OPEN">{operationLabel('OPEN')}</option>
              <option value="PROCESSING">{operationLabel('PROCESSING')}</option>
              <option value="CLOSED">{operationLabel('CLOSED')}</option>
            </Select>
          </Field>
        </div>
        {number && <div className="lookup-scope"><span>当前差异编号 <b>{number}</b></span>
          <Button tone="ghost" onClick={() => { setQueryNumber(''); setNumber('') }}>清除差异编号</Button></div>}
        {cases.isSuccess && !cases.isFetching && <AuditRowNotice ids={cases.data.map(row => row.caseNo)} />}
        <QueryGate waitForFresh query={cases} emptyTitle="没有差异" emptyDetail={number ? "没有匹配的差异，请核对状态或清除差异编号。" : "当前状态下没有对账差异。"}>
          {(rows) => (
            <>
              <DataTable label="对账差异列表" className="trade-list-table pin-actions">
                <thead><tr><th>差异编号</th><th>账单日期</th><th>渠道 ID</th><th>状态</th><th>差异类型</th><th>操作</th></tr></thead>
                <tbody>
                  {rows.map((row) => (
                    <tr key={row.id} id={`source-${row.caseNo}`}>
                      <td className="mono">{row.businessNo ?? row.caseNo}</td><td>{row.statementDate}</td>
                      <td className="mono">{row.channelId}</td>
                      <td><Badge>{operationLabel(row.status)}</Badge></td>
                      <td><Badge>{row.differenceType}</Badge></td>
                      <td>
                        <span className="audit-action-ref" aria-hidden="true">差异 {row.businessNo ?? row.caseNo}</span>
                        <Button tone="ghost" aria-haspopup="dialog" disabled={!canQuery || row.status === 'CLOSED'} onClick={() => { queryCase.reset(); setSelected(row); setAction('QUERY_PAYMENT'); setReason(''); setTicketRef('') }}>只查单</Button>
                        <OperationsReview kind="CASE" target={row.caseNo} version={row.version} status={row.status} />
                        <HistoryLink type="RECONCILIATION_CASE" id={row.caseNo} inline />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </DataTable>
            </>
          )}
        </QueryGate>
        <NumberedCursorPager numbered={cases.numbered} onNumber={setPage} scope={['recon-cases', state, number]} after={after} onPage={setAfter} pageSize={pageSize} onPageSize={setPageSize}
          rows={cases.isSuccess ? cases.data : undefined} getCursor={(row) => row.id} />
      </Panel>
      <Panel className="table-panel queue-results" id="reconciliation-history" tabIndex={-1}>
        <h2 className="table-title">查单作业</h2>
        <div className="queue-filter queue-filter-inline">
          <form className="action-bar" onSubmit={event => {
            event.preventDefault()
            setOperationNumber(operationInput.trim())
          }}>
            <Field label="操作编号">
              <input value={operationInput} maxLength={64} onChange={event => setOperationInput(event.target.value)} />
            </Field>
            <Button type="submit">查询作业</Button>
          </form>
          <Field label="作业状态">
            <Select value={opState} onChange={setOpState}>
              <option value="REVIEW">{operationLabel('REVIEW')}</option>
              <option value="QUEUED">{operationLabel('QUEUED')}</option>
              <option value="RUNNING">{operationLabel('RUNNING')}</option>
              <option value="RESULT_ACCEPTED">{operationLabel('RESULT_ACCEPTED')}</option>
            </Select>
          </Field>
        </div>
        {operationNumber && <div className="lookup-scope"><span>当前操作编号 <b>{operationNumber}</b></span>
          <Button tone="ghost" onClick={() => { setOperationInput(''); setOperationNumber('') }}>清除操作编号</Button></div>}
        {cases.isFetched ? <QueryGate query={operations} emptyTitle="没有作业" emptyDetail={operationNumber ? "没有匹配的作业，请核对状态或清除操作编号。" : "当前状态下没有查单作业。"}>
          {(rows) => (
            <>
              <DataTable label="对账查单操作列表">
                <thead><tr><th>作业编号</th><th>差异编号</th><th>查单动作</th><th>状态</th><th className="time-cell">受理时间（北京时间）</th><th>结果代码</th></tr></thead>
                <tbody>
                  {rows.map((row) => (
                    <tr key={row.id}>
                      <td className="mono">{row.businessNo ?? row.operationNo}</td><td className="mono">{row.caseNo}</td>
                      <td>{operationLabel(row.action)}</td>
                      <td><Badge>{operationLabel(row.status)}</Badge></td>
                      <td className="time-cell">{formatBeijingTime(row.acceptedAt)}</td><td>{row.lastCode ?? '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </DataTable>
            </>
          )}
        </QueryGate> : <StateBanner tone="loading" title="正在读取查单作业" detail="差异队列读取结束后显示查单作业。" />}
        <NumberedCursorPager numbered={operations.numbered} onNumber={setOperationPage} scope={['recon-operations', opState, operationNumber]} after={opAfter} onPage={setOpAfter} pageSize={operationSize} onPageSize={setOperationSize}
          rows={operations.isSuccess ? operations.data : undefined} getCursor={(row) => row.id} />
      </Panel>
      {guard.dialog}
      {selected && (
        <Modal title="原渠道只查单" description={`差异单号 ${selected.caseNo} · 版本 ${selected.version}。202 只表示排队。`} pending={queryCase.isPending} onClose={closeAction}>
          <form onSubmit={(event) => {
            event.preventDefault()
            if (blocked) return
            queryCase.mutate({
              caseNo: selected.caseNo,
              expectedVersion: selected.version,
              action,
              reason: reason.trim(),
              ticketRef: ticketRef.trim(),
            })
          }}>
            {checkFirst && !isUncertainWrite(queryCase.error)
              ? <StateBanner tone="warn" title="请重新核对差异单" detail="原记录已变化，请关闭弹窗并从最新队列重新选择。" />
              : <MutationBanner error={queryCase.error} />}
            <Field label="查单动作">
              <Select disabled={checkFirst || queryCase.isPending} value={action} onChange={(value) => setAction(value as typeof action)}>
                <option value="QUERY_PAYMENT">{operationLabel('QUERY_PAYMENT')}</option>
                <option value="QUERY_REFUND">{operationLabel('QUERY_REFUND')}</option>
              </Select>
            </Field>
            <Field label="原因"><textarea maxLength={255} readOnly={checkFirst || queryCase.isPending} value={reason} onChange={(event) => setReason(event.target.value)} required /></Field>
            <Field label="工单引用"><input maxLength={128} readOnly={checkFirst || queryCase.isPending} value={ticketRef} onChange={(event) => setTicketRef(event.target.value)} required /></Field>
            <div className="modal-actions">
              <Button onClick={closeAction} disabled={queryCase.isPending}>取消</Button>
              <Button tone="primary" type="submit" disabled={blocked} loading={queryCase.isPending}>排队查单</Button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  )
}
