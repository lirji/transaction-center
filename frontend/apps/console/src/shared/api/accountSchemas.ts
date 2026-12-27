import { z } from 'zod'
import { memberIdString, isoDateTime } from './primitives'

export const memberSchema = z.object({
  memberId: memberIdString,
  displayName: z.string(),
  status: z.string(),
  registeredAt: isoDateTime,
  everPaid: z.boolean(),
  version: z.number().int(),
})
export type Member = z.infer<typeof memberSchema>

export const consentDocumentSchema = z.object({
  id: memberIdString,
  purpose: z.string(),
  documentVersion: z.string(),
  title: z.string(),
  contentUrl: z.string(),
  contentHash: z.string(),
})
export type ConsentDocument = z.infer<typeof consentDocumentSchema>

export const merchantSchema = z.object({
  merchantId: z.string(),
  merchantNo: z.string(),
  name: z.string(),
  status: z.enum(['ACTIVE', 'FROZEN']),
  version: z.number().int().min(0),
})
export type Merchant = z.infer<typeof merchantSchema>

export const eligibilityPolicySchema = z.enum(['REGISTERED_DURING_CAMPAIGN_V1', 'NEVER_CONFIRMED_PAID_V1'])

export const customerEligibilityEvidenceSchema = z.object({
  memberId: z.string(),
  registeredAt: isoDateTime,
  everPaid: z.boolean(),
  firstPaidOrderNo: z.string().nullable(),
  factVersion: z.number().int().min(0),
  eligible: z.boolean(),
  reasonCodes: z.array(z.string()),
  evaluatedAt: isoDateTime,
  policyVersion: eligibilityPolicySchema,
  everPaidAtEvaluation: z.boolean(),
  observedAt: isoDateTime,
})
export type CustomerEligibilityEvidence = z.infer<typeof customerEligibilityEvidenceSchema>

export const customerEligibilityResultSchema = z.object({
  status: z.enum(['READY', 'NOT_FOUND']),
  evidence: customerEligibilityEvidenceSchema.nullable(),
})
export type CustomerEligibilityResult = z.infer<typeof customerEligibilityResultSchema>
