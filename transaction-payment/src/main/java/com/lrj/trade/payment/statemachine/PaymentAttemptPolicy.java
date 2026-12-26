package com.lrj.trade.payment.statemachine;

import com.lrj.trade.payment.model.PaymentAttempt;

/** 支付尝试的纯决策合同。枚举名称即稳定内部代码，不持有渠道凭据或业务对象。 */
public interface PaymentAttemptPolicy {
    /** 既有数据库状态。 */
    enum State { PREPARED, UNKNOWN, SUCCEEDED, CLOSED }
    /** 只有认证查无且允许原号重放时才能申请补建。 */
    enum Event { SUBMIT, REPLAY, REQUEST_CLOSE, LOCAL_CLOSE, VERIFIED_CLOSE, RECEIVED, DUPLICATE_RECEIVED, CONFLICT, PENDING, TIMEOUT }
    /** 已绑定的证据入口和本地触发点。 */
    enum Source { DISPATCH, RESOLUTION, OBSERVATION, CHANNEL }
    /** 已校验时限的风险许可。 */
    enum Permit { WAIT, DENY, ALLOW }
    /** 复核和等待均不意味着可以释放库存。 */
    enum Type { ACCEPT, DUPLICATE, WAIT, REVIEW, REJECT }
    /** 计划只授权对应的本地写入或后续操作，资金分类仍由观察服务负责。 */
    enum Action { SUBMIT_ONCE, REPLAY_ORIGINAL, QUERY_ORIGINAL, REQUEST_PROOF, CLOSE, RECORD_AND_SUCCEED, RECORD_ONLY, NONE }
    /** 原因独立于目标状态，便于识别合法保持和非法回退。 */
    enum Reason { PERMITTED, ALREADY_SUBMITTED, SAFE_REPLAY, RISK_PENDING, DENIED, BLOCKED,
        UNSUBMITTED, CLOSE_FENCE, NEED_PROOF, VERIFIED, ALREADY_CLOSED, TRUSTED_FUNDS, TERMINAL_FUNDS,
        SAME_RECEIPT, FACT_CONFLICT, UNRESOLVED, ILLEGAL, UNTRUSTED, MISSING_RULE }

    /** 每次调用独占。屏障包含订单到期，资金事实的可信性由内部调用方保证。 */
    record Snapshot(long tenant,String orderId,String intentId,String attemptId,State state,long version,
                    String rule,Source source,boolean submitted,boolean active,boolean fenced,Permit permit,boolean trusted) {
        /** 从当前读构造脱敏快照，不带外部单号或证据内容。 */
        public static Snapshot of(long tenant,PaymentAttempt a,Source source,boolean active,boolean fenced,Permit permit,boolean trusted) {
            return new Snapshot(tenant,a.orderId(),a.intentId(),a.attemptId(),State.valueOf(a.status()),a.version(),
                a.ruleVersion(),source,a.submittedAt()!=null,active,fenced,permit,trusted);
        }
        Decision plan(State target,Type type,Reason reason,Action action) {
            return new Decision(state,target,type,reason,action,version,rule,source);
        }
        Decision hold(Type type,Reason reason) { return plan(state,type,reason,Action.NONE); }
    }

    /** 条件更新必须使用本次期望版本，不能以状态是否变化推断成功。 */
    record Decision(State from,State target,Type type,Reason reason,Action action,long expectedVersion,String rule,Source source) {}

    /** 一个事件只生成一份不可变计划。 */
    Decision decide(Snapshot snapshot,Event event);
}
