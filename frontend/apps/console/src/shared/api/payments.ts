import { request, admin } from './transport'
import { type QueryScalar, pageQuery } from './keys'
import { parseWith, parsePage } from './primitives'
import {
  adminPaymentViewSchema,
  adminPaymentDetailSchema,
  adminAttemptViewSchema,
  adminReceiptViewSchema,
  adminReceiptDetailSchema,
} from './paymentSchemas'

export const paymentsApi = {
  payments: (query: Record<string, QueryScalar> = {}, signal?: AbortSignal) =>
    request(`${admin}/payments${pageQuery(query)}`, { signal }, (value) => parsePage(adminPaymentViewSchema, value)),
  payment: (paymentNo: string, signal?: AbortSignal) =>
    request(`${admin}/payments/${encodeURIComponent(paymentNo)}`, { signal }, (value) => parseWith(adminPaymentDetailSchema, value)),
  paymentAttempts: (paymentNo: string, query: Record<string, QueryScalar> = {}, signal?: AbortSignal) =>
    request(`${admin}/payments/${encodeURIComponent(paymentNo)}/attempts${pageQuery(query)}`, { signal }, (value) => parsePage(adminAttemptViewSchema, value)),
  paymentReceipts: (query: Record<string, QueryScalar> = {}, signal?: AbortSignal) =>
    request(`${admin}/payment-receipts${pageQuery(query)}`, { signal }, (value) => parsePage(adminReceiptViewSchema, value)),
  paymentReceipt: (receiptNo: string, signal?: AbortSignal) =>
    request(`${admin}/payment-receipts/${encodeURIComponent(receiptNo)}`, { signal }, (value) => parseWith(adminReceiptDetailSchema, value)),
}
