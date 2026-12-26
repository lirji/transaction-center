package com.lrj.trade.server.wechat;

import static java.nio.charset.StandardCharsets.UTF_8;
import static com.lrj.trade.server.wechat.WechatBindings.JSON;
import com.lrj.trade.payment.PaymentNotificationVerifier.Fact;
import java.nio.ByteBuffer;
import java.security.*;
import java.time.*;
import java.util.*;
import tools.jackson.databind.JsonNode;

/** 回调和主动查询共用签名校验、商户归属和收款口径。 */
final class WechatProtocol {
    static final String RSA="WECHATPAY2-SHA256-RSA2048";
    static final String CNY="CNY";
    private WechatProtocol() {}

    static void require(boolean valid) {
        if(!valid) throw new IllegalArgumentException("微信支付证据不满足直连合同");
    }

    static String text(JsonNode node,String field) {
        var value=node.path(field);
        require(value.isString() && !value.asString().isBlank());
        return value.asString();
    }

    static long amount(JsonNode node,String field) {
        var value=node.path(field);
        require(value.isIntegralNumber() && value.canConvertToLong());
        long result=value.asLong();
        require(result>0 && result<=Integer.MAX_VALUE);
        return result;
    }

    static JsonNode json(byte[] bytes) throws java.nio.charset.CharacterCodingException {
        var value=JSON.readTree(UTF_8.newDecoder().decode(ByteBuffer.wrap(bytes)).toString());
        require(value!=null && value.isObject() && !value.has("code"));
        return value;
    }

    static String single(Map<String,List<String>> headers,String name) {
        var values=headers.get(name);
        require(values!=null && values.size()==1);
        return values.getFirst();
    }

    static String verify(WechatBindings.Entry entry,Clock clock,Map<String,List<String>> headers,byte[] bytes)
            throws GeneralSecurityException {
        String timestamp=single(headers,"Wechatpay-Timestamp"),nonce=single(headers,"Wechatpay-Nonce");
        String serial=single(headers,"Wechatpay-Serial"),proof=single(headers,"Wechatpay-Signature");
        require(timestamp.matches("[0-9]{10}") && Math.abs(clock.instant().getEpochSecond()-Long.parseLong(timestamp))<=300
            && nonce.matches("[A-Za-z0-9_-]{1,64}") && proof.length()==344 && entry.platforms().containsKey(serial)
            && !headers.containsKey("Content-Encoding") && (!headers.containsKey("Wechatpay-Signature-Type")
            || RSA.equals(single(headers,"Wechatpay-Signature-Type"))));
        Signature signature=Signature.getInstance("SHA256withRSA");
        signature.initVerify(entry.platforms().get(serial));
        signature.update((timestamp+"\n"+nonce+"\n").getBytes(UTF_8));
        signature.update(bytes);
        signature.update((byte)'\n');
        require(signature.verify(Base64.getDecoder().decode(proof)));
        return proof;
    }

    static void owner(WechatBindings.Entry entry,JsonNode body) {
        require(entry.appId().equals(text(body,"appid")) && entry.profile().channelMerchantNo().equals(text(body,"mchid"))
            && "NATIVE".equals(text(body,"trade_type")) && text(body,"out_trade_no").matches("[a-f0-9]{32}")
            && !body.has("sub_mchid") && !body.has("sp_mchid"));
    }

    static Fact receipt(WechatBindings.Entry entry,JsonNode body,String id) {
        owner(entry,body);
        String transaction=text(body,"transaction_id");
        require("SUCCESS".equals(text(body,"trade_state")) && transaction.matches("[0-9]{1,32}"));
        var money=body.path("amount");
        // 使用订单总额，优惠后的用户实付不能替代交易金额。
        require(CNY.equals(text(money,"currency")));
        return new Fact(entry.profile().channelMerchantNo(),text(body,"out_trade_no"),id,"RECEIVED",transaction,
            amount(money,"total"),CNY,OffsetDateTime.parse(text(body,"success_time")).toInstant(),RSA);
    }
}
