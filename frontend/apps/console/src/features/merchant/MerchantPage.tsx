import { HistoryLink } from '../../components/AuditNavigation'
import { DraftReset } from '../../shared/ui/DraftReset'
import { ChangeSummary } from '../../components/ChangeSummary'
import { useState, type FormEvent } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Badge, Button, ConfirmDialog, Field, PageHeader, Panel, StackForm, StateBanner, CopyValue } from '../../components/ui'
import { api, ApiProblem, isUncertainWrite, isVersionConflict } from '../../shared/api/client'
import { MutationBanner } from '../../shared/ui/QueryGate'
import { invalidateIfVersionConflict } from '../../shared/ui/invalidateIfVersionConflict'

export function MerchantPage() {
  const [merchantNo, setMerchantNo] = useState('')
  const [name, setName] = useState('')
  const [reason, setReason] = useState('')
  const [confirmation, setConfirmation] = useState<Parameters<typeof api.changeMerchantStatus>[0]>()

  function resetMerchant() {
    setMerchantNo('')
    setName('')
  }

  const queryClient = useQueryClient()
  const query = useQuery({ queryKey: ['merchant'], queryFn: api.merchant, retry: false })
  const missing = query.error instanceof ApiProblem && query.error.status === 404
  const create = useMutation({
    mutationFn: api.createMerchant,
    onSuccess: async () => {
      resetMerchant()
      await queryClient.invalidateQueries({ queryKey: ['merchant'] })
    },
  })
  const change = useMutation({
    mutationFn: api.changeMerchantStatus,
    onSuccess: async () => {
      setConfirmation(undefined)
      setReason('')
      await queryClient.invalidateQueries({ queryKey: ['merchant'] })
    },
    onError: async error => {
      if (isVersionConflict(error)) {
        setConfirmation(undefined)
        await invalidateIfVersionConflict(queryClient, error, ['merchant'])
      }
    },
  })

  function submitCreate(event: FormEvent) {
    event.preventDefault()
    create.mutate({ merchantNo: merchantNo.trim(), name: name.trim() })
  }

  const uncertain = isUncertainWrite(change.error)
  function closeConfirmation() {
    setConfirmation(undefined)
    if (uncertain) void query.refetch()
  }

  const outdated = confirmation && (confirmation.expectedVersion !== query.data?.version || query.isFetching)
  const nextStatus = query.data?.status === 'FROZEN' ? 'ACTIVE' : 'FROZEN'

  return (
    <div className="workspace configuration-workspace">
      <PageHeader
        title="逻辑商户"
        actions={query.data && <HistoryLink type="MERCHANT" id={query.data.merchantId} />}
        description="管理当前租户的商户资料和接单状态，按需冻结或恢复新订单受理。"
      />
      {query.isError && !missing && <Button loading={query.isFetching} onClick={() => void query.refetch()}>重新读取商户</Button>}
      <MutationBanner error={confirmation ? null : create.error ?? change.error} success={change.data ? `已变更，记录编号 ${change.data.resourceId}` : create.data ? `已创建，记录编号 ${create.data.resourceId}` : undefined} />
      {query.isLoading ? <StateBanner tone="loading" title="正在读取" detail="正在获取当前租户的商户资料。" /> : null}
      {query.isError && !missing ? <StateBanner tone="error" title="无法读取商户" detail={query.error instanceof Error ? query.error.message : '读取失败'} /> : null}
      {query.data ? (
        <div className="registry-layout">
          <Panel className="record-summary">
            <h2>商户信息</h2>
            <dl className="kv">
              <dt>商户 ID</dt><dd><CopyValue value={query.data.merchantId} name="商户 ID" /></dd>
              <dt>商户号</dt><dd><CopyValue value={query.data.merchantNo} name="商户号" /></dd>
              <dt>商户名称</dt><dd>{query.data.name}</dd>
              <dt>状态</dt><dd><Badge tone={query.data.status === 'ACTIVE' ? 'good' : 'danger'}>{query.data.status === 'ACTIVE' ? '正常' : '冻结'}</Badge></dd>
              <dt>版本</dt><dd className="mono">{query.data.version}</dd>
            </dl>
          </Panel>
          <Panel className="settings-form">
            <h2>接单管理</h2>
            <p>接单状态只影响新的订单受理。变更前需要填写原因并确认。</p>
            <StackForm
              onSubmit={(event) => {
                event.preventDefault()
                if (!query.data || query.isError || query.isFetching || !reason.trim() || change.isPending) return
                create.reset()
                change.reset()
                setConfirmation({ expectedVersion: query.data.version, targetStatus: nextStatus, reason: reason.trim() })
              }}
              actions={<>
              <DraftReset label="接单状态修改" dirty={Boolean(reason)} pending={change.isPending} reset={() => setReason('')} />
              <Button tone={nextStatus === 'FROZEN' ? 'danger' : 'primary'} type="submit" aria-haspopup="dialog" loading={change.isPending} disabled={query.isFetching || query.isError || !reason.trim()}>{query.data.status === 'FROZEN' ? '恢复接单' : '冻结新订单'}</Button>
            </>}
            >
              <Field label="原因"><input required value={reason} onChange={(event) => setReason(event.target.value)} maxLength={255} /></Field>
            </StackForm>
          </Panel>
        </div>
      ) : null}
      {missing ? (
        <Panel className="settings-form standalone-form">
          <h2>创建商户</h2>
          <StackForm onSubmit={submitCreate} actions={<>
              <DraftReset label="商户创建" dirty={Boolean(merchantNo || name)} pending={create.isPending} reset={resetMerchant} />
              <Button tone="primary" type="submit" loading={create.isPending}>创建</Button>
            </>}>
            <Field label="商户号"><input disabled={create.isPending} value={merchantNo} onChange={(event) => setMerchantNo(event.target.value)} maxLength={64} required /></Field>
            <Field label="商户名称"><input disabled={create.isPending} value={name} onChange={(event) => setName(event.target.value)} maxLength={200} required /></Field>
          </StackForm>
        </Panel>
      ) : null}
      {confirmation && query.data ? (
        <ConfirmDialog
          title={confirmation.targetStatus === 'FROZEN' ? '冻结新订单' : '恢复接单'}
          description={`商户 ${query.data.name}（${query.data.merchantNo}），当前版本 ${confirmation.expectedVersion}。状态变更影响新订单受理。`}
          confirmLabel={uncertain ? '重新读取商户' : outdated || query.isError ? '返回核对' : confirmation.targetStatus === 'FROZEN' ? '确认冻结' : '确认恢复'}
          tone={!uncertain && confirmation.targetStatus === 'FROZEN' ? 'danger' : 'primary'}
          pending={change.isPending}
          onClose={closeConfirmation}
          onConfirm={() => {
            if (uncertain || outdated || query.isError) closeConfirmation()
            else change.mutate(confirmation)
          }}
        >
          <MutationBanner error={change.error} />
          {!outdated && !query.isError && <ChangeSummary labels={['冻结', '正常']}
            rows={[{ label: '商户接单', before: query.data.status === 'ACTIVE', after: confirmation.targetStatus === 'ACTIVE' }]} />}
          <p>原因 · {confirmation.reason}</p>
          {(outdated || query.isError) && <StateBanner tone="warn" title="商户信息已变化或无法核实" detail="请返回页面重新核对接单状态。" />}
        </ConfirmDialog>
      ) : null}
    </div>
  )
}
