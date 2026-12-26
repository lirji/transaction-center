package com.lrj.trade.server.sxf;

import static com.lrj.trade.payment.PaymentProductGate.SXF_QR;
import static com.lrj.trade.payment.PaymentChannelAdapter.State.*;
import static java.nio.charset.StandardCharsets.UTF_8;
import com.lrj.trade.payment.*;
import com.lrj.trade.payment.model.*;
import com.lrj.trade.refund.RefundChannelAdapter;
import com.lrj.trade.refund.RefundExecutionPort;
import com.lrj.trade.refund.model.VerifiedRefundEvidence;
import java.net.URI;
import java.net.http.HttpRequest;
import java.security.*;
import java.time.*;
import java.util.*;
import java.util.concurrent.ConcurrentHashMap;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import tools.jackson.core.StreamReadFeature;
import tools.jackson.databind.DeserializationFeature;
import tools.jackson.databind.json.JsonMapper;

/** 仅测试进程装配的聚合收单模拟服务。消息和签名仅供测试，不能充当渠道协议。 */
public final class SxfSimulator implements PaymentProductGate.Registration, PaymentNotificationVerifier,
        PaymentChannelAdapter, RefundChannelAdapter {
    private static final String SIGNATURE="TEST-HMAC-V1";
    private static final String HEADER="X-Test-Sxf-Signature";
    private static final JsonMapper JSON=JsonMapper.builder().enable(StreamReadFeature.STRICT_DUPLICATE_DETECTION)
        .enable(DeserializationFeature.FAIL_ON_TRAILING_TOKENS,DeserializationFeature.FAIL_ON_UNKNOWN_PROPERTIES).build();
    private final Map<String,Account> accounts=new ConcurrentHashMap<>();
    private final Clock clock;

    public SxfSimulator(Clock clock) { this.clock=clock; }

    /** 机构与商户按版本登记，子商户独立核对，禁止从钱包推断路由。 */
    public Account install(long tenant,long channel,String ref,String merchant,String sub) {
        var profile=new ChannelProfile(tenant,channel,1,ref,"TEST","test-institution","vault:test/sxf",SXF_QR,SXF_QR,merchant);
        var account=new Account(profile,sub);
        if(accounts.putIfAbsent(ref,account)!=null) throw new IllegalArgumentException("重复登记模拟路由");
        return account;
    }

    @Override public String channelCode() { return SXF_QR; }
    @Override public boolean supportsSafeCreateReplay() { return false; }

    @Override public boolean accepts(ChannelProfile p) {
        var a=accounts.get(p.bindingRef());
        return a!=null && a.enabled && a.profile.equals(p);
    }

    @Override public Optional<Long> tenant(String code,String ref) {
        var a=accounts.get(ref);
        return a!=null && SXF_QR.equals(code)?Optional.of(a.profile.tenantId()):Optional.empty();
    }

    @Override public boolean supportsRoute(PaymentRoute route) {
        if(route==null || route.externalNo()==null || !route.externalNo().matches("[a-f0-9]{32}")) return false;
        var a=accounts.get(route.bindingRef());
        if(a==null) return false;
        var p=a.profile;
        return p.tenantId()==route.tenantId() && p.channelId()==route.channelId() && p.bindingVersion()==route.bindingVersion()
            && p.environment().equals(route.environment()) && p.appRef().equals(route.appRef())
            && p.credentialVersionRef().equals(route.credentialVersionRef()) && p.productCode().equals(route.productCode());
    }

    private static void outsideTransaction() {
        if(TransactionSynchronizationManager.isActualTransactionActive()) throw new AssertionError("持有业务事务调用模拟渠道");
    }

    @Override public PaymentChannelAdapter.Reply execute(PaymentDispatch plan,Duration timeout) {
        outsideTransaction();
        var route=plan.route();
        var unknown=new PaymentChannelAdapter.Reply(UNKNOWN,null);
        if(!supportsRoute(route) || !SXF_QR.equals(plan.channelCode()) || !"CNY".equals(plan.currency())
            || !route.credentialVersionRef().equals(plan.credentialRef())) return unknown;
        var a=accounts.get(route.bindingRef());
        if(!a.profile.channelMerchantNo().equals(plan.channelMerchantNo())) return unknown;
        synchronized(a) {
            if("CREATE".equals(plan.action())) {
                if(!a.enabled || plan.epoch()<1 || !route.expiresAt().isAfter(clock.instant())) return unknown;
                a.createCalls++;
                if(a.orders.containsKey(route.externalNo())) return unknown;
                var order=new Order(route,plan.amount());
                a.orders.put(route.externalNo(),order);
                if(a.loseCreateResponse) return unknown;
                return new PaymentChannelAdapter.Reply(PENDING,null,new Qr("test-sxf:"+order.institutionOrder,route.expiresAt()));
            }
            var order=a.orders.get(route.externalNo());
            if(order==null || !route.equals(order.route)) return unknown;
            if("CLOSE".equals(plan.action())) {
                if(plan.epoch()<1) return unknown;
                a.closeCalls++;
                // 掉线时不能将本地关单愿望当成渠道证明。
                if(a.loseCloseResponse) return unknown;
                if(order.transaction==null) order.closed=true;
            } else if("QUERY".equals(plan.action())) a.queryCalls++;
            else return unknown;
            if(!order.closed && order.transaction==null) return new PaymentChannelAdapter.Reply(PENDING,null);
            String id="query-"+UUID.randomUUID();
            if(order.closed) {
                var proof=JSON.writeValueAsBytes(Map.of("testClosed",order.institutionOrder,"external",route.externalNo(),"sub",a.sub));
                return new PaymentChannelAdapter.Reply(EVIDENCE,new VerifiedPaymentCallback(SXF_QR,plan.channelMerchantNo(),id,
                    plan.requestNo(),"CLOSED",null,null,null,null,"TEST-AUTHENTICATED-QUERY",proof));
            }
            byte[] raw=a.notice(order,id,a.sub,order.wallet);
            var fact=verify(a.profile,Map.of(HEADER,List.of(a.sign(raw))),raw).orElseThrow();
            return new PaymentChannelAdapter.Reply(EVIDENCE,new VerifiedPaymentCallback(SXF_QR,fact.merchant(),fact.eventId(),
                plan.requestNo(),fact.kind(),fact.transactionNo(),fact.amount(),fact.currency(),fact.paidAt(),SIGNATURE,raw));
        }
    }

    /** 人工构造的测试报文。钱包仅作诊断，不参与支付号、收款流水或退款身份的计算。 */
    private record Notice(String binding,String institution,String merchant,String sub,String external,
                          String institutionOrder,String transaction,String wallet,String event,long amount,Instant paid) {}

    @Override public Optional<Fact> verify(ChannelProfile p,Map<String,List<String>> headers,byte[] payload) {
        var a=accounts.get(p.bindingRef());
        var signs=headers.get(HEADER);
        if(a==null || !a.profile.equals(p) || signs==null || signs.size()!=1
            || !MessageDigest.isEqual(a.sign(payload).getBytes(UTF_8),signs.getFirst().getBytes(UTF_8))) return Optional.empty();
        try {
            var n=JSON.readValue(payload,Notice.class);
            synchronized(a) {
                var order=a.orders.get(n.external());
                if(order==null || !a.sub.equals(n.sub()) || !p.appRef().equals(n.institution())
                    || !p.bindingRef().equals(n.binding()) || !p.channelMerchantNo().equals(n.merchant())
                    || !order.institutionOrder.equals(n.institutionOrder()) || n.transaction()==null
                    || !n.transaction().equals(order.transaction) || n.paid()==null || n.amount()<=0) return Optional.empty();
                return Optional.of(new Fact(n.merchant(),n.external(),n.event(),"RECEIVED",n.transaction(),
                    n.amount(),"CNY",n.paid(),SIGNATURE));
            }
        } catch(RuntimeException malformed) { return Optional.empty(); }
    }

    @Override public RefundChannelAdapter.Reply execute(RefundExecutionPort.Plan plan,PaymentChannelBindingPort.Binding b,Duration timeout) {
        outsideTransaction();
        var route=b.route();
        var unknown=new RefundChannelAdapter.Reply(RefundChannelAdapter.State.UNKNOWN,null);
        if(!supportsRoute(route) || b.tenantId()!=route.tenantId() || plan.tenantId()!=route.tenantId()
            || b.attemptId()!=route.attemptId() || !Long.toString(route.attemptId()).equals(plan.paymentAttemptId())
            || !Long.toString(route.channelId()).equals(b.channelId()) || b.configurationVersion()!=route.bindingVersion()
            || !route.credentialVersionRef().equals(b.credentialRef()) || !SXF_QR.equals(b.channelCode())
            || !SXF_QR.equals(plan.channelCode()) || !"CNY".equals(plan.currency()) || !"CNY".equals(b.currency())) return unknown;
        var a=accounts.get(route.bindingRef());
        synchronized(a) {
            var order=a.orders.get(route.externalNo());
            if(!a.profile.channelMerchantNo().equals(b.channelMerchantNo()) || !b.channelMerchantNo().equals(plan.channelMerchantNo())
                || order==null || !order.route.equals(route) || order.transaction==null
                || !order.transaction.equals(plan.providerTransactionNo())) return unknown;
            String number=plan.merchantRefundNo();
            if("CREATE".equals(plan.action())) {
                if(plan.receiptAmount()==null || plan.receiptAmount()!=order.amount || plan.amount()<1
                    || plan.amount()>order.amount-order.refunded || a.refunds.containsKey(number)) return unknown;
                order.refunded+=plan.amount();
                a.refunds.put(number,new Refund(order.transaction,"test-rf-"+UUID.randomUUID(),plan.amount(),clock.instant()));
                return new RefundChannelAdapter.Reply(RefundChannelAdapter.State.PENDING,null);
            }
            var refund=a.refunds.get(number);
            if(!"QUERY".equals(plan.action()) || refund==null || !refund.transaction.equals(order.transaction)) return unknown;
            var evidence=new VerifiedRefundEvidence(SXF_QR,b.channelMerchantNo(),"test-"+UUID.randomUUID(),number,
                refund.transaction,refund.id,VerifiedRefundEvidence.Kind.SUCCEEDED,refund.amount,"CNY",refund.at,
                "TEST-AUTHENTICATED-QUERY",JSON.writeValueAsBytes(refund));
            return new RefundChannelAdapter.Reply(RefundChannelAdapter.State.EVIDENCE,evidence);
        }
    }

    private static final class Order {
        final String institutionOrder="test-org-"+UUID.randomUUID();
        final PaymentRoute route;
        final long amount;
        long refunded;
        boolean closed;
        String transaction,wallet;
        Instant paid;
        Order(PaymentRoute route,long amount) { this.route=route; this.amount=amount; }
    }

    private record Refund(String transaction,String id,long amount,Instant at) {}
    public record Line(String transaction,String refund,long amount,Instant time) {}

    /** 同一子商户内原子裁决付款与关单。各测试租户独立密钥和订单集合。 */
    public final class Account {
        private final ChannelProfile profile;
        private final String sub;
        private final byte[] key=new SecureRandom().generateSeed(32);
        private final Map<String,Order> orders=new HashMap<>();
        private final Map<String,Refund> refunds=new HashMap<>();
        public volatile boolean enabled=true,loseCreateResponse,loseCloseResponse;
        public int createCalls,queryCalls,closeCalls;

        private Account(ChannelProfile profile,String sub) { this.profile=profile; this.sub=sub; }

        public synchronized String onlyNumber() {
            if(orders.size()!=1) throw new IllegalStateException("需要唯一模拟订单");
            return orders.keySet().iterator().next();
        }

        public synchronized boolean pay(String number,String wallet) {
            var order=orders.get(number);
            if(order==null || order.closed || order.transaction!=null) return false;
            order.transaction="test-tx-"+UUID.randomUUID();
            order.wallet=wallet;
            order.paid=clock.instant();
            return true;
        }

        /** 专门模拟上游矛盾证据，不能经由正常 pay 方法复活已关订单。 */
        public synchronized void reportEarlierReceipt(String number,Instant paid) {
            var order=orders.get(number);
            if(!order.closed || order.transaction!=null || !paid.isBefore(clock.instant())) throw new IllegalStateException();
            order.transaction="test-late-"+UUID.randomUUID();
            order.paid=paid;
        }

        private byte[] notice(Order order,String id,String child,String wallet) {
            return JSON.writeValueAsBytes(new Notice(profile.bindingRef(),profile.appRef(),profile.channelMerchantNo(),
                child,order.route.externalNo(),order.institutionOrder,order.transaction,wallet,id,order.amount,order.paid));
        }

        private String sign(byte[] body) {
            try {
                var mac=Mac.getInstance("HmacSHA256");
                mac.init(new SecretKeySpec(key,"HmacSHA256"));
                return Base64.getEncoder().encodeToString(mac.doFinal(body));
            } catch(GeneralSecurityException error) { throw new AssertionError(error); }
        }

        public synchronized HttpRequest notification(int port,String number,String id,String child,String wallet,boolean tamper) {
            var uri=URI.create("http://127.0.0.1:"+port+"/callbacks/v1/"+SXF_QR+"/"+profile.bindingRef()+"/payment");
            byte[] body=notice(orders.get(number),id,child,wallet);
            var signature=sign(body);
            if(tamper) body[0]^=1;
            return HttpRequest.newBuilder(uri).header(HEADER,signature).header("Content-Type","application/json")
                .POST(HttpRequest.BodyPublishers.ofByteArray(body)).build();
        }

        public synchronized List<Line> bill() {
            var result=new ArrayList<Line>();
            for(var order:orders.values()) if(order.transaction!=null)
                result.add(new Line(order.transaction,null,order.amount,order.paid));
            for(var refund:refunds.values()) result.add(new Line(refund.transaction,refund.id,refund.amount,refund.at));
            return List.copyOf(result);
        }
    }
}
