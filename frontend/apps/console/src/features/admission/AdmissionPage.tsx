import { HistoryLink } from '../../components/AuditNavigation'
import { DraftReset } from '../../shared/ui/DraftReset'
import { ChangeSummary } from '../../components/ChangeSummary'
import { Select } from '../../components/Select'
import { useState, type FormEvent } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Badge, Button, ConfirmDialog, Field, PageHeader, Panel, StackForm, StateBanner } from '../../components/ui'
import { api } from '../../shared/api/client'
import { MutationBanner } from '../../shared/ui/QueryGate'
import { invalidateIfVersionConflict } from '../../shared/ui/invalidateIfVersionConflict'
import { describeProblem, isUncertainWrite, isVersionConflict } from '../../shared/api/client'
import { useAuth } from '../../shared/auth/useAuth'
import { TRADE_ADMISSION_WRITE } from '../../shared/auth/auth-context'

export function AdmissionPage() {
  const auth = useAuth()
  const canWrite = auth.hasScope(TRADE_ADMISSION_WRITE)
  const [orderEnabled, setOrderEnabled] = useState<boolean>()
  const [paymentEnabled, setPaymentEnabled] = useState<boolean>()
  const [reason, setReason] = useState('')
  const [confirmation, setConfirmation] = useState<ReturnType<typeof payload>>()

  function resetPolicy() {
    setOrderEnabled(undefined)
    setPaymentEnabled(undefined)
    setReason('')
  }

  const queryClient = useQueryClient()
  const query = useQuery({ queryKey: ['admission'], queryFn: api.admissionPolicy })
  const update = useMutation({
    mutationFn: (payload: { version: number; orderEnabled: boolean; paymentEnabled: boolean; reason: string }) =>
      api.updateAdmissionPolicy(payload.version, { orderEnabled: payload.orderEnabled, paymentEnabled: payload.paymentEnabled, reason: payload.reason }),
    onSuccess: async () => {
      setConfirmation(undefined)
      resetPolicy()
      await queryClient.invalidateQueries({ queryKey: ['admission'] })
    },
    onError: async error => {
      if (isVersionConflict(error)) {
        setConfirmation(undefined)
        await invalidateIfVersionConflict(queryClient, error, ['admission'])
      }
    },
  })

  const nextOrder = orderEnabled ?? query.data?.orderEnabled ?? true
  const nextPayment = paymentEnabled ?? query.data?.paymentEnabled ?? true
  const disabling = Boolean(query.data && ((query.data.orderEnabled && !nextOrder) || (query.data.paymentEnabled && !nextPayment)))

  const changes = query.data ? [
    nextOrder !== query.data.orderEnabled && (nextOrder ? '开放新订单' : '暂停新订单'),
    nextPayment !== query.data.paymentEnabled && (nextPayment ? '开放新支付' : '暂停新支付'),
  ].filter(Boolean) : []

  function payload() {
    if (!query.data || !canWrite || query.isError || query.isFetching || update.isPending || !reason.trim() || !changes.length) return undefined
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
    update.reset()
    setConfirmation(body)
  }

  const uncertain = isUncertainWrite(update.error)
  function closeConfirmation() {
    setConfirmation(undefined)
    if (uncertain) void query.refetch()
  }

  const outdated = confirmation && (confirmation.version !== query.data?.version || query.isError || query.isFetching || !canWrite)
  const preview = query.data && <ChangeSummary rows={[
    { label: '新订单', before: query.data.orderEnabled, after: nextOrder },
    { label: '新支付', before: query.data.paymentEnabled, after: nextPayment },
  ]} />
  return (
    <div className="workspace configuration-workspace">
      <PageHeader
        title="准入策略"
        actions={auth.tenantId && <HistoryLink type="ADMISSION_POLICY" id={auth.tenantId} />}
        description="查看下单与支付的生效状态，按需调整新增交易受理。"
      />
      {!canWrite ? <StateBanner tone="warn" title="当前令牌不能改策略" detail="仍可读取。保存需要 trade.admission.write。" /> : null}
      <MutationBanner error={confirmation ? null : update.error} success={update.data ? `已保存 版本 ${update.data.version}` : undefined} />
      <div className="registry-layout">
        <Panel className="record-summary">
          <h2>订单与支付受理</h2>
          {query.isLoading ? <StateBanner tone="loading" title="正在读取" detail="正在获取生效策略。" /> : null}
          {query.isError ? <StateBanner tone="error" title={describeProblem(query.error).title} detail={describeProblem(query.error).detail} /> : null}
          {query.isError && <Button loading={query.isFetching} onClick={() => void query.refetch()}>重新读取策略</Button>}
          {query.data ? <dl className="summary-fields">
            <div><dt>当前新订单受理</dt><dd><Badge tone={query.data.orderEnabled ? 'good' : 'warn'}>{query.data.orderEnabled ? '开放' : '暂停'}</Badge></dd></div>
            <div><dt>当前新支付受理</dt><dd><Badge tone={query.data.paymentEnabled ? 'good' : 'warn'}>{query.data.paymentEnabled ? '开放' : '暂停'}</Badge></dd></div>
            <div><dt>策略版本</dt><dd>{query.data.version}</dd></div>
          </dl> : null}
        </Panel>
        {query.data && canWrite ? (
          <Panel className="settings-form">
            <h2>调整新增受理</h2>
            <p>暂停后，既有恢复任务仍会继续处理。</p>
            {changes.length > 0 && <StateBanner tone={disabling ? 'warn' : 'info'} title="保存后生效" detail={changes.join('、')} />}
            {changes.length > 0 && preview}
            <StackForm onSubmit={submit} actions={<>
              <DraftReset label="准入策略修改" dirty={Boolean(changes.length || reason)} pending={update.isPending} reset={resetPolicy} />
              <Button aria-haspopup="dialog" tone="primary" type="submit" disabled={query.isError || query.isFetching || !canWrite || !changes.length || update.isPending || !reason.trim()}>保存</Button></>}>
              <Field label="新订单受理">
                <Select disabled={update.isPending} value={String(orderEnabled ?? query.data.orderEnabled)} onChange={(value) => setOrderEnabled(value === String(query.data?.orderEnabled) ? undefined : value === 'true')}>
                  <option value="true">允许新订单</option>
                  <option value="false">关闭新订单</option>
                </Select>
              </Field>
              <Field label="新支付受理">
                <Select disabled={update.isPending} value={String(paymentEnabled ?? query.data.paymentEnabled)} onChange={(value) => setPaymentEnabled(value === String(query.data?.paymentEnabled) ? undefined : value === 'true')}>
                  <option value="true">允许新支付</option>
                  <option value="false">关闭新支付</option>
                </Select>
              </Field>
              <Field label="原因" wide><input maxLength={255} disabled={update.isPending} value={reason} onChange={(event) => setReason(event.target.value)} required /></Field>
            </StackForm>
          </Panel>
        ) : null}
      </div>
      {confirmation ? (
        <ConfirmDialog
          title={disabling ? '关闭新增受理' : '核对准入变更'}
          description={`策略版本 ${confirmation.version} · 仅影响新增受理，既有恢复任务继续执行。`}
          tone={!uncertain && disabling ? 'danger' : 'primary'}
          confirmLabel={uncertain ? '重新读取策略' : outdated ? '返回核对' : disabling ? '确认关闭' : '确认保存'}
          pending={update.isPending}
          onClose={closeConfirmation}
          onConfirm={() => {
            if (uncertain || outdated) closeConfirmation()
            else update.mutate(confirmation)
          }}
        >
          {outdated ? <StateBanner tone="warn" title="策略信息已变化或无法核实" detail="请返回页面重新核对生效策略。" />
            : !isVersionConflict(update.error) && <MutationBanner error={update.error} />}
          {!outdated && preview}
          <p>原因 · {confirmation.reason}</p>
        </ConfirmDialog>
      ) : null}
    </div>
  )
}
