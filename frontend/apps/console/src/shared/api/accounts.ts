import { request, commandHeaders, admin } from './transport'
import { cursorQuery, pageQuery } from './keys'
import { resourceSchema, parseWith, parseArray } from './primitives'
import { memberSchema, consentDocumentSchema, merchantSchema, customerEligibilityResultSchema } from './accountSchemas'

export const accountsApi = {
  members: (query: { after?: string; limit?: number; memberId?: string; status?: string; registeredFrom?: string; registeredTo?: string } = {}, signal?: AbortSignal) =>
    request(`${admin}/members${pageQuery(query)}`, { signal }, (value) => parseArray(memberSchema, value)),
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

  queryMemberEligibility: (memberId: string, body: { policyVersion: 'REGISTERED_DURING_CAMPAIGN_V1' | 'NEVER_CONFIRMED_PAID_V1'; campaignStartAt?: string; evaluatedAt?: string }) =>
    request(`${admin}/members/${encodeURIComponent(memberId)}/eligibility:query`, {
      method: 'POST',
      body: JSON.stringify(body),
    }, (value) => parseWith(customerEligibilityResultSchema, value)),
}
