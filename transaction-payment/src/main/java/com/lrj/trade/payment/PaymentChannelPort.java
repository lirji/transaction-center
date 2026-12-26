package com.lrj.trade.payment;

import com.lrj.trade.payment.model.PaymentDispatch;

/** 任务编排仅依赖公开渠道调用边界，不访问支付实现或Mapper。 */
public interface PaymentChannelPort {
    /** 事务外调用；可信证据已耐久保存才返回EVIDENCE_ACCEPTED，尚不代表业务入账。 */
    Outcome invoke(long tenant,PaymentDispatch plan);

    /** 两种任务共用的出站许可边界。 */
    interface Coordinator {
        /** 同事务取得许可，补建绑定产生授权的查单代次。 */
        PaymentDispatch reserve(long tenant,PaymentDispatch plan,long precedingQuery);
        /** 事务外调用，按代次释放本地许可。 */
        Outcome invoke(long tenant,PaymentDispatch plan,PaymentChannelPort channels);
    }

    /** 仅为调度结果；任何枚举都不能直接转换为库存释放或资金失败。 */
    enum Outcome { UNKNOWN, PENDING, EVIDENCE_ACCEPTED, UNAVAILABLE, REPLAYABLE_ABSENCE, CLOSE_RETRYABLE }
}
