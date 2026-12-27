import { z } from 'zod'
import { currencyCode, isoDateTime, numberedPageSchema } from './primitives'
import { orderStatusSchema } from './orderSchemas'

const minorTotal = z.string().regex(/^(0|[1-9][0-9]*)$/)
export const operationsSummarySchema = z.object({
  from: isoDateTime, to: isoDateTime, observedAt: isoDateTime, currency: currencyCode,
  orderCount: z.number().int().nonnegative(), orderPayable: minorTotal,
  paidOrderCount: z.number().int().nonnegative(),
  normalReceipt: minorTotal, abnormalReceipt: minorTotal,
  normalRefund: minorTotal, abnormalRefund: minorTotal,
  netReceipt: z.string().regex(/^(0|-?[1-9][0-9]*)$/),
})
const operationsFactKind = z.enum(['NORMAL_RECEIPT', 'ABNORMAL_RECEIPT', 'NORMAL_REFUND', 'ABNORMAL_REFUND'])
export type OperationsScope = z.infer<typeof operationsFactKind> | 'NET'
export const operationsAnalysisSchema = z.object({
  from: isoDateTime,
  to: isoDateTime,
  observedAt: isoDateTime,
  currency: currencyCode,
  payableCount: z.int().nonnegative(),
  convertedCount: z.int().nonnegative(),
  orderStates: z.array(z.object({
    status: orderStatusSchema,
    count: z.int().nonnegative(),
    payableCount: z.int().nonnegative(),
    convertedCount: z.int().nonnegative(),
  })),
  daily: z.array(z.object({
    day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    orderCount: z.int().nonnegative(),
    paidOrderCount: z.int().nonnegative(),
    normalReceipt: z.string().regex(/^\d+$/),
    normalRefund: z.string().regex(/^\d+$/),
    netReceipt: z.string().regex(/^-?\d+$/),
  })),
})

export const operationsFinancialFactSchema = z.object({
  orderBusinessNo: z.string().nullish(),
  receiptBusinessNo: z.string().nullish(),
  refundBusinessNo: z.string().nullish(),
  ledgerNo: z.string(), businessNo: z.string().nullish(), orderNo: z.string(), receiptNo: z.string(), refundNo: z.string().nullable(),
  kind: operationsFactKind, amount: z.number().int().positive(), currency: currencyCode, confirmedAt: isoDateTime,
})

export const linkedCheckoutsSchema = z.object({
  rows: numberedPageSchema(z.object({
    orderNo: z.string(), orderBusinessNo: z.string().nullable(), commerceTenant: z.string(), storeId: z.string(),
    commerceQuoteId: z.string(), fundingApplicationId: z.string().nullable(), createdAt: isoDateTime,
  })),
  fundingCount: z.int().nonnegative(),
  frozenDiscount: z.string().regex(/^\d+$/),
})
