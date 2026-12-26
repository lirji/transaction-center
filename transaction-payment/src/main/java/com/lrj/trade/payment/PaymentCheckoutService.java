package com.lrj.trade.payment;

import com.lrj.trade.core.*;
import com.lrj.trade.order.OrderPaymentPort;
import com.lrj.trade.payment.mapper.*;
import com.lrj.trade.payment.model.*;
import com.lrj.trade.payment.statemachine.PaymentAttemptPolicyRouter;
import java.nio.charset.StandardCharsets;
import java.time.*;
import java.time.temporal.ChronoUnit;
import java.util.Arrays;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** 原单收银投影，不产生尝试、刷新许可或触发渠道调用。 */
@Service
public class PaymentCheckoutService {
    private static final int POLL_SECONDS=3;
    private final PaymentProductGate products;
    private final PaymentService payments;
    private final OrderPaymentPort orders;
    private final PaymentMapper mapper;
    private final DispatchGuardMapper guards;
    private final ChannelMapper channels;
    private final PaymentRiskMapper risks;
    private final PaymentAttemptPolicyRouter policies;
    private final CallbackPayloadProtector protector;
    private final Clock clock;

    /** 复用原订单锁、会员授权与托管密钥环。 */
    public PaymentCheckoutService(PaymentService payments,OrderPaymentPort orders,PaymentMapper mapper,DispatchGuardMapper guards,
            ChannelMapper channels,PaymentRiskMapper risks,PaymentAttemptPolicyRouter policies,
            CallbackPayloadProtector protector,Clock clock,PaymentProductGate products) {
        this.products=products;
        this.payments=payments; this.orders=orders; this.mapper=mapper; this.guards=guards; this.channels=channels;
        this.risks=risks; this.policies=policies; this.protector=protector; this.clock=clock;
    }

    /** 事务外响应可能迟到，按原锁序复核版本后只接受首个有效码。 */
    @Transactional(timeout=5)
    public void save(PaymentDispatch plan,PaymentChannelAdapter.Qr qr) {
        var route=plan.route();
        long tenant=route.tenantId();
        var order=orders.lockPaymentOrder(tenant,route.orderId());
        var intent=mapper.lockByOrder(tenant,route.orderId()).getFirst();
        if(!plan.requestNo().equals(intent.activeAttemptNo()) || intent.closeFenceAt()!=null
            || !"PENDING_PAYMENT".equals(order.status()) || !"PENDING".equals(intent.status())) return;
        var attempt=mapper.lockAttempt(tenant,plan.requestNo()).getFirst();
        if((plan.epoch()>0 && !guards.valid(tenant,plan)) || attempt.version()!=plan.attemptVersion() || !"UNKNOWN".equals(attempt.status()) || attempt.submittedAt()==null
            || !route.equals(mapper.route(tenant,plan.requestNo()).stream().findFirst().orElse(null))
            || !mapper.checkoutAction(tenant,route.attemptId()).isEmpty()) return;
        Instant now=clock.instant().truncatedTo(ChronoUnit.MILLIS);
        Instant end=earlier(qr.expiresAt(),earlier(order.expiresAt(),route.expiresAt())).truncatedTo(ChronoUnit.MILLIS);
        if(!now.isBefore(end)) return;
        byte[] bytes=qr.value().getBytes(StandardCharsets.UTF_8);
        try {
            var encrypted=protector.encrypt(binding(route,attempt,end),bytes);
            if(mapper.saveAction(tenant,route.attemptId(),attempt.version(),encrypted,end,now)!=1)
                throw new TradeException("STATE_CONFLICT","展示动作保存失败");
        } finally { Arrays.fill(bytes,(byte)0); }
    }

