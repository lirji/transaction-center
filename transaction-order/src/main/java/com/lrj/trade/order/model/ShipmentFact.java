package com.lrj.trade.order.model;

import java.time.Instant;

/** 同批次行两阶段按原订单行及数量绑定，身份和证据分别留存。 */
public record ShipmentFact(String receiptNo,long orderId,long itemId,long quantity,String actorKey,
                           String evidenceRef,Instant observedAt) {
    /** 不向日志展开仓储证据。 */
    @Override public String toString() { return "ShipmentFact[REDACTED]"; }
}
