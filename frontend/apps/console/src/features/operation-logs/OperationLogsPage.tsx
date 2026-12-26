import { ReviewDrawer } from '../../components/ReviewDrawer'
import { NumberedPagePager } from '../../components/NumberedPager'
import { useNumberedList, auditProjection } from '../../shared/ui/useNumberedList'
import { operationAuditEntrySchema } from '../../shared/api/schemas'
import { appliedFilters } from '../../shared/ui/appliedFilters'
import { useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { Badge, Button, CopyValue, Field, PageHeader, Panel, DataTable } from '../../components/ui'
import { api } from '../../shared/api/client'
import type { OperationAuditEntry } from '../../shared/api/schemas'
import { parseTimeWindow } from '../../shared/api/validate'
import { dash, formatBeijingTime, statusTone } from '../../shared/ui/display'
import { EmptySelect, FilterBar, TimeRangeFields } from '../../shared/ui/FilterBar'
import { PageQueryGate } from '../../shared/ui/QueryGate'
import { isoFromSearch, useAdminListSearch } from '../../shared/ui/useAdminListSearch'
import { refundAuditActions, refundAuditResults } from '../../shared/ui/refundAuditLabels'

const resourceLabels: Record<string, string> = {
  ORDER: '订单',
  REFUND: '退款',
  RETURN: '退货',
  MEMBER: '会员',
  MERCHANT: '商户',
  SKU: '商品规格',
  QUOTE: '报价',
  CONSENT_DOCUMENT: '条款',
  PAYMENT_CHANNEL: '支付渠道',
  REFUND_POLICY: '退款策略',
  APPROVAL_REQUEST: '退款审批请求',
  ADMISSION_POLICY: '准入策略',
  FULFILLMENT_INGRESS: '履约受理',
  OUTBOX: 'Outbox',
  RECONCILIATION_CASE: '对账差异',
  RECONCILIATION_OPERATION: '对账处置',
}

const resourceTypes = Object.keys(resourceLabels)
const detailRoutes = new Map([['ORDER', '/orders'], ['REFUND', '/refunds'], ['QUOTE', '/quotes']])

const actionLabels: Record<string, string> = {
  ...refundAuditActions,
  'order.create': '创建订单',
  'order.paid': '确认收款',
  'order.cancelled': '取消订单',
  'order.CANCELLED': '取消订单',
  'order.CLOSING': '发起关单',
  'order.delivered': '确认交付',
  'order.completed': '完成订单',
  'order.return.inspect': '验收退货',
  'fulfillment.ingress.DELIVER': '受理交付',
  'fulfillment.ingress.COMPLETE': '受理完成订单',
  'fulfillment.ingress.CONFIRM': '受理确认收货',
  'fulfillment.ingress.RETURN_CREATE': '受理退货申请',
  'fulfillment.ingress.RETURN_INSPECT': '受理退货验收',
  'refund.policy': '更新退款策略',
  'refund.approval.rejected-request': '拒绝审批请求',
  'member.profile': '修改会员资料',
  'member.status.ACTIVE': '启用会员',
  'member.status.FROZEN': '冻结会员',
  'member.consent.GRANT': '同意条款',
  'member.consent.WITHDRAW': '撤回同意',
  'merchant.create': '创建商户',
  'merchant.status.ACTIVE': '启用商户',
  'merchant.status.FROZEN': '冻结商户',
  'sku.add': '新增商品规格',
  'sku.edit': '修改商品规格',
  'quote.create': '创建报价',
  'consent-document.publish': '发布条款',
  'operations.request': '发起复核申请',
  'operations.decide': '提交复核决定',
  'operations.request.failed': '复核申请失败',
  'operations.decide.failed': '复核决定失败',
  'payment.channel.create': '登记支付渠道',
  'admission.update': '更新准入策略',
  'outbox.replay': '重放 Outbox 事件',
  'reconciliation.report': '受理对账差异',
  'reconciliation.query': '发起对账查询',
  'reconciliation.query.result': '记录对账查询结果',
}

function ResourceReference({ row }: { row: OperationAuditEntry }) {
  const { search, state } = useLocation()
  const route = detailRoutes.get(row.resourceType)
  return route && row.resourceId
    ? <Link state={{ fromAudit: search, channelSearch: state?.channelSearch, auditRow: row.id }} to={`${route}/${encodeURIComponent(row.resourceId)}`} className="mono">{row.resourceId}</Link>
    : <span className="mono">{dash(row.resourceId)}</span>
}

function OperationRows({ rows }: { rows: OperationAuditEntry[] }) {
  const { state, search } = useLocation()
  const [preview, setPreview] = useState<string | undefined>(state?.auditPreview)
  const index = rows.findIndex(row => row.id === preview)
  const current = rows[index]
  const route = current && detailRoutes.get(current.resourceType)
  return (
    <>
    <DataTable label="操作日志列表" className="trade-list-table operation-log-table">
      <thead>
        <tr><th className="time-cell">时间（北京时间）</th><th>对象类型</th><th>对象编号</th><th>动作</th><th>结果</th><th>操作人摘要</th><th>追踪编号</th><th>操作</th></tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={row.id} id={`audit-row-${row.id}`} className={current === row || (!current && state?.auditRow === row.id) ? 'selected-order' : undefined}>
            <td className="time-cell">{formatBeijingTime(row.occurredAt)}</td>
            <td>{resourceLabels[row.resourceType] ?? row.resourceType}</td>
            <td><ResourceReference row={row} /></td>
            <td>{actionLabels[row.action] ?? row.action}</td>
            <td>
              <Badge tone={statusTone(row.result)}>{row.result === 'RECORDED' ? '已记录' : refundAuditResults[row.result] ?? row.result}</Badge>
              {row.errorCode && <small className="mono">{row.errorCode}</small>}
            </td>
            <td className="mono audit-actor">{row.actorId}</td>
            <td className="mono audit-trace">{dash(row.traceId)}</td>
            <td className="row-action-cell"><Button tone="ghost" aria-haspopup="dialog" onClick={() => setPreview(row.id)}>日志速览</Button></td>
          </tr>
        ))}
      </tbody>
    </DataTable>
    {current && <ReviewDrawer title={actionLabels[current.action] ?? current.action} description="操作日志速览"
      index={index} count={rows.length} select={i => setPreview(rows[i].id)} close={() => setPreview(undefined)}
      footer={<>
        <Button onClick={() => setPreview(undefined)}>关闭速览</Button>
        {route && current.resourceId && <Link className="button primary"
          state={{ fromAudit: search, auditPreview: current.id, auditRow: current.id, channelSearch: state?.channelSearch }}
          to={route + '/' + encodeURIComponent(current.resourceId)}>查看对象详情</Link>}
      </>}>
      <div><dt>结果</dt><dd><Badge tone={statusTone(current.result)}>{current.result === 'RECORDED' ? '已记录' : refundAuditResults[current.result] ?? current.result}</Badge></dd></div>
      {current.errorCode && <div><dt>错误码</dt><dd>{current.errorCode}</dd></div>}
      <div><dt>时间（北京时间）</dt><dd>{formatBeijingTime(current.occurredAt)}</dd></div>
      <div><dt>对象类型</dt><dd>{resourceLabels[current.resourceType] ?? current.resourceType}</dd></div>
      <div><dt>对象编号</dt><dd>{current.resourceId ? <CopyValue value={current.resourceId} name="对象编号" /> : '—'}</dd></div>
      <div><dt>操作人摘要</dt><dd className="mono">{current.actorId}</dd></div>
      <div><dt>追踪编号</dt><dd>{current.traceId ? <CopyValue value={current.traceId} name="追踪编号" /> : '—'}</dd></div>
    </ReviewDrawer>}
    </>
  )
}

