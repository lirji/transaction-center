import { z } from 'zod'
import { memberIdString, isoDateTime, numberedPageSchema } from './primitives'

export const warehouseSchema = z.object({
  id: memberIdString,
  warehouseNo: z.string(),
  name: z.string(),
  version: z.number().int(),
})
export type Warehouse = z.infer<typeof warehouseSchema>

export const balanceSchema = z.object({
  id: memberIdString,
  warehouseId: memberIdString,
  skuId: memberIdString,
  stockTotal: z.number().int(),
  available: z.number().int(),
  reserved: z.number().int(),
  sold: z.number().int(),
  version: z.number().int(),
})
export type Balance = z.infer<typeof balanceSchema>

export const ledgerEntrySchema = z.object({
  id: memberIdString,
  operationRef: z.string(),
  warehouseId: memberIdString,
  skuId: memberIdString,
  operationType: z.string(),
  availableDelta: z.number().int(),
  reservedDelta: z.number().int(),
  soldDelta: z.number().int(),
  totalDelta: z.number().int(),
  reason: z.string(),
  occurredAt: isoDateTime,
})
export type LedgerEntry = z.infer<typeof ledgerEntrySchema>

export const inventoryAlertStateSchema = z.enum(['OUT_OF_STOCK', 'LOW', 'UNCONFIGURED', 'NORMAL'])
export const inventoryAlertSchema = z.object({
  warehouseId: z.string(), skuId: z.string(), available: z.int().nonnegative(),
  reorderThreshold: z.int().nonnegative().nullable(), revision: z.int().nonnegative(), state: inventoryAlertStateSchema,
})
export const inventoryAlertsSchema = z.object({
  rows: numberedPageSchema(inventoryAlertSchema),
  totals: z.array(z.object({ state: inventoryAlertStateSchema, count: z.int().nonnegative() })),
})

export type InventoryAlert = z.infer<typeof inventoryAlertSchema>
export type InventoryAlertState = z.infer<typeof inventoryAlertStateSchema>
