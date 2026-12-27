package com.lrj.trade.server.alipay;

import com.lrj.trade.payment.*;
import com.lrj.trade.payment.model.*;
import com.sun.net.httpserver.HttpServer;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import java.net.*;
import java.security.*;
import java.time.*;
import java.util.*;
import java.util.stream.Collectors;
import static java.nio.charset.StandardCharsets.UTF_8;

public class AlipayFixture implements PaymentNotificationVerifier, PaymentProductGate.Registration {
    public static final String SELLER="2088000000000001",APP="2026000000000001",CODE="ALIPAY_QR";
    final KeyPair platform,app;
    AlipayBindings bindings;
    AlipayNotificationVerifier verifier;

    public AlipayFixture() throws Exception {
        var generator=KeyPairGenerator.getInstance("RSA");
        generator.initialize(2048);
        platform=generator.generateKeyPair();
        app=generator.generateKeyPair();
    }

    public void install(long tenant,long channel,String ref) {
        var profile=new ChannelProfile(tenant,channel,1,ref,"SANDBOX","app","vault:ali/1",CODE,CODE,SELLER);
        bindings=new AlipayBindings(List.of(new AlipayBindings.Entry(profile,APP,"https://shop.test/callbacks/v1/"+CODE+"/"+ref+"/payment",
            platform.getPublic(),app.getPrivate(),true)));
        verifier=new AlipayNotificationVerifier(bindings);
    }

    public boolean accepts(ChannelProfile p) { return bindings!=null && bindings.accepts(p); }
    public Optional<Long> tenant(String code,String ref) { return verifier==null?Optional.empty():verifier.tenant(code,ref); }
    public Optional<Fact> verify(ChannelProfile p,Map<String,List<String>> headers,byte[] bytes) { return verifier.verify(p,headers,bytes); }

    private String sign(String data) throws Exception {
        var signature=Signature.getInstance("SHA256withRSA");
        signature.initSign(platform.getPrivate());
        signature.update(data.getBytes(UTF_8));
        return Base64.getEncoder().encodeToString(signature.sign());
    }

    public String form(String external,long amount,Instant paid,Map<String,String> overrides) throws Exception {
        var fields=new TreeMap<>(Map.of("app_id",APP,"seller_id",SELLER,"trade_no","202609070001","notify_id","event1",
            "total_amount",java.math.BigDecimal.valueOf(amount,2).toPlainString(),"out_trade_no",external,"subject","订单支付",
            "trade_status","TRADE_SUCCESS","gmt_payment",AlipayProtocol.TIME.format(paid.atZone(AlipayProtocol.ZONE))));
        fields.putAll(overrides);
        fields.put("sign",sign(String.join("&",fields.entrySet().stream().map(Object::toString).toList())));
        fields.put("sign_type","RSA2");
        return fields.entrySet().stream().map(e->e.getKey()+"="+URLEncoder.encode(e.getValue(),UTF_8)).collect(Collectors.joining("&"));
    }

    public Server server(Instant now) throws Exception { return new Server(Clock.fixed(now,ZoneOffset.UTC)); }

    public class Server implements AutoCloseable {
        final HttpServer http;
        final AlipayGateway gateway;
        public final PaymentChannelAdapter adapter;
        public final com.lrj.trade.refund.RefundChannelAdapter refunds;
        private volatile String refundRequest;
        final List<String> traces=new java.util.concurrent.CopyOnWriteArrayList<>();
        public final List<String> paths=new java.util.concurrent.CopyOnWriteArrayList<>();
        public volatile String external,amount;
        volatile String response;
        volatile boolean corrupt;
        volatile long delay;

        Server(Clock clock) throws Exception {
            http=HttpServer.create(new InetSocketAddress("127.0.0.1",0),0);
            http.createContext("/v3/alipay/trade/",x->{
                try(x) {
                    String path=x.getRequestURI().getPath(),body=new String(x.getRequestBody().readAllBytes(),UTF_8);
                    String auth=x.getRequestHeaders().getFirst("Authorization");
                    var parts=auth.substring("ALIPAY-SHA256withRSA ".length()).split(",sign=");
                    var check=Signature.getInstance("SHA256withRSA");
                    check.initVerify(app.getPublic());
                    check.update((parts[0]+"\n"+x.getRequestMethod()+"\n"+path+"\n"+body+"\n").getBytes(UTF_8));
                    if(!parts[0].startsWith("app_id="+APP+",nonce=") || !check.verify(Base64.getDecoder().decode(parts[1]))) return;
                    traces.add(x.getRequestHeaders().getFirst("traceparent"));
                    paths.add(path);
                    if(delay>0) Thread.sleep(delay);
                    var json=AlipayBindings.JSON.readTree(body);
                    if(path.endsWith("/precreate")) {
                        external=json.path("out_trade_no").asString();
                        amount=json.path("total_amount").asString();
                        if(!SELLER.equals(json.path("seller_id").asString()) || !json.path("notify_url").asString().startsWith("https://shop.test/callbacks/")) return;
                    }
                    String raw=response!=null?response:AlipayBindings.JSON.writeValueAsString(Map.of("out_trade_no",external,"qr_code","https://qr.alipay.com/test"));
                    // 模拟渠道先受理，只有对原支付号和原退款号的查询才返回成功。
                    if(response==null && path.contains("/refund")) {
                        if(!"202609070001".equals(json.path("trade_no").asString())) return;
                        String request=json.path("out_request_no").asString();
                        if(path.endsWith("/refund")) {
                            if(!"0.30".equals(json.path("refund_amount").asString()) || refundRequest!=null) return;
                            refundRequest=request;
                            raw=AlipayBindings.JSON.writeValueAsString(Map.of("trade_no","202609070001","out_trade_no",external,"fund_change","Y"));
                        } else {
                            if(!request.equals(refundRequest) || !"gmt_refund_pay".equals(json.path("query_options").path(0).asString())) return;
                            raw=AlipayBindings.JSON.writeValueAsString(Map.of("trade_no","202609070001","out_trade_no",external,
                                "out_request_no",request,"refund_amount","0.30","refund_status","REFUND_SUCCESS",
                                "gmt_refund_pay",AlipayProtocol.TIME.format(clock.instant().atZone(AlipayProtocol.ZONE))));
                        }
                    }
                    String nonce=UUID.randomUUID().toString();
                    x.getResponseHeaders().set("alipay-timestamp",""+clock.millis());
                    x.getResponseHeaders().set("alipay-nonce",nonce);
                    x.getResponseHeaders().set("alipay-signature",sign(clock.millis()+"\n"+nonce+"\n"+raw+"\n"+(corrupt?"!":"")));
                    byte[] bytes=raw.getBytes(UTF_8);
                    x.sendResponseHeaders(200,bytes.length);
                    x.getResponseBody().write(bytes);
                } catch(Exception error) { throw new java.io.IOException(error); }
            });
            http.start();
            gateway=new AlipayGateway(clock,new SimpleMeterRegistry(),URI.create("http://127.0.0.1:"+http.getAddress().getPort()));
            adapter=new AlipayPaymentAdapter(bindings,gateway,clock);
            refunds=new AlipayRefundAdapter(bindings,gateway);
        }
        public void close() { gateway.close(); http.stop(0); }
    }
}
