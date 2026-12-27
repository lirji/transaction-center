package com.lrj.trade.core;

import java.util.function.Consumer;

/** 可选进程内观测端口，只接受固定操作、追踪上下文与技术结果，不接收业务报文。 */
public interface TraceRecorder {
    /** 固定操作集合限制标签基数，不能直接传 URL、租户、订单或异常信息。 */
    enum Operation {
        HTTP_SERVER, OUTBOX_PUBLISH, ORDER_RESOLVE, PAYMENT_CALLBACK, PAYMENT_RECOVER,
        REFUND_CALLBACK, REFUND_RECOVER, REFUND_COMPENSATE, RECON_QUERY,
        REFUND_WORKFLOW, KAFKA_PUBLISH, ALIPAY, WECHAT, RISK, CHECKOUT_QUOTE
    }

    /** 由采集器签发本地标识，确保线上请求头、MDC 和导出的 span 一致。 */
    record Recording(TraceContext context, Consumer<Boolean> finish) {}

    /** 只在采样时调用，未配置或超出预算可返回空，业务仍沿用原有传播。 */
    Recording start(TraceContext parent, Operation operation);
}
