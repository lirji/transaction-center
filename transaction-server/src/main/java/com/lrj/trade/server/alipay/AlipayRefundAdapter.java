package com.lrj.trade.server.alipay;

import static com.lrj.trade.server.alipay.AlipayProtocol.*;
import com.lrj.trade.payment.PaymentChannelBindingPort;
import com.lrj.trade.refund.RefundChannelAdapter;
import com.lrj.trade.refund.RefundExecutionPort;
import com.lrj.trade.refund.model.VerifiedRefundEvidence;
import java.time.DateTimeException;
import java.time.Duration;
import java.util.List;
import java.util.Map;

/** 直连退款按原扣款流水与商户退款号查询，不把受理或查无单解释为退款终局。 */
final class AlipayRefundAdapter implements RefundChannelAdapter {
    private static final Reply UNKNOWN=new Reply(State.UNKNOWN,null);
    private static final Reply WAIT=new Reply(State.PENDING,null);
    private final AlipayBindings bindings;
    private final AlipayGateway gateway;

    AlipayRefundAdapter(AlipayBindings bindings,AlipayGateway gateway) {
        this.bindings=bindings;
        this.gateway=gateway;
    }

    /** 仅允许支付宝原路退款。 */
    @Override public String channelCode() { return AlipayBindings.CODE; }

    /** 创建结果即使报告资金变化也要按原号查询，取得可区分多次部分退款的独立证据。 */
    @Override public Reply execute(RefundExecutionPort.Plan plan,PaymentChannelBindingPort.Binding binding,Duration timeout) {
        var route=binding.route();
        var entry=bindings.resolve(route);
        if(entry==null || plan.tenantId()!=route.tenantId() || binding.tenantId()!=route.tenantId()
            || binding.attemptId()!=route.attemptId() || !Long.toString(route.attemptId()).equals(plan.paymentAttemptId())
            || !Long.toString(route.channelId()).equals(binding.channelId()) || binding.configurationVersion()!=route.bindingVersion()
            || !binding.credentialRef().equals(route.credentialVersionRef()) || !CNY.equals(plan.currency()) || !CNY.equals(binding.currency())
            || !channelCode().equals(binding.channelCode()) || !channelCode().equals(plan.channelCode())
            || !entry.profile().channelMerchantNo().equals(plan.channelMerchantNo())
            || !plan.channelMerchantNo().equals(binding.channelMerchantNo())) return UNKNOWN;
        try {
            String request=plan.merchantRefundNo();
            require(request.matches("[A-Za-z0-9_-]{1,64}"));
            String original=transaction(plan.providerTransactionNo());
            boolean create="CREATE".equals(plan.action());
            require(create || "QUERY".equals(plan.action()));
            var response=gateway.post(entry,create?AlipayGateway.Operation.REFUND:AlipayGateway.Operation.REFUND_QUERY,
                create?Map.of("trade_no",original,"out_request_no",request,"refund_amount",yuan(plan.amount()))
                :Map.of("trade_no",original,"out_request_no",request,"query_options",List.of("gmt_refund_pay")),timeout);
            if(response==null) return UNKNOWN;
            var json=response.body();
            require(route.externalNo().equals(text(json,"out_trade_no")) && original.equals(text(json,"trade_no")));
            if(create) return WAIT;
            require(request.equals(text(json,"out_request_no")));
            if(!"REFUND_SUCCESS".equals(json.path("refund_status").asString(""))) return WAIT;
            // 直连通常不返回机构清算号。采用渠道确认的原交易号和原退款号组成稳定去重键。
            var evidence=new VerifiedRefundEvidence(channelCode(),plan.channelMerchantNo(),response.eventId(),request,
                original,original+":"+request,VerifiedRefundEvidence.Kind.SUCCEEDED,minor(text(json,"refund_amount")),
                CNY,instant(text(json,"gmt_refund_pay")),V3,response.envelope());
            return new Reply(State.EVIDENCE,evidence);
        } catch(IllegalArgumentException | DateTimeException invalid) { return UNKNOWN; }
    }
}
