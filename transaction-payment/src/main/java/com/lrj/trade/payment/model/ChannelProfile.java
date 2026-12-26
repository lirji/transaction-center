package com.lrj.trade.payment.model;

/** 仅供服务端解析原始绑定与展示，禁止序列化到买家接口。 */
public record ChannelProfile(long tenantId,
    long channelId,
    long bindingVersion,
    String bindingRef,
    String environment,
    String appRef,
    String credentialVersionRef,
    String productCode,
    String channelCode,
    String channelMerchantNo) {
    /** 日志不泄漏渠道配置或展示材料。 */
    @Override public String toString() { return "ChannelProfile[REDACTED]"; }
}
