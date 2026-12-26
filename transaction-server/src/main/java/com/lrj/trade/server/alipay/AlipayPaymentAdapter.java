package com.lrj.trade.server.alipay;

import static com.lrj.trade.server.alipay.AlipayProtocol.*;
import com.lrj.trade.payment.PaymentChannelAdapter;
import com.lrj.trade.payment.model.PaymentDispatch;
import com.lrj.trade.payment.model.PaymentRoute;
import com.lrj.trade.payment.model.VerifiedPaymentCallback;
import java.net.URI;
import java.time.*;
import java.time.temporal.ChronoUnit;
import java.util.Map;
import java.util.Set;

/** 支付宝沙箱当面付。只认原号，不调用可能触发退款的撤销接口。 */
final class AlipayPaymentAdapter implements PaymentChannelAdapter {
    private static final Reply UNKNOWN=new Reply(State.UNKNOWN,null);
    private static final Reply WAIT=new Reply(State.PENDING,null);
    private final AlipayBindings bindings;
    private final AlipayGateway gateway;
    private final Clock clock;

    AlipayPaymentAdapter(AlipayBindings bindings,AlipayGateway gateway,Clock clock) {
        this.bindings=bindings;
        this.gateway=gateway;
        this.clock=clock;
    }

    /** 同一渠道代码只注册一个版本目录。 */
    @Override public String channelCode() { return AlipayBindings.CODE; }

    /** 过期订单也需保留原路查证资格。 */
    @Override public boolean supportsRoute(PaymentRoute route) { return bindings.resolve(route)!=null; }

    /** 只有预创建返回展示动作，查询与关闭只提交已认证证据。 */
    @Override public Reply execute(PaymentDispatch plan,Duration timeout) {
        var route=plan.route();
        var entry=bindings.resolve(route);
        if(entry==null || !channelCode().equals(plan.channelCode()) || !CNY.equals(plan.currency())
            || !entry.profile().channelMerchantNo().equals(plan.channelMerchantNo())
            || !route.credentialVersionRef().equals(plan.credentialRef())) return UNKNOWN;
        try {
            if("CREATE".equals(plan.action())) return create(entry,plan,timeout);
            boolean close="CLOSE".equals(plan.action());
            if(close && plan.epoch()<=0) return UNKNOWN;
            if(!close && !"QUERY".equals(plan.action())) return UNKNOWN;
            var response=gateway.post(entry,close?AlipayGateway.Operation.CLOSE:AlipayGateway.Operation.QUERY,
                Map.of("out_trade_no",route.externalNo()),timeout);
            if(response==null) return UNKNOWN;
            var json=response.body();
            require(route.externalNo().equals(text(json,"out_trade_no")));
            if(close) {
                // 仅未支付交易的专用 close 成功回执构成关闭依据，查询 TRADE_CLOSED 可能是全额退款。
                transaction(text(json,"trade_no"));
                require(!json.has("trade_status") && !json.has("send_pay_date"));
                return evidence(plan,response,"CLOSED",null,null,null);
            }
            String status=text(json,"trade_status");
            if("WAIT_BUYER_PAY".equals(status) || "TRADE_CLOSED".equals(status)) return WAIT;
            require(Set.of("TRADE_SUCCESS","TRADE_FINISHED").contains(status));
            // 总金额与本地不符仍交给原资金分类，不能用买家实付或商户净收替代。
            return evidence(plan,response,"RECEIVED",transaction(text(json,"trade_no")),
                minor(text(json,"total_amount")),instant(text(json,"send_pay_date")));
        } catch(IllegalArgumentException | DateTimeException invalid) { return UNKNOWN; }
    }

    private Reply create(AlipayBindings.Entry entry,PaymentDispatch plan,Duration timeout) {
        var route=plan.route();
        var now=clock.instant();
        var end=route.expiresAt().truncatedTo(ChronoUnit.SECONDS);
        if(!entry.createEnabled() || plan.epoch()<=0 || !end.isAfter(now)) return UNKNOWN;
        var response=gateway.post(entry,AlipayGateway.Operation.PRECREATE,Map.of(
            "out_trade_no",route.externalNo(),"seller_id",plan.channelMerchantNo(),"total_amount",yuan(plan.amount()),
            "product_code","FACE_TO_FACE_PAYMENT","subject","订单支付","notify_url",entry.notifyUrl(),
            "time_expire",TIME.format(end.atZone(ZONE))),timeout);
        if(response==null) return UNKNOWN;
        require(route.externalNo().equals(text(response.body(),"out_trade_no")));
        String value=text(response.body(),"qr_code");
        var url=URI.create(value);
        require("https".equals(url.getScheme()) && url.getHost()!=null && url.getUserInfo()==null
            && url.getPort()==-1 && url.getFragment()==null && !url.getPath().isBlank()
            && Set.of("qr.alipay.com","qr.alipaydev.com").contains(url.getHost()));
        var limit=now.plus(Duration.ofHours(2));
        return new Reply(State.PENDING,null,new Qr(value,end.isBefore(limit)?end:limit));
    }

    private Reply evidence(PaymentDispatch plan,AlipayGateway.Signed signed,String kind,String transaction,Long amount,Instant paid) {
        return new Reply(State.EVIDENCE,new VerifiedPaymentCallback(channelCode(),plan.channelMerchantNo(),
            signed.eventId(),plan.requestNo(),kind,transaction,amount,amount==null?null:CNY,paid,V3,signed.envelope()));
    }
}
