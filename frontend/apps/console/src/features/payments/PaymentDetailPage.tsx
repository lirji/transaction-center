import { paymentLabels } from './paymentLabels'
import { RecordHeader } from '../../components/WorkspaceNavigation'
import { NumberedPagePager } from '../../components/NumberedPager'
import { adminAttemptViewSchema } from '../../shared/api/schemas'
import { useLocalListPage, useNumberedList, pageProjection } from '../../shared/ui/useNumberedList'
import { usePageSize } from '../../shared/ui/usePageSize'
import { Select } from '../../components/Select'
import { useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { Badge, Panel, StateBanner, DataTable } from '../../components/ui'
import { api } from '../../shared/api/client'
import { describeProblem } from '../../shared/api/client'
import { formatMinor } from '../../shared/api/money'
import { PageQueryGate } from '../../shared/ui/QueryGate'
import { dash, statusTone, formatBeijingTime } from '../../shared/ui/display'

const attemptLabels: Record<string, string> = {
  PREPARED: '待派发', UNKNOWN: '待确认', SUCCEEDED: '已收款', CLOSED: '已关闭',
  OBSERVATION: '可信渠道证据', RESOLUTION: '订单关闭检查', DISPATCH: '支付派发',
  PERMITTED: '首次提交获准', TRUSTED_FUNDS: '已核实新收款', UNSUBMITTED: '从未派发', VERIFIED: '渠道确认关闭',
}

function attemptLabel(code?: string | null) {
  return code ? attemptLabels[code] ?? code : '—'
}

export function PaymentDetailPage() {
  const { paymentNo = '' } = useParams()
  const [after, setAfter, page, setPage] = useLocalListPage<string>('0')
  const [pageSize, setPageSize] = usePageSize('payment-attempts', 20, () => setAfter('0'))
  const [status, setStatus] = useState('')
  const detail = useQuery({
    queryKey: ['admin-payment', paymentNo],
    queryFn: ({ signal }) => api.payment(paymentNo, signal),
    retry: false,
    enabled: Boolean(paymentNo),
  })
  const attempts = useNumberedList({
    queryKey: ['admin-attempts', paymentNo, after, pageSize, status],
    queryFn: ({ signal }) => api.paymentAttempts(paymentNo, { after, limit: pageSize, status: status || undefined }, signal),
    retry: false,
    enabled: detail.isSuccess,
  }, { path: `numbered-pages/payment-attempts/${encodeURIComponent(paymentNo)}`, schema: adminAttemptViewSchema, after: after, page: page, pageSize: pageSize, filters: { status: status || undefined } }, pageProjection)

  if (detail.isLoading) {
    return <div className="workspace record-workspace"><RecordHeader listPath="/payments" listLabel="返回支付列表" title="支付意图" description="核对支付进度与渠道尝试。待确认的尝试需要渠道结果。" /><StateBanner tone="loading" title="正在读取支付" detail="正在获取当前记录。" /></div>
  }
  if (detail.isError || !detail.data) {
    const problem = describeProblem(detail.error)
    return <div className="workspace record-workspace"><RecordHeader listPath="/payments" listLabel="返回支付列表" title="支付意图" description="核对支付进度与渠道尝试。待确认的尝试需要渠道结果。" /><StateBanner tone="error" title={problem.title} detail={problem.detail} /></div>
  }
  const payment = detail.data

  return (
    <div className="workspace record-workspace">
      <RecordHeader reference={{ name: '支付单号', value: payment.businessNo ?? payment.paymentNo }} listPath="/payments" listLabel="返回支付列表"
        title={payment.businessNo ?? payment.paymentNo}
        description="核对支付进度与渠道尝试。待确认的尝试需要渠道结果。"
      />
      <div className="section-gap">
        <Panel className="record-summary">
          <h2>支付摘要</h2>
          <dl className="summary-fields">
            <div><dt>状态</dt><dd><Badge tone={statusTone(payment.status)}>{paymentLabels[payment.status]}</Badge></dd></div>
            <div><dt>期望金额</dt><dd className="summary-amount">{formatMinor(payment.expectedAmount, payment.currency)} <small className="mono">最小单位 {payment.expectedAmount}</small></dd></div>
            <div><dt>订单</dt><dd><Link className="mono" to={`/orders/${encodeURIComponent(payment.orderNo)}`}>{payment.orderBusinessNo ?? payment.orderNo}</Link></dd></div>
            <div><dt>会员</dt><dd className="mono">{payment.memberId}</dd></div>
            <div><dt>成功实收</dt><dd>{payment.succeededReceiptNo
              ? <Link className="mono" to={`/receipts/${encodeURIComponent(payment.succeededReceiptNo)}`}>{payment.succeededReceiptBusinessNo ?? payment.succeededReceiptNo}</Link>
              : '—'}</dd></div>
            <div><dt>当前尝试</dt><dd className="mono">{dash(payment.activeAttemptNo)}</dd></div>
          </dl>
          <dl className="kv detail-meta">
            <dt>关闭屏障（北京时间）</dt><dd className="mono">{formatBeijingTime(payment.closeFenceAt)}</dd>
            <dt>版本</dt><dd className="mono">{payment.version}</dd>
            <dt>读取时间（北京时间）</dt><dd className="mono">{formatBeijingTime(payment.observedAt)}</dd>
          </dl>
        </Panel>
        <Panel className="table-panel">
          <div className="table-toolbar">
            <h2>尝试</h2>
            <label>尝试状态
              <Select aria-label="尝试状态" value={status} onChange={(value) => { setStatus(value); setAfter('0') }}>
                <option value="">全部</option>
                <option value="PREPARED">{attemptLabels.PREPARED}</option>
                <option value="UNKNOWN">{attemptLabels.UNKNOWN}</option>
                <option value="SUCCEEDED">{attemptLabels.SUCCEEDED}</option>
                <option value="CLOSED">{attemptLabels.CLOSED}</option>
              </Select>
            </label>
          </div>
          <PageQueryGate query={attempts} emptyTitle="没有尝试" emptyDetail="该支付意图没有匹配的尝试记录。">
            {(page) => (
              <>
                <DataTable label="支付尝试列表" className="payment-attempts">
                  <thead><tr><th>尝试编号</th><th>尝试 ID</th><th>渠道</th><th>当前状态</th><th>规则版本</th><th>原状态</th><th>迁移来源</th><th>迁移原因</th><th className="time-cell">迁移时间（北京时间）</th><th>数据版本</th><th className="time-cell">提交时间（北京时间）</th><th className="time-cell">关闭时间（北京时间）</th><th>关闭证据</th></tr></thead>
                  <tbody>
                    {page.items.map((row) => (
                      <tr key={row.attemptId}>
                        <td className="mono attempt-number">{row.attemptNo}</td><td className="mono">{row.attemptId}</td>
                        <td className="mono">{row.channelCode}</td>
                        <td><Badge tone={row.status === 'UNKNOWN' ? 'warn' : statusTone(row.status)}>{attemptLabel(row.status)}</Badge></td>
                        <td className="mono">{dash(row.ruleVersion)}</td>
                        <td>{attemptLabel(row.previousStatus)}</td>
                        <td>{attemptLabel(row.transitionSource)}</td>
                        <td>{attemptLabel(row.transitionReason)}</td>
                        <td className="time-cell">{row.previousStatus ? formatBeijingTime(row.updatedAt) : '—'}</td>
                        <td className="mono">{row.version}</td>
                        <td className="time-cell">{formatBeijingTime(row.submittedAt)}</td>
                        <td className="time-cell">{formatBeijingTime(row.closedAt)}</td>
                        <td>{row.hasCloseEvidence ? '有' : '无'}</td>
                      </tr>
                    ))}
                  </tbody>
                </DataTable>
              </>
            )}
          </PageQueryGate>
          <NumberedPagePager numbered={attempts.numbered} onNumber={setPage} scope={['payment-attempts', paymentNo, status]} after={after} onPage={setAfter} pageSize={pageSize} onPageSize={setPageSize}
            result={attempts.isSuccess ? attempts.data : undefined} />
        </Panel>
      </div>
    </div>
  )
}
