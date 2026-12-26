import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Button, Field, Modal } from '../components/ui'
import { api } from '../shared/api/client'
import { useAuth } from '../shared/auth/useAuth'
import { MutationBanner } from '../shared/ui/QueryGate'

const actions = { FREEZE: '冻结', REOPEN: '复开', VERIFIED: '已核对证据', ESCALATE: '升级查证' }
const states = { PENDING: '待独立复核', APPROVED: '已通过', REJECTED: '已驳回' }

type Props = { kind: 'CHANNEL' | 'CASE'; target: string; version: number; status: string }

export function OperationsReview(props: Props) {
  const auth = useAuth()
  const [open, setOpen] = useState(false)
  const domain = props.kind === 'CHANNEL' ? 'trade.channel' : 'trade.reconciliation'
  if (!auth.hasAnyScope([domain + '.request', domain + '.review']) || props.status === 'CLOSED') return null
  return <>
    <Button tone="ghost" aria-haspopup="dialog" onClick={() => setOpen(true)}>{props.kind === 'CHANNEL' ? '启停复核' : '差异复核'}</Button>
    {open && <ReviewDialog key={[auth.tenantId, auth.subject, props.target, props.version].join('/')} {...props} close={() => setOpen(false)} />}
  </>
}

function ReviewDialog({ kind, target, version, status, close }: Props & { close: () => void }) {
  const auth = useAuth()
  const client = useQueryClient()
  const channel = kind === 'CHANNEL'
  const [ticket, setTicket] = useState('')
  const [action, setAction] = useState(channel ? (status === 'ACTIVE' ? 'FREEZE' : 'REOPEN') : 'ESCALATE')
  const queryKey = ['operations-review', auth.tenantId, auth.subject, kind, target, version]
  const query = useQuery({ queryKey, queryFn: ({ signal }) => api.latestReview(kind, target, version, signal), staleTime: 0, retry: false })
  const row = query.data
  const submit = useMutation({
    mutationFn: (decision?: string) => api.submitReview(kind, target, decision
      ? { action: decision, expectedVersion: version, reviewNo: row?.reviewNo ?? undefined }
      : { action, expectedVersion: version, ticket }, row?.reviewNo),
    onSettled: async () => {
      await Promise.all([client.invalidateQueries({ queryKey }), client.invalidateQueries({ queryKey: [channel ? 'payment-channels' : 'recon-cases'] })])
    },
    onSuccess: () => { if (channel) close() },
  })
  const busy = submit.isPending || query.isFetching
  return <Modal title={channel ? '渠道启停复核' : '差异复核'} description={`原编号 ${target} · 版本 ${version}`} pending={submit.isPending} onClose={close}>
    <p>{channel ? '冻结后停止新支付，历史查单与原路退款保留。复开前请核对在途订单及渠道验证工单。' : '仅记录复核意见，不会关案、发起退款或改账。'}</p>
    <MutationBanner readOnly={!!query.error} error={query.error ?? submit.error} />
    {query.isFetching ? <p>核对最新申请中…</p> : query.isSuccess && row ? <>
      {row.status && row.action && <p>{actions[row.action]} · {states[row.status]} · 工单 {row.ticket} · 申请号 {row.reviewNo}</p>}
      {row.canRequest && <form onSubmit={(event) => { event.preventDefault(); submit.mutate(undefined) }}>
        {!channel && <Field label="复核意见"><select value={action} onChange={event => setAction(event.target.value)}>
          <option value="ESCALATE">升级查证</option><option value="VERIFIED">已核对证据</option>
        </select></Field>}
        <Field label="处置工单号" hint="例如 OPS-123，请将原因和核验材料留在工单内。">
          <input required pattern="[A-Z][A-Z0-9]{1,15}-[0-9]{1,12}" value={ticket} onChange={event => setTicket(event.target.value)} />
        </Field>
        <Button type="submit" tone="primary" disabled={busy}>{channel ? (action === 'FREEZE' ? '申请冻结' : '申请复开') : '提交意见'}</Button>
      </form>}
      {row.canReview && row.reviewNo && <>
        <Button disabled={busy} onClick={() => submit.mutate('REJECTED')}>驳回申请</Button>
        <Button tone="primary" disabled={busy} onClick={() => submit.mutate('APPROVED')}>确认通过</Button>
      </>}
      {!row.canRequest && !row.canReview && <p>{row.status === 'PENDING' ? '等待其他有权限的人员复核。' : '当前版本无可执行操作。'}</p>}
    </> : null}
  </Modal>
}
