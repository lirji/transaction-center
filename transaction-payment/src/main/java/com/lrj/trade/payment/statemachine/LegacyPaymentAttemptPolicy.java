package com.lrj.trade.payment.statemachine;

import static com.lrj.trade.payment.statemachine.PaymentAttemptPolicy.State.*;
import static com.lrj.trade.payment.statemachine.PaymentAttemptPolicy.Type.*;
import static com.lrj.trade.payment.statemachine.PaymentAttemptPolicy.Reason.*;

/** 从原派发、关闭和收款 SQL 提取的判断，独立于 COLA 迁移表。 */
final class LegacyPaymentAttemptPolicy implements PaymentAttemptPolicy {
    /** 已收或已关只保留新资金，重复流水不重复记账。 */
    @Override public Decision decide(Snapshot s,Event event) {
        var state=s.state();
        boolean open=state==PREPARED || state==UNKNOWN;
        switch(event) {
            case RECEIVED, VERIFIED_CLOSE, DUPLICATE_RECEIVED, CONFLICT:
                if(!s.trusted()) return s.hold(REJECT,UNTRUSTED);
                if(event==Event.CONFLICT) return s.hold(REVIEW,FACT_CONFLICT);
                if(event==Event.DUPLICATE_RECEIVED) return s.hold(DUPLICATE,SAME_RECEIPT);
                if(event==Event.RECEIVED) return open
                    ?s.plan(SUCCEEDED,ACCEPT,TRUSTED_FUNDS,Action.RECORD_AND_SUCCEED)
                    :s.plan(state,ACCEPT,TERMINAL_FUNDS,Action.RECORD_ONLY);
                if(state==CLOSED) return s.hold(DUPLICATE,ALREADY_CLOSED);
                if(open) return s.plan(CLOSED,ACCEPT,VERIFIED,Action.CLOSE);
                break;
            case REQUEST_CLOSE:
                if(open && s.active() && s.fenced()) return s.plan(state,ACCEPT,CLOSE_FENCE,Action.REQUEST_PROOF);
                break;
            case LOCAL_CLOSE:
                if(open && s.active() && s.fenced()) {
                    if(state==PREPARED && !s.submitted()) return s.plan(CLOSED,ACCEPT,UNSUBMITTED,Action.CLOSE);
                    return s.hold(WAIT,NEED_PROOF);
                }
                break;
            case SUBMIT, REPLAY:
                if(state==UNKNOWN && s.submitted() && event==Event.SUBMIT)
                    return s.plan(state,DUPLICATE,ALREADY_SUBMITTED,Action.QUERY_ORIGINAL);
                if(event==Event.SUBMIT ? state!=PREPARED || s.submitted() : state!=UNKNOWN || !s.submitted()) break;
                if(!s.active() || s.fenced()) return s.hold(REJECT,BLOCKED);
                if(s.permit()==Permit.DENY) return s.hold(REVIEW,DENIED);
                if(s.permit()!=Permit.ALLOW) return s.hold(WAIT,RISK_PENDING);
                return event==Event.SUBMIT ?s.plan(UNKNOWN,ACCEPT,PERMITTED,Action.SUBMIT_ONCE)
                    :s.plan(UNKNOWN,ACCEPT,SAFE_REPLAY,Action.REPLAY_ORIGINAL);
            case PENDING, TIMEOUT:
                if(open) return s.hold(WAIT,UNRESOLVED);
        }
        return s.hold(REJECT,ILLEGAL);
    }
}
