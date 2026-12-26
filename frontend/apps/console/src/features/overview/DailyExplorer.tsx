import { lazy, Suspense, useState } from 'react'
import { BarChart3, ChevronLeft, ChevronRight, Table2 } from 'lucide-react'
import type { SortingState } from '@tanstack/react-table'
import { Bar, CartesianGrid, ComposedChart, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '../../components/ui/tabs'
import { displayYuan, fields, number, type Analysis } from './dailyFields'
import './daily-explorer.css'

const DailyTable = lazy(() => import('./DailyTable'))

export default function DailyExplorer({ analysis }: { analysis: Analysis }) {
  const { daily, currency } = analysis
  const [minor, setMinor] = useState(false)
  const yuan = currency === 'CNY' && !minor
  const [date, setDate] = useState<string>()
  const [sorting, setSorting] = useState<SortingState>([{ id: 'day', desc: true }])
  const [view, setView] = useState('trend')
  const index = daily.findIndex((row) => row.day === date)
  const current = index < 0 ? daily.length - 1 : index
  const day = daily[current]
  if (!day)
    return (
      <p className="panel-note" role="status">
        所选期间没有每日记录，请调整统计期间。
      </p>
    )
  return (
    <Tabs className="daily-explorer" value={view} onValueChange={setView}>
      <div className="explorer-tools">
        <h2>订单与收款</h2>
        <TabsList aria-label="每日分析视图">
          <TabsTrigger value="trend">
            <BarChart3 size={16} />
            订单趋势
          </TabsTrigger>
          <TabsTrigger value="details">
            <Table2 size={16} />
            每日明细
          </TabsTrigger>
        </TabsList>

      </div>
      <TabsContent value="trend" className="explorer-grid">
        <div className="explorer-chart">
          <div className="explorer-key">
            <span>创建订单</span>
            <span>确认付费</span>单位为单
          </div>
          <ResponsiveContainer width="100%" height={240} minWidth={0}>
            <ComposedChart
              data={daily.map((row) => ({ ...row, fill: row.day === day.day ? '#00755e' : '#83cbbb' }))}
              margin={{ top: 14, right: 16, bottom: 0, left: 0 }}
              onClick={({ activeTooltipIndex }) => {
                if (activeTooltipIndex != null) setDate(daily[Number(activeTooltipIndex)]?.day)
              }}
            >
              <CartesianGrid vertical={false} stroke="#e3e9f3" strokeDasharray="4 4" />
              <XAxis
                dataKey="day"
                tickFormatter={(value) => String(value).slice(5)}
                minTickGap={20}
                axisLine={false}
                tickLine={false}
                tickMargin={9}
              />
              <YAxis
                width="auto"
                domain={[0, 'auto']}
                allowDecimals={false}
                tickLine={false}
                axisLine={false}
                tickMargin={10}
                tickFormatter={(value) => number.format(value)}
              />
              <Tooltip
                cursor={{ fill: '#edf7f3' }}
                isAnimationActive={false}
                contentStyle={{ borderRadius: 8, borderColor: '#dce3ed' }}
              />
              <Bar
                onClick={(_, index) => setDate(daily[index].day)}
                dataKey="orderCount"
                name="创建订单"
                unit=" 单"
                maxBarSize={52}
                radius={[5, 5, 0, 0]}
                isAnimationActive={false}
              />
              <Line
                dataKey="paidOrderCount"
                name="确认付费"
                unit=" 单"
                stroke="#a65b11"
                strokeWidth={2.5}
                dot={{ r: 3, fill: 'white', strokeWidth: 2 }}
                isAnimationActive={false}
              />
            </ComposedChart>
          </ResponsiveContainer>
        </div>
        <aside className="explorer-day" aria-label="单日核对">
          <div>
            <button
              type="button"
              aria-label="前一天"
              disabled={current === 0}
              onClick={() => setDate(daily[current - 1].day)}
            >
              <ChevronLeft size={16} />
            </button>
            <strong aria-live="polite">{day.day}</strong>
            <button
              type="button"
              aria-label="后一天"
              disabled={current === daily.length - 1}
              onClick={() => setDate(daily[current + 1].day)}
            >
              <ChevronRight size={16} />
            </button>
            <small>{yuan ? '金额单位 · 元' : `${currency} · 最小单位`}</small>
          </div>
          <dl>
            {fields.map(([key, title]) => key !== 'day' && (
              <div key={key}>
                <dt>{title}</dt>
                <dd>{yuan && typeof day[key] === 'string'
                  ? displayYuan(day[key]) : number.format(BigInt(day[key]))}</dd>
              </div>
            ))}
          </dl>
        </aside>
      </TabsContent>
      <TabsContent value="details">
        <div className="explorer-tools">
          <p className="panel-note">北京时间 · {yuan ? '金额单位为人民币元' : `金额按 ${currency} 最小单位展示`}</p>
          {currency === 'CNY' && <button className="button secondary" type="button"
            onClick={() => setMinor(!minor)}>{yuan ? '按分查看' : '按元查看'}</button>}
        </div>
        <Suspense fallback={<p role="status">正在加载每日明细…</p>}>
          <DailyTable
            yuan={yuan}
            daily={daily}
            date={day.day}
            sorting={sorting}
            setSorting={setSorting}
            select={(value) => {
              setDate(value)
              setView('trend')
            }}
          />
        </Suspense>
      </TabsContent>
    </Tabs>
  )
}
