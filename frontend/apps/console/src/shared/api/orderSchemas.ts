import { z } from 'zod'
import { currencyCode, isoDateTime, numberedPageSchema } from './primitives'
import { specificationSchema } from './catalogSchemas'

export const orderStatusSchema = z.enum(['PENDING_PAYMENT', 'CLOSING', 'CANCELLED', 'PAID', 'FULFILLING', 'COMPLETED'])
export const financialStatusSchema = z.enum(['UNPAID', 'NO_PAYMENT_REQUIRED', 'PAID', 'PARTIALLY_REFUNDED', 'REFUNDED'])

export const adminOrderViewSchema = z.object({
  orderId: z.string(),
  orderNo: z.string(),
  businessNo: z.string().nullish(),
  memberId: z.string(),
  quoteId: z.string(),
  merchantNo: z.string(),
  warehouseId: z.string().nullable(),
  status: orderStatusSchema,
  financialStatus: financialStatusSchema,
  payableAmount: z.number().int().min(0),
  currency: z.string(),
  expiresAt: isoDateTime,
  paidAt: isoDateTime.nullable(),
  completedAt: isoDateTime.nullable(),
  createdAt: isoDateTime,
  version: z.number().int().min(0),
  paymentStartedAt: isoDateTime.nullable(),
  cancelledAt: isoDateTime.nullable(),
  updatedAt: isoDateTime,
})
export type AdminOrderView = z.infer<typeof adminOrderViewSchema>

export const adminOrderItemSchema = z.object({
  itemId: z.string(),
  skuId: z.string(),
  skuRevision: z.number().int().min(0),
  title: z.string(),
  specification: specificationSchema,
  stockType: z.string(),
  quantity: z.number().int().min(0),
  unitPrice: z.number().int().min(0),
  payableAmount: z.number().int().min(0),
  returnedQuantity: z.number().int().min(0),
})
export type AdminOrderItem = z.infer<typeof adminOrderItemSchema>

export const adminFulfillmentViewSchema = z.object({
  businessNo: z.string().nullish(),
  fulfillmentNo: z.string(),
  deliveredAt: isoDateTime,
  completedAt: isoDateTime.nullable(),
  version: z.number().int().min(0),
})
export type AdminFulfillmentView = z.infer<typeof adminFulfillmentViewSchema>

export const adminOrderDetailSchema = adminOrderViewSchema.extend({
  quoteBusinessNo: z.string().nullish(),
  observedAt: isoDateTime,
  items: z.array(adminOrderItemSchema),
  fulfillment: adminFulfillmentViewSchema.nullable(),
})
export type AdminOrderDetail = z.infer<typeof adminOrderDetailSchema>

export const adminOrderEvidenceSchema = z.object({
  orderId: z.string(),
  memberId: z.string(),
  evidenceVersion: z.number().int().min(0),
  firstOrderPolicy: z.literal('FIRST_CONFIRMED_PAID_ORDER_V1'),
  isFirstConfirmedPaidOrder: z.boolean(),
  paidAmount: z.number().int().min(0),
  refundedAmount: z.number().int().min(0),
  pendingRefundAmount: z.number().int().min(0),
  netPaidAmount: z.number().int().min(0),
  conservativeEligibleAmount: z.number().int().min(0),
  currency: z.string(),
  paidAt: isoDateTime.nullable(),
  completedAt: isoDateTime.nullable(),
  asOf: isoDateTime,
  orderNo: z.string(),
})
export type AdminOrderEvidence = z.infer<typeof adminOrderEvidenceSchema>

export const numberedOrderPageSchema = numberedPageSchema(adminOrderViewSchema)

const minorDigits = z.string().regex(/^\d+$/)
export const orderFundsSchema = z.object({
  currency: currencyCode, normal: minorDigits, abnormal: minorDigits,
  refunded: minorDigits, reserved: minorDigits, available: minorDigits,
})
