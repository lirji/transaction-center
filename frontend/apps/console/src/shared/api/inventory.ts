import { request, commandHeaders, admin } from './transport'
import { cursorQuery, type QueryScalar, pageQuery, numberedPageQuery, forgetIdempotencyKey } from './keys'
import { resourceSchema, parseWith, parseArray, updateVersionSchema } from './primitives'
import { warehouseSchema, balanceSchema, ledgerEntrySchema, inventoryAlertsSchema } from './inventorySchemas'

export const inventoryApi = {
  warehouses: (after = '0', limit = 20, signal?: AbortSignal) =>
    request(`${admin}/warehouses${cursorQuery(after, limit)}`, { signal }, (value) => parseArray(warehouseSchema, value)),
  createWarehouse: (body: { warehouseNo: string; name: string }) =>
    request(`${admin}/warehouses`, {
      method: 'POST',
      headers: commandHeaders(`warehouse:${body.warehouseNo}`, body),
      body: JSON.stringify(body),
    }, (value) => parseWith(resourceSchema, value)),
  inventoryAlerts: (page: number, limit: number, filters: Record<string, QueryScalar>, signal?: AbortSignal) =>
    request(`${admin}/inventory-alerts${numberedPageQuery(page, limit, filters)}`, { signal },
      (value) => parseWith(inventoryAlertsSchema, value)),
  saveInventoryRule: (warehouse: string, sku: string, body: { reorderThreshold: number | null; revision: number }) =>
    request(`${admin}/inventory-alerts/${encodeURIComponent(warehouse)}/${encodeURIComponent(sku)}`, {
      method: 'PATCH', headers: commandHeaders(`inventory:reorder:${warehouse}:${sku}`, body, body.revision),
      body: JSON.stringify(body),
    }, (value) => parseWith(updateVersionSchema, value)),
  inventories: (query: { after?: string; limit?: number; warehouseId?: string; skuId?: string; maxAvailable?: string } = {}, signal?: AbortSignal) =>
    request(`${admin}/inventories${pageQuery(query)}`, { signal }, (value) => parseArray(balanceSchema, value)),
  inventoryLedgers: (warehouseId: number, skuId: number, after = '0', limit = 20, signal?: AbortSignal) =>
    request(`${admin}/inventory-ledgers${cursorQuery(after, limit)}&warehouseId=${warehouseId}&skuId=${skuId}`, { signal }, (value) => parseArray(ledgerEntrySchema, value)),
  adjustInventory: async (
    body: { warehouseId: number; skuId: number; delta: number; reason: string },
    actor: { tenantId: string; subject: string },
  ) => {
    const action = JSON.stringify(['adjust', actor.tenantId, actor.subject, body.warehouseId, body.skuId, body.delta, body.reason])
    const headers = commandHeaders(action, body)
    const receipt = await request(`${admin}/inventory-adjustments`, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
    }, (value) => parseWith(resourceSchema, value))
    // 只有收到有效流水回执才结束本次操作。迟到的重复响应不能清掉下一笔的键。
    if (receipt?.resourceId) forgetIdempotencyKey(action, headers['Idempotency-Key'])
    return receipt
  },
}
