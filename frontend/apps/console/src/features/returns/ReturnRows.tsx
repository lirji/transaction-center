import { useState } from 'react'
import { ReviewDrawer } from '../../components/ReviewDrawer'
import { Link } from 'react-router-dom'
import { Badge, Button, DataTable } from '../../components/ui'
import { type AdminReturnView } from '../../shared/api/client'
import { formatBeijingTime, statusTone } from '../../shared/ui/display'

const returnStatusLabels: Record<AdminReturnView['status'], string> = { OPEN: '待验收', INSPECTED: '已验收' }

export function ReturnRows({ rows, onSelect }: { rows: AdminReturnView[]; onSelect?: (returnNo: string) => void }) {
  const [preview, setPreview] = useState<string>()
  const index = rows.findIndex(row => row.returnNo === preview)
  const selected = rows[index]
  return (
    <>
    <DataTable label="退货列表" className="trade-list-table pin-key">
      <thead><tr><th>退货单号</th><th>订单号</th><th>订单明细 ID</th><th>仓库 ID</th><th className="numeric-cell">申请数量</th><th>验收状态</th><th className="time-cell">申请时间（北京时间）</th><th>操作</th></tr></thead>
      <tbody>
        {rows.map((row) => (
          <tr key={row.returnNo} className={row === selected ? 'selected-order' : undefined}>
            <td className="mono">{onSelect ? row.businessNo ?? row.returnNo : <Link to={`/returns?returnNo=${encodeURIComponent(row.returnNo)}`}>{row.businessNo ?? row.returnNo}</Link>}</td>
            <td><Link to={`/orders/${encodeURIComponent(row.orderNo)}`} className="mono">{row.orderBusinessNo ?? row.orderNo}</Link></td>
            <td className="mono">{row.orderItemId}</td>
            <td className="mono">{row.warehouseId}</td>
            <td className="numeric-cell">{row.quantity}</td>
            <td><Badge tone={statusTone(row.status)}>{returnStatusLabels[row.status]}</Badge></td>
            <td className="time-cell">{formatBeijingTime(row.createdAt)}</td>
            <td className="row-action-cell">
              <Button tone="ghost" aria-haspopup="dialog" onClick={() => setPreview(row.returnNo)}>退货速览</Button>
              {onSelect && <Button tone="ghost" onClick={() => onSelect(row.returnNo)}>查看验收</Button>}
            </td>
          </tr>
        ))}
      </tbody>
    </DataTable>
    {selected && <ReviewDrawer title={selected.businessNo ?? selected.returnNo} description="退货速览"
      index={index} count={rows.length} select={i => setPreview(rows[i].returnNo)} close={() => setPreview(undefined)}
      footer={onSelect ? <Button tone="primary" onClick={() => {
        setPreview(undefined)
        // 等抽屉卸载并恢复焦点后，再定位验收区。
        requestAnimationFrame(() => onSelect(selected.returnNo))
      }}>查看验收</Button> : <Link className="button primary" to={`/returns?returnNo=${encodeURIComponent(selected.returnNo)}`}>查看退货</Link>}>
        <div><dt>申请数量</dt><dd>{selected.quantity}</dd></div>
        <div><dt>验收状态</dt><dd><Badge tone={statusTone(selected.status)}>{returnStatusLabels[selected.status]}</Badge></dd></div>
        <div><dt>订单明细 ID</dt><dd>{selected.orderItemId}</dd></div>
        <div><dt>仓库 ID</dt><dd>{selected.warehouseId}</dd></div>
        <div><dt>申请时间（北京时间）</dt><dd>{formatBeijingTime(selected.createdAt)}</dd></div>
        <div><dt>订单号</dt><dd><Link to={`/orders/${encodeURIComponent(selected.orderNo)}`}>{selected.orderBusinessNo ?? selected.orderNo}</Link></dd></div>
    </ReviewDrawer>}
    </>
  )
}
