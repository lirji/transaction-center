import type { api } from '../../shared/api/client'

export type Analysis = Awaited<ReturnType<typeof api.operationsAnalysis>>
export type Day = Analysis['daily'][number]
export const number = new Intl.NumberFormat('zh-CN')
export const fields = [
  ['day', '日期'],
  ['orderCount', '创建订单'],
  ['paidOrderCount', '确认付费'],
  ['normalReceipt', '正常收款'],
  ['normalRefund', '正常退款'],
  ['netReceipt', '净收款'],
] as const
