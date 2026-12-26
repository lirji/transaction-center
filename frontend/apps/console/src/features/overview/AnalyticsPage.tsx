import './analytics-explore.css'
import { ClipboardList } from 'lucide-react'
import { Link, useSearchParams } from 'react-router-dom'
import { PageHeader } from '../../components/ui'
import { OperationsSummary } from './OperationsSummary'

export function AnalyticsPage() {
  const [params, setParams] = useSearchParams()
  const enhanced = params.get('view') === 'explore'
  function switchView() {
    const next = new URLSearchParams(params)
    if (enhanced) next.delete('view')
    else next.set('view', 'explore')
    setParams(next, { replace: true, preventScrollReset: true })
  }
  return (
    <div className={`workspace analytics-workspace${enhanced ? ' analytics-explore' : ''}`}>
      <PageHeader
        title="经营分析"
        description={enhanced ? '核对订单、付费转化与资金流向' : '按期间核对订单、收付款和付费转化，追溯到对应明细。'}
        actions={
          <>
            <button type="button" className="button secondary" onClick={switchView}>
              {enhanced ? '返回经典版' : '体验新版分析'}
            </button>
            <Link className="button secondary" to="/orders">
              <ClipboardList size={16} aria-hidden="true" />
              订单管理
            </Link>
          </>
        }
      />
      <OperationsSummary enhanced={enhanced} />
    </div>
  )
}
