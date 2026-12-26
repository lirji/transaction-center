import { Select } from '../../components/Select'
import { useState, type FormEvent } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Badge, Button, ConfirmDialog, Field, PageHeader, Panel, StackForm, StateBanner } from '../../components/ui'
import { api } from '../../shared/api/client'
import { MutationBanner } from '../../shared/ui/QueryGate'
import { invalidateIfVersionConflict } from '../../shared/ui/invalidateIfVersionConflict'
import { describeProblem } from '../../shared/api/client'
import { useAuth } from '../../shared/auth/useAuth'
import { TRADE_ADMISSION_WRITE } from '../../shared/auth/auth-context'

export function AdmissionPage() {
  const auth = useAuth()
  const canWrite = auth.hasScope(TRADE_ADMISSION_WRITE)
  const [orderEnabled, setOrderEnabled] = useState<boolean>()
  const [paymentEnabled, setPaymentEnabled] = useState<boolean>()
  const [reason, setReason] = useState('')
  const [confirmDisable, setConfirmDisable] = useState(false)
  const queryClient = useQueryClient()
  const query = useQuery({ queryKey: ['admission'], queryFn: api.admissionPolicy })
  const update = useMutation({
    mutationFn: (payload: { version: number; orderEnabled: boolean; paymentEnabled: boolean; reason: string }) =>
      api.updateAdmissionPolicy(payload.version, { orderEnabled: payload.orderEnabled, paymentEnabled: payload.paymentEnabled, reason: payload.reason }),
    onSuccess: async () => {
      setConfirmDisable(false)
      setOrderEnabled(undefined)
      setPaymentEnabled(undefined)
      setReason('')
      await queryClient.invalidateQueries({ queryKey: ['admission'] })
    },
    onError: (error) => void invalidateIfVersionConflict(queryClient, error, ['admission']),
  })

  const nextOrder = orderEnabled ?? query.data?.orderEnabled ?? true
  const nextPayment = paymentEnabled ?? query.data?.paymentEnabled ?? true
  const disabling = Boolean(query.data && ((query.data.orderEnabled && !nextOrder) || (query.data.paymentEnabled && !nextPayment)))

  const changes = query.data ? [
    nextOrder !== query.data.orderEnabled && (nextOrder ? '开放新订单' : '暂停新订单'),
    nextPayment !== query.data.paymentEnabled && (nextPayment ? '开放新支付' : '暂停新支付'),
  ].filter(Boolean) : []

  function payload() {
    if (!query.data || !canWrite || !changes.length) return undefined
    return {
      version: query.data.version,
      orderEnabled: nextOrder,
      paymentEnabled: nextPayment,
      reason: reason.trim(),
    }
  }

  function submit(event: FormEvent) {
    event.preventDefault()
    const body = payload()
    if (!body) return
    if (disabling) {
      setConfirmDisable(true)
      return
    }
    update.mutate(body)
  }

  return (
    <div className="workspace configuration-workspace">
      <PageHeader
        title="准入策略"
        description="查看下单与支付的生效状态，按需调整新增交易受理。"
      />
      {!canWrite ? <StateBanner tone="warn" title="当前令牌不能改策略" detail="仍可读取。保存需要 trade.admission.write。" /> : null}
      <MutationBanner error={update.error} success={update.data ? `已保存 版本 ${update.data.version}` : undefined} />
      <div className="registry-layout">
        <Panel className="record-summary">
          <h2>订单与支付受理</h2>
          {query.isLoading ? <StateBanner tone="loading" title="正在读取" detail="正在获取生效策略。" /> : null}
          {query.isError ? <StateBanner tone="error" title={describeProblem(query.error).title} detail={describeProblem(query.error).detail} /> : null}
          {query.data ? <dl className="summary-fields">
            <div><dt>当前新订单受理</dt><dd><Badge tone={query.data.orderEnabled ? 'good' : 'warn'}>{query.data.orderEnabled ? '开放' : '暂停'}</Badge></dd></div>
            <div><dt>当前新支付受理</dt><dd><Badge tone={query.data.paymentEnabled ? 'good' : 'warn'}>{query.data.paymentEnabled ? '开放' : '暂停'}</Badge></dd></div>
            <div><dt>策略版本</dt><dd>{query.data.version}</dd></div>
          </dl> : null}
        </Panel>
        {query.data ? (
          <Panel className="settings-form">
            <h2>调整新增受理</h2>
            <p>暂停后，既有恢复任务仍会继续处理。</p>
            {changes.length > 0 && <StateBanner tone={disabling ? 'warn' : 'info'} title="保存后生效" detail={changes.join('、')} />}
            <StackForm onSubmit={submit} actions={<Button tone="primary" type="submit" disabled={!canWrite || !changes.length || update.isPending || !reason.trim()}>保存</Button>}>
              <Field label="新订单受理">
                <Select value={String(orderEnabled ?? query.data.orderEnabled)} onChange={(value) => setOrderEnabled(value === 'true')}>
                  <option value="true">允许新订单</option>
                  <option value="false">关闭新订单</option>
                </Select>
              </Field>
              <Field label="新支付受理">
                <Select value={String(paymentEnabled ?? query.data.paymentEnabled)} onChange={(value) => setPaymentEnabled(value === 'true')}>
                  <option value="true">允许新支付</option>
                  <option value="false">关闭新支付</option>
                </Select>
              </Field>
              <Field label="原因" wide><input value={reason} onChange={(event) => setReason(event.target.value)} required /></Field>
            </StackForm>
          </Panel>
        ) : null}
      </div>
      {confirmDisable ? (
        <ConfirmDialog
          title="关闭新增受理"
          description="关闭只影响新订单或新支付，不会取消既有恢复任务。"
          confirmLabel="确认关闭"
          pending={update.isPending}
          onClose={() => setConfirmDisable(false)}
          onConfirm={() => {
            const body = payload()
            if (body) update.mutate(body)
          }}
        >
          <MutationBanner error={update.error} />
          <p>下单 {nextOrder ? '允许' : '关闭'} · 支付 {nextPayment ? '允许' : '关闭'}</p>
        </ConfirmDialog>
      ) : null}
    </div>
  )
}
