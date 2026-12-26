import type { ZodType } from 'zod'
import { admin, request } from './transport'
import { ApiProblem } from './session'
import { numberedPageSchema, parseWith, type NumberedPage } from './primitives'
import { numberedPageQuery, type QueryScalar } from './keys'

export function missingPageEndpoint(cause: unknown) {
  return cause instanceof ApiProblem && (cause.status === 404 || cause.status === 405)
}

export const numberedApi = {
  numberedList: async <T>(path: string, schema: ZodType<T>, page: number, limit: number,
      filters: Record<string, QueryScalar>, signal?: AbortSignal): Promise<NumberedPage<T> | undefined> => {
    try {
      return await request(`${admin}/${path}${numberedPageQuery(page, limit, filters)}`, { signal },
        (value) => parseWith(numberedPageSchema(schema), value))
    } catch (cause) {
      if (missingPageEndpoint(cause)) {
        return undefined
      }
      throw cause
    }
  },
}
