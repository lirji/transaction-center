import { request, commandHeaders, admin } from './transport'
import { cursorQuery, type QueryScalar, pageQuery } from './keys'
import { resourceSchema, parseWith, parseArray, updateVersionSchema, parsePage } from './primitives'
import {
  productSchema,
  adminProductSchema,
  skuSchema,
  adminQuoteViewSchema,
  adminQuoteDetailSchema,
  bulkCatalogResultSchema,
  type CatalogDraftImport,
} from './catalogSchemas'

export const catalogApi = {
  searchProducts: (query: { after?: string; limit?: number; productNo?: string; skuNo?: string; name?: string; status?: string } = {}, signal?: AbortSignal) =>
    request(`${admin}/products/search${pageQuery(query)}`, { signal }, (value) => parseArray(adminProductSchema, value)),
  product: (id: string, signal?: AbortSignal) =>
    request(`${admin}/products/${encodeURIComponent(id)}`, { signal }, (value) => parseWith(productSchema, value)),
  createProduct: (body: { productNo: string; name: string; skuNo: string; unitPrice: number; currency: string }) =>
    request(`${admin}/products`, {
      method: 'POST',
      headers: commandHeaders(`product:create:${body.productNo}`, body),
      body: JSON.stringify(body),
    }, (value) => parseWith(resourceSchema, value)),
  saveProductImage: (id: string, body: { version: number; imageUrl: string | null }) =>
    request(`${admin}/products/${encodeURIComponent(id)}/image`, {
      method: 'PATCH',
      headers: commandHeaders(`product:image:${id}`, body, body.version),
      body: JSON.stringify(body),
    }, (value) => parseWith(updateVersionSchema, value)),
  importProductDrafts: (items: CatalogDraftImport[]) =>
    request(`${admin}/products/bulk-import`, {
      method: 'POST',
      headers: commandHeaders('product:batch-import', items),
      body: JSON.stringify({ items }),
    }, (value) => parseWith(bulkCatalogResultSchema, value)),
  changeProductBatch: (body: { action: 'PUBLISH' | 'OFFLINE'; items: { productId: string; version: number }[] }) =>
    request(`${admin}/products/bulk-state`, {
      method: 'POST',
      headers: commandHeaders('product:batch-state', body),
      body: JSON.stringify(body),
    }, (value) => parseWith(bulkCatalogResultSchema, value)),
  editProduct: (id: string, body: { expectedVersion: number; name: string; unitPrice: number; currency: string }) =>
    request(`${admin}/products/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      headers: commandHeaders(`product:edit:${id}:${body.expectedVersion}`, body, body.expectedVersion),
      body: JSON.stringify(body),
    }, (value) => parseWith(resourceSchema, value)),
  publishProduct: (id: string, expectedVersion: number) =>
    request(`${admin}/products/${encodeURIComponent(id)}:publish`, {
      method: 'POST',
      headers: commandHeaders(`product:publish:${id}:${expectedVersion}`, { expectedVersion }, expectedVersion),
      body: JSON.stringify({ expectedVersion }),
    }, (value) => parseWith(resourceSchema, value)),
  unpublishProduct: (id: string, expectedVersion: number) =>
    request(`${admin}/products/${encodeURIComponent(id)}:unpublish`, {
      method: 'POST',
      headers: commandHeaders(`product:unpublish:${id}:${expectedVersion}`, { expectedVersion }, expectedVersion),
      body: JSON.stringify({ expectedVersion }),
    }, (value) => parseWith(resourceSchema, value)),
  productSkus: (id: string, after = '0', limit = 20, signal?: AbortSignal) =>
    request(`${admin}/products/${encodeURIComponent(id)}/skus${cursorQuery(after, limit)}`, { signal }, (value) => parseArray(skuSchema, value)),
  addSku: (id: string, body: { expectedVersion: number; skuNo: string; unitPrice: number; currency: string; stockType: 'PHYSICAL' | 'SERVICE'; specification: Record<string, string> }) =>
    request(`${admin}/products/${encodeURIComponent(id)}/skus`, {
      method: 'POST',
      headers: commandHeaders(`sku:add:${id}:${body.skuNo}:${body.expectedVersion}`, body, body.expectedVersion),
      body: JSON.stringify(body),
    }, (value) => parseWith(resourceSchema, value)),
  editSku: (id: string, skuId: string, body: { expectedVersion: number; unitPrice: number; currency: string; stockType: 'PHYSICAL' | 'SERVICE'; specification: Record<string, string> }) =>
    request(`${admin}/products/${encodeURIComponent(id)}/skus/${encodeURIComponent(skuId)}`, {
      method: 'PATCH',
      headers: commandHeaders(`sku:edit:${id}:${skuId}:${body.expectedVersion}`, body, body.expectedVersion),
      body: JSON.stringify(body),
    }, (value) => parseWith(resourceSchema, value)),

  quotes: (query: Record<string, QueryScalar> = {}, signal?: AbortSignal) =>
    request(`${admin}/quotes${pageQuery(query)}`, { signal }, (value) => parsePage(adminQuoteViewSchema, value)),
  quote: (quoteId: string, signal?: AbortSignal) =>
    request(`${admin}/quotes/${encodeURIComponent(quoteId)}`, { signal }, (value) => parseWith(adminQuoteDetailSchema, value)),
}