type Filters = { resourceType?: string; resourceRef?: string; createdFrom?: string; createdTo?: string }

function OperationFilters({ params, apply, remove }: { params: URLSearchParams; apply: (filters: Filters) => void; remove: (keys: string[]) => void }) {
  const [resourceType, setResourceType] = useState(params.get('resourceType') ?? '')
  const [resourceRef, setResourceRef] = useState(params.get('resourceRef') ?? '')
  const [from, setFrom] = useState(isoFromSearch(params, 'createdFrom'))
  const [to, setTo] = useState(isoFromSearch(params, 'createdTo'))
  const [error, setError] = useState('')

  function submit() {
    setError('')
    try {
      apply({
        resourceType: resourceType || undefined,
        resourceRef: resourceRef.trim() || undefined,
        ...parseTimeWindow(from, to),
      })
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '筛选时间无效')
    }
  }

  function reset() {
    setResourceType('')
    setResourceRef('')
    setFrom('')
    setTo('')
    setError('')
    apply({})
  }

  return (
    <div className="queue-filter">
      <FilterBar onSubmit={submit} onReset={reset} invalid={Boolean(error)}
        applied={appliedFilters(params, remove, [
          ['对象类型', 'resourceType', () => setResourceType(''), (value) => resourceLabels[value] ?? value],
          ['对象编号', 'resourceRef', () => setResourceRef('')],
          ['发生时间', ['createdFrom', 'createdTo'], () => { setFrom(''); setTo(''); setError('') }],
        ])}
        activeAdvanced={params.has('createdFrom') || params.has('createdTo') ? 1 : 0}
        advanced={<TimeRangeFields from={from} to={to} onFrom={setFrom} onTo={setTo} error={error} />}>
        <Field label="对象类型">
          <EmptySelect value={resourceType} onChange={setResourceType}
            options={resourceType && !resourceTypes.includes(resourceType) ? [...resourceTypes, resourceType] : resourceTypes}
            optionLabel={(type) => Object.hasOwn(resourceLabels, type) ? resourceLabels[type] : type} />
        </Field>
        <Field label="对象编号" hint="精确匹配日志中的对象编号">
          <input value={resourceRef} onChange={(event) => setResourceRef(event.target.value)} maxLength={64} />
        </Field>
      </FilterBar>
    </div>
  )
}

