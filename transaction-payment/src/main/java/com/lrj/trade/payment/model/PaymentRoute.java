package com.lrj.trade.payment.model;

import java.time.Instant;

/** 仅供服务端解析原始绑定与展示，禁止序列化到买家接口。 */
public record PaymentRoute(long tenantId,
    long channelId,
    long bindingVersion,
    String bindingRef,
    String environment,
    String appRef,
    String credentialVersionRef,
    String productCode,
    String externalNo,
    Instant expiresAt,
    long orderId,
    long attemptId,
    String returnUrlId) {
    /** 日志不泄漏渠道配置或展示材料。 */
    @Override public String toString() { return "PaymentRoute[REDACTED]"; }
}
