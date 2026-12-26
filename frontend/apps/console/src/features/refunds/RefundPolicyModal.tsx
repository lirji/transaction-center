import { useRef, useState, type FormEvent } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Button, Field, Modal, StackForm, StateBanner } from '../../components/ui'
import { api, ApiProblem, describeProblem, isUncertainWrite, isVersionConflict } from '../../shared/api/client'
import type { RefundPolicy } from '../../shared/api/schemas'
import { formatMinor, parseInteger } from '../../shared/api/money'
import { parseCurrencyCode } from '../../shared/api/validate'
import { MutationBanner } from '../../shared/ui/QueryGate'
import { useDraftGuard } from '../../shared/ui/useDraftGuard'

type PolicyDraft = { base: RefundPolicy; currency: string; limit: string }
const policyKey = ['refund-policy']

function validate<T>(parse: () => T) {
  try {
    return { value: parse() }
  } catch (error) {
    return { error: error instanceof Error ? error.message : '输入无效' }
  }
}

export function RefundPolicyModal({ onClose }: { onClose: () => void }) {
  const currencyInput = useRef<HTMLInputElement>(null)
  const client = useQueryClient()
  const policy = useQuery({ queryKey: policyKey, queryFn: api.refundPolicy, retry: false })
  const [draft, setDraft] = useState<PolicyDraft>()
  const guard = useDraftGuard('退款政策修改', Boolean(draft))
  const update = useMutation({
    mutationFn: api.updateRefundPolicy,
    onSuccess: saved => {
      client.setQueryData(policyKey, saved)
      setDraft(undefined)
    },
    onError: async error => {
      if (isVersionConflict(error) || isUncertainWrite(error)) {
        await client.invalidateQueries({ queryKey: policyKey })
      }
    },
  })

  const current = policy.data
  const base = draft?.base ?? current
  const currency = draft?.currency ?? base?.currency ?? ''
  const limit = draft?.limit ?? String(base?.autoApproveLimit ?? '')
  const code = validate(() => parseCurrencyCode(currency))
  const amount = validate(() => parseInteger(limit, '免审额度', { min: 0 }))
  const changed = code.value !== base?.currency || amount.value !== base?.autoApproveLimit
  const review = isUncertainWrite(update.error) || isVersionConflict(update.error) || base?.version !== current?.version
  const trace = update.error instanceof ApiProblem && update.error.traceId ? ` 追踪编号 ${update.error.traceId}` : ''
  const locked = review || policy.isError || update.isPending
  const blocked = locked || policy.isFetching || !changed || !code.value || amount.value === undefined

  function edit(nextCurrency: string, nextLimit: string) {
    if (!base || locked) return
    // 首次修改时固定两个字段和版本，避免刷新后将旧额度套用到新币种。
    if (update.isSuccess || update.isError) update.reset()
    setDraft(nextCurrency === base.currency && nextLimit === String(base.autoApproveLimit)
      ? undefined : { base, currency: nextCurrency, limit: nextLimit })
  }

  function submit(event: FormEvent) {
    event.preventDefault()
    if (blocked || !draft || !code.value || amount.value === undefined) return
    update.mutate({ currency: code.value, autoApproveLimit: amount.value, expectedVersion: draft.base.version })
  }

  function reload() {
    guard.request(async () => {
      const result = await policy.refetch()
      if (result.isSuccess) {
        setDraft(undefined)
        update.reset()
        requestAnimationFrame(() => currencyInput.current?.focus())
      }
    }, '重新读取成功后，将用最新政策替换本次输入。')
  }

  return <>
    <Modal title="退款政策" description="设置同一订单的累计免审退款上限。额度为零时，每笔退款都需审批。"
      onClose={() => guard.request(onClose)} pending={update.isPending}>
      {policy.isLoading && <StateBanner tone="loading" title="正在读取政策" detail="请等待载入当前币种和额度。" />}
      {policy.isError && <StateBanner tone="error" title={describeProblem(policy.error).title} detail={describeProblem(policy.error).detail} />}
      {!current && policy.isError && <Button loading={policy.isFetching} onClick={reload}>重新读取政策</Button>}
      {current && <StackForm onSubmit={submit} actions={<>
        <Button disabled={update.isPending} onClick={() => guard.request(onClose)}>关闭</Button>
        {review || policy.isError
          ? <Button tone="primary" loading={policy.isFetching} onClick={reload}>重新读取政策</Button>
          : <Button tone="primary" type="submit" loading={update.isPending} disabled={blocked}>保存政策</Button>}
      </>}>
        {review ? <StateBanner tone="warn"
          title={isUncertainWrite(update.error) ? '提交结果待核对' : '退款政策版本已变化'}
          detail={'请先核对当前政策和原输入。重新读取成功后，才能按新版本编辑。' + trace} />
          : <MutationBanner error={update.error} success={update.data ? '政策已更新，版本 ' + update.data.version : undefined} />}
        <div className="policy-comparison" role="group" aria-label="免审额度对照">
          <div>{policy.isError ? '上次读取版本' : '当前版本'} {current.version}<strong>{formatMinor(current.autoApproveLimit, current.currency)}</strong></div>
          <div>{review ? '原输入 · 版本 ' + base?.version : '拟调整为'}
            <strong>{!draft || !changed ? '未修改' : code.value && amount.value !== undefined ? formatMinor(amount.value, code.value) : '待修正'}</strong>
          </div>
        </div>
        <Field label="币种" error={code.error}>
          <input ref={currencyInput} readOnly={locked} value={currency} onChange={event => edit(event.target.value, limit)} />
        </Field>
        <Field label="免审额度（最小单位）" error={amount.error} hint={amount.value === 0 ? '所有退款都需审批' : code.value === 'CNY' ? '以分为单位，100 分对应 1 元。' : '请输入非负整数。'}>
          <input readOnly={locked} inputMode="numeric" value={limit} onChange={event => edit(currency, event.target.value)} />
        </Field>
      </StackForm>}
    </Modal>
    {guard.dialog}
  </>
}
