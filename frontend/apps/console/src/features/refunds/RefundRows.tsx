import { useState } from 'react'
import { ReviewDrawer } from '../../components/ReviewDrawer'
import { Link } from 'react-router-dom'
import { Badge, Button, DataTable, CopyValue } from '../../components/ui'
import { type RefundQueueItem } from '../../shared/api/client'
import { formatMinor, formatMinorAmount } from '../../shared/api/money'
import { useListLinkState } from '../../shared/ui/useAdminListSearch'
import { formatBeijingTime, statusTone } from '../../shared/ui/display'
import { refundLabels } from './refundStatus'

export function RefundRows({ rows }: { rows: RefundQueueItem[] }) {
  const listState = useListLinkState('/refunds')
  const [preview, setPreview] = useState<string>()
  const index = rows.findIndex(row => row.refundNo === preview)
  const selected = rows[index]
  return (
    <>
    <DataTable label="退款列表" className="refund-table pin-key">
      <thead><tr><th>退款单号</th><th>订单号</th><th>退款状态</th><th className="numeric-cell">申请金额</th><th className="currency-cell">币种</th><th className="time-cell">审批截止（北京时间）</th><th>审批单号</th><th>操作</th></tr></thead>
      <tbody>
        {rows.map((row) => (
          <tr key={row.refundNo} className={row === selected ? 'selected-order' : undefined}>
            <td><CopyValue value={row.businessNo ?? row.refundNo} name="退款单号"><Link to={`/refunds/${encodeURIComponent(row.refundNo)}`} state={listState} className="mono">{row.businessNo ?? row.refundNo}</Link></CopyValue></td>
            <td><Link to={`/orders/${encodeURIComponent(row.orderNo)}`} className="mono">{row.orderBusinessNo ?? row.orderNo}</Link></td>
            <td><Badge tone={statusTone(row.status)}>{refundLabels[row.status]}</Badge></td>
            <td className="numeric-cell">{formatMinorAmount(row.amount)}</td>
            <td className="currency-cell">{row.currency}</td>
            <td className="time-cell">{formatBeijingTime(row.approvalDeadline)}
              {row.status === 'PENDING_APPROVAL' && row.approvalDeadline && Date.parse(row.approvalDeadline) <= Date.now() &&
                <small><Badge tone="warn">已到审批截止</Badge></small>}
            </td>
            <td>{row.approvalBusinessNo ?? row.approvalRef ?? '—'}</td>
            <td className="row-action-cell">
              <Button tone="ghost" aria-haspopup="dialog" onClick={() => setPreview(row.refundNo)}>退款速览</Button>
            </td>
          </tr>
        ))}
      </tbody>
    </DataTable>
    {selected && <ReviewDrawer title={selected.businessNo ?? selected.refundNo} description="退款速览"
      index={index} count={rows.length} select={i => setPreview(rows[i].refundNo)} close={() => setPreview(undefined)}
      footer={<Link className="button primary" state={listState}
        to={`/refunds/${encodeURIComponent(selected.refundNo)}`}>查看完整退款详情</Link>}>
        <div><dt>申请金额</dt><dd>{formatMinor(selected.amount, selected.currency)}</dd></div>
        <div><dt>退款状态</dt><dd><Badge tone={statusTone(selected.status)}>{refundLabels[selected.status]}</Badge></dd></div>
        <div><dt>审批截止（北京时间）</dt><dd>{formatBeijingTime(selected.approvalDeadline)}
          {selected.status === 'PENDING_APPROVAL' && selected.approvalDeadline && Date.parse(selected.approvalDeadline) <= Date.now() &&
            <Badge tone="warn">已到审批截止</Badge>}</dd></div>
        <div><dt>审批单号</dt><dd>{selected.approvalBusinessNo ?? selected.approvalRef ?? '—'}</dd></div>
        <div><dt>订单号</dt><dd><Link to={`/orders/${encodeURIComponent(selected.orderNo)}`}>{selected.orderBusinessNo ?? selected.orderNo}</Link></dd></div>
    </ReviewDrawer>}
    </>
  )
}
