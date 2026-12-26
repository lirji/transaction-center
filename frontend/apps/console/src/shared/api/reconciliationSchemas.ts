import { z } from 'zod'
import { isoDateTime } from './primitives'

export const reconciliationCaseSchema = z.object({
  businessNo: z.string().nullish(),
  id: z.string(),
  caseNo: z.string(),
  channelId: z.string(),
  statementDate: z.string(),
  differenceType: z.string(),
  status: z.string(),
  version: z.number().int().min(0),
})
export type ReconciliationCase = z.infer<typeof reconciliationCaseSchema>

export const reconciliationQueryResultSchema = z.object({
  businessNo: z.string().nullish(),
  operationNo: z.string(),
  caseNo: z.string(),
  caseVersion: z.number().int().min(1),
  initialStatus: z.literal('QUEUED'),
  acceptedAt: isoDateTime,
})

export const reconciliationOperationSchema = z.object({
  businessNo: z.string().nullish(),
  id: z.string(),
  operationNo: z.string(),
  caseNo: z.string(),
  action: z.enum(['QUERY_PAYMENT', 'QUERY_REFUND']),
  status: z.enum(['QUEUED', 'RUNNING', 'RESULT_ACCEPTED', 'REVIEW']),
  lastCode: z.string().nullable(),
  version: z.number().int().min(0),
  acceptedAt: isoDateTime,
})
export type ReconciliationOperation = z.infer<typeof reconciliationOperationSchema>
