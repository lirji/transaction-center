import { ReviewNavigation } from '../../components/ReviewNavigation'
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { Badge, Button, Modal, DataTable, CopyValue } from '../../components/ui'
import { type AdminReceiptView } from '../../shared/api/client'
import { formatMinor, formatMinorAmount } from '../../shared/api/money'
import { useListLinkState } from '../../shared/ui/useAdminListSearch'
import { formatBeijingTime } from '../../shared/ui/display'
import { receiptDispositionSchema } from '../../shared/api/schemas'
import { dispositionLabels } from './receiptDisposition'

const NORMAL_RECEIPT = receiptDispositionSchema.enum.NORMAL

export function ReceiptRows({ rows }: { rows: AdminReceiptView[] }) {
  const listState = useListLinkState('/receipts')
  const [preview, setPreview] = useState<string>()
  const index = rows.findIndex(row => row.receiptNo === preview)
  const selected = rows[index]
  return (
    <>
    <DataTable label="实收列表" className="receipt-table pin-key">
      <thead>
        <tr>
          <th>实收单号</th><th>实收分类</th><th className="numeric-cell">实收金额</th><th className="currency-cell">币种</th><th>渠道</th>
          <th>订单号</th><th>支付单号</th><th className="time-cell">确认时间（北京时间）</th><th>未占用金额</th><th>操作</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={row.receiptNo} className={row === selected ? 'selected-order' : undefined}>
            <td><CopyValue value={row.businessNo ?? row.receiptNo} name="实收单号"><Link to={`/receipts/${encodeURIComponent(row.receiptNo)}`} state={listState} className="mono">{row.businessNo ?? row.receiptNo}</Link></CopyValue></td>
            <td><Badge tone={row.disposition === NORMAL_RECEIPT ? 'good' : 'warn'}>{dispositionLabels[row.disposition]}</Badge></td>
            <td className="numeric-cell">{formatMinorAmount(row.amount)}</td>
            <td className="currency-cell">{row.currency}</td>
            <td>{row.channelCode}</td>
            <td><Link to={`/orders/${encodeURIComponent(row.orderNo)}`} className="mono">{row.orderBusinessNo ?? row.orderNo}</Link></td>
            <td><Link to={`/payments/${encodeURIComponent(row.paymentNo)}`} className="mono">{row.paymentBusinessNo ?? row.paymentNo}</Link></td>
            <td className="time-cell">{formatBeijingTime(row.confirmedAt)}</td>
            <td className="numeric-cell">{formatMinorAmount(row.unreservedAmount)}</td>
            <td className="row-action-cell"><Button tone="ghost" aria-haspopup="dialog" onClick={() => setPreview(row.receiptNo)}>查看摘要</Button></td>
          </tr>
        ))}
      </tbody>
    </DataTable>
    {selected && <Modal variant="drawer" title={selected.businessNo ?? selected.receiptNo}
      description="实收摘要" onClose={() => setPreview(undefined)}>
      <div className="drawer-body">
        <ReviewNavigation index={index} count={rows.length} select={i => setPreview(rows[i].receiptNo)} />
        <dl key={selected.receiptNo} className="summary-fields">
          <div><dt>实收金额</dt><dd className="summary-amount">{formatMinor(selected.amount, selected.currency)}</dd></div>
          <div><dt>实收分类</dt><dd><Badge tone={selected.disposition === NORMAL_RECEIPT ? 'good' : 'warn'}>{dispositionLabels[selected.disposition]}</Badge></dd></div>
          <div><dt>已退金额</dt><dd>{formatMinor(selected.refundedAmount, selected.currency)}</dd></div>
          <div><dt>退款预占</dt><dd>{formatMinor(selected.refundReservedAmount, selected.currency)}</dd></div>
        </dl>
        <dl key={selected.receiptNo + "-meta"} className="kv detail-meta">
          <dt>渠道</dt><dd>{selected.channelCode}</dd>
          <dt>渠道支付时间（北京时间）</dt><dd>{formatBeijingTime(selected.providerPaidAt)}</dd>
          <dt>确认时间（北京时间）</dt><dd>{formatBeijingTime(selected.confirmedAt)}</dd>
          <dt>订单号</dt><dd><Link to={`/orders/${encodeURIComponent(selected.orderNo)}`}>{selected.orderBusinessNo ?? selected.orderNo}</Link></dd>
        </dl>
      </div>
      <footer className="modal-actions drawer-footer"><Link className="button primary" state={listState}
        to={`/receipts/${encodeURIComponent(selected.receiptNo)}`}>查看完整实收详情</Link></footer>
    </Modal>}
    </>
  )
}
