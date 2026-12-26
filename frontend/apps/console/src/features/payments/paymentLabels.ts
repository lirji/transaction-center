import type { paymentStatusSchema } from '../../shared/api/schemas'

export const paymentLabels: Record<(typeof paymentStatusSchema.options)[number], string> = {
  READY: '待发起', PENDING: '待确认', SUCCEEDED: '支付成功', CLOSED: '已关闭', REVIEW: '待复核',
}
