package com.lrj.trade.server;

import com.lrj.trade.payment.PaymentNotificationVerifier;
import com.lrj.trade.payment.model.ChannelProfile;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.*;
import java.util.concurrent.ConcurrentHashMap;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;

/** 仅测试进程持有随机签名密钥，模拟按原路由验真且原文不可篡改的收款通知。 */
final class CheckoutSimulator implements PaymentNotificationVerifier {
    private final byte[] key=new java.security.SecureRandom().generateSeed(32);
    final Map<String,Long> routes=new ConcurrentHashMap<>();

    @Override public Optional<Long> tenant(String provider,String binding) {
        return "TEST_A".equals(provider)?Optional.ofNullable(routes.get(binding)):Optional.empty();
    }
    String sign(String binding,String body) {
        try {
            var mac=Mac.getInstance("HmacSHA256");
            mac.init(new SecretKeySpec(key,"HmacSHA256"));
            return HexFormat.of().formatHex(mac.doFinal((binding+"\n"+body).getBytes(StandardCharsets.UTF_8)));
        } catch(java.security.GeneralSecurityException error) { throw new AssertionError(error); }
    }
    @Override public Optional<Fact> verify(ChannelProfile profile,Map<String,List<String>> headers,byte[] raw) {
        String body=new String(raw,StandardCharsets.UTF_8);
        if(!"TEST".equals(profile.environment()) || !List.of(sign(profile.bindingRef(),body)).equals(headers.get("X-Test-Signature")))
            return Optional.empty();
        String[] values=body.split(",");
        return Optional.of(new Fact(values[0],values[1],"evt","RECEIVED","trade-1",Long.valueOf(values[2]),
            "CNY",Instant.parse("2026-09-07T08:00:01Z"),"test-v1"));
    }
}
