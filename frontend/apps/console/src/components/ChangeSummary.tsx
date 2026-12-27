import { ArrowRight } from 'lucide-react'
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
