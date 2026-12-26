import { operationLabel } from '../../shared/ui/operationLabels'
import { RecordHeader } from '../../components/WorkspaceNavigation'
import { Link, useParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { Badge, Button, Panel, StateBanner } from '../../components/ui'
import { api } from '../../shared/api/client'
import { QueryError } from '../../shared/ui/QueryGate'
import { dash, statusTone, formatBeijingTime } from '../../shared/ui/display'

function referencePath(resourceType: string, resourceNo: string) {
  if (resourceType === 'ORDER') return `/orders/${encodeURIComponent(resourceNo)}`
  if (resourceType === 'PAYMENT') return `/payments/${encodeURIComponent(resourceNo)}`
  if (resourceType === 'REFUND') return `/refunds/${encodeURIComponent(resourceNo)}`
  return undefined
}

export function JobDetailPage() {
  const { jobId = '' } = useParams()
  const detail = useQuery({
    queryKey: ['admin-job', jobId],
    queryFn: ({ signal }) => api.job(jobId, signal),
    retry: false,
    enabled: Boolean(jobId),
  })

  if (detail.isLoading) {
    return <div className="workspace record-workspace"><RecordHeader listPath="/jobs" listLabel="返回任务列表" title="任务详情" description="追踪任务运行结果、租约和业务引用。" /><StateBanner tone="loading" title="正在读取任务" detail="正在获取当前记录。" /></div>
  }
  if (detail.isError || !detail.data) {
    return <div className="workspace record-workspace"><RecordHeader listPath="/jobs" listLabel="返回任务列表" title="任务详情" description="追踪任务运行结果、租约和业务引用。" /><QueryError query={detail} /></div>
  }
  const row = detail.data
  const href = row.businessReference ? referencePath(row.businessReference.resourceType, row.businessReference.resourceNo) : undefined

  return (
    <div className="workspace record-workspace">
      <RecordHeader reference={{ name: '任务编号', value: row.jobId }} listPath="/jobs" listLabel="返回任务列表"
        actions={<Button loading={detail.isFetching} onClick={() => void detail.refetch()}>刷新任务</Button>}
        title={row.jobId}
        description="追踪任务运行结果、租约和业务引用。"
      />
      {row.status === 'REVIEW' ? <StateBanner tone="warn" title="等待复核" detail="请核对最近错误和业务引用，刷新任务只会重新读取状态。" />
        : row.leaseExpired && <StateBanner tone="warn" title="读取时租约已过期" detail="任务可能已被其他执行器接管，请刷新核对最新状态。" />}
      <Panel className="record-summary">
        <h2>运行摘要</h2>
        <dl className="summary-fields">
          <div><dt>状态</dt><dd><Badge tone={statusTone(row.status)}>{operationLabel(row.status)}</Badge></dd></div>
          <div><dt>类型</dt><dd className="mono">{operationLabel(row.jobType)}</dd></div>
          <div><dt>尝试</dt><dd>{row.attempts}</dd></div>
          <div><dt>下次运行（北京时间）</dt><dd className="mono">{formatBeijingTime(row.nextRunAt)}</dd></div>
          <div><dt>租约到期（北京时间）</dt><dd className="mono">{formatBeijingTime(row.leaseUntil)}</dd></div>
          <div><dt>租约过期</dt><dd>{row.leaseExpired ? '是（观察值）' : '否'}</dd></div>
        </dl>
        <dl className="kv detail-meta">
          <dt>最近错误</dt><dd>{dash(row.lastError)}</dd>
          <dt>创建时间（北京时间）</dt><dd>{formatBeijingTime(row.createdAt)}</dd>
          <dt>更新时间（北京时间）</dt><dd>{formatBeijingTime(row.updatedAt)}</dd>
          <dt>业务引用</dt><dd>{row.businessReference
            ? href
              ? <Link className="mono" to={href}>{row.businessReference.resourceType} {row.businessReference.businessNo ?? row.businessReference.resourceNo}</Link>
              : <span className="mono">{row.businessReference.resourceType} {row.businessReference.businessNo ?? row.businessReference.resourceNo}</span>
            : '—'}</dd>
          <dt>版本</dt><dd className="mono">{row.version}</dd>
          <dt>读取时间（北京时间）</dt><dd className="mono">{formatBeijingTime(row.observedAt)}</dd>
        </dl>
      </Panel>
    </div>
  )
}
