package com.lrj.trade.payment.statemachine;

import com.alibaba.cola.statemachine.StateMachine;
import com.alibaba.cola.statemachine.builder.StateMachineBuilderFactory;
import java.util.*;
import static com.lrj.trade.payment.statemachine.PaymentAttemptPolicy.State.*;
import static com.lrj.trade.payment.statemachine.PaymentAttemptPolicy.Type.*;
import static com.lrj.trade.payment.statemachine.PaymentAttemptPolicy.Reason.*;
import static com.lrj.trade.payment.statemachine.PaymentAttemptPolicy.Event.*;

/** 每个发布版本只构建一次，避免多个 Spring 上下文重复注册同名机器。 */
final class ColaPaymentAttemptPolicy implements PaymentAttemptPolicy {
    static final String VERSION="COLA_V1";
    static final String ID="trade.payment.attempt."+VERSION;

    /** 每个状态事件对最多一个条件，失败时必须有明确的保持或拒绝原因。 */
    enum Guard {
        ALWAYS, TRUSTED, FIRST, REPLAYABLE, SUBMITTED, LOCAL, FENCED;

        Reason failure(Snapshot s) {
            return switch(this) {
                case ALWAYS -> null;
                case TRUSTED -> s.trusted()?null:UNTRUSTED;
                case SUBMITTED -> s.submitted()?null:ILLEGAL;
                case LOCAL, FENCED -> !s.active() || !s.fenced()?ILLEGAL:
                    this==LOCAL && s.submitted()?NEED_PROOF:null;
                case FIRST, REPLAYABLE -> {
                    if(s.submitted()!=(this==REPLAYABLE)) yield ILLEGAL;
                    if(!s.active() || s.fenced()) yield BLOCKED;
                    yield switch(s.permit()) {
                        case ALLOW -> null;
                        case DENY -> DENIED;
                        case WAIT -> RISK_PENDING;
                    };
                }
            };
        }
    }

    /** 单一规则表同时用于注册和文档生成。 */
    record Edge(State from,Event event,Guard guard,State to,Type type,Reason reason,Action action) {}
    static final List<Edge> EDGES=edges();
    private static final StateMachine<State,Event,Call> MACHINE=build();

    private static List<Edge> edges() {
        var rows=new ArrayList<Edge>();
        rows.add(new Edge(PREPARED,SUBMIT,Guard.FIRST,UNKNOWN,ACCEPT,PERMITTED,Action.SUBMIT_ONCE));
        rows.add(new Edge(UNKNOWN,SUBMIT,Guard.SUBMITTED,UNKNOWN,DUPLICATE,ALREADY_SUBMITTED,Action.QUERY_ORIGINAL));
        rows.add(new Edge(UNKNOWN,REPLAY,Guard.REPLAYABLE,UNKNOWN,ACCEPT,SAFE_REPLAY,Action.REPLAY_ORIGINAL));
        rows.add(new Edge(PREPARED,LOCAL_CLOSE,Guard.LOCAL,CLOSED,ACCEPT,UNSUBMITTED,Action.CLOSE));
        rows.add(new Edge(UNKNOWN,LOCAL_CLOSE,Guard.FENCED,UNKNOWN,WAIT,NEED_PROOF,Action.NONE));
        rows.add(new Edge(CLOSED,VERIFIED_CLOSE,Guard.TRUSTED,CLOSED,DUPLICATE,ALREADY_CLOSED,Action.NONE));
        rows.add(new Edge(SUCCEEDED,VERIFIED_CLOSE,Guard.TRUSTED,SUCCEEDED,REJECT,ILLEGAL,Action.NONE));
        for(State state:State.values()) {
            rows.add(new Edge(state,DUPLICATE_RECEIVED,Guard.TRUSTED,state,DUPLICATE,SAME_RECEIPT,Action.NONE));
            rows.add(new Edge(state,CONFLICT,Guard.TRUSTED,state,REVIEW,FACT_CONFLICT,Action.NONE));
            if(state==CLOSED || state==SUCCEEDED) {
                rows.add(new Edge(state,RECEIVED,Guard.TRUSTED,state,ACCEPT,TERMINAL_FUNDS,Action.RECORD_ONLY));
            } else {
                rows.add(new Edge(state,REQUEST_CLOSE,Guard.FENCED,state,ACCEPT,CLOSE_FENCE,Action.REQUEST_PROOF));
                rows.add(new Edge(state,RECEIVED,Guard.TRUSTED,SUCCEEDED,ACCEPT,TRUSTED_FUNDS,Action.RECORD_AND_SUCCEED));
                rows.add(new Edge(state,VERIFIED_CLOSE,Guard.TRUSTED,CLOSED,ACCEPT,VERIFIED,Action.CLOSE));
                for(Event event:List.of(PENDING,TIMEOUT))
                    rows.add(new Edge(state,event,Guard.ALWAYS,state,WAIT,UNRESOLVED,Action.NONE));
            }
        }
        return List.copyOf(rows);
    }

    /** COLA 的 Action 仅能填充本次调用的计划。 */
    private static final class Call {
        final Snapshot snapshot;
        Decision result;
        Call(Snapshot snapshot) { this.snapshot=snapshot; }
    }

    private static StateMachine<State,Event,Call> build() {
        var builder=StateMachineBuilderFactory.<State,Event,Call>create();
        var seen=new HashSet<String>();
        for(var edge:EDGES) {
            if(!seen.add(edge.from()+":"+edge.event())
                || ((edge.from()==CLOSED || edge.from()==SUCCEEDED) && edge.to()!=edge.from()))
                throw new IllegalStateException("冲突或非法终态迁移 "+edge);
            builder.externalTransition().from(edge.from()).to(edge.to()).on(edge.event())
                .when(call->edge.guard().failure(call.snapshot)==null)
                .perform((from,to,event,call)->call.result=call.snapshot.plan(to,edge.type(),edge.reason(),edge.action()));
        }
        builder.setFailCallback((state,event,call)->{
            Reason reason=EDGES.stream().filter(e->e.from()==state && e.event()==event)
                .map(e->Objects.requireNonNull(e.guard().failure(call.snapshot))).findFirst().orElse(ILLEGAL);
            Type type=switch(reason) {
                case DENIED -> REVIEW;
                case RISK_PENDING, NEED_PROOF -> WAIT;
                default -> REJECT;
            };
            call.result=call.snapshot.hold(type,reason);
        });
        return builder.build(ID);
    }

    /** 返回状态相同也必须有显式决策，禁止从 fireEvent 返回值推断副作用。 */
    @Override public Decision decide(Snapshot snapshot,Event event) {
        var call=new Call(snapshot);
        var target=MACHINE.fireEvent(snapshot.state(),event,call);
        if(call.result==null || call.result.target()!=target) throw new IllegalStateException("支付迁移缺少有效计划");
        return call.result;
    }
}
