import { admin, ApiProblem, commandHeaders, request } from './transport'
import { outboxApi } from './outbox'
import { reconciliationApi } from './reconciliation'
export { ApiProblem, describeProblem, fetchCheckout, isUncertainWrite, isVersionConflict, setAccessTokenProvider, setUnauthorizedHandler } from './transport'
import type { ZodType } from 'zod'
import {
  adminAttemptViewSchema,
  orderFundsSchema, reviewReceiptSchema, reviewViewSchema,
  adminJobDetailSchema,
  adminJobViewSchema,
  adminOrderDetailSchema,
  adminOrderEvidenceSchema,
  adminOrderViewSchema,
  adminPaymentDetailSchema,
  adminPaymentViewSchema,
  adminQuoteDetailSchema,
  adminQuoteViewSchema,
  adminReceiptDetailSchema,
  adminReceiptViewSchema,
  adminRefundDetailSchema,
  adminReturnDetailSchema,
  adminReturnViewSchema,
  admissionPolicySchema,
  balanceSchema,
  channelViewSchema,
  commandResourceSchema,
  consentDocumentSchema,
  customerEligibilityResultSchema,
  inspectResultSchema,
  ledgerEntrySchema,
  memberSchema,
  merchantSchema,
  operationAuditPageSchema,
  numberedOrderPageSchema,
  numberedPageSchema,
  type NumberedPage,
  operationsFinancialFactSchema,
  operationsSummarySchema,
  operationsAnalysisSchema,
  linkedCheckoutsSchema,
  type OperationsScope,
  parseArray,
  parsePage,
  parseWith,
  adminProductSchema,
  inventoryAlertsSchema,
  bulkCatalogResultSchema,
  updateVersionSchema,
  type CatalogDraftImport,
  productSchema,
  refundPolicySchema,
  refundAuditHistorySchema,
  refundQueueItemSchema,
  resourceSchema,
  skuSchema,
  warehouseSchema,
  type AdminAttemptView,
  type AdminJobDetail,
  type AdminJobView,
  type AdminOrderDetail,
  type AdminOrderEvidence,
  type AdminOrderView,
  type AdminPaymentDetail,
  type AdminPaymentView,
  type AdminQuoteDetail,
  type AdminQuoteView,
  type AdminReceiptDetail,
  type AdminReceiptView,
  type AdminRefundDetail,
  type AdminReturnDetail,
  type AdminReturnView,
  type AdmissionPolicy,
  type Balance,
  type ChannelView,
  type CommandResource,
  type ConsentDocument,
  type CustomerEligibilityResult,
  type LedgerEntry,
  type Member,
  type Merchant,
  type OutboxPublication,
  type OutboxTask,
  type Page,
  type Product,
  type ReconciliationCase,
  type ReconciliationOperation,
  type RefundPolicy,
  type RefundQueueItem,
  type Resource,
  type ReturnView,
  type Sku,
  type Warehouse,
} from './schemas'
import { forgetIdempotencyKey, cursorQuery, numberedPageQuery, pageQuery, refundQueueQuery, type QueryScalar, type RefundQueueQuery } from './keys'

const HTTP_NOT_FOUND = 404
const HTTP_METHOD_NOT_ALLOWED = 405


export type OperationsRange = { createdFrom: string; createdTo: string; currency: string }

