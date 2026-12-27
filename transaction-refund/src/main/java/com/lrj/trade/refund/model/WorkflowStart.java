package com.lrj.trade.refund.model;

import com.lrj.trade.core.Checks;
import com.lrj.trade.core.TraceContext;
import java.util.UUID;
import tools.jackson.databind.json.JsonMapper;

/** 对齐 workflow-platform 的 EventEnvelopeV1 和 StartProcessCommandV1，重投使用首次原文。 */
public record WorkflowStart(String refundNo,String eventId,String payload,String payloadHash,int attempts,String traceParent) {
    public static final String TOPIC="workflow.command.start.v1";
    private static final JsonMapper JSON=JsonMapper.builder().build();
    /** 流程平台 V1 信封，事件号和租户随首次投递固定。 */
    private record Envelope(String eventId,int contractVersion,String eventType,String occurredAt,String source,
                            String tenantId,String correlationId,String causationId,Command payload) {}
    /** 流程定义、业务键与审批关联共同决定实例唯一性。 */
    private record Command(String processDefinitionKey,String businessKey,String idempotencyKey,String initiator,
                           Variables variables) {}
    /** 只共享人工审批所需的冻结事实，排除个人明文和渠道凭据。 */
    private record Variables(String approvalRef,long amount,String currency,long policyVersion,long policyLimit,
                             String applicantKey,String approvalDeadline,boolean compensation) {}

    /** 发起方是服务，申请人只传摘要，真实审批人由独立签名回执绑定。 */
    public static WorkflowStart freeze(long tenant,RefundRow row,boolean compensation) {
        String event=UUID.randomUUID().toString();
        var variables=new Variables(row.approvalRef(),row.amount(),row.currency(),row.policyVersion(),row.policyLimit(),
            row.applicantKey(),row.approvalDeadline().toString(),compensation);
        var command=new Command("tradeRefundReview",row.refundNo(),row.approvalRef(),"transaction-center",variables);
        String raw=JSON.writeValueAsString(new Envelope(event,1,TOPIC,row.createdAt().toString(),"transaction-center",
            Long.toString(tenant),row.refundNo(),null,command));
        return new WorkflowStart(row.refundNo(),event,raw,Checks.hash(tenant,row.refundNo(),event,raw),0,TraceContext.currentParent());
    }
    /** 签名之前拒绝损坏或串租户的持久化消息。 */
    public boolean intact(long tenant) { return payloadHash.equals(Checks.hash(tenant,refundNo,eventId,payload)); }
    /** 防止签名前的流程载荷进入日志。 */
    @Override public String toString() { return "WorkflowStart[REDACTED]"; }
}
