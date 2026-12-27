import { request, commandHeaders, admin } from './transport'
import { type QueryScalar, pageQuery, numberedPageQuery } from './keys'
import { missingPageEndpoint } from './numbered'
import { parseWith, commandResourceSchema, parsePage } from './primitives'
import {
  adminOrderViewSchema,
  adminOrderDetailSchema,
  adminOrderEvidenceSchema,
  numberedOrderPageSchema,
  orderFundsSchema,
} from './orderSchemas'

export const ordersApi = {
  orderFunds: (orderNo: string, signal?: AbortSignal) =>
    request(`${admin}/orders/${encodeURIComponent(orderNo)}/funds`, { signal }, (value) => parseWith(orderFundsSchema, value)),

  createFulfillment: (orderNo: string, body: { sourceRequestId: string; deliveryRef: string }) =>
    request(`${admin}/orders/${encodeURIComponent(orderNo)}/fulfillments`, {
      method: 'POST',
      headers: commandHeaders(`fulfill:${orderNo}:${body.sourceRequestId}`, body),
      body: JSON.stringify(body),
    }, (value) => parseWith(commandResourceSchema, value)),

  exportOrders: (filters: Record<string, QueryScalar>) => {
    const query = new URLSearchParams()
    for (const [key, value] of Object.entries(filters)) if (value !== undefined && value !== '') query.set(key, String(value))
    return request(`${admin}/exports/orders?${query}`, undefined, (value) => value as Blob, 'blob')
  },
  orders: (query: Record<string, QueryScalar> = {}, signal?: AbortSignal) =>
    request(`${admin}/orders${pageQuery(query)}`, { signal }, (value) => parsePage(adminOrderViewSchema, value)),
  numberedOrders: async (page: number, limit: number, filters: Record<string, QueryScalar>, signal?: AbortSignal) => {
    try {
      return await request(`${admin}/order-pages${numberedPageQuery(page, limit, filters)}`,
        { signal }, (value) => parseWith(numberedOrderPageSchema, value))
    } catch (cause) {
      // 仅在路由明确不可用时回退。权限和暂时故障仍按原错误处理。
      if (missingPageEndpoint(cause)) return undefined
      throw cause
    }
  },
  order: (orderNo: string, signal?: AbortSignal) =>
    request(`${admin}/orders/${encodeURIComponent(orderNo)}`, { signal }, (value) => parseWith(adminOrderDetailSchema, value)),

  orderReferralEvidence: (orderNo: string, signal?: AbortSignal) =>
    request(`${admin}/orders/${encodeURIComponent(orderNo)}/referral-evidence`, { signal }, (value) => parseWith(adminOrderEvidenceSchema, value)),
}
