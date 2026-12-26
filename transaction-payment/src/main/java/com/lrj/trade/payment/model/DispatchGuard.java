package com.lrj.trade.payment.model;

/** 同一支付尝试共享的出站代次，不替代任务租约或渠道幂等。 */
public record DispatchGuard(long epoch,boolean busy,boolean abandoned,boolean closeUncertain) {}
