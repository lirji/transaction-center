import { request, commandHeaders, admin } from './transport'
import { type QueryScalar, pageQuery, type RefundQueueQuery, refundQueueQuery } from './keys'
import { parseWith, parseArray, commandResourceSchema, parsePage } from './primitives'
import {
  refundPolicySchema,
  refundQueueItemSchema,
  adminReturnViewSchema,
  adminReturnDetailSchema,
  inspectResultSchema,
  adminRefundDetailSchema,
  refundAuditHistorySchema,
} from './afterSalesSchemas'

export const afterSalesApi = {
  refundPolicy: () => request(`${admin}/refund-policy`, undefined, (value) => parseWith(refundPolicySchema, value)),
  updateRefundPolicy: (body: { currency: string; autoApproveLimit: number; expectedVersion: number }) =>
    request(`${admin}/refund-policy`, {
      method: 'PATCH',
      headers: commandHeaders(`refund-policy:${body.expectedVersion}`, body, body.expectedVersion),
      body: JSON.stringify(body),
    }, (value) => parseWith(refundPolicySchema, value)),
  refunds: (query: RefundQueueQuery = {}, signal?: AbortSignal) =>
    request(`${admin}/refunds${refundQueueQuery(query)}`, { signal }, (value) => parseArray(refundQueueItemSchema, value)),
  refund: (refundNo: string, signal?: AbortSignal) =>
    request(`${admin}/refunds/${encodeURIComponent(refundNo)}`, { signal }, (value) => parseWith(adminRefundDetailSchema, value)),

  refundAudit: (refundNo: string, { cursor, limit }: { cursor?: string; limit?: number }, signal?: AbortSignal) => {
    const search = new URLSearchParams()
    if (cursor) search.set('cursor', cursor)
    if (limit !== undefined) search.set('limit', String(limit))
    return request(`${admin}/refunds/${encodeURIComponent(refundNo)}/operation-audits${search.size ? '?' + search.toString() : ''}`,
      { signal }, (value) => parseWith(refundAuditHistorySchema, value))
  },

  returns: (query: Record<string, QueryScalar> = {}, signal?: AbortSignal) =>
    request(`${admin}/returns${pageQuery(query)}`, { signal }, (value) => parsePage(adminReturnViewSchema, value)),
  returnByNo: (returnNo: string, signal?: AbortSignal) =>
    request(`${admin}/returns/${encodeURIComponent(returnNo)}`, { signal }, (value) => parseWith(adminReturnDetailSchema, value)),
  createReturn: (body: { orderItemId: string; warehouseId: string; quantity: number }) =>
    request(`${admin}/returns`, {
      method: 'POST',
      headers: commandHeaders(`return:${body.orderItemId}:${body.warehouseId}:${body.quantity}`, body),
      body: JSON.stringify(body),
    }, (value) => parseWith(commandResourceSchema, value)),
  inspectReturn: (returnNo: string, expectedVersion: number, body: { result: 'ACCEPTED' | 'PARTIAL' | 'REJECTED'; restockQuantity: number; evidenceRef: string }) =>
    request(`${admin}/returns/${encodeURIComponent(returnNo)}:inspect`, {
      method: 'POST',
      headers: commandHeaders(`inspect:${returnNo}:${expectedVersion}:${body.result}`, { ...body, expectedVersion }, expectedVersion),
      body: JSON.stringify(body),
    }, (value) => parseWith(inspectResultSchema, value)),
}
