import { ReviewDrawer } from '../../components/ReviewDrawer'
import { paymentLabels } from './paymentLabels'
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { Badge, Button, DataTable, CopyValue } from '../../components/ui'
import { type AdminPaymentView } from '../../shared/api/client'
import { formatMinor, formatMinorAmount } from '../../shared/api/money'
import { useListLinkState } from '../../shared/ui/useAdminListSearch'
import { dash, formatBeijingTime, statusTone } from '../../shared/ui/display'

export function PaymentRows({ rows }: { rows: AdminPaymentView[] }) {
  const listState = useListLinkState('/payments')
  const [preview, setPreview] = useState<string>()
  const index = rows.findIndex(row => row.paymentNo === preview)
  const selected = rows[index]
  return (
    <>
    <DataTable label="支付列表" className="trade-list-table pin-key">
      <thead>
        <tr>
          <th>支付单号</th><th>订单号</th><th>支付状态</th><th className="numeric-cell">期望金额</th><th className="currency-cell">币种</th><th>成功实收单号</th><th className="time-cell">关闭屏障（北京时间）</th><th className="time-cell">更新时间（北京时间）</th><th>操作</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={row.paymentNo} className={row === selected ? 'selected-order' : undefined}>
            <td>
              <CopyValue value={row.businessNo ?? row.paymentNo} name="支付单号"><Link to={`/payments/${encodeURIComponent(row.paymentNo)}`} state={listState} className="mono">{row.businessNo ?? row.paymentNo}</Link></CopyValue>
            </td>
            <td><Link to={`/orders/${encodeURIComponent(row.orderNo)}`} className="mono">{row.orderBusinessNo ?? row.orderNo}</Link></td>
            <td><Badge tone={statusTone(row.status)}>{paymentLabels[row.status]}</Badge></td>
            <td className="numeric-cell">{formatMinorAmount(row.expectedAmount)}</td>
            <td className="currency-cell">{row.currency}</td>
            <td className="mono">{row.succeededReceiptNo ? <Link to={`/receipts/${encodeURIComponent(row.succeededReceiptNo)}`}>{row.succeededReceiptBusinessNo ?? row.succeededReceiptNo}</Link> : dash(row.succeededReceiptNo)}</td>
            <td className="time-cell">{formatBeijingTime(row.closeFenceAt)}</td>
            <td className="time-cell">{formatBeijingTime(row.updatedAt)}</td>
            <td className="row-action-cell"><Button tone="ghost" aria-haspopup="dialog"
              onClick={() => setPreview(row.paymentNo)}>支付速览</Button></td>
          </tr>
        ))}
      </tbody>
    </DataTable>
    {selected && <ReviewDrawer title={selected.businessNo ?? selected.paymentNo} description="支付速览"
      index={index} count={rows.length} select={i => setPreview(rows[i].paymentNo)} close={() => setPreview(undefined)}
      footer={<Link className="button primary" state={listState}
        to={`/payments/${encodeURIComponent(selected.paymentNo)}`}>查看完整支付详情</Link>}>
          <div><dt>期望金额</dt><dd>{formatMinor(selected.expectedAmount, selected.currency)}</dd></div>
          <div><dt>支付状态</dt><dd><Badge tone={statusTone(selected.status)}>{paymentLabels[selected.status]}</Badge></dd></div>
          <div><dt>订单号</dt><dd><Link to={`/orders/${encodeURIComponent(selected.orderNo)}`}>{selected.orderBusinessNo ?? selected.orderNo}</Link></dd></div>
          <div><dt>成功实收单号</dt><dd>{selected.succeededReceiptNo
            ? <Link to={`/receipts/${encodeURIComponent(selected.succeededReceiptNo)}`}>{selected.succeededReceiptBusinessNo ?? selected.succeededReceiptNo}</Link>
            : '—'}</dd></div>
          <div><dt>关闭屏障（北京时间）</dt><dd>{formatBeijingTime(selected.closeFenceAt)}</dd></div>
          <div><dt>更新时间（北京时间）</dt><dd>{formatBeijingTime(selected.updatedAt)}</dd></div>
    </ReviewDrawer>}
    </>
  )
}
