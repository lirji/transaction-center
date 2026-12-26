package com.lrj.trade.payment;

import com.lrj.trade.payment.statemachine.PaymentAttemptPolicyRouter;
import com.lrj.trade.payment.statemachine.PaymentAttemptPolicy.*;

import com.lrj.trade.core.*;
import com.lrj.trade.order.OrderPaymentPort;
import com.lrj.trade.payment.mapper.*;
import com.lrj.trade.payment.model.*;
import java.time.Clock;
import java.time.temporal.ChronoUnit;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

/** 生成受风险门禁保护的内部执行计划，不执行网络；真实供应商及限流仍须认证接入。 */
@Service
public class PaymentDispatchService implements PaymentRecoveryPort {
    private final PaymentProductGate products;
    private final PaymentAttemptPolicyRouter policies;
    private final PaymentMapper mapper;
    private final ChannelMapper channels;
    private final OrderPaymentPort orders;
    private final Clock clock;
    private final PaymentRiskPort risks;
    private final TransactionTemplate tx;
    /** 网络调用方必须等待本地事务提交，不能在回调中持锁发请求。 */
    public PaymentDispatchService(PaymentMapper mapper,ChannelMapper channels,OrderPaymentPort orders,Clock clock,PlatformTransactionManager transactions,PaymentRiskPort risks,PaymentAttemptPolicyRouter policies,PaymentProductGate products) {
        this.products=products;
        this.policies=policies;
        this.mapper=mapper; this.channels=channels; this.orders=orders; this.clock=clock;
        this.risks=risks;
        this.tx=new TransactionTemplate(transactions); this.tx.setTimeout(10);
    }
    /** 首次有效ALLOW才许可CREATE；风险待定返回RISK，已派发未知按原号QUERY，关闭中只许可CLOSE。 */
    @Transactional(propagation=Propagation.NEVER)
    public PaymentDispatch prepare(long tenant,String requestNo) {
        Checks.positive(tenant); Checks.text(requestNo,64);
        // 拒绝外层事务后再建立自有短事务，返回CREATE时本地许可一定已经提交。
        return tx.execute(status->{
            var plan=prepareInTransaction(tenant,requestNo);
            assertCreateAllowedInTransaction(tenant,plan);
            return plan;
        });
    }
    /** 为恢复工作者加入已有事务；调用者在同事务末尾执行租约fencing后才可发网络。 */
    @Override
    @Transactional(propagation=Propagation.MANDATORY)
    public PaymentDispatch prepareInTransaction(long tenant,String requestNo) {
        return preparePlan(tenant,requestNo,false);
    }

    /** 同号补建也重新获取订单锁与关闭屏障；原号和冻结参数不得修改。 */
    @Override
    @Transactional(propagation=Propagation.MANDATORY)
    public PaymentDispatch prepareReplayInTransaction(long tenant,String requestNo) {
        return preparePlan(tenant,requestNo,true);
    }

    /** 仅重新验证已有CREATE许可，不输出第二份补建计划；失败使本事务的提交标记一起回滚。 */
    @Override @Transactional(propagation=Propagation.MANDATORY)
    public void assertCreateAllowedInTransaction(long tenant,PaymentDispatch plan) {
        if("CREATE".equals(plan.action()) && !"CREATE".equals(preparePlan(tenant,plan.requestNo(),true).action()))
            throw new TradeException("PAYMENT_PERMISSION_CHANGED","支付创建许可在提交前已失效");
    }

