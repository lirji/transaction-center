import { useLayoutEffect, useState, type FormEvent } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Button, ConfirmDialog, Field, StackForm, StateBanner } from '../../components/ui'
import { Select } from '../../components/Select'
import { api } from '../../shared/api/client'
import { parseInteger } from '../../shared/api/money'
import type { AdminReturnDetail } from '../../shared/api/schemas'
import { invalidateIfVersionConflict } from '../../shared/ui/invalidateIfVersionConflict'
import { MutationBanner } from '../../shared/ui/QueryGate'

const results = { ACCEPTED: '验收通过', PARTIAL: '部分通过', REJECTED: '拒绝验收' }
type Decision = keyof typeof results

export function InspectionForm({ row, canWrite, lookup, onDirty }: {
  row: AdminReturnDetail; canWrite: boolean; lookup: string; onDirty: (dirty: boolean) => void
}) {
  const [result, setResult] = useState<Decision>('ACCEPTED')
  const [quantity, setQuantity] = useState('0')
  const [evidence, setEvidence] = useState('')
  const [error, setError] = useState('')
  const [draft, setDraft] = useState<{ version: number; result: Decision; restockQuantity: number; evidenceRef: string }>()
  const queryClient = useQueryClient()
  const label = row.businessNo ?? row.returnNo
  const inspect = useMutation({
    mutationFn: ({ version, ...body }: NonNullable<typeof draft>) => api.inspectReturn(row.returnNo, version, body),
    onSuccess: async () => {
      setDraft(undefined)
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['return', lookup] }),
        queryClient.invalidateQueries({ queryKey: ['admin-returns'] }),
      ])
    },
    onError: cause => void invalidateIfVersionConflict(queryClient, cause, ['return', lookup]),
  })

  function submit(event: FormEvent) {
    event.preventDefault()
    if (!canWrite || !evidence.trim() || inspect.isPending) return
    setError('')
    inspect.reset()
    try {
      const restockQuantity = parseInteger(quantity, '回库数量', { min: 0 })
      setDraft({ version: row.version, result, restockQuantity, evidenceRef: evidence.trim() })
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '请输入有效的回库数量')
    }
  }

  const complete = row.status === 'INSPECTED' || Boolean(row.inspection) || inspect.isSuccess
  const dirty = canWrite && !complete && (result !== 'ACCEPTED' || quantity !== '0' || Boolean(evidence))
  useLayoutEffect(() => {
    onDirty(dirty)
    return () => onDirty(false)
  }, [dirty, onDirty])

  if (complete) {
    return <StateBanner tone="info" title="该单已验收" detail={`退货单 ${label}，请在验收记录中核对结果。`} />
  }
  return <>
    <p>退货单 {label} · 申请 {row.quantity} 件 · 版本 {row.version}</p>
    <StackForm onSubmit={submit} actions={<Button tone="primary" type="submit" aria-haspopup="dialog"
      loading={inspect.isPending} disabled={!canWrite || !evidence.trim()}>提交验收</Button>}>
      <Field label="验收结果">
        <Select value={result} onChange={value => setResult(value as Decision)}>
          {Object.entries(results).map(([code, text]) => <option key={code} value={code}>{text}</option>)}
        </Select>
      </Field>
      <Field label="回库数量" error={error}><input inputMode="numeric" value={quantity} onChange={event => setQuantity(event.target.value)} /></Field>
      <Field label="验收凭证" hint="切换退货单将清空本次填写的验收信息。">
        <input value={evidence} onChange={event => setEvidence(event.target.value)} required />
      </Field>
    </StackForm>
    {draft && <ConfirmDialog title="确认验收" description="提交后将生成验收记录，请核对单号和回库数量。"
      confirmLabel="确认验收" tone="primary" pending={inspect.isPending}
      onClose={() => setDraft(undefined)}
      onConfirm={() => { if (canWrite && draft.version === row.version) inspect.mutate(draft) }}>
      <MutationBanner error={inspect.error} />
      <dl className="kv">
        <dt>退货单号</dt><dd>{label}</dd><dt>当前版本</dt><dd>{draft.version}</dd>
        <dt>验收结论</dt><dd>{results[draft.result]}</dd><dt>回库数量</dt><dd>{draft.restockQuantity}</dd>
        <dt>验收凭证</dt><dd>{draft.evidenceRef}</dd>
      </dl>
    </ConfirmDialog>}
  </>
}
