import { Link, useLocation } from 'react-router-dom'
import { Select } from '../components/Select'
import { useDraftGuard } from '../shared/ui/useDraftGuard'
import { ApiProblem, isUncertainWrite, isVersionConflict } from '../shared/api/client'
import { useLayoutEffect, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Badge, Button, CopyValue, Field, Modal, StateBanner } from '../components/ui'
import { toast } from 'sonner'
import { reviewApi } from '../shared/api/reviews'
import { useAuth } from '../shared/auth/useAuth'
import { MutationBanner } from '../shared/ui/QueryGate'

const actions = { FREEZE: '冻结', REOPEN: '复开', VERIFIED: '已核对证据', ESCALATE: '升级查证' }
const states = { PENDING: '待独立复核', APPROVED: '已通过', REJECTED: '已驳回' }

type Props = { kind: 'CHANNEL' | 'CASE'; target: string; version: number; status: string; label?: string }

export function OperationsReview(props: Props) {
  const auth = useAuth()
  const [opened, setOpened] = useState<Props>()
  const domain = props.kind === 'CHANNEL' ? 'trade.channel' : 'trade.reconciliation'
  if (!auth.hasAnyScope([domain + '.request', domain + '.review']) || (props.status === 'CLOSED' && !opened)) return null
  return <>
    <Button disabled={props.status === 'CLOSED'} tone="ghost" aria-haspopup="dialog" onClick={() => setOpened(props)}>{props.kind === 'CHANNEL' ? '启停复核' : '差异复核'}</Button>
    {opened && <ReviewDialog key={[auth.tenantId, auth.subject, opened.target, opened.version].join('/')}
      {...opened} changed={opened.target !== props.target || opened.version !== props.version || opened.status !== props.status} close={() => setOpened(undefined)} />}
  </>
}

type Decision = { action: 'APPROVED' | 'REJECTED'; reviewNo: string; ticket: string; requested: keyof typeof actions }
const ticketPattern = /^[A-Z][A-Z0-9]{1,15}-[0-9]{1,12}$/

