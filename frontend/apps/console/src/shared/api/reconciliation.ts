import { admin, commandHeaders, request } from './transport'
import { cursorQuery } from './keys'
import { parseArray, parseWith } from './primitives'
import { reconciliationCaseSchema, reconciliationQueryResultSchema, reconciliationOperationSchema } from './reconciliationSchemas'

export const reconciliationApi = {
  reconciliationCases: (state: 'OPEN' | 'PROCESSING' | 'CLOSED' = 'OPEN', after = '0', limit = 50, number?: string, signal?: AbortSignal) =>
    request(`${admin}/reconciliation-cases${cursorQuery(after, limit)}&state=${state}${number ? `&number=${encodeURIComponent(number)}` : ""}`, { signal }, (value) => parseArray(reconciliationCaseSchema, value)),
  reconciliationOperations: (state: 'QUEUED' | 'RUNNING' | 'RESULT_ACCEPTED' | 'REVIEW' = 'REVIEW', after = '0', limit = 50, number?: string, signal?: AbortSignal) =>
    request(`${admin}/reconciliation-operations${cursorQuery(after, limit)}&state=${state}${number ? `&number=${encodeURIComponent(number)}` : ""}`, { signal }, (value) => parseArray(reconciliationOperationSchema, value)),
  queryReconciliationCase: (caseNo: string, body: { expectedVersion: number; action: 'QUERY_PAYMENT' | 'QUERY_REFUND'; reason: string; ticketRef: string }) =>
    request(`${admin}/reconciliation-cases/${encodeURIComponent(caseNo)}:query`, {
      method: 'POST',
      headers: commandHeaders(`recon:${caseNo}:${body.action}:${body.expectedVersion}`, body, body.expectedVersion),
      body: JSON.stringify(body),
    }, (value) => parseWith(reconciliationQueryResultSchema, value)),
}
