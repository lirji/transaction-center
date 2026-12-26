package com.lrj.trade.payment.model;

import java.time.Instant;

/** 仅向本人短暂展示，不携带内部尝试、配置或风控原因。 */
public record CheckoutView(String paymentNo,long expectedAmount,String currency,String displayStatus,
        String nextAction,int retryAfterSeconds,String value,Instant expiresAt) {
    /** 扫码内容及支付标识不进入日志。 */
    @Override public String toString() { return "CheckoutView["+displayStatus+"]"; }
}
