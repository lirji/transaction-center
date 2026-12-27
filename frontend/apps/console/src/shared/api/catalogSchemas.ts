import { z } from 'zod'
import { idString, memberIdString, currencyCode, isoDateTime } from './primitives'

export const productStatusSchema = z.enum(['DRAFT', 'PUBLISHED', 'OFFLINE'])
export const productSchema = z.object({
  productId: memberIdString,
  skuId: memberIdString,
  name: z.string(),
  status: productStatusSchema,
  version: z.number().int(),
  unitPrice: z.number().int(),
  currency: z.string(),
  publishedRevision: z.number().int().nullable(),
})
export type Product = z.infer<typeof productSchema>
export const adminProductSchema = productSchema.extend({ productNo: z.string(), imageUrl: z.string().nullish() })
export type AdminProduct = z.infer<typeof adminProductSchema>

export const stockTypeSchema = z.enum(['PHYSICAL', 'SERVICE'])
export const specificationSchema = z.record(z.string(), z.string())
export const skuSchema = z.object({
  skuId: idString,
  skuNo: z.string().min(1).max(64),
  productId: idString,
  title: z.string().min(1).max(200),
  unitPrice: z.number().int().min(0),
  currency: z.string(),
  stockType: stockTypeSchema,
  specification: specificationSchema,
  revision: z.number().int().min(0),
})
export type Sku = z.infer<typeof skuSchema>

export const adminQuoteViewSchema = z.object({
  businessNo: z.string().nullish(),
  quoteId: z.string(),
  memberId: z.string(),
  payableAmount: z.number().int().min(0),
  currency: z.string(),
  pricingPolicy: z.string(),
  createdAt: isoDateTime,
  expiresAt: isoDateTime,
  version: z.number().int().min(0),
})
export type AdminQuoteView = z.infer<typeof adminQuoteViewSchema>

export const quoteItemSchema = z.object({
  skuId: z.string(),
  skuRevision: z.number().int().min(0),
  title: z.string().min(1),
  specification: specificationSchema,
  stockType: stockTypeSchema,
  quantity: z.number().int().min(1),
  unitPrice: z.number().int().min(0),
  payableAmount: z.number().int().min(0),
})
export type QuoteItem = z.infer<typeof quoteItemSchema>

export const adminQuoteDetailSchema = adminQuoteViewSchema.extend({
  observedAt: isoDateTime,
  items: z.array(quoteItemSchema),
})
export type AdminQuoteDetail = z.infer<typeof adminQuoteDetailSchema>

export const bulkCatalogResultSchema = z.object({
  items: z.array(z.object({ reference: z.string(), state: z.literal('COMPLETED') })),
})
export const catalogDraftImportSchema = z.object({
  productNo: z.string().trim().min(1).max(64),
  name: z.string().trim().min(1).max(200),
  skuNo: z.string().trim().min(1).max(64),
  unitPrice: z.int().nonnegative(),
  currency: currencyCode,
}).strict()
export type CatalogDraftImport = z.infer<typeof catalogDraftImportSchema>