    /** 权限校验在先，再按订单、意图、尝试顺序读取最新事实。终态和不可展示路径均不解密。 */
    @Transactional(timeout=5)
    public CheckoutView read(Actor actor,String number) {
        var payment=payments.read(actor,number);
        // 兼容业务编号深链，所有响应回显同一个已授权请求标识。
        var own=new Buyer(number,payment.expectedAmount(),payment.currency());
        long tenant=actor.tenantId(),orderId=Long.parseLong(payment.orderId());
        var order=orders.lockPaymentOrder(tenant,orderId);
        var intent=mapper.lockByOrder(tenant,orderId).getFirst();
        if(intent.succeededReceiptId()!=null) return stop(own,"SUCCEEDED");
        if("CLOSED".equals(intent.status()) || "CANCELLED".equals(order.status())) return stop(own,"CLOSED");
        if("REVIEW".equals(intent.status())) return stop(own,"REVIEWING");
        if(intent.closeFenceAt()!=null || !"PENDING_PAYMENT".equals(order.status()) || intent.activeAttemptNo()==null
            || !clock.instant().isBefore(order.expiresAt())) return stop(own,"UNAVAILABLE");
        var request=intent.activeAttemptNo();
        var attempt=mapper.lockAttempt(tenant,request).getFirst();
        if(!policies.supports(attempt.ruleVersion()) || "SUCCEEDED".equals(attempt.status())) return stop(own,"REVIEWING");
        if("CLOSED".equals(attempt.status())) return stop(own,"CLOSED");
        var risk=risks.latest(tenant,request).stream().findFirst().orElse(null);
        if(risk!=null && risk.reviewRef()!=null) return stop(own,"REVIEWING");
        if(risk!=null && "DENY".equals(risk.state())) return stop(own,"PAYMENT_RESTRICTED");
        var channel=channels.findById(tenant,Long.parseLong(attempt.channelId())).getFirst();
        if(channels.lockActive(tenant,channel.merchantNo(),channel.channelCode(),channel.currency()).isEmpty())
            return stop(own,"UNAVAILABLE");
        var route=mapper.route(tenant,request).stream().findFirst().orElse(null);
        if(route==null) return stop(own,"UNAVAILABLE");
        var current=mapper.currentProfile(tenant,route.channelId());
        if(current.stream().noneMatch(p->p.bindingVersion()==route.bindingVersion())) return stop(own,"UNAVAILABLE");
        // 旧实例留下的聚合码不能在未获准的实例解密展示，历史查证与退款仍走原绑定。
        if((PaymentProductGate.SXF_QR.equals(channel.channelCode()) || PaymentProductGate.SXF_QR.equals(route.productCode()))
            && !products.allows(channel.channelCode(),intent.currency(),intent.expectedAmount(),current))
            return stop(own,"UNAVAILABLE");
        if(risk==null || !"ALLOW".equals(risk.state()) || risk.validUntil()==null || !clock.instant().isBefore(risk.validUntil()))
            return waitFor(own,attempt.submittedAt()==null?"RISK_CHECKING":"PROCESSING");
        if(attempt.submittedAt()==null) return waitFor(own,"PROCESSING");
        var action=mapper.checkoutAction(tenant,route.attemptId()).stream().findFirst().orElse(null);
        if(action==null) return waitFor(own,"PROCESSING");
        Instant end=earlier(action.expiresAt(),earlier(order.expiresAt(),risk.validUntil()));
        if(attempt.version()!=action.version() || !clock.instant().isBefore(end)) return stop(own,"UNAVAILABLE");
        byte[] bytes=protector.decrypt(binding(route,attempt,action.expiresAt()),new EncryptedCallback(action.keyVersion(),action.ciphertext()));
        try {
            return new CheckoutView(number,own.expectedAmount(),own.currency(),"WAITING_PAYMENT","DISPLAY_QR",
                POLL_SECONDS,new String(bytes,StandardCharsets.UTF_8),end);
        } finally { Arrays.fill(bytes,(byte)0); }
    }

    /** 仅复制本人金额和可回显的编号。 */
    private record Buyer(String paymentNo,long expectedAmount,String currency) {}

    private static Instant earlier(Instant a,Instant b) { return a.isBefore(b)?a:b; }

    private static String binding(PaymentRoute route,PaymentAttempt attempt,Instant end) {
        return Checks.hash("CHECKOUT_DISPLAY_QR_V1",route.tenantId(),route.attemptId(),attempt.version(),route.externalNo(),end);
    }

    private static CheckoutView stop(Buyer own,String status) {
        return new CheckoutView(own.paymentNo(),own.expectedAmount(),own.currency(),status,"STOP",0,null,null);
    }

    private static CheckoutView waitFor(Buyer own,String status) {
        return new CheckoutView(own.paymentNo(),own.expectedAmount(),own.currency(),status,"WAIT",POLL_SECONDS,null,null);
    }
}