    private PaymentDispatch preparePlan(long tenant,String requestNo,boolean safeReplay) {
        Checks.positive(tenant); Checks.text(requestNo,64);
        var reference=mapper.findAttempt(tenant,requestNo).stream().findFirst()
            .orElseThrow(()->new TradeException("NOT_FOUND","支付尝试不存在"));
        var order=orders.lockPaymentOrder(tenant,Long.parseLong(reference.orderId()));
        var intent=mapper.lockByOrder(tenant,Long.parseLong(reference.orderId())).getFirst();
        var attempt=mapper.lockAttempt(tenant,requestNo).getFirst();
        var channel=channels.findById(tenant,Long.parseLong(attempt.channelId())).getFirst();
        var now=clock.instant().truncatedTo(ChronoUnit.MILLIS);
        var route=mapper.route(tenant,requestNo).stream().findFirst().orElse(null);
        String action;
        if(attempt.status().equals("CLOSED") && intent.activeAttemptNo()==null && intent.status().equals("READY")
            && (order.status().equals("CLOSING") || !now.isBefore(order.expiresAt()))) {
            // 使用已持久化的可靠终态，而不是要求渠道重复证明早已关闭的请求。
            if(mapper.finishWithoutActive(tenant,Long.parseLong(intent.intentId()),now)!=1)
                throw new TradeException("STATE_CONFLICT","支付意图已改变");
            orders.beginPaymentClose(tenant,Long.parseLong(order.orderId()));
            orders.completePaymentClose(tenant,Long.parseLong(order.orderId()));
            action="DONE";
        } else if(attempt.status().equals("CLOSED") || intent.status().equals("SUCCEEDED") || order.status().equals("CANCELLED")) action="DONE";
        else if(attempt.status().equals("SUCCEEDED")) action="REVIEW";
        else {
            boolean active=requestNo.equals(intent.activeAttemptNo()) && intent.succeededReceiptId()==null;
            boolean fenced=order.status().equals("CLOSING") || intent.closeFenceAt()!=null || !now.isBefore(order.expiresAt());
            Permit permit=Permit.WAIT;
            if(active && !fenced && (attempt.submittedAt()==null || safeReplay) && policies.supports(attempt.ruleVersion())) {
                var risk=risks.prepareInTransaction(tenant,requestNo);
                // 风险指针写入同样递增版本，必须使用最新条件，不能沿用进入门禁前的快照。
                attempt=mapper.lockAttempt(tenant,requestNo).getFirst();
                // 冻结及轮换与提交串行化，已有提交事实只能继续原号查询或关闭。
                var enabled=channels.lockActive(tenant,channel.merchantNo(),channel.channelCode(),channel.currency());
                var current=mapper.currentProfile(tenant,Long.parseLong(attempt.channelId()));
                boolean allowed=!enabled.isEmpty() && products.allows(channel.channelCode(),intent.currency(),intent.expectedAmount(),current)
                    && (route==null?current.isEmpty():
                    !current.isEmpty() && current.getFirst().bindingVersion()==route.bindingVersion());
                now=clock.instant().truncatedTo(ChronoUnit.MILLIS);
                fenced=!now.isBefore(order.expiresAt());
                if(!allowed || risk.reviewRef()!=null || risk.state().equals("DENY")) permit=Permit.DENY;
                else if(risk.state().equals("ALLOW") && risk.validUntil()!=null && now.isBefore(risk.validUntil()))
                    permit=Permit.ALLOW;
            }
            var snapshot=Snapshot.of(tenant,attempt,Source.DISPATCH,active,fenced,permit,false);
            // 关闭屏障只允许请求证明，渠道确认前不修改尝试终态。
            var plan=policies.decide(snapshot,fenced?Event.REQUEST_CLOSE:safeReplay?Event.REPLAY:Event.SUBMIT);
            if(plan.reason()==Reason.MISSING_RULE || !active) action="REVIEW";
            else if(plan.action()==Action.REQUEST_PROOF) {
                orders.beginPaymentClose(tenant,Long.parseLong(order.orderId()));
                if(intent.closeFenceAt()==null && mapper.fenceIntent(tenant,Long.parseLong(intent.intentId()),now)!=1)
                    throw new TradeException("STATE_CONFLICT","支付关闭屏障已改变");
                action="CLOSE";
            } else action=switch(plan.action()) {
                case SUBMIT_ONCE -> {
                    policies.written(tenant,attempt.attemptId(),plan,mapper.markSubmitted(tenant,requestNo,now,plan));
                    attempt=mapper.lockAttempt(tenant,requestNo).getFirst();
                    yield "CREATE";
                }
                case REPLAY_ORIGINAL -> "CREATE";
                case QUERY_ORIGINAL -> "QUERY";
                case NONE -> plan.reason()==Reason.RISK_PENDING?"RISK":"REVIEW";
                default -> throw new TradeException("STATE_CONFLICT","非法支付派发计划");
            };
        }
        return new PaymentDispatch(action,requestNo,channel.channelCode(),channel.channelMerchantNo(),channel.credentialRef(),
            intent.expectedAmount(),intent.currency(),channel.returnUrl(),attempt.version()).withRoute(route);
    }
}
