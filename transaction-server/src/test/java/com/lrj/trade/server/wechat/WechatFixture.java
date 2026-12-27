package com.lrj.trade.server.wechat;

import static java.nio.charset.StandardCharsets.UTF_8;
import static com.lrj.trade.server.wechat.WechatBindings.JSON;
import com.lrj.trade.payment.*;
import com.lrj.trade.payment.model.*;
import com.lrj.trade.refund.RefundChannelAdapter;
import com.sun.net.httpserver.HttpServer;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import java.net.*;
import java.net.http.HttpRequest;
import java.nio.file.*;
import java.security.*;
import java.time.*;
import java.util.*;
import java.util.regex.Pattern;
import javax.crypto.Cipher;
import javax.crypto.spec.*;

public class WechatFixture implements PaymentNotificationVerifier,PaymentProductGate.Registration {
    public static final String MERCHANT="1900000101",APP="wx0123456789abcdef",CODE="WECHAT_NATIVE",KEY="PUB_KEY_ID_101";
    static final String TRANSACTION="42000000000001001",QR="weixin://wxpay/bizpayurl?pr=local123";
    final KeyPair platform,merchant,previous;
    final String secret=UUID.randomUUID().toString().replace("-","");
    WechatBindings bindings;
    WechatNotificationVerifier verifier;
    Clock clock;

    public WechatFixture() throws Exception {
        var generator=KeyPairGenerator.getInstance("RSA");
        generator.initialize(2048);
        merchant=generator.generateKeyPair();
        platform=generator.generateKeyPair();
        previous=generator.generateKeyPair();
    }

    Map<String,Object> config(long tenant,long channel,String ref,boolean worker) {
        var c=new HashMap<String,Object>();
        c.put("tenantId",tenant); c.put("channelId",channel); c.put("version",1); c.put("bindingRef",ref);
        c.put("appRef","app"); c.put("credentialRef","vault:wx/1"); c.put("appId",APP); c.put("merchant",MERCHANT);
        c.put("serial","AABB"); c.put("apiV3Key",secret); c.put("createEnabled",true);
        c.put("platforms",Map.of(KEY,encode(platform.getPublic().getEncoded()),"PUB_KEY_ID_100",encode(previous.getPublic().getEncoded())));
        if(worker) c.put("merchantPrivateKey",encode(merchant.getPrivate().getEncoded()));
        return c;
    }

    public void install(long tenant,long channel,String ref,Instant now,Path dir) throws Exception {
        clock=Clock.fixed(now,ZoneOffset.UTC);
        var file=dir.resolve("wechat-test.json");
        Files.write(file,JSON.writeValueAsBytes(List.of(config(tenant,channel,ref,true))));
        bindings=WechatBindings.load(file.toString(),true);
        Files.write(file,JSON.writeValueAsBytes(List.of(config(tenant,channel,ref,false))));
        verifier=new WechatNotificationVerifier(WechatBindings.load(file.toString(),false),clock);
        Files.delete(file);
    }

    public boolean accepts(ChannelProfile p) { return bindings!=null && bindings.accepts(p); }
    public Optional<Long> tenant(String code,String ref) { return verifier==null?Optional.empty():verifier.tenant(code,ref); }
    public Optional<Fact> verify(ChannelProfile p,Map<String,List<String>> h,byte[] b) { return verifier.verify(p,h,b); }

    static String encode(byte[] bytes) { return Base64.getEncoder().encodeToString(bytes); }

    Map<String,List<String>> headers(byte[] body,long seconds,boolean old) throws Exception {
        String nonce=UUID.randomUUID().toString().replace("-","");
        var rsa=Signature.getInstance("SHA256withRSA");
        rsa.initSign((old?previous:platform).getPrivate());
        rsa.update((seconds+"\n"+nonce+"\n").getBytes(UTF_8));
        rsa.update(body); rsa.update((byte)10);
        return new HashMap<>(Map.of("Wechatpay-Timestamp",List.of(""+seconds),"Wechatpay-Nonce",List.of(nonce),
            "Wechatpay-Serial",List.of(old?"PUB_KEY_ID_100":KEY),"Wechatpay-Signature",List.of(encode(rsa.sign())),
            "Content-Type",List.of("application/json")));
    }

    Map<String,Object> paid(String external,long total) {
        return new HashMap<>(Map.of("appid",APP,"mchid",MERCHANT,"trade_type","NATIVE","out_trade_no",external,
            "transaction_id",TRANSACTION,"trade_state","SUCCESS","success_time",clock.instant().toString(),
            "amount",Map.of("total",total,"payer_total",total-1,"currency","CNY")));
    }

