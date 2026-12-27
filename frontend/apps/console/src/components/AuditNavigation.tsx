import { useLayoutEffect, useRef } from 'react'
import { ArrowLeft, Info } from 'lucide-react'
import { Link, useLocation } from 'react-router-dom'
import { useAuth } from '../shared/auth/useAuth'

const origins = {
  PAYMENT_CHANNEL: ['/payment-channels', '支付渠道', 'channel-list'],
  RECONCILIATION_CASE: ['/reconciliation', '对账差异', 'reconciliation-queue'],
  OUTBOX: ['/outbox', '发布隔离', 'outbox-queue'],
  MERCHANT: ['/merchant', '逻辑商户', ''],
  ADMISSION_POLICY: ['/admission', '准入策略', ''],
} as const

type Resource = keyof typeof origins

export function HistoryLink({ type, id, inline, label }: { type: Resource; id: string; inline?: boolean; label?: string }) {
  const { search } = useLocation()
  const { tenantId, subject } = useAuth()
  const row = origins[type][2] ? 'source-' + id : undefined
  const auditOrigin = { type, search, row, tenantId, subject }
  return <Link className={inline ? 'button ghost' : 'button secondary'} data-source-row={row}
    state={{ auditOrigin }} to={'/operation-logs?' + new URLSearchParams({ resourceType: type, resourceRef: id })}>
    {label ?? (inline ? '查日志' : type === 'OUTBOX' ? '查看重放日志' : '查看变更日志')}
  </Link>
}

export function AuditSourceLink() {
  const { state } = useLocation()
  const { tenantId, subject } = useAuth()
  const source = state?.auditOrigin
  // 只允许返回已知模块，不从日志当前筛选推断来源或拼接任意地址。
  if (!source || source.tenantId !== tenantId || source.subject !== subject ||
      typeof source.search !== 'string' || !Object.hasOwn(origins, source.type)) return null
  const [pathname, name, panel] = origins[source.type as Resource]
  return <Link className="button secondary" to={{ pathname, search: source.search }}
    state={panel ? { restoreListScroll: true, returnPath: '/operation-logs', returnPanel: panel, returnRow: source.row } : undefined}>
    <ArrowLeft size={15} aria-hidden="true" />返回{name}
  </Link>
}

// 列表仍有数据时由 useListReturn 聚焦表格，空列表则将焦点落在原因说明上。
export function AuditRowNotice({ ids }: { ids: string[] }) {
  const { state } = useLocation()
  const ref = useRef<HTMLParagraphElement>(null)
  const missing = Boolean(state?.returnRow && !ids.some(id => 'source-' + id === state.returnRow))
  useLayoutEffect(() => {
    if (missing && !ids.length) ref.current?.focus()
  }, [missing, ids.length])
  if (!missing) return null
  return <p className="audit-return-notice" ref={ref} role="status" tabIndex={-1}>
    <Info size={16} aria-hidden="true" />原记录已不在当前页，请核对筛选条件或页码。
  </p>
}