export function OperationLogsPage() {
  const { state } = useLocation()
  const { params, after, page, setPage, apply, remove, setAfter, pageSize, setPageSize } = useAdminListSearch()
  const filters = {
    resourceType: params.get('resourceType') || undefined,
    resourceRef: params.get('resourceRef') || undefined,
    createdFrom: params.get('createdFrom') || undefined,
    createdTo: params.get('createdTo') || undefined,
  }
  const query = useNumberedList({
    queryKey: ['operation-logs', after, pageSize, filters],
    queryFn: ({ signal }) => api.operationAudits({ ...filters, limit: pageSize === 20 ? undefined : pageSize, cursor: after === '0' ? undefined : after }, signal),
    retry: false,
  }, { path: 'numbered-operations/operation-audits', schema: operationAuditEntrySchema, after: after, page: page, pageSize: pageSize, filters: filters }, auditProjection)

  return (
    <div className="workspace queue-workspace">
      <PageHeader title="操作日志" actions={typeof state?.channelSearch === 'string' &&
        <Link className="button secondary" to={{ pathname: '/payment-channels', search: state.channelSearch }}
          state={{ restoreListScroll: true }}>返回支付渠道</Link>} description="查看当前租户已记录的交易业务操作。" />
      <div className="section-gap">
        <Panel className="table-panel queue-results">
          <div className="queue-heading"><h2 className="table-title">操作日志记录</h2><p>按业务对象与时间范围追溯操作。</p></div>
          <OperationFilters key={JSON.stringify(filters)} params={params} apply={apply} remove={remove} />
          <PageQueryGate query={query} onResetFilters={Object.values(filters).some(Boolean) ? () => apply({}) : undefined} emptyTitle="暂无操作日志" emptyDetail="当前筛选范围没有操作记录。">
            {(page) => <OperationRows rows={page.items} />}
          </PageQueryGate>
          <NumberedPagePager numbered={query.numbered} onNumber={setPage} scope={['operation-logs', filters]} after={after} onPage={setAfter} pageSize={pageSize} onPageSize={setPageSize}
            result={query.isSuccess ? query.data : undefined} />
        </Panel>
      </div>
    </div>
  )
}
