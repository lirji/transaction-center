import { useDraftGuard } from '../../shared/ui/useDraftGuard'
import { formatMinor } from '../../shared/api/money'
import { financialLabels, orderLabels } from '../orders/orderStatus'
import { useState, type FormEvent } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useMutation, useQuery } from '@tanstack/react-query'
import { Button, ConfirmDialog, Field, PageHeader, Panel, StackForm, StateBanner } from '../../components/ui'
import { api } from '../../shared/api/client'
import { MutationBanner, QueryError } from '../../shared/ui/QueryGate'
import { useAuth } from '../../shared/auth/useAuth'
import { TRADE_FULFILLMENT_WRITE } from '../../shared/auth/auth-context'

export function FulfillmentPage() {
  const [params] = useSearchParams()
  const initial = params.get('orderNo') ?? ''
  return <FulfillmentForm key={initial} initial={initial} />
}

function FulfillmentForm({ initial }: { initial: string }) {
  const auth = useAuth()
  const canWrite = auth.hasScope(TRADE_FULFILLMENT_WRITE)
  const [orderNo, setOrderNo] = useState(initial)
  const [checked, setChecked] = useState('')
  const check = useQuery({
    queryKey: ['admin-order', checked], queryFn: ({ signal }) => api.order(checked, signal), enabled: !!checked, retry: false,
  })
  const [sourceRequestId, setSourceRequestId] = useState('')
  const [deliveryRef, setDeliveryRef] = useState('')
  const [confirmOpen, setConfirmOpen] = useState(false)
  const fulfill = useMutation({
    mutationFn: (payload: { orderNo: string; sourceRequestId: string; deliveryRef: string }) =>
      api.createFulfillment(payload.orderNo, { sourceRequestId: payload.sourceRequestId, deliveryRef: payload.deliveryRef }),
    onSuccess: () => {
      setConfirmOpen(false)
      setSourceRequestId('')
      setDeliveryRef('')
      if (checked) void check.refetch()
    },
  })

  const delivery = useDraftGuard('交付信息', canWrite && Boolean(sourceRequestId || deliveryRef))
  function changeOrder(next: string) {
    if (next.trim() === orderNo.trim()) return setOrderNo(next)
    delivery.request(() => {
      setOrderNo(next)
      setChecked('')
      setSourceRequestId('')
      setDeliveryRef('')
      fulfill.reset()
    }, '更换订单会清空当前来源请求号和交付凭证，不会声明交付。')
  }

  function submit(event: FormEvent) {
    event.preventDefault()
    if (fulfill.isPending || !canWrite || !orderNo.trim() || !sourceRequestId.trim() || !deliveryRef.trim()) return
    setConfirmOpen(true)
  }

  return (
    <div className="workspace configuration-workspace">
      <PageHeader
        title="履约"
        description="核对整单商品及交付凭证后，登记实际交付。"
      />
      {!canWrite ? <StateBanner tone="warn" title="当前令牌不能声明履约" detail="写入需要 trade.fulfillment.write。" /> : null}
      <div className="registry-layout fulfillment-layout">
        <Panel className="record-summary">
          <h2>交付前核对</h2>
          <Field label="订单号" hint="可从订单详情带入。更换订单会清空请求号与凭证。">
            <input value={orderNo} onChange={event => changeOrder(event.target.value)} placeholder="ORD-…" required />
          </Field>
          <Button disabled={!orderNo.trim()} loading={!!checked && check.isFetching}
            onClick={() => checked === orderNo.trim() ? void check.refetch() : setChecked(orderNo.trim())}>
            {checked ? '重新核对' : '核对订单'}
          </Button>
          {checked && !check.isFetching && (check.isError ? <QueryError query={check} /> : check.data &&
            <dl className="summary-fields">
              <div><dt>订单状态</dt><dd>{orderLabels[check.data.status]}</dd></div>
              <div><dt>资金状态</dt><dd>{financialLabels[check.data.financialStatus]}</dd></div>
              <div><dt>应付金额</dt><dd className="summary-amount">{formatMinor(check.data.payableAmount, check.data.currency)}</dd></div>
              <div><dt>履约单</dt><dd>{check.data.fulfillment?.businessNo ?? check.data.fulfillment?.fulfillmentNo ?? '暂无记录'}</dd></div>
            </dl>)}
          {orderNo.trim()
            ? <Link target="_blank" rel="noopener" title="在新标签页打开" className="button secondary" to={`/orders/${encodeURIComponent(orderNo.trim())}?section=fulfillment`}>核对订单与履约记录</Link>
            : <Link target="_blank" rel="noopener" title="在新标签页打开" className="button secondary" to="/orders">查找订单</Link>}
        </Panel>
        <Panel className="settings-form">
          <h2>交付信息</h2>
          <p>请确认整单商品均已实际交付，并填写可追溯的凭证。</p>
          <MutationBanner error={fulfill.error} success={fulfill.data ? `履约单 ${fulfill.data.resourceNo} · ${fulfill.data.status === 'DELIVERED' ? '已交付' : fulfill.data.status}` : undefined} />
          <StackForm onSubmit={submit} actions={<Button tone="primary" type="submit" aria-haspopup="dialog" loading={fulfill.isPending} disabled={!orderNo.trim() || !sourceRequestId.trim() || !deliveryRef.trim() || !canWrite}>声明已交付</Button>}>
            <Field label="来源请求号"><input value={sourceRequestId} onChange={(event) => setSourceRequestId(event.target.value)} required /></Field>
            <Field label="交付凭证引用"><input value={deliveryRef} onChange={(event) => setDeliveryRef(event.target.value)} required /></Field>
          </StackForm>
        </Panel>
      </div>
      {delivery.dialog}
      {confirmOpen ? (
        <ConfirmDialog
          title="确认整单已交付"
          description="这会声明整单全部明细已经实际交付，不是确认支付。"
          confirmLabel="确认交付"
          tone="primary"
          pending={fulfill.isPending}
          onClose={() => setConfirmOpen(false)}
          onConfirm={() => fulfill.mutate({
            orderNo: orderNo.trim(),
            sourceRequestId: sourceRequestId.trim(),
            deliveryRef: deliveryRef.trim(),
          })}
        >
          <MutationBanner error={fulfill.error} />
          <dl className="kv"><dt>订单号</dt><dd>{orderNo.trim()}</dd><dt>来源请求号</dt><dd>{sourceRequestId.trim()}</dd><dt>交付凭证</dt><dd>{deliveryRef.trim()}</dd></dl>
        </ConfirmDialog>
      ) : null}
    </div>
  )
}
