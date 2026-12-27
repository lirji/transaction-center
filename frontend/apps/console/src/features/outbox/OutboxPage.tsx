import { useDraftGuard } from '../../shared/ui/useDraftGuard'
import { operationLabel } from '../../shared/ui/operationLabels'
import { WorkSections } from '../../components/WorkspaceNavigation'
import { NumberedCursorPager } from '../../components/NumberedPager'
import { outboxPublicationSchema, outboxTaskSchema } from '../../shared/api/schemas'
import { useNumberedList, pageItems } from '../../shared/ui/useNumberedList'
import { useQueueSearch } from '../../shared/ui/useQueueSearch'
import { Select } from '../../components/Select'
import { useState } from 'react'
import { AuditRowNotice, HistoryLink } from '../../components/AuditNavigation'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Badge, Button, Field, Modal, PageHeader, Panel, StateBanner, DataTable } from '../../components/ui'
import { api, ApiProblem, isUncertainWrite, isVersionConflict, type OutboxPublication } from '../../shared/api/client'
import { MutationBanner, QueryGate } from '../../shared/ui/QueryGate'
import { useAuth } from '../../shared/auth/useAuth'
import { TRADE_EVENTS_REPLAY } from '../../shared/auth/auth-context'
import { formatBeijingTime } from '../../shared/ui/display'

const queueStates = ['REVIEW', 'PENDING', 'SENT'] as const

