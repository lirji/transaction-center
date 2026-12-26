package com.lrj.trade.server.wechat;

import static com.lrj.trade.server.wechat.WechatProtocol.*;
import static com.lrj.trade.server.wechat.WechatGateway.Operation.*;
import com.lrj.trade.payment.PaymentChannelAdapter;
import com.lrj.trade.payment.model.*;
import java.time.*;
import java.time.temporal.ChronoUnit;
import java.util.*;

/** 微信 Native 模拟支付只使用首次受理时的外部原号。 */
final class WechatPaymentAdapter implements PaymentChannelAdapter {
    private static final Reply UNKNOWN=new Reply(State.UNKNOWN,null);
    private static final Reply WAIT=new Reply(State.PENDING,null);
    private final WechatBindings bindings;
    private final WechatGateway gateway;
    private final Clock clock;

    WechatPaymentAdapter(WechatBindings bindings,WechatGateway gateway,Clock clock) {
        this.bindings=bindings;
        this.gateway=gateway;
        this.clock=clock;
    }

    /** 注册到既有支付策略表。 */
    @Override public String channelCode() { return WechatBindings.CODE; }

    /** 关闭新增不影响原版本查证。 */
    @Override public boolean supportsRoute(PaymentRoute route) { return bindings.resolve(route)!=null; }

    /** 关闭返回空体，后续查单核对原号与 CLOSED 再交由业务释放库存。 */
    @Override public Reply execute(PaymentDispatch plan,Duration timeout) {
        var route=plan.route();
        var entry=bindings.resolve(route);
        if(entry==null || !channelCode().equals(plan.channelCode()) || !CNY.equals(plan.currency())
            || !entry.profile().channelMerchantNo().equals(plan.channelMerchantNo())
            || !route.credentialVersionRef().equals(plan.credentialRef())) return UNKNOWN;
        try {
            String number=route.externalNo();
            if("CREATE".equals(plan.action())) return create(entry,plan,timeout);
            if("CLOSE".equals(plan.action())) {
                require(plan.epoch()>0);
                return gateway.call(entry,CLOSE,number,Map.of("mchid",plan.channelMerchantNo()),timeout)==null?UNKNOWN:WAIT;
            }
            require("QUERY".equals(plan.action()));
            var signed=gateway.call(entry,QUERY,number,Map.of(),timeout);
            if(signed==null) return UNKNOWN;
            var body=signed.body();
            owner(entry,body);
            require(number.equals(text(body,"out_trade_no")));
            String status=text(body,"trade_state");
            if(Set.of("NOTPAY","USERPAYING","REFUND").contains(status)) return WAIT;
            if("CLOSED".equals(status)) {
                require(!body.has("success_time") && !body.has("transaction_id"));
                return new Reply(State.EVIDENCE,new VerifiedPaymentCallback(channelCode(),plan.channelMerchantNo(),signed.id(),
                    plan.requestNo(),"CLOSED",null,null,null,null,RSA,signed.envelope()));
            }
            var fact=receipt(entry,body,signed.id());
            return new Reply(State.EVIDENCE,new VerifiedPaymentCallback(channelCode(),fact.merchant(),fact.eventId(),plan.requestNo(),
                fact.kind(),fact.transactionNo(),fact.amount(),fact.currency(),fact.paidAt(),RSA,signed.envelope()));
        } catch(IllegalArgumentException | DateTimeException invalid) { return UNKNOWN; }
    }

    private Reply create(WechatBindings.Entry entry,PaymentDispatch plan,Duration timeout) {
        var route=plan.route();
        var now=clock.instant();
        var end=route.expiresAt().truncatedTo(ChronoUnit.SECONDS);
        require(end.isAfter(now) && plan.epoch()>0 && entry.createEnabled() && plan.amount()>0 && plan.amount()<=Integer.MAX_VALUE);
        var signed=gateway.call(entry,CREATE,route.externalNo(),Map.of("appid",entry.appId(),"mchid",plan.channelMerchantNo(),
            "description","订单支付","out_trade_no",route.externalNo(),"time_expire",end.toString(),
            "notify_url","https://wechat.invalid/callbacks/v1/"+channelCode()+"/"+route.bindingRef()+"/payment",
            "amount",Map.of("total",plan.amount(),"currency",CNY)),timeout);
        if(signed==null) return UNKNOWN;
        String code=text(signed.body(),"code_url");
        require(code.matches("weixin://wxpay/bizpayurl[?]pr=[a-zA-Z0-9_-]{1,128}"));
        Instant limit=now.plus(Duration.ofHours(2));
        return new Reply(State.PENDING,null,new Qr(code,end.isBefore(limit)?end:limit));
    }
}
