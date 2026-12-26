package com.lrj.trade.payment;

import com.lrj.trade.payment.model.ChannelProfile;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.Optional;

/** 服务端固定的通知验签插件，未注册的路由不得读库或进入资金处理。 */
public interface PaymentNotificationVerifier {
    /** 只从受审配置解析路由，禁止从请求体或请求头采信租户。 */
    Optional<Long> tenant(String provider,String bindingRef);

    /** 必须验证原字节、签名头、环境和应用，歧义头或未知语义拒绝。 */
    Optional<Fact> verify(ChannelProfile profile,Map<String,List<String>> headers,byte[] payload);

    /** 仅保留已核实的渠道事实，内部请求号由平台反查。 */
    record Fact(String merchant,String externalNo,String eventId,String kind,String transactionNo,
                Long amount,String currency,Instant paidAt,String signatureVersion) {
        /** 隐藏交易流水和商户信息。 */
        @Override public String toString() { return "Fact[REDACTED]"; }
    }
}
