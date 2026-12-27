package com.lrj.trade.refund;

import com.lrj.trade.core.Checks;
import com.lrj.trade.core.TraceContext;
import com.lrj.trade.core.TraceRecorder;
import com.lrj.trade.core.EventPublisherPort.Receipt;
import com.lrj.trade.refund.mapper.RefundMapper;
import com.lrj.trade.refund.model.WorkflowStart;
import java.time.Clock;
import java.util.concurrent.ThreadLocalRandom;
import java.util.function.Function;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.annotation.*;
import org.springframework.transaction.support.TransactionTemplate;

/** 流程投递独立于资金恢复。即使消息长时间不可用，审批仍按原期限到期。 */
@Service
public class RefundWorkflowService {
    @org.springframework.beans.factory.annotation.Autowired(required=false)
    private TraceRecorder recorder;
    private final RefundMapper mapper;
    private final TransactionTemplate tx;
    private final Clock clock;

    /** 领取、确认各用一个短事务，发送期间不占用数据库连接。 */
    public RefundWorkflowService(RefundMapper mapper,PlatformTransactionManager transactions,Clock clock) {
        this.mapper=mapper;
        this.clock=clock;
        tx=new TransactionTemplate(transactions);
        tx.setTimeout(5);
        tx.setIsolationLevel(TransactionTemplate.ISOLATION_READ_COMMITTED);
    }

    /** 投递结果仅用于监控，不能替代审批决定。 */
    public enum Outcome { IDLE, SENT, RETRY, REVIEW, SKIPPED, STALE }

    /** 仅由绑定租户的专用工作者调用，每轮最多一次外部发送。 */
    @Transactional(propagation=Propagation.NEVER)
    public Outcome dispatch(long tenant,Function<WorkflowStart,Receipt> send) {
        Checks.positive(tenant);
        var start=tx.execute(s->{
            var due=mapper.nextWorkflow(tenant,clock.instant());
            if(due.isEmpty()) return null;
            var item=due.getFirst();
            if(mapper.leaseWorkflow(tenant,item,clock.instant())!=1)
                throw new IllegalStateException("流程命令领取冲突");
            return item;
        });
        if(start==null) return Outcome.IDLE;
        if(!start.intact(tenant) || start.attempts()>=10) return finish(tenant,start,Outcome.REVIEW,null);
        var row=mapper.findRefund(tenant,start.refundNo()).getFirst();
        if(!"PENDING_APPROVAL".equals(row.status()) || !clock.instant().isBefore(row.approvalDeadline()))
            return finish(tenant,start,Outcome.SKIPPED,null);

        Receipt ack;
        // 重投沿首次申请的因果链创建独立发送 span，历史空值不能继承轮询线程的上下文。
        try(var scope=TraceContext.open(start.traceParent(),0,recorder,TraceRecorder.Operation.REFUND_WORKFLOW)) {
            ack=send.apply(start);
            if(ack!=null && start.eventId().equals(ack.eventId()) && WorkflowStart.TOPIC.equals(ack.topic())) scope.completed();
        } catch(RuntimeException uncertain) {
            // 未知结果不换事件号，不记为退款失败，不将网络异常正文带入审计。
            return finish(tenant,start,start.attempts()>=9?Outcome.REVIEW:Outcome.RETRY,null);
        }
        if(ack==null || !start.eventId().equals(ack.eventId()) || !WorkflowStart.TOPIC.equals(ack.topic()))
            return finish(tenant,start,Outcome.REVIEW,null);
        return finish(tenant,start,Outcome.SENT,ack);
    }

    private Outcome finish(long tenant,WorkflowStart start,Outcome outcome,Receipt ack) {
        return tx.execute(s->{
            var now=clock.instant();
            long cap=Math.min(300000L,5000L << Math.min(6,start.attempts()));
            var next=outcome==Outcome.RETRY?now.plusMillis(ThreadLocalRandom.current().nextLong(cap/2,cap+1)):now;
            String status=outcome==Outcome.RETRY?"PENDING":outcome.name();
            int rows=mapper.finishWorkflow(tenant,start,now,status,next,ack==null?null:ack.partition(),ack==null?null:ack.offset());
            return rows==1?outcome:Outcome.STALE;
        });
    }
}
