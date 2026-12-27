import { z } from 'zod'
import { memberIdString, isoDateTime } from './primitives'

export const refundPolicySchema = z.object({
  currency: z.string(),
  autoApproveLimit: z.number().int().min(0),
  version: z.number().int().min(0),
})
export type RefundPolicy = z.infer<typeof refundPolicySchema>

export const refundStatusSchema = z.enum([
  'PENDING_APPROVAL', 'READY', 'SUBMITTED', 'SUCCEEDED', 'FAILED', 'REJECTED', 'EXPIRED',
])
export const refundQueueItemSchema = z.object({
  orderBusinessNo: z.string().nullish(),
  approvalBusinessNo: z.string().nullish(),
  cursor: memberIdString,
  refundNo: z.string(),
  businessNo: z.string().nullish(),
  orderNo: z.string(),
  amount: z.number().int(),
  currency: z.string(),
  status: refundStatusSchema,
  approvalRef: z.string().nullable(),
  approvalDeadline: isoDateTime.nullable(),
  version: z.number().int(),
})
export type RefundQueueItem = z.infer<typeof refundQueueItemSchema>

export const adminInspectionViewSchema = z.object({
  businessNo: z.string().nullish(),
  receiptNo: z.string(),
  receivedQuantity: z.number().int().min(0),
  restockQuantity: z.number().int().min(0),
  recordedAt: isoDateTime,
})
export type AdminInspectionView = z.infer<typeof adminInspectionViewSchema>

export const adminReturnViewSchema = z.object({
  orderBusinessNo: z.string().nullish(),
  businessNo: z.string().nullish(),
  returnId: z.string(),
  returnNo: z.string(),
  orderNo: z.string(),
  memberId: z.string(),
  orderItemId: z.string(),
  warehouseId: z.string(),
  quantity: z.number().int().min(0),
  status: z.enum(['OPEN', 'INSPECTED']),
  receiptNo: z.string().nullable(),
  version: z.number().int().min(0),
  createdAt: isoDateTime,
  updatedAt: isoDateTime,
})
export type AdminReturnView = z.infer<typeof adminReturnViewSchema>

export const adminReturnDetailSchema = adminReturnViewSchema.extend({
  observedAt: isoDateTime,
  inspection: adminInspectionViewSchema.nullable(),
})
export type AdminReturnDetail = z.infer<typeof adminReturnDetailSchema>
export const returnViewSchema = adminReturnDetailSchema
export type ReturnView = AdminReturnDetail

export const inspectResultSchema = z.object({
  returnNo: z.string(),
  receiptNo: z.string(),
  status: z.literal('INSPECTED'),
  version: z.number().int(),
})

export const refundQueueStatusSchema = z.enum(['ALL', ...refundStatusSchema.options])

export const adminRefundViewSchema = z.object({
  approvalBusinessNo: z.string().nullish(),
  orderBusinessNo: z.string().nullish(),
  refundNo: z.string(),
  businessNo: z.string().nullish(),
  orderNo: z.string(),
  memberId: z.string(),
  amount: z.number().int().min(0),
  currency: z.string(),
  status: refundStatusSchema,
  approvalRef: z.string().nullable(),
  approvalDeadline: isoDateTime.nullable(),
  policyVersion: z.number().int().min(0),
  version: z.number().int().min(0),
  createdAt: isoDateTime,
})
export type AdminRefundView = z.infer<typeof adminRefundViewSchema>

export const adminRefundItemSchema = z.object({
  componentType: z.string(),
  orderItemId: z.string().nullable(),
  quantity: z.number().int().min(0),
  amount: z.number().int().min(0),
})
export type AdminRefundItem = z.infer<typeof adminRefundItemSchema>

export const adminRefundDetailSchema = adminRefundViewSchema.extend({
  observedAt: isoDateTime,
  items: z.array(adminRefundItemSchema),
  processingReasonCode: z.string().nullable(),
})
export type AdminRefundDetail = z.infer<typeof adminRefundDetailSchema>

export const refundAuditEntrySchema = z.object({
    id: z.string(),
    requestId: z.string().nullish(),
    traceId: z.string().nullish(),
    action: z.string(),
    occurredAt: isoDateTime,
    result: z.string(),
    errorCode: z.string().nullish(),
    effectId: z.string().nullish(),
    beforeState: z.string().nullish(),
    afterState: z.string().nullish(),
})

export const refundAuditHistorySchema = z.object({
  items: z.array(refundAuditEntrySchema),
  nextCursor: z.string().nullish(),
})
