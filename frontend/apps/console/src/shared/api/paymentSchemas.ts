import { z } from 'zod'
import { isoDateTime } from './primitives'

export const paymentStatusSchema = z.enum(['READY', 'PENDING', 'SUCCEEDED', 'CLOSED', 'REVIEW'])
export const attemptStatusSchema = z.enum(['PREPARED', 'UNKNOWN', 'SUCCEEDED', 'CLOSED'])
export const receiptDispositionSchema = z.enum(['NORMAL', 'EXCESS', 'AMOUNT_MISMATCH', 'AFTER_CLOSE', 'AFTER_TERMINAL'])

export const adminPaymentViewSchema = z.object({
  orderBusinessNo: z.string().nullish(),
  succeededReceiptBusinessNo: z.string().nullish(),
  paymentNo: z.string(),
  businessNo: z.string().nullish(),
  orderId: z.string(),
  orderNo: z.string(),
  memberId: z.string(),
  status: paymentStatusSchema,
  expectedAmount: z.number().int().min(0),
  currency: z.string(),
  activeAttemptNo: z.string().nullable(),
  createdAt: isoDateTime,
  updatedAt: isoDateTime,
  version: z.number().int().min(0),
  succeededReceiptNo: z.string().nullable(),
  closeFenceAt: isoDateTime.nullable(),
})
export type AdminPaymentView = z.infer<typeof adminPaymentViewSchema>
export const adminPaymentDetailSchema = adminPaymentViewSchema.extend({ observedAt: isoDateTime })
export type AdminPaymentDetail = z.infer<typeof adminPaymentDetailSchema>

export const adminAttemptViewSchema = z.object({
  attemptId: z.string(),
  paymentNo: z.string(),
  attemptNo: z.string(),
  channelId: z.string(),
  channelCode: z.string(),
  status: attemptStatusSchema,
  submittedAt: isoDateTime.nullable(),
  closedAt: isoDateTime.nullable(),
  hasCloseEvidence: z.boolean(),
  ruleVersion: z.string().optional(),
  previousStatus: attemptStatusSchema.nullish(),
  transitionSource: z.string().nullish(),
  transitionReason: z.string().nullish(),
  createdAt: isoDateTime,
  updatedAt: isoDateTime,
  version: z.number().int().min(0),
})
export type AdminAttemptView = z.infer<typeof adminAttemptViewSchema>

export const adminReceiptViewSchema = z.object({
  orderBusinessNo: z.string().nullish(),
  paymentBusinessNo: z.string().nullish(),
  businessNo: z.string().nullish(),
  receiptNo: z.string(),
  paymentNo: z.string(),
  orderNo: z.string(),
  attemptNo: z.string(),
  channelCode: z.string(),
  amount: z.number().int().min(0),
  currency: z.string(),
  disposition: receiptDispositionSchema,
  providerPaidAt: isoDateTime,
  confirmedAt: isoDateTime,
  createdAt: isoDateTime,
  refundedAmount: z.number().int().min(0),
  refundReservedAmount: z.number().int().min(0),
  unreservedAmount: z.number().int().min(0),
  version: z.number().int().min(0),
})
export type AdminReceiptView = z.infer<typeof adminReceiptViewSchema>
export const adminReceiptDetailSchema = adminReceiptViewSchema.extend({ observedAt: isoDateTime })
export type AdminReceiptDetail = z.infer<typeof adminReceiptDetailSchema>
