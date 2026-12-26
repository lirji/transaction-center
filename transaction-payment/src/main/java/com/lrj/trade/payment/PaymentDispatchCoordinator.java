package com.lrj.trade.payment;

import com.lrj.trade.core.TradeException;
import com.lrj.trade.payment.mapper.DispatchGuardMapper;
import com.lrj.trade.payment.model.PaymentDispatch;
import java.util.Set;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.*;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

/** 支付恢复和订单解析共用的操作许可，禁止用两个任务租约同时执行写操作。 */
@Service
public class PaymentDispatchCoordinator implements PaymentChannelPort.Coordinator {
    private final DispatchGuardMapper guards;

    private final PaymentRecoveryPort payments;
    private final TransactionTemplate tx;

    /** 只读写支付尝试的调度字段。 */
    public PaymentDispatchCoordinator(DispatchGuardMapper guards,PaymentRecoveryPort payments,PlatformTransactionManager transactions) {
        this.guards=guards;
        this.payments=payments;
        tx=new TransactionTemplate(transactions);
        tx.setTimeout(5);
    }

    /** 先取得尝试锁，再检查任务租约。竞争失败必须回滚本批业务许可。 */
    @Override @Transactional(propagation=Propagation.MANDATORY)
    public PaymentDispatch reserve(long tenant,PaymentDispatch plan,long precedingQuery) {
        if(!Set.of("CREATE","CLOSE","QUERY").contains(plan.action())) return plan;
        var guard=guards.lock(tenant,plan.requestNo());
        // 已建立的关单屏障要提交，即使另一任务仍在出站，也不能因竞争撤掉屏障。
        if(guard.busy() && "CLOSE".equals(plan.action())) return plan.withFence("BUSY",0);
        if(guard.busy() || (precedingQuery!=0 && (guard.epoch()!=precedingQuery || guard.closeUncertain()))) throw busy();
        // 有过未收尾的操作时，不推测远端失败。未知关单只允许查证，永不降级成补建。
        String action=guard.abandoned() || guard.closeUncertain()?"QUERY":plan.action();
        if("CREATE".equals(plan.action()) && !action.equals(plan.action())) throw busy();
        var granted=plan.withFence(action,guard.epoch()+1);
        if(guards.reserve(tenant,granted)!=1) throw busy();
        return granted;
    }

    /** 不在网络期间持锁。异常退出保留未知标志，旧代次的资金证据仍由渠道服务写入收件箱。 */
    @Override @Transactional(propagation=Propagation.NEVER)
    public PaymentChannelPort.Outcome invoke(long tenant,PaymentDispatch plan,PaymentChannelPort channels) {
        // NEVER 仍可能存在 Spring 同步上下文，短事务确保网络前归还连接。
        tx.executeWithoutResult(status->{
            // 许可提交后进程也可能暂停。按订单、意图、尝试锁序复核，避免携带过期授权出站。
            if("CREATE".equals(plan.action())) payments.assertCreateAllowedInTransaction(tenant,plan);
            if(guards.start(tenant,plan)!=1) throw busy();
        });
        var result=channels.invoke(tenant,plan);
        boolean safe="QUERY".equals(plan.action()) && result==PaymentChannelPort.Outcome.CLOSE_RETRYABLE;
        if(!Integer.valueOf(1).equals(tx.execute(status->guards.finish(tenant,plan,safe)))) throw busy();
        return result;
    }

    private static TradeException busy() {
        return new TradeException("PAYMENT_PERMISSION_CHANGED","支付出站许可已改变，须按原号复查");
    }
}