export const api = {
  orderFunds: (orderNo: string, signal?: AbortSignal) =>
    request(`${admin}/orders/${encodeURIComponent(orderNo)}/funds`, { signal }, (value) => parseWith(orderFundsSchema, value)),
  latestReview: (kind: string, target: string, version: number, signal?: AbortSignal) =>
    request(`${admin}/operations-reviews/${kind}/${encodeURIComponent(target)}?version=${version}`, { signal },
      (value) => parseWith(reviewViewSchema, value)),
  submitReview: (kind: string, target: string, body: { action: string; expectedVersion: number; ticket?: string; reviewNo?: string }, previous?: string | null) =>
    request(`${admin}/operations-reviews/${kind}/${encodeURIComponent(target)}`, {
      method: 'POST',
      headers: commandHeaders(`review:${kind}:${target}:${previous ?? 'new'}:${body.action}`, body, body.expectedVersion),
      body: JSON.stringify(body),
    }, (value) => parseWith(reviewReceiptSchema, value)),
  members: (query: { after?: string; limit?: number; memberId?: string; status?: string; registeredFrom?: string; registeredTo?: string } = {}) =>
    request(`${admin}/members${pageQuery(query)}`, undefined, (value) => parseArray(memberSchema, value)),
  changeMemberStatus: (id: string, body: { expectedVersion: number; targetStatus: 'ACTIVE' | 'FROZEN'; reason: string }) =>
    request(`${admin}/members/${encodeURIComponent(id)}:change-status`, {
      method: 'POST',
      headers: commandHeaders(`member-status:${id}:${body.targetStatus}:${body.expectedVersion}`, body, body.expectedVersion),
      body: JSON.stringify(body),
    }, (value) => parseWith(resourceSchema, value)),

  consentDocuments: (after = '0', limit = 20, signal?: AbortSignal) =>
    request(`/api/v1/trade/consent-documents${cursorQuery(after, limit)}`, { signal }, (value) => parseArray(consentDocumentSchema, value)),
  publishConsentDocument: (body: { purpose: string; documentVersion: string; title: string; contentUrl: string; contentHash: string }) =>
    request(`${admin}/consent-documents`, {
      method: 'POST',
      headers: commandHeaders(`consent:${body.purpose}:${body.documentVersion}`, body),
      body: JSON.stringify(body),
    }, (value) => parseWith(resourceSchema, value)),

  merchant: () => request(`${admin}/merchant`, undefined, (value) => parseWith(merchantSchema, value)),
  createMerchant: (body: { merchantNo: string; name: string }) =>
    request(`${admin}/merchant`, {
      method: 'POST',
      headers: commandHeaders('merchant:create', body),
      body: JSON.stringify(body),
    }, (value) => parseWith(resourceSchema, value)),
  changeMerchantStatus: (body: { expectedVersion: number; targetStatus: 'ACTIVE' | 'FROZEN'; reason: string }) =>
    request(`${admin}/merchant:change-status`, {
      method: 'POST',
      headers: commandHeaders(`merchant-status:${body.targetStatus}:${body.expectedVersion}`, body, body.expectedVersion),
      body: JSON.stringify(body),
    }, (value) => parseWith(resourceSchema, value)),

  searchProducts: (query: { after?: string; limit?: number; productNo?: string; skuNo?: string; name?: string; status?: string } = {}) =>
    request(`${admin}/products/search${pageQuery(query)}`, undefined, (value) => parseArray(adminProductSchema, value)),
  product: (id: string, signal?: AbortSignal) =>
    request(`${admin}/products/${encodeURIComponent(id)}`, { signal }, (value) => parseWith(productSchema, value)),
  createProduct: (body: { productNo: string; name: string; skuNo: string; unitPrice: number; currency: string }) =>
    request(`${admin}/products`, {
      method: 'POST',
      headers: commandHeaders(`product:create:${body.productNo}`, body),
      body: JSON.stringify(body),
    }, (value) => parseWith(resourceSchema, value)),
  saveProductImage: (id: string, body: { version: number; imageUrl: string | null }) =>
    request(`${admin}/products/${encodeURIComponent(id)}/image`, {
      method: 'PATCH',
      headers: commandHeaders(`product:image:${id}`, body, body.version),
      body: JSON.stringify(body),
    }, (value) => parseWith(updateVersionSchema, value)),
  importProductDrafts: (items: CatalogDraftImport[]) =>
    request(`${admin}/products/bulk-import`, {
      method: 'POST',
      headers: commandHeaders('product:batch-import', items),
      body: JSON.stringify({ items }),
    }, (value) => parseWith(bulkCatalogResultSchema, value)),
  changeProductBatch: (body: { action: 'PUBLISH' | 'OFFLINE'; items: { productId: string; version: number }[] }) =>
    request(`${admin}/products/bulk-state`, {
      method: 'POST',
      headers: commandHeaders('product:batch-state', body),
      body: JSON.stringify(body),
    }, (value) => parseWith(bulkCatalogResultSchema, value)),
  editProduct: (id: string, body: { expectedVersion: number; name: string; unitPrice: number; currency: string }) =>
    request(`${admin}/products/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      headers: commandHeaders(`product:edit:${id}:${body.expectedVersion}`, body, body.expectedVersion),
      body: JSON.stringify(body),
    }, (value) => parseWith(resourceSchema, value)),
  publishProduct: (id: string, expectedVersion: number) =>
    request(`${admin}/products/${encodeURIComponent(id)}:publish`, {
      method: 'POST',
      headers: commandHeaders(`product:publish:${id}:${expectedVersion}`, { expectedVersion }, expectedVersion),
      body: JSON.stringify({ expectedVersion }),
    }, (value) => parseWith(resourceSchema, value)),
  unpublishProduct: (id: string, expectedVersion: number) =>
    request(`${admin}/products/${encodeURIComponent(id)}:unpublish`, {
      method: 'POST',
      headers: commandHeaders(`product:unpublish:${id}:${expectedVersion}`, { expectedVersion }, expectedVersion),
      body: JSON.stringify({ expectedVersion }),
    }, (value) => parseWith(resourceSchema, value)),
  productSkus: (id: string, after = '0', limit = 20, signal?: AbortSignal) =>
    request(`${admin}/products/${encodeURIComponent(id)}/skus${cursorQuery(after, limit)}`, { signal }, (value) => parseArray(skuSchema, value)),
  addSku: (id: string, body: { expectedVersion: number; skuNo: string; unitPrice: number; currency: string; stockType: 'PHYSICAL' | 'SERVICE'; specification: Record<string, string> }) =>
    request(`${admin}/products/${encodeURIComponent(id)}/skus`, {
      method: 'POST',
      headers: commandHeaders(`sku:add:${id}:${body.skuNo}:${body.expectedVersion}`, body, body.expectedVersion),
      body: JSON.stringify(body),
    }, (value) => parseWith(resourceSchema, value)),
  editSku: (id: string, skuId: string, body: { expectedVersion: number; unitPrice: number; currency: string; stockType: 'PHYSICAL' | 'SERVICE'; specification: Record<string, string> }) =>
    request(`${admin}/products/${encodeURIComponent(id)}/skus/${encodeURIComponent(skuId)}`, {
      method: 'PATCH',
      headers: commandHeaders(`sku:edit:${id}:${skuId}:${body.expectedVersion}`, body, body.expectedVersion),
      body: JSON.stringify(body),
    }, (value) => parseWith(resourceSchema, value)),

  warehouses: (after = '0', limit = 20, signal?: AbortSignal) =>
    request(`${admin}/warehouses${cursorQuery(after, limit)}`, { signal }, (value) => parseArray(warehouseSchema, value)),
  createWarehouse: (body: { warehouseNo: string; name: string }) =>
    request(`${admin}/warehouses`, {
      method: 'POST',
      headers: commandHeaders(`warehouse:${body.warehouseNo}`, body),
      body: JSON.stringify(body),
    }, (value) => parseWith(resourceSchema, value)),
  inventoryAlerts: (page: number, limit: number, filters: Record<string, QueryScalar>, signal?: AbortSignal) =>
    request(`${admin}/inventory-alerts${numberedPageQuery(page, limit, filters)}`, { signal },
      (value) => parseWith(inventoryAlertsSchema, value)),
  saveInventoryRule: (warehouse: string, sku: string, body: { reorderThreshold: number | null; revision: number }) =>
    request(`${admin}/inventory-alerts/${encodeURIComponent(warehouse)}/${encodeURIComponent(sku)}`, {
      method: 'PATCH', headers: commandHeaders(`inventory:reorder:${warehouse}:${sku}`, body, body.revision),
      body: JSON.stringify(body),
    }, (value) => parseWith(updateVersionSchema, value)),
  inventories: (query: { after?: string; limit?: number; warehouseId?: string; skuId?: string; maxAvailable?: string } = {}) =>
    request(`${admin}/inventories${pageQuery(query)}`, undefined, (value) => parseArray(balanceSchema, value)),
  inventoryLedgers: (warehouseId: number, skuId: number, after = '0', limit = 20, signal?: AbortSignal) =>
    request(`${admin}/inventory-ledgers${cursorQuery(after, limit)}&warehouseId=${warehouseId}&skuId=${skuId}`, { signal }, (value) => parseArray(ledgerEntrySchema, value)),
  adjustInventory: async (
    body: { warehouseId: number; skuId: number; delta: number; reason: string },
    actor: { tenantId: string; subject: string },
  ) => {
    const action = JSON.stringify(['adjust', actor.tenantId, actor.subject, body.warehouseId, body.skuId, body.delta, body.reason])
    const headers = commandHeaders(action, body)
    const receipt = await request(`${admin}/inventory-adjustments`, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
    }, (value) => parseWith(resourceSchema, value))
    // 只有收到有效流水回执才结束本次操作。迟到的重复响应不能清掉下一笔的键。
    if (receipt?.resourceId) forgetIdempotencyKey(action, headers['Idempotency-Key'])
    return receipt
  },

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
  operationAudits: (query: { limit?: number; cursor?: string; resourceType?: string; resourceRef?: string; createdFrom?: string; createdTo?: string }, signal?: AbortSignal) => {
    const search = new URLSearchParams()
    for (const [key, value] of Object.entries(query)) {
      if (value) search.set(key, String(value))
    }
    return request(`${admin}/operation-audits${search.size ? '?' + search.toString() : ''}`,
      { signal }, (value) => parseWith(operationAuditPageSchema, value))
  },
  refundAudit: (refundNo: string, { cursor, limit }: { cursor?: string; limit?: number }, signal?: AbortSignal) => {
    const search = new URLSearchParams()
    if (cursor) search.set('cursor', cursor)
    if (limit !== undefined) search.set('limit', String(limit))
    return request(`${admin}/refunds/${encodeURIComponent(refundNo)}/operation-audits${search.size ? '?' + search.toString() : ''}`,
      { signal }, (value) => parseWith(refundAuditHistorySchema, value))
  },

  paymentChannels: (after = '0', limit = 20, signal?: AbortSignal) =>
    request(`${admin}/payment-channels${cursorQuery(after, limit)}`, { signal }, (value) => parseArray(channelViewSchema, value)),
  createPaymentChannel: (body: {
    channelCode: string
    channelMerchantNo: string
    currency: string
    credentialRef: string
    returnUrlId: string
    returnUrl: string
  }) =>
    request(`${admin}/payment-channels`, {
      method: 'POST',
      headers: commandHeaders(`channel:${body.channelCode}`, body),
      body: JSON.stringify(body),
    }, (value) => parseWith(resourceSchema, value)),

  returns: (query: Record<string, QueryScalar> = {}, signal?: AbortSignal) =>
    request(`${admin}/returns${pageQuery(query)}`, { signal }, (value) => parsePage(adminReturnViewSchema, value)),
  returnByNo: (returnNo: string) =>
    request(`${admin}/returns/${encodeURIComponent(returnNo)}`, undefined, (value) => parseWith(adminReturnDetailSchema, value)),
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

  createFulfillment: (orderNo: string, body: { sourceRequestId: string; deliveryRef: string }) =>
    request(`${admin}/orders/${encodeURIComponent(orderNo)}/fulfillments`, {
      method: 'POST',
      headers: commandHeaders(`fulfill:${orderNo}:${body.sourceRequestId}`, body),
      body: JSON.stringify(body),
    }, (value) => parseWith(commandResourceSchema, value)),

  ...outboxApi,
  ...reconciliationApi,

  operationsSummary: (range: OperationsRange, signal?: AbortSignal) =>
    request(`${admin}/operations/summary?${new URLSearchParams(range)}`, { signal }, (value) => parseWith(operationsSummarySchema, value)),
  operationsAnalysis: (range: OperationsRange, signal?: AbortSignal) =>
    request(`${admin}/operations/analysis?${new URLSearchParams(range)}`, { signal }, (value) => parseWith(operationsAnalysisSchema, value)),
  operationsLinkedCheckouts: (range: OperationsRange, page: number, limit: number,
      storeRef?: string, signal?: AbortSignal) =>
    request(`${admin}/operations/linked-checkouts${numberedPageQuery(page, limit, { ...range, storeRef })}`, { signal },
      (value) => parseWith(linkedCheckoutsSchema, value)),
  operationsFinancialFacts: (query: OperationsRange & { scope: OperationsScope; after: string; limit?: number }, signal?: AbortSignal) =>
    request(`${admin}/operations/financial-facts${pageQuery(query)}`, { signal }, (value) => parsePage(operationsFinancialFactSchema, value)),
  exportOrders: (filters: Record<string, QueryScalar>) => {
    const query = new URLSearchParams()
    for (const [key, value] of Object.entries(filters)) if (value !== undefined && value !== '') query.set(key, String(value))
    return request(`${admin}/exports/orders?${query}`, undefined, (value) => value as Blob, 'blob')
  },
  orders: (query: Record<string, QueryScalar> = {}) =>
    request(`${admin}/orders${pageQuery(query)}`, undefined, (value) => parsePage(adminOrderViewSchema, value)),
  numberedList: async <T>(path: string, schema: ZodType<T>, page: number, limit: number,
      filters: Record<string, QueryScalar>, signal?: AbortSignal): Promise<NumberedPage<T> | undefined> => {
    try {
      return await request(`${admin}/${path}${numberedPageQuery(page, limit, filters)}`, { signal },
        (value) => parseWith(numberedPageSchema(schema), value))
    } catch (cause) {
      if (cause instanceof ApiProblem && (cause.status === HTTP_NOT_FOUND || cause.status === HTTP_METHOD_NOT_ALLOWED)) {
        return undefined
      }
      throw cause
    }
  },
  numberedOrders: async (page: number, limit: number, filters: Record<string, QueryScalar>, signal?: AbortSignal) => {
    try {
      return await request(`${admin}/order-pages${numberedPageQuery(page, limit, filters)}`,
        { signal }, (value) => parseWith(numberedOrderPageSchema, value))
    } catch (cause) {
      // 仅在路由明确不可用时回退。权限和暂时故障仍按原错误处理。
      if (cause instanceof ApiProblem && (cause.status === HTTP_NOT_FOUND || cause.status === HTTP_METHOD_NOT_ALLOWED)) return undefined
      throw cause
    }
  },
  order: (orderNo: string, signal?: AbortSignal) =>
    request(`${admin}/orders/${encodeURIComponent(orderNo)}`, { signal }, (value) => parseWith(adminOrderDetailSchema, value)),
  payments: (query: Record<string, QueryScalar> = {}, signal?: AbortSignal) =>
    request(`${admin}/payments${pageQuery(query)}`, { signal }, (value) => parsePage(adminPaymentViewSchema, value)),
  payment: (paymentNo: string, signal?: AbortSignal) =>
    request(`${admin}/payments/${encodeURIComponent(paymentNo)}`, { signal }, (value) => parseWith(adminPaymentDetailSchema, value)),
  paymentAttempts: (paymentNo: string, query: Record<string, QueryScalar> = {}) =>
    request(`${admin}/payments/${encodeURIComponent(paymentNo)}/attempts${pageQuery(query)}`, undefined, (value) => parsePage(adminAttemptViewSchema, value)),
  paymentReceipts: (query: Record<string, QueryScalar> = {}, signal?: AbortSignal) =>
    request(`${admin}/payment-receipts${pageQuery(query)}`, { signal }, (value) => parsePage(adminReceiptViewSchema, value)),
  paymentReceipt: (receiptNo: string) =>
    request(`${admin}/payment-receipts/${encodeURIComponent(receiptNo)}`, undefined, (value) => parseWith(adminReceiptDetailSchema, value)),
  quotes: (query: Record<string, QueryScalar> = {}) =>
    request(`${admin}/quotes${pageQuery(query)}`, undefined, (value) => parsePage(adminQuoteViewSchema, value)),
  quote: (quoteId: string, signal?: AbortSignal) =>
    request(`${admin}/quotes/${encodeURIComponent(quoteId)}`, { signal }, (value) => parseWith(adminQuoteDetailSchema, value)),
  jobs: (query: Record<string, QueryScalar> = {}) =>
    request(`${admin}/jobs${pageQuery(query)}`, undefined, (value) => parsePage(adminJobViewSchema, value)),
  job: (jobId: string, signal?: AbortSignal) =>
    request(`${admin}/jobs/${encodeURIComponent(jobId)}`, { signal }, (value) => parseWith(adminJobDetailSchema, value)),
  orderReferralEvidence: (orderNo: string, signal?: AbortSignal) =>
    request(`${admin}/orders/${encodeURIComponent(orderNo)}/referral-evidence`, { signal }, (value) => parseWith(adminOrderEvidenceSchema, value)),
  queryMemberEligibility: (memberId: string, body: { policyVersion: 'REGISTERED_DURING_CAMPAIGN_V1' | 'NEVER_CONFIRMED_PAID_V1'; campaignStartAt?: string; evaluatedAt?: string }) =>
    request(`${admin}/members/${encodeURIComponent(memberId)}/eligibility:query`, {
      method: 'POST',
      body: JSON.stringify(body),
    }, (value) => parseWith(customerEligibilityResultSchema, value)),

  admissionPolicy: () => request(`${admin}/admission-policy`, undefined, (value) => parseWith(admissionPolicySchema, value)),
  updateAdmissionPolicy: (version: number, body: { orderEnabled: boolean; paymentEnabled: boolean; reason: string }) =>
    request(`${admin}/admission-policy`, {
      method: 'PATCH',
      headers: commandHeaders(`admission:${version}`, body, version),
      body: JSON.stringify(body),
    }, (value) => parseWith(admissionPolicySchema, value)),
}

export type {
  AdminAttemptView,
  AdminJobDetail,
  AdminJobView,
  AdminOrderDetail,
  AdminOrderEvidence,
  AdminOrderView,
  AdminPaymentDetail,
  AdminPaymentView,
  AdminQuoteDetail,
  AdminQuoteView,
  AdminReceiptDetail,
  AdminReceiptView,
  AdminRefundDetail,
  AdminReturnDetail,
  AdminReturnView,
  AdmissionPolicy,
  Balance,
  ChannelView,
  CommandResource,
  ConsentDocument,
  CustomerEligibilityResult,
  LedgerEntry,
  Member,
  Merchant,
  OutboxPublication,
  OutboxTask,
  Page,
  Product,
  ReconciliationCase,
  ReconciliationOperation,
  RefundPolicy,
  RefundQueueItem,
  Resource,
  ReturnView,
  Sku,
  Warehouse,
}