export function OutboxPage() {
  const auth = useAuth()
  const canReplay = auth.hasScope(TRADE_EVENTS_REPLAY)
  const { state, setState, after, setAfter, page, setPage, pageSize, setPageSize } =
    useQueueSearch('outbox', queueStates)
  const { state: taskState, setState: setTaskState, after: taskAfter, setAfter: setTaskAfter,
    page: taskPage, setPage: setTaskPage, pageSize: taskSize, setPageSize: setTaskSize } =
    useQueueSearch('outbox-tasks', ['REVIEW', 'READY', 'RUNNING', 'DONE'], 'task')
  const [selected, setSelected] = useState<OutboxPublication>()
  const [reason, setReason] = useState('')
  const [ticketRef, setTicketRef] = useState('')
  const queryClient = useQueryClient()
  const publications = useNumberedList({ refetchOnMount: 'always', queryKey: ['outbox', state, after, pageSize], queryFn: ({ signal }) => api.outboxPublications(state, after, pageSize, signal) }, { path: 'numbered-operations/outbox-publications', schema: outboxPublicationSchema, after: after, page: page, pageSize: pageSize, filters: { state } }, pageItems)
  const tasks = useNumberedList({ queryKey: ['outbox-tasks', taskState, taskAfter, taskSize], enabled: publications.isFetched, queryFn: ({ signal }) => api.outboxTasks(taskState, taskAfter, taskSize, signal) }, { path: 'numbered-operations/outbox-tasks', schema: outboxTaskSchema, after: taskAfter, page: taskPage, pageSize: taskSize, filters: { state: taskState } }, pageItems)
  const replay = useMutation({
    mutationFn: (payload: { eventId: string; expectedVersion: number; reason: string; ticketRef: string }) =>
      api.replayOutbox(payload.eventId, { expectedVersion: payload.expectedVersion, reason: payload.reason, ticketRef: payload.ticketRef }),
    onSuccess: async () => {
      setSelected(undefined)
      setReason('')
      setTicketRef('')
      await queryClient.invalidateQueries({ queryKey: ['outbox'] })
      await queryClient.invalidateQueries({ queryKey: ['outbox-tasks'] })
    },
    onError: async error => {
      if (isVersionConflict(error) || isUncertainWrite(error)) {
        await Promise.all(['outbox', 'outbox-tasks'].map(key => queryClient.invalidateQueries({ queryKey: [key] })))
      }
    },
  })

  const current = selected && publications.data?.find(row => row.eventId === selected.eventId)
  const stale = !current || current.version !== selected?.version || current.status !== 'REVIEW'
  const checkFirst = stale || isUncertainWrite(replay.error) || isVersionConflict(replay.error)
  const blocked = !canReplay || checkFirst || publications.isFetching || publications.isError || replay.isPending

  const guard = useDraftGuard('重放申请', Boolean(selected && !(checkFirst && replay.isError) && (reason || ticketRef)))
  function closeAction() {
    if (replay.isPending) return
    guard.request(() => {
      setSelected(undefined)
      setReason('')
      setTicketRef('')
    })
  }

  return (
    <div className="workspace queue-workspace">
      <PageHeader
        title="发布隔离"
        description="查看事件来源和发布状态，追踪已经受理的重放任务。"
      />
      <WorkSections sections={[{ id: 'outbox-queue', label: '发布事件' }, { id: 'outbox-history', label: '维护任务' }]} />
      {!canReplay ? <StateBanner tone="warn" title="当前令牌不能重放" detail="缺少 trade.events.replay。仍可查看队列。" /> : null}
      <MutationBanner accepted error={selected ? null : replay.error} success={replay.data ? `已受理重放，事件编号 ${replay.data.eventId}，累计重放 ${replay.data.replayCount}` : undefined} />
      {replay.data && <div className="lookup-scope">
        <span>受理版本 {replay.data.version} · 发布结果请在事件队列和维护任务中核对。</span>
        <HistoryLink type="OUTBOX" id={replay.data.eventId} />
      </div>}
      <Panel className="table-panel queue-results" id="outbox-queue" tabIndex={-1}>
        <div className="queue-heading"><h2 className="table-title">发布事件</h2><p>按发布状态筛选后核对事件与业务对象。</p></div>
        <div className="queue-filter queue-filter-inline">
          <Field label="发布状态">
            <Select value={state} onChange={setState}>
              <option value="REVIEW">{operationLabel('REVIEW')}</option>
              <option value="PENDING">{operationLabel('PENDING')}</option>
              <option value="SENT">{operationLabel('SENT')}</option>
            </Select>
          </Field>
        </div>
        {publications.isSuccess && !publications.isFetching && <AuditRowNotice ids={publications.data.map(row => row.eventId)} />}
        <QueryGate waitForFresh query={publications} emptyTitle="没有发布记录" emptyDetail="当前状态下没有 Outbox 元数据。">
          {(rows) => (
            <>
              <DataTable label="事件发布列表" className="trade-list-table pin-actions">
                <thead><tr><th>事件编号</th><th>事件类型</th><th>业务对象 ID</th><th>发布状态</th><th>失败次数</th><th className="time-cell">最近失败（北京时间）</th><th>最近错误</th><th>重放次数</th><th>操作</th></tr></thead>
                <tbody>
                  {rows.map((row) => (
                    <tr key={row.id} id={`source-${row.eventId}`}>
                      <td className="mono">{row.eventId}</td>
                      <td>{row.eventType}</td><td className="mono">{row.aggregateId}</td>
                      <td><Badge tone={row.status === 'REVIEW' ? 'warn' : 'neutral'}>{operationLabel(row.status)}</Badge></td>
                      <td>{row.failureCount}</td><td className="time-cell">{formatBeijingTime(row.lastFailureAt)}</td><td>{row.lastError ?? '—'}</td><td>{row.replayCount}</td>
                      <td>
                        <span className="audit-action-ref" aria-hidden="true">事件 {row.eventId}</span>
                        <Button
                          tone="ghost"
                          aria-haspopup="dialog"
                          disabled={!canReplay || row.status !== 'REVIEW'}
                          onClick={() => { replay.reset(); setSelected(row); setReason(''); setTicketRef('') }}
                        >
                          重放
                        </Button>
                        <HistoryLink type="OUTBOX" id={row.eventId} inline />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </DataTable>
            </>
          )}
        </QueryGate>
        <NumberedCursorPager numbered={publications.numbered} onNumber={setPage} scope={['outbox', state]} after={after} onPage={setAfter} pageSize={pageSize} onPageSize={setPageSize}
          rows={publications.isSuccess ? publications.data : undefined} getCursor={(row) => row.id} />
      </Panel>
      <Panel className="table-panel queue-results" id="outbox-history" tabIndex={-1}>
        <h2 className="table-title">维护任务</h2>
        <div className="queue-filter queue-filter-inline">
          <Field label="维护任务状态">
            <Select value={taskState} onChange={setTaskState}>
              <option value="REVIEW">{operationLabel('REVIEW')}</option>
              <option value="READY">{operationLabel('READY')}</option>
              <option value="RUNNING">{operationLabel('RUNNING')}</option>
              <option value="DONE">{operationLabel('DONE')}</option>
            </Select>
          </Field>
        </div>
        {publications.isFetched ? <QueryGate query={tasks} emptyTitle="没有任务" emptyDetail="当前状态下没有发布任务。">
          {(rows) => (
            <>
              <DataTable label="重放任务列表">
                <thead><tr><th>任务编号</th><th>事件编号</th><th>引用摘要</th><th>状态</th><th>尝试次数</th><th className="time-cell">下次运行（北京时间）</th><th>最近错误</th></tr></thead>
                <tbody>
                  {rows.map((row) => (
                    <tr key={row.id}>
                      <td className="mono">{row.id}</td><td>{row.eventId ?? '—'}</td><td className="mono">{row.referenceHash}</td>
                      <td><Badge>{operationLabel(row.status)}</Badge></td>
                      <td>{row.attempts}</td><td className="time-cell">{formatBeijingTime(row.nextRunAt)}</td>
                      <td>{row.lastError ?? '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </DataTable>
            </>
          )}
        </QueryGate> : <StateBanner tone="loading" title="正在读取维护任务" detail="事件队列读取结束后显示维护任务。" />}
        <NumberedCursorPager numbered={tasks.numbered} onNumber={setTaskPage} scope={['outbox-tasks', taskState]} after={taskAfter} onPage={setTaskAfter} pageSize={taskSize} onPageSize={setTaskSize}
          rows={tasks.isSuccess ? tasks.data : undefined} getCursor={(row) => row.id} />
      </Panel>
      {guard.dialog}
      {selected && (
        <Modal title="受控重放" description={`事件编号 ${selected.eventId} · 版本 ${selected.version}。请引用已有工单，系统不会自动开单。`} pending={replay.isPending} onClose={closeAction}>
          <form onSubmit={(event) => {
            event.preventDefault()
            if (blocked || !reason.trim() || !ticketRef.trim()) return
            replay.mutate({ eventId: selected.eventId, expectedVersion: selected.version, reason: reason.trim(), ticketRef: ticketRef.trim() })
          }}>
            <div className="review-context">
              <strong>{selected.eventType} · 业务对象 {selected.aggregateId}</strong>
              <p>失败 {selected.failureCount} 次 · 已重放 {selected.replayCount} 次</p>
              <p>最近错误 · {selected.lastError ?? '—'}</p>
            </div>
            {checkFirst && !replay.isPending ? <StateBanner tone="warn"
              title={isUncertainWrite(replay.error) ? '重放结果待核对' : '请重新核对发布记录'}
              detail={`请核对事件队列和重放日志。确认仍需重放后，从最新记录重新发起。${replay.error instanceof ApiProblem && replay.error.traceId ? ' 追踪编号 ' + replay.error.traceId : ''}`} />
              : <MutationBanner error={replay.error} />}
            <Field label="原因"><textarea maxLength={255} readOnly={checkFirst || replay.isPending} value={reason} onChange={(event) => setReason(event.target.value)} required /></Field>
            <Field label="工单引用"><input maxLength={128} readOnly={checkFirst || replay.isPending} value={ticketRef} onChange={(event) => setTicketRef(event.target.value)} required /></Field>
            <div className="modal-actions">
              <Button onClick={closeAction} disabled={replay.isPending}>取消</Button>
              {checkFirst && !replay.isPending ? <HistoryLink type="OUTBOX" id={selected.eventId} />
                : <Button tone="primary" type="submit" loading={replay.isPending} disabled={blocked || !reason.trim() || !ticketRef.trim()}>确认重放</Button>}
            </div>
          </form>
        </Modal>
      )}
    </div>
  )
}
