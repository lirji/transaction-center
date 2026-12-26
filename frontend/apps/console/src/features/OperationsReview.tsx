import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Badge, Button, Field, Modal } from '../components/ui'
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
  if (!auth.hasAnyScope([domain + '.request', domain + '.review']) || props.status === 'CLOSED') return null
  return <>
    <Button tone="ghost" aria-haspopup="dialog" onClick={() => setOpened(props)}>{props.kind === 'CHANNEL' ? '启停复核' : '差异复核'}</Button>
    {opened && <ReviewDialog key={[auth.tenantId, auth.subject, opened.target, opened.version].join('/')}
      {...opened} changed={opened.version !== props.version || opened.status !== props.status} close={() => setOpened(undefined)} />}
  </>
}

type Decision = { action: 'APPROVED' | 'REJECTED'; reviewNo: string }

function ReviewDialog({ kind, target, version, status, label, changed, close }: Props & { changed: boolean; close: () => void }) {
  const [decision, setDecision] = useState<Decision>()
  const auth = useAuth()
  const client = useQueryClient()
  const channel = kind === 'CHANNEL'
  const [ticket, setTicket] = useState('')
  const [action, setAction] = useState(channel ? (status === 'ACTIVE' ? 'FREEZE' : 'REOPEN') : 'ESCALATE')
  const queryKey = ['operations-review', auth.tenantId, auth.subject, kind, target, version]
  const query = useQuery({ queryKey, queryFn: ({ signal }) => reviewApi.latestReview(kind, target, version, signal), staleTime: 0, retry: false })
  const row = query.data
  const submit = useMutation({
    mutationFn: (decision?: Decision) => reviewApi.submitReview(kind, target, decision
      ? { ...decision, expectedVersion: version }
      : { action, expectedVersion: version, ticket }, row?.reviewNo),
    onSettled: async () => {
      setDecision(undefined)
      await Promise.all([client.invalidateQueries({ queryKey }), client.invalidateQueries({ queryKey: [channel ? 'payment-channels' : 'recon-cases'] })])
    },
    onSuccess: (_, choice) => {
      toast.success(choice ? '复核决定已记录' : '申请已提交，等待独立复核')
      if (channel) close()
    },
  })
  async function prepareDecision(action: Decision['action']) {
    if (!row?.reviewNo || !row.canReview || row.status !== 'PENDING') return
    // 进入确认前再查一次，避免旧页面的决定指向另一笔申请。
    const latest = await query.refetch()
    if (latest.isSuccess) setDecision({ action, reviewNo: row.reviewNo })
  }
  const busy = submit.isPending || query.isFetching || changed
  const confirming = decision && row?.reviewNo === decision.reviewNo && row.status === 'PENDING'
  const impact = !channel ? '只记录复核意见，不会关案、退款或改账。'
    : status === 'ACTIVE' ? '通过后停止新支付，保留历史查单与原路退款。' : '通过后恢复新支付，请核对在途订单和渠道验证工单。'
  return <Modal title={channel ? '渠道启停复核' : '差异复核'} description={`${channel ? '渠道 ID' : '差异编号'} ${target} · 版本 ${version}`} pending={submit.isPending} onClose={close}>
    <div className="review-body">
      <div className="review-context">
        {label && <strong>{label}</strong>}
        <p>{impact}</p>
      </div>
      <MutationBanner readOnly={!!query.error} error={query.error ?? submit.error} />
      {changed ? <p role="alert">对象状态或版本已变化，请关闭后重新核对。</p>
        : query.isError ? <Button loading={query.isFetching} onClick={() => void query.refetch()}>重试读取申请</Button>
        : query.isFetching ? <p>核对最新申请中…</p> : query.isSuccess && row ? <>
        {decision && !confirming && <p role="alert">申请已变化，请重新核对最新记录。</p>}
        {row.status && row.action && <dl className="review-facts">
          <dt>申请动作</dt><dd>{actions[row.action]} <Badge tone={row.status === 'PENDING' ? 'warn' : 'neutral'}>{states[row.status]}</Badge></dd>
          <dt>处置工单</dt><dd>{row.ticket ?? '—'}</dd>
          <dt>申请号</dt><dd className="mono">{row.reviewNo}</dd>
        </dl>}
        {row.canRequest && <form onSubmit={(event) => { event.preventDefault(); submit.mutate(undefined) }}>
          {!channel && <Field label="复核意见"><select value={action} onChange={event => setAction(event.target.value)}>
            <option value="ESCALATE">升级查证</option><option value="VERIFIED">已核对证据</option>
          </select></Field>}
          <Field label="处置工单号" hint="例如 OPS-123，请将原因和核验材料留在工单内。">
            <input required pattern="[A-Z][A-Z0-9]{1,15}-[0-9]{1,12}" value={ticket} onChange={event => setTicket(event.target.value)} />
          </Field>
          <Button type="submit" tone="primary" disabled={busy}>{channel ? (action === 'FREEZE' ? '申请冻结' : '申请复开') : '提交意见'}</Button>
        </form>}
        {row.canReview && row.reviewNo && row.status === 'PENDING' && row.action && (
          confirming ? <div className="review-confirm">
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
        {!row.canRequest && !row.canReview && <p>{row.status === 'PENDING' ? '等待其他有权限的人员复核。' : '当前版本无可执行操作。'}</p>}
      </> : null}
    </div>
  </Modal>
}
