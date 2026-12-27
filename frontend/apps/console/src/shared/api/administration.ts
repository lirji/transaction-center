import { request, commandHeaders, admin } from './transport'
import { type QueryScalar, pageQuery } from './keys'
import { parseWith, parsePage } from './primitives'
import {
  admissionPolicySchema,
  operationAuditPageSchema,
  adminJobViewSchema,
  adminJobDetailSchema,
} from './administrationSchemas'

export const administrationApi = {
  operationAudits: (query: { limit?: number; cursor?: string; resourceType?: string; resourceRef?: string; createdFrom?: string; createdTo?: string }, signal?: AbortSignal) => {
    const search = new URLSearchParams()
    for (const [key, value] of Object.entries(query)) {
      if (value) search.set(key, String(value))
    }
    return request(`${admin}/operation-audits${search.size ? '?' + search.toString() : ''}`,
      { signal }, (value) => parseWith(operationAuditPageSchema, value))
  },

  jobs: (query: Record<string, QueryScalar> = {}, signal?: AbortSignal) =>
    request(`${admin}/jobs${pageQuery(query)}`, { signal }, (value) => parsePage(adminJobViewSchema, value)),
  job: (jobId: string, signal?: AbortSignal) =>
    request(`${admin}/jobs/${encodeURIComponent(jobId)}`, { signal }, (value) => parseWith(adminJobDetailSchema, value)),

  admissionPolicy: () => request(`${admin}/admission-policy`, undefined, (value) => parseWith(admissionPolicySchema, value)),
  updateAdmissionPolicy: (version: number, body: { orderEnabled: boolean; paymentEnabled: boolean; reason: string }) =>
    request(`${admin}/admission-policy`, {
      method: 'PATCH',
      headers: commandHeaders(`admission:${version}`, body, version),
      body: JSON.stringify(body),
    }, (value) => parseWith(admissionPolicySchema, value)),
}
