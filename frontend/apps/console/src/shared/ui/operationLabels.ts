const labels: Record<string, string> = {
  READY: '待执行', RUNNING: '执行中', DONE: '已完成', REVIEW: '待复核',
  QUEUED: '已排队', RESULT_ACCEPTED: '结果已受理', OPEN: '待处理', PROCESSING: '处理中',
  CLOSED: '已关闭', SENT: '已发送', PENDING: '待发送',
  QUERY_PAYMENT: '查询支付单', QUERY_REFUND: '查询退款单',
  PAYMENT_RECOVER: '支付恢复', PAYMENT_CALLBACK: '支付回调', ORDER_RESOLVE: '订单处理',
  REFUND_CALLBACK: '退款回调', REFUND_RECOVER: '退款恢复', REFUND_COMPENSATE: '退款补偿',
  OUTBOX_PUBLISH: '发布事件', RECON_QUERY: '对账查询',
}

export function operationLabel(code: string) {
  return Object.hasOwn(labels, code) ? labels[code] : code
}
