package com.lrj.trade.server.alipay;

import static com.lrj.trade.server.alipay.AlipayProtocol.*;
import com.lrj.trade.payment.PaymentNotificationVerifier;
import com.lrj.trade.payment.model.ChannelProfile;
import java.io.ByteArrayOutputStream;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.util.*;
import java.util.stream.Collectors;

/** 支付宝直连通知仅接收可确定归属的支付成功事实。 */
final class AlipayNotificationVerifier implements PaymentNotificationVerifier {
    private final AlipayBindings bindings;

    AlipayNotificationVerifier(AlipayBindings bindings) { this.bindings=bindings; }

    /** 只用服务端登记的通知路径定位租户。 */
    @Override public Optional<Long> tenant(String provider,String bindingRef) {
        var entry=bindings.get(bindingRef);
        return AlipayBindings.CODE.equals(provider) && entry!=null?Optional.of(entry.profile().tenantId()):Optional.empty();
    }

    /** 由原版本公钥验签，退款通知与不确定的关闭通知不得触发支付成功。 */
    @Override public Optional<Fact> verify(ChannelProfile profile,Map<String,List<String>> headers,byte[] payload) {
        try {
            var entry=bindings.get(profile.bindingRef());
            require(entry!=null && entry.profile().equals(profile) && payload.length<=65536);
            var types=headers.get("Content-Type");
            require(types!=null && types.size()==1 && !headers.containsKey("Content-Encoding")
                && types.getFirst().matches("(?i)application/x-www-form-urlencoded( *; *charset=utf-8)?"));
            var fields=new TreeMap<String,String>();
            for(String pair:new String(payload,StandardCharsets.ISO_8859_1).split("&",-1)) {
                int at=pair.indexOf('=');
                require(at>0 && fields.size()<128);
                String key=decode(pair.substring(0,at)),value=decode(pair.substring(at+1));
                require(key.matches("[a-zA-Z0-9_]{1,64}") && fields.putIfAbsent(key,value)==null);
            }
            require(RSA2.equals(fields.remove("sign_type")));
            String proof=fields.remove("sign");
            String content=fields.entrySet().stream().filter(e->!e.getValue().isEmpty())
                .map(e->e.getKey()+"="+e.getValue()).collect(Collectors.joining("&"));
            AlipayProtocol.verify(entry.platform(),content,proof);
            String merchant=profile.channelMerchantNo();
            require(entry.appId().equals(fields.get("app_id")) && merchant.equals(fields.get("seller_id"))
                && entry.appId().equals(fields.getOrDefault("auth_app_id",entry.appId()))
                && "utf-8".equalsIgnoreCase(fields.getOrDefault("charset","utf-8"))
                && CNY.equals(fields.getOrDefault("trans_currency",CNY))
                && Set.of("TRADE_SUCCESS","TRADE_FINISHED").contains(fields.get("trade_status"))
                && !fields.containsKey("gmt_refund") && !fields.containsKey("refund_fee"));
            String id=fields.get("notify_id"),external=fields.get("out_trade_no");
            require(id.matches("[A-Za-z0-9_.-]{1,180}") && external.matches("[0-9a-f]{32}"));
            return Optional.of(new Fact(merchant,external,"ali-notify-"+id,"RECEIVED",
                transaction(fields.get("trade_no")),minor(fields.get("total_amount")),CNY,instant(fields.get("gmt_payment")),RSA2));
        } catch(Exception invalid) { return Optional.empty(); }
    }

    // 严格解码一次。拒绝签名拼接歧义、无效 UTF-8 和控制字符。
    private String decode(String raw) throws java.nio.charset.CharacterCodingException {
        var bytes=new ByteArrayOutputStream();
        for(int i=0;i<raw.length();i++) {
            char c=raw.charAt(i);
            if(c=='%') {
                int high=Character.digit(raw.charAt(++i),16),low=Character.digit(raw.charAt(++i),16);
                require(high>=0 && low>=0);
                bytes.write(high*16+low);
            } else bytes.write(c=='+'?' ':c);
        }
        String value=StandardCharsets.UTF_8.newDecoder().decode(ByteBuffer.wrap(bytes.toByteArray())).toString();
        require(value.indexOf('&')<0 && value.chars().noneMatch(Character::isISOControl));
        return value;
    }
}