function ReviewDialog({ kind, target, version, status, label, changed, close }: Props & { changed: boolean; close: () => void }) {
  const [decision, setDecision] = useState<Decision>()
  const auth = useAuth()
  const client = useQueryClient()
  const channel = kind === 'CHANNEL'
  const [ticket, setTicket] = useState('')
  const { search } = useLocation()
  const initial = channel ? (status === 'ACTIVE' ? 'FREEZE' : 'REOPEN') : 'ESCALATE'
  const [action, setAction] = useState<keyof typeof actions>(initial)
  const validTicket = ticketPattern.test(ticket)
  const [touched, setTouched] = useState(false)
  const queryKey = ['operations-review', auth.tenantId, auth.subject, kind, target, version]
  const query = useQuery({ queryKey, queryFn: ({ signal }) => reviewApi.latestReview(kind, target, version, signal), staleTime: 0, retry: false })
  const row = query.data
  const submit = useMutation({
    mutationFn: (decision?: Decision) => reviewApi.submitReview(kind, target, decision
      ? { action: decision.action, reviewNo: decision.reviewNo, expectedVersion: version }
      : { action, expectedVersion: version, ticket }, row?.reviewNo),
    onSettled: async () => {
      setDecision(undefined)
      await Promise.all([client.invalidateQueries({ queryKey }), client.invalidateQueries({ queryKey: [channel ? 'payment-channels' : 'recon-cases'] })])
    },
    onSuccess: (_, choice) => {
      toast.success(choice ? '复核决定已记录' : '申请已提交，等待独立复核')
      setTicket('')
      setTouched(false)
      setAction(initial)
      if (channel) close()
    },
  })
  const uncertain = isUncertainWrite(submit.error)
  const checkFirst = uncertain || isVersionConflict(submit.error)
  const busy = submit.isPending || query.isFetching || changed || checkFirst
  const guard = useDraftGuard(channel ? '渠道启停申请' : '差异复核意见',
    !checkFirst && Boolean(ticket || action !== initial))
  const trace = submit.error instanceof ApiProblem && submit.error.traceId ? ' 追踪编号 ' + submit.error.traceId : ''
  const logSearch = new URLSearchParams({ resourceType: channel ? 'PAYMENT_CHANNEL' : 'RECONCILIATION_CASE', resourceRef: target })
  const submitted = submit.variables
  const confirmBox = useRef<HTMLDivElement>(null)
  const result = useRef<HTMLDivElement>(null)
  async function prepareDecision(action: Decision['action']) {
    if (busy || !row?.reviewNo || !row.canReview || row.status !== 'PENDING' || !row.action || !row.ticket) return
    // 快照仅用于核对，提交时不将工单或申请动作写回复核接口。
    const latest = await query.refetch()
    if (latest.isSuccess) setDecision({ action, reviewNo: row.reviewNo, ticket: row.ticket, requested: row.action })
  }
  const confirming = decision && row?.reviewNo === decision.reviewNo && row.status === 'PENDING' &&
    row.action === decision.requested && row.ticket === decision.ticket && row.canReview
  useLayoutEffect(() => {
    if (checkFirst) result.current?.focus()
    else if (confirming) confirmBox.current?.querySelector('button')?.focus()
  }, [checkFirst, confirming])
  const impact = !channel ? '只记录复核意见，不会关案、退款或改账。'
    : status === 'ACTIVE' ? '通过后停止新支付，保留历史查单与原路退款。' : '通过后恢复新支付，请核对在途订单和渠道验证工单。'
  return <>
    <Modal title={channel ? '渠道启停复核' : '差异复核'} description={`${channel ? '渠道 ID' : '差异编号'} ${target} · 版本 ${version}`} pending={submit.isPending} onClose={() => guard.request(close)}>
      <div className="review-body">
        {(label || (!checkFirst && !changed)) && <div className="review-context">
          {label && <strong>{label}</strong>}
          {!checkFirst && !changed && <p>{impact}</p>}
        </div>}
        {checkFirst ? <>
          <div ref={result} tabIndex={-1} className="review-result">
            <StateBanner tone="warn" title={uncertain ? '提交结果待核对' : '复核记录已变化'}
              detail={'请核对原申请和操作日志。如仍需操作，请从最新列表重新打开。' + trace} />
          </div>
          <dl className="review-facts review-original">
            <dt>本次提交</dt><dd>{submitted ? (submitted.action === 'APPROVED' ? '通过' : '驳回') + ' · ' + actions[submitted.requested] : actions[action]}</dd>
            <dt>原工单</dt><dd>{submitted?.ticket ?? ticket}</dd>
            {submitted && <><dt>原申请号</dt><dd><CopyValue name="原申请号" value={submitted.reviewNo} /></dd></>}
          </dl>
        </> : <MutationBanner error={submit.error} />}
        {changed && <p role="alert">对象状态或版本已变化，请关闭后重新核对。</p>}
        {query.isError && <MutationBanner readOnly error={query.error} />}
        {query.isFetching ? <p role="status">核对最新申请中…</p> : query.isSuccess && row ? <>
          {checkFirst && <strong>{row.reviewNo ? '该版本最新申请' : '该版本暂未查到申请'}</strong>}
          {decision && !confirming && <p role="alert">申请已变化，请重新核对最新记录。</p>}
          {row.status && row.action && <dl className="review-facts">
            <dt>申请动作</dt><dd>{actions[row.action]} <Badge tone={row.status === 'PENDING' ? 'warn' : 'neutral'}>{states[row.status]}</Badge></dd>
            <dt>处置工单</dt><dd>{row.ticket ?? '—'}</dd>
            <dt>申请号</dt><dd>{row.reviewNo && <CopyValue name="申请号" value={row.reviewNo} />}</dd>
          </dl>}
          {!changed && !checkFirst && row.canRequest && <form noValidate onSubmit={event => {
            event.preventDefault()
            setTouched(true)
            if (!validTicket) event.currentTarget.querySelector('input')?.focus()
            else if (!busy) submit.mutate(undefined)
          }}>
            {!channel && <Field label="复核意见"><Select disabled={busy} value={action} onChange={value => setAction(value === 'VERIFIED' ? 'VERIFIED' : 'ESCALATE')}>
              <option value="ESCALATE">升级查证</option><option value="VERIFIED">已核对证据</option>
            </Select></Field>}
            <Field label="处置工单号" hint="例如 OPS-123，请将原因和核验材料留在工单内。"
              error={touched && !validTicket ? '请填写工单号，例如 OPS-123。前缀为 2 至 16 位大写字母或数字，以字母开头，连字符后为 1 至 12 位数字。' : undefined}>
              <input required disabled={busy} value={ticket} onChange={event => setTicket(event.target.value)} />
            </Field>
            <footer className="modal-actions">
              <Button disabled={submit.isPending} onClick={() => guard.request(close)}>取消</Button>
              <Button type="submit" tone="primary" loading={submit.isPending} disabled={busy}>{channel ? (action === 'FREEZE' ? '申请冻结' : '申请复开') : '提交意见'}</Button>
            </footer>
          </form>}
          {!changed && !checkFirst && row.canReview && row.reviewNo && row.status === 'PENDING' && row.action && row.ticket && (
            confirming ? <div ref={confirmBox} className="review-confirm">
              <p role="status">{decision.action === 'APPROVED' ? '将通过' : '将驳回'}「{actions[row.action]}」申请 · {row.ticket}</p>
              <footer className="modal-actions">
                <Button disabled={busy} onClick={() => setDecision(undefined)}>取消决定</Button>
                <Button tone={decision.action === 'REJECTED' ? 'danger' : 'primary'} loading={submit.isPending}
                  disabled={busy} onClick={() => submit.mutate(decision)}>{decision.action === 'APPROVED' ? '确认通过' : '确认驳回'}</Button>
              </footer>
            </div> : <footer className="modal-actions">
              <Button disabled={busy} onClick={() => prepareDecision('REJECTED')}>驳回申请</Button>
              <Button tone="primary" disabled={busy} onClick={() => prepareDecision('APPROVED')}>通过申请</Button>
            </footer>
          )}
          {!checkFirst && !changed && !row.canRequest && !row.canReview && <p>{row.status === 'PENDING' ? '等待其他有权限的人员复核。' : '当前版本无可执行操作。'}</p>}
        </> : null}
        {(checkFirst || query.isError) && <footer className="modal-actions">
          <Link className="button secondary" state={channel ? { channelSearch: search } : undefined}
            to={'/operation-logs?' + logSearch}>查看操作日志</Link>
          <Button loading={query.isFetching} onClick={() => void query.refetch()}>{query.isError ? '重试读取申请' : '重新核对申请'}</Button>
        </footer>}
      </div>
    </Modal>
    {guard.dialog}
  </>
}
