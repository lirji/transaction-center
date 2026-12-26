import { ArrowRight } from 'lucide-react'
import { Link } from 'react-router-dom'
import { Badge } from './ui'

type Change = { label: string; before: boolean; after: boolean }

export function ChangeSummary({ rows, labels = ['暂停', '开放'] }: { rows: Change[]; labels?: [string, string] }) {
  return <div className="change-summary" aria-label="变更对照" role="group">
    <div><span>受理范围</span><span>当前</span><span /><span>提交后</span></div>
    {rows.map(({ label, before, after }) => <div key={label}>
      <strong>{label}</strong><span>{labels[Number(before)]}</span>
      <ArrowRight size={15} aria-hidden="true" />
      {before === after ? <span>不变</span> : <Badge tone={after ? 'good' : 'warn'}>{labels[Number(after)]}</Badge>}
    </div>)}
  </div>
}

export function HistoryLink({ type, id }: { type: 'MERCHANT' | 'ADMISSION_POLICY' | 'OUTBOX'; id: string }) {
  return <Link className="button secondary" to={'/operation-logs?' + new URLSearchParams({ resourceType: type, resourceRef: id })}>
    {type === 'OUTBOX' ? '查看重放日志' : '查看变更日志'}
  </Link>
}
