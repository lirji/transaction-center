import { orderRecordListKey, refundListKey, type OrderRecordResource } from '../../shared/api/keys'
import { NumberedPagePager, NumberedCursorPager } from '../../components/NumberedPager'
import { useLocalListPage, useNumberedList, pageProjection, pageItems } from '../../shared/ui/useNumberedList'
import type { ZodType } from 'zod'
import { usePageSize } from '../../shared/ui/usePageSize'
import { PaymentRows } from '../payments/PaymentRows'
import { ReceiptRows } from '../receipts/ReceiptRows'
import { RefundRows } from '../refunds/RefundRows'
import { ReturnRows } from '../returns/ReturnRows'
import type { ReactNode } from 'react'
import { Panel } from '../../components/ui'
import { api } from '../../shared/api/client'
import { adminPaymentViewSchema, adminReceiptViewSchema, adminReturnViewSchema, refundQueueItemSchema } from '../../shared/api/schemas'
import { PageQueryGate, QueryGate } from '../../shared/ui/QueryGate'

type RelatedSection = 'payments' | 'receipts' | 'refunds' | 'returns'

export default function OrderRelatedRecords({ active, orderNo }: { active: RelatedSection; orderNo: string }) {
  switch (active) {
    case 'payments':
      return <OrderRecords orderNo={orderNo} resource="admin-payments" numberedPath="numbered-pages/payments"
        schema={adminPaymentViewSchema} title="支付意图" emptyTitle="本单无支付意图" read={api.payments}>
        {(rows) => <PaymentRows rows={rows} />}
      </OrderRecords>
    case 'receipts':
      return <OrderRecords orderNo={orderNo} resource="admin-receipts" numberedPath="numbered-pages/payment-receipts"
        schema={adminReceiptViewSchema} title="实收" emptyTitle="本单无实收" read={api.paymentReceipts}>
        {(rows) => <ReceiptRows rows={rows} />}
      </OrderRecords>
    case 'returns':
      return <OrderRecords orderNo={orderNo} resource="admin-returns" numberedPath="numbered-pages/returns"
        schema={adminReturnViewSchema} title="退货" emptyTitle="本单无退货" read={api.returns}>
        {(rows) => <ReturnRows rows={rows} />}
      </OrderRecords>
    case 'refunds':
      return <OrderRefunds orderNo={orderNo} />
  }
}

// 只挂载当前分区，关闭时由查询层取消不再需要的读取。
function OrderRecords<T>({ orderNo, resource, numberedPath, schema, title, emptyTitle, read, children }: {
  orderNo: string
  resource: OrderRecordResource
  numberedPath: string
  schema: ZodType<T>
  title: string
  emptyTitle: string
  read: (query: { orderNo: string; after: string; limit: number }, signal: AbortSignal) => Promise<{
    items: T[]; nextAfter: string | null; hasMore: boolean; observedAt: string
  }>
  children: (rows: T[]) => ReactNode
}) {
  const [after, setAfter, page, setPage] = useLocalListPage<string>('0')
  const [pageSize, setPageSize] = usePageSize('order-detail-records', 20, () => setAfter('0'))
  const query = useNumberedList({
    queryKey: orderRecordListKey(resource, after, pageSize, { orderNo }),
    queryFn: ({ signal }) => read({ orderNo, after, limit: pageSize }, signal),
    retry: false,
  }, { path: numberedPath, schema: schema, after: after, page: page, pageSize: pageSize, filters: { orderNo } }, pageProjection)
  return (
    <Panel className="table-panel">
      <h2 className="table-title">{title}</h2>
      <PageQueryGate query={query} emptyTitle={emptyTitle} emptyDetail="当前订单没有匹配记录。">
        {(page) => children(page.items)}
      </PageQueryGate>
      <NumberedPagePager numbered={query.numbered} onNumber={setPage} scope={[`order-detail-${resource}`, orderNo]} after={after} onPage={setAfter} pageSize={pageSize} onPageSize={setPageSize}
        result={query.isSuccess ? query.data : undefined} />
    </Panel>
  )
}

function OrderRefunds({ orderNo }: { orderNo: string }) {
  const [after, setAfter, refundPage, setRefundPage] = useLocalListPage<string>('0')
  const [pageSize, setPageSize] = usePageSize('order-detail-refunds', 20, () => setAfter('0'))
  const query = useNumberedList({
    queryKey: refundListKey({ orderNo, status: 'ALL' }, after, pageSize),
    queryFn: ({ signal }) => api.refunds({ orderNo, status: 'ALL', after, limit: pageSize }, signal),
    retry: false,
  }, { path: 'numbered-pages/refunds', schema: refundQueueItemSchema, after: after, page: refundPage, pageSize: pageSize, filters: { orderNo, status: 'ALL' } }, pageItems)
  return (
    <Panel className="table-panel">
      <h2 className="table-title">退款</h2>
      <QueryGate query={query} emptyTitle="本单无退款" emptyDetail="当前订单没有退款记录。">
        {(rows) => <RefundRows rows={rows} />}
      </QueryGate>
      <NumberedCursorPager numbered={query.numbered} onNumber={setRefundPage} scope={['order-detail-refunds', orderNo]} after={after} onPage={setAfter} pageSize={pageSize} onPageSize={setPageSize}
        rows={query.isSuccess ? query.data : undefined} getCursor={(row) => row.cursor} />
    </Panel>
  )
}
