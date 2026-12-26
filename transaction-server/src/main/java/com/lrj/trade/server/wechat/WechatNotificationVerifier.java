package com.lrj.trade.server.wechat;

import static com.lrj.trade.server.wechat.WechatProtocol.*;
import static java.nio.charset.StandardCharsets.UTF_8;
import com.lrj.trade.payment.PaymentNotificationVerifier;
import com.lrj.trade.payment.model.ChannelProfile;
import java.time.Clock;
import java.util.*;
import javax.crypto.Cipher;
import javax.crypto.spec.GCMParameterSpec;

/** 微信支付通知先按历史公钥验原文，再用绑定的 APIv3 密钥解密。 */
final class WechatNotificationVerifier implements PaymentNotificationVerifier {
    private final WechatBindings bindings;
    private final Clock clock;

    WechatNotificationVerifier(WechatBindings bindings,Clock clock) { this.bindings=bindings; this.clock=clock; }

    /** 只从通知路由定位租户。 */
    @Override public Optional<Long> tenant(String provider,String bindingRef) {
        var e=bindings.get(bindingRef);
        return WechatBindings.CODE.equals(provider) && e!=null?Optional.of(e.profile().tenantId()):Optional.empty();
    }

    /** 未知公钥、非支付事件或解密失败均不确认接收。 */
    @Override public Optional<Fact> verify(ChannelProfile profile,Map<String,List<String>> headers,byte[] payload) {
        try {
            var entry=bindings.get(profile.bindingRef());
            require(entry!=null && profile.equals(entry.profile()) && payload.length<=65536
                && single(headers,"Content-Type").matches("(?i)application/json( *; *charset=utf-8)?"));
            WechatProtocol.verify(entry,clock,headers,payload);
            var message=json(payload);
            String id=text(message,"id");
            var resource=message.path("resource");
            require(id.matches("[A-Za-z0-9_-]{1,64}") && "TRANSACTION.SUCCESS".equals(text(message,"event_type"))
                && "encrypt-resource".equals(text(message,"resource_type"))
                && "transaction".equals(text(resource,"original_type"))
                && "AEAD_AES_256_GCM".equals(text(resource,"algorithm")));
            var nonce=text(resource,"nonce").getBytes(UTF_8);
            require(nonce.length==12);
            var cipher=Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.DECRYPT_MODE,entry.decryption(),new GCMParameterSpec(128,nonce));
            if(resource.has("associated_data")) {
                require(resource.path("associated_data").isString());
                cipher.updateAAD(resource.path("associated_data").asString().getBytes(UTF_8));
            }
            byte[] raw=cipher.doFinal(Base64.getDecoder().decode(text(resource,"ciphertext")));
            return Optional.of(receipt(entry,json(raw),"wx-notify-"+id));
        } catch(Exception invalid) { return Optional.empty(); }
    }
}
