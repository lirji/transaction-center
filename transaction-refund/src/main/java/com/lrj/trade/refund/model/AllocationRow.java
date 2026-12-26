package com.lrj.trade.refund.model;

/** 组件额度已确认后的累计退款与本笔不可变冲正证据。 */
public record AllocationRow(String componentKey,Long itemId,long quantity,long amount,long refundedAmount,
                            Long previousQuantity,Long evidenceVersion,Long reversalMinor) {}