    byte[] notification(Map<String,Object> fact,String aad) throws Exception {
        String nonce=UUID.randomUUID().toString().substring(0,12);
        var cipher=Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.ENCRYPT_MODE,new SecretKeySpec(secret.getBytes(UTF_8),"AES"),new GCMParameterSpec(128,nonce.getBytes(UTF_8)));
        cipher.updateAAD("transaction".getBytes(UTF_8));
        return JSON.writeValueAsBytes(Map.of("event_type","TRANSACTION.SUCCESS","id","event1","resource_type","encrypt-resource",
            "resource",Map.of("algorithm","AEAD_AES_256_GCM","original_type","transaction","nonce",nonce,"associated_data",aad,
                "ciphertext",encode(cipher.doFinal(JSON.writeValueAsBytes(fact))))));
    }

    public Server server() throws Exception { return new Server(); }

    public class Server implements AutoCloseable {
        final HttpServer http;
        final WechatGateway gateway;
        public final PaymentChannelAdapter adapter;
        public final RefundChannelAdapter refunds;
        final List<String> traces=new java.util.concurrent.CopyOnWriteArrayList<>();
        public final List<String> paths=new java.util.concurrent.CopyOnWriteArrayList<>();
        volatile String external,request;
        volatile long amount;
        volatile boolean corrupt;
        volatile String status="SUCCESS";
        volatile int delay;

        public HttpRequest callback(URI uri,boolean tamper) throws Exception {
            var raw=notification(paid(external,amount),"transaction");
            var builder=HttpRequest.newBuilder(uri);
            headers(raw,clock.instant().getEpochSecond(),true).forEach((k,v)->builder.header(k,v.getFirst()));
            if(tamper) raw[raw.length-1]^=1;
            return builder.POST(HttpRequest.BodyPublishers.ofByteArray(raw)).build();
        }

        Server() throws Exception {
            http=HttpServer.create(new InetSocketAddress("127.0.0.1",0),0);
            http.createContext("/v3/",x->{
                try(x) {
                    String path=x.getRequestURI().toString();
                    String body=new String(x.getRequestBody().readAllBytes(),UTF_8);
                    var auth=x.getRequestHeaders().getFirst("Authorization");
                    var parts=new HashMap<String,String>();
                    var matcher=Pattern.compile("([a-z_]+)=\"([^\"]+)\"").matcher(auth);
                    while(matcher.find()) parts.put(matcher.group(1),matcher.group(2));
                    var signature=Signature.getInstance("SHA256withRSA");
                    signature.initVerify(merchant.getPublic());
                    signature.update((x.getRequestMethod()+"\n"+path+"\n"+parts.get("timestamp")+"\n"+parts.get("nonce_str")+"\n"+body+"\n").getBytes(UTF_8));
                    if(!auth.startsWith("WECHATPAY2-SHA256-RSA2048 ") || !MERCHANT.equals(parts.get("mchid"))
                        || !"AABB".equals(parts.get("serial_no")) || !signature.verify(Base64.getDecoder().decode(parts.get("signature")))) return;
                    traces.add(x.getRequestHeaders().getFirst("traceparent"));
                    paths.add(path);
                    if(delay>0) Thread.sleep(delay);
                    var json=body.isEmpty()?null:JSON.readTree(body);
                    byte[] raw;
                    if(path.equals("/v3/pay/transactions/native")) {
                        external=json.path("out_trade_no").asString();
                        amount=json.path("amount").path("total").asLong();
                        if(!APP.equals(json.path("appid").asString()) || !MERCHANT.equals(json.path("mchid").asString())
                            || !json.path("notify_url").asString().startsWith("https://wechat.invalid/callbacks/")) return;
                        raw=JSON.writeValueAsBytes(Map.of("code_url",QR));
                    } else if(path.equals("/v3/pay/transactions/out-trade-no/"+external+"/close")) {
                        if(!MERCHANT.equals(json.path("mchid").asString())) return;
                        raw=new byte[0];
                    } else if(path.equals("/v3/pay/transactions/out-trade-no/"+external+"?mchid="+MERCHANT)) {
                        if(!"GET".equals(x.getRequestMethod())) return;
                        var fact=paid(external,amount);
                        fact.put("trade_state",status);
                        if(!"SUCCESS".equals(status)) { fact.remove("transaction_id"); fact.remove("success_time"); }
                        raw=JSON.writeValueAsBytes(fact);
                    } else {
                        if(path.equals("/v3/refund/domestic/refunds")) {
                            if(request!=null || !TRANSACTION.equals(json.path("transaction_id").asString())
                                || json.path("amount").path("total").asLong()!=amount || json.path("amount").path("refund").asLong()!=30) return;
                            request=json.path("out_refund_no").asString();
                        } else if(request==null || !path.equals("/v3/refund/domestic/refunds/"+request) || !"GET".equals(x.getRequestMethod())) return;
                        raw=JSON.writeValueAsBytes(Map.of("out_refund_no",request,"transaction_id",TRANSACTION,"out_trade_no",external,
                            "refund_id","500000001","amount",Map.of("total",amount,"refund",30,"currency","CNY"),
                            "status","SUCCESS","success_time",clock.instant().toString()));
                    }
                    var signed=headers(raw,clock.instant().getEpochSecond(),false);
                    signed.forEach((k,v)->x.getResponseHeaders().set(k,v.getFirst()));
                    if(corrupt && raw.length>0) raw[0]^=1;
                    x.sendResponseHeaders(raw.length==0?204:200,raw.length==0?-1:raw.length);
                    if(raw.length>0) x.getResponseBody().write(raw);
                } catch(Exception error) { throw new java.io.IOException(error); }
            });
            http.start();
            gateway=new WechatGateway(clock,new SimpleMeterRegistry(),http.getAddress().getPort());
            adapter=new WechatPaymentAdapter(bindings,gateway,clock);
            refunds=new WechatRefundAdapter(bindings,gateway);
        }
        public void close() { gateway.close(); http.stop(0); }
    }
}
