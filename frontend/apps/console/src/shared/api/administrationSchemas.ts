import { z } from 'zod'
import { isoDateTime } from './primitives'

export const admissionPolicySchema = z.object({
  orderEnabled: z.boolean(),
  paymentEnabled: z.boolean(),
  version: z.number().int().min(0),
})
export type AdmissionPolicy = z.infer<typeof admissionPolicySchema>

export const jobTypeSchema = z.enum([
  'PAYMENT_RECOVER', 'PAYMENT_CALLBACK', 'ORDER_RESOLVE', 'REFUND_CALLBACK',
  'REFUND_RECOVER', 'REFUND_COMPENSATE', 'OUTBOX_PUBLISH', 'RECON_QUERY',
])
export const jobStatusSchema = z.enum(['READY', 'RUNNING', 'DONE', 'REVIEW'])

export const operationAuditEntrySchema = z.object({
  id: z.string(),
  occurredAt: isoDateTime,
  resourceType: z.string(),
  resourceId: z.string().nullable(),
  action: z.string(),
  actorId: z.string(),
  result: z.string(),
  errorCode: z.string().nullable(),
  traceId: z.string().nullable(),
})
export type OperationAuditEntry = z.infer<typeof operationAuditEntrySchema>

export const operationAuditPageSchema = z.object({
  items: z.array(operationAuditEntrySchema),
  nextCursor: z.string().nullable(),
})

export const adminJobViewSchema = z.object({
  jobId: z.string(),
  jobType: jobTypeSchema,
  status: jobStatusSchema,
  attempts: z.number().int().min(0),
  nextRunAt: isoDateTime,
  leaseUntil: isoDateTime.nullable(),
  leaseExpired: z.boolean(),
  lastError: z.string().nullable(),
  createdAt: isoDateTime,
  updatedAt: isoDateTime,
  version: z.number().int().min(0),
})
export type AdminJobView = z.infer<typeof adminJobViewSchema>

export const adminBusinessReferenceSchema = z.object({
  businessNo: z.string().nullish(),
  resourceType: z.string(),
  resourceNo: z.string(),
})
export type AdminBusinessReference = z.infer<typeof adminBusinessReferenceSchema>

export const adminJobDetailSchema = adminJobViewSchema.extend({
  observedAt: isoDateTime,
  businessReference: adminBusinessReferenceSchema.nullable(),
})
export type AdminJobDetail = z.infer<typeof adminJobDetailSchema>
