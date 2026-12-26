package com.lrj.trade.server.wechat;

import static com.lrj.trade.server.wechat.WechatGateway.Operation.*;
import static com.lrj.trade.server.wechat.WechatProtocol.*;
import com.lrj.trade.payment.PaymentChannelBindingPort;
import com.lrj.trade.refund.*;
import com.lrj.trade.refund.model.VerifiedRefundEvidence;
import java.time.*;
import java.util.Map;

/** 退款以原支付流水与固定商户退款号发起，成功只采信原路查证。 */
final class WechatRefundAdapter implements RefundChannelAdapter {
    private static final Reply UNKNOWN=new Reply(State.UNKNOWN,null);
    private static final Reply WAIT=new Reply(State.PENDING,null);
    private final WechatBindings bindings;
    private final WechatGateway gateway;

    WechatRefundAdapter(WechatBindings bindings,WechatGateway gateway) { this.bindings=bindings; this.gateway=gateway; }

    /** 退款始终沿原渠道。 */
    @Override public String channelCode() { return WechatBindings.CODE; }

    /** 原始总额从收款事实读取，部分退款不能用本次申请金额代替总额。 */
    @Override public Reply execute(RefundExecutionPort.Plan plan,PaymentChannelBindingPort.Binding binding,Duration timeout) {
        var route=binding.route();
        var entry=bindings.resolve(route);
        if(entry==null || plan.tenantId()!=route.tenantId() || binding.tenantId()!=route.tenantId()
            || binding.attemptId()!=route.attemptId() || !Long.toString(route.attemptId()).equals(plan.paymentAttemptId())
            || !Long.toString(route.channelId()).equals(binding.channelId()) || binding.configurationVersion()!=route.bindingVersion()
            || !route.credentialVersionRef().equals(binding.credentialRef()) || !CNY.equals(plan.currency()) || !CNY.equals(binding.currency())
            || !channelCode().equals(binding.channelCode()) || !channelCode().equals(plan.channelCode())
            || !entry.profile().channelMerchantNo().equals(plan.channelMerchantNo())
            || !plan.channelMerchantNo().equals(binding.channelMerchantNo())) return UNKNOWN;
        try {
            String request=plan.merchantRefundNo(),original=plan.providerTransactionNo();
            require(request.matches("[A-Za-z0-9_-]{1,64}") && original.matches("[0-9]{1,32}"));
            boolean create="CREATE".equals(plan.action());
            require(create || "QUERY".equals(plan.action()));
            if(create) require(plan.receiptAmount()!=null && plan.receiptAmount()<=Integer.MAX_VALUE
                && plan.amount()>0 && plan.amount()<=plan.receiptAmount());
            var response=gateway.call(entry,create?REFUND:REFUND_QUERY,request,create?Map.of("transaction_id",original,
                "out_refund_no",request,"amount",Map.of("refund",plan.amount(),"total",plan.receiptAmount(),"currency",CNY)):Map.of(),timeout);
            if(response==null) return UNKNOWN;
            var body=response.body();
            require(route.externalNo().equals(text(body,"out_trade_no")) && original.equals(text(body,"transaction_id"))
                && request.equals(text(body,"out_refund_no")) && !body.has("sub_mchid")
                && (!body.has("mchid") || binding.channelMerchantNo().equals(text(body,"mchid"))));
            if(create || !"SUCCESS".equals(text(body,"status"))) return WAIT;
            var money=body.path("amount");
            String refund=text(body,"refund_id");
            require(refund.matches("[0-9]{1,32}") && CNY.equals(text(money,"currency"))
                && (plan.receiptAmount()==null || amount(money,"total")==plan.receiptAmount()));
            return new Reply(State.EVIDENCE,new VerifiedRefundEvidence(channelCode(),plan.channelMerchantNo(),response.id(),request,
                original,refund,VerifiedRefundEvidence.Kind.SUCCEEDED,amount(money,"refund"),CNY,
                OffsetDateTime.parse(text(body,"success_time")).toInstant(),RSA,response.envelope()));
        } catch(IllegalArgumentException | DateTimeException invalid) { return UNKNOWN; }
    }
}
