import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { api } from '../../shared/api/client'
import { beijingRange } from '../../shared/api/businessTime'
import { parseTimeWindow } from '../../shared/api/validate'
import { QueryGate } from '../../shared/ui/QueryGate'
import { formatBeijingTime, formatInteger } from '../../shared/ui/display'

// 排除尚未结束的今天。用北京日历日期构建边界，交给同一转换函数生成查询和明细参数。
export function WeeklyOrders() {
  const end = beijingRange('today').from
  const dates = Array.from({ length: 8 }, (_, i) => {
    const day = new Date(end + ':00Z')
    day.setUTCDate(day.getUTCDate() + i - 7)
    return day.toISOString().slice(0, 10)
  })
  const range = { ...parseTimeWindow(dates[0] + 'T00:00', end)!, currency: 'CNY' }
  const query = useQuery({
    queryKey: ['operations-analysis', range],
    queryFn: ({ signal }) => api.operationsAnalysis(range, signal),
    retry: false,
    staleTime: 30_000,
  })
  return <section className="weekly-orders" aria-label="近七个完整日订单趋势">
    <div className="panel-head">
      <h3>近 7 个完整日 · 创建订单</h3>
      <Link to={'/analytics?' + new URLSearchParams({ ...range, view: 'explore' })}>查看期间分析</Link>
    </div>
    <QueryGate query={query} emptyTitle="暂无记录" emptyDetail="请核对统计期间。">
      {data => {
        const byDay = new Map(data.daily.map(row => [row.day, row.orderCount]))
        const days = dates.slice(0, 7)
        const max = Math.max(1, ...days.map(day => byDay.get(day) ?? 0))
        return <>
          <ol>{days.map((day, index) => {
            const count = byDay.get(day)
            const label = day.slice(5).replace('-', '/')
            if (count == null) return <li key={day}><span>缺数</span><span>{label}</span></li>
            const period = parseTimeWindow(day + 'T00:00', dates[index + 1] + 'T00:00')!
            return <li key={day}>
              <Link aria-description={`${day} 创建订单，单位为单`}
                to={'/orders?' + new URLSearchParams({ ...period, currency: range.currency, sort: 'CREATED_DESC' })}>
                <strong>{formatInteger(count)}</strong>
                <span className="week-track" aria-hidden="true"><i style={{ height: (count / max) * 100 + '%' }} /></span>
                <span>{label}</span>
              </Link>
            </li>
          })}</ol>
          <small>北京时间 · CNY · 单位为单 · 读取于 {formatBeijingTime(data.observedAt)}</small>
        </>
      }}
    </QueryGate>
  </section>
}
