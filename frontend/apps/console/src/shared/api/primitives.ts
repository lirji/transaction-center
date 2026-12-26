import { z } from 'zod'

export const idString = z.string().regex(/^[1-9][0-9]{0,18}$/)
export const memberIdString = z.string().regex(/^[1-9][0-9]*$/)
export const currencyCode = z.string().regex(/^[A-Z]{3}$/)
export const isoDateTime = z.string().min(1)

export const failureSchema = z.object({
  code: z.string(),
  message: z.string(),
  traceId: z.string(),
  retryable: z.boolean(),
})
export type Failure = z.infer<typeof failureSchema>

export const resourceSchema = z.object({
  resourceId: z.string().max(64),
})
export type Resource = z.infer<typeof resourceSchema>

export function numberedPageSchema<T extends z.ZodType>(item: T) {
  return numberedPageMetadataSchema.extend({ items: z.array(item) })
}

const numberedPageMetadataSchema = z.object({
  page: z.int().positive(),
  pageSize: z.int().min(1).max(100),
  totalCount: z.int().nonnegative(),
  totalPages: z.int().nonnegative(),
  observedAt: isoDateTime,
})

export type NumberedPageMetadata = z.infer<typeof numberedPageMetadataSchema>
export type NumberedPage<T> = NumberedPageMetadata & { items: T[] }

export function parseWith<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value)
  if (!result.success) {
    throw Object.assign(new Error('接口返回与 OpenAPI 合同不符'), { name: 'ContractMismatch' })
  }
  return result.data
}

export function parseArray<T>(schema: z.ZodType<T>, value: unknown): T[] {
  return parseWith(z.array(schema), value)
}
