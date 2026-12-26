package com.lrj.trade.core;
/** 历史分页仅取定位与筛选字段，不加载完整消息载荷。 */
public record OutboxMaintenanceCandidate(long id,String eventId,String eventType,String status) {
    /** 手工与周期补漏使用同一份白名单，不激活内部引用、隔离或已确认消息。 */
    public boolean eligible() {
        return "PENDING".equals(status) && OutboxEventCatalog.supportedTypes().contains(eventType);
    }
}
