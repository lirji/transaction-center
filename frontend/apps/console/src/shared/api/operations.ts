import { request, admin } from './transport'
import { pageQuery, numberedPageQuery } from './keys'
import { parseWith, parsePage } from './primitives'
import {
  operationsSummarySchema,
  type OperationsScope,
  operationsAnalysisSchema,
  operationsFinancialFactSchema,
  linkedCheckoutsSchema,
} from './operationsSchemas'

export type OperationsRange = { createdFrom: string; createdTo: string; currency: string }

export const operationsApi = {
  operationsSummary: (range: OperationsRange, signal?: AbortSignal) =>
    request(`${admin}/operations/summary?${new URLSearchParams(range)}`, { signal }, (value) => parseWith(operationsSummarySchema, value)),
  operationsAnalysis: (range: OperationsRange, signal?: AbortSignal) =>
    request(`${admin}/operations/analysis?${new URLSearchParams(range)}`, { signal }, (value) => parseWith(operationsAnalysisSchema, value)),
  operationsLinkedCheckouts: (range: OperationsRange, page: number, limit: number,
      storeRef?: string, signal?: AbortSignal) =>
    request(`${admin}/operations/linked-checkouts${numberedPageQuery(page, limit, { ...range, storeRef })}`, { signal },
      (value) => parseWith(linkedCheckoutsSchema, value)),
  operationsFinancialFacts: (query: OperationsRange & { scope: OperationsScope; after: string; limit?: number }, signal?: AbortSignal) =>
    request(`${admin}/operations/financial-facts${pageQuery(query)}`, { signal }, (value) => parsePage(operationsFinancialFactSchema, value)),
}
