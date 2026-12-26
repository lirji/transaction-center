package com.lrj.trade.server.alipay;

import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.security.*;
import java.time.*;
import java.time.format.DateTimeFormatter;
import java.time.format.ResolverStyle;
import java.util.Base64;
import tools.jackson.databind.JsonNode;

/** 当面付直连人民币协议。使用 JCA 标准签名接口，不接受运行时算法协商。 */
final class AlipayProtocol {
    static final String CNY="CNY";
    static final String RSA2="RSA2";
    static final String V3="ALIPAY-SHA256withRSA";
    static final ZoneId ZONE=ZoneId.of("Asia/Shanghai");
    static final DateTimeFormatter TIME=DateTimeFormatter.ofPattern("uuuu-MM-dd HH:mm:ss").withResolverStyle(ResolverStyle.STRICT);
    private AlipayProtocol() {}

    static void require(boolean condition) {
        if(!condition) throw new IllegalArgumentException("支付宝沙箱响应不满足交易合同");
    }

    static String text(JsonNode body,String field) {
        var value=body.path(field);
        require(value.isString() && !value.asString().isBlank());
        return value.asString();
    }

    static String yuan(long minor) {
        require(minor>0 && minor<=9007199254740991L);
        return BigDecimal.valueOf(minor,2).toPlainString();
    }

    static long minor(String value) {
        require(value!=null && value.matches("(0|[1-9][0-9]{0,13})([.][0-9]{1,2})?"));
        long result=new BigDecimal(value).movePointRight(2).longValueExact();
        require(result>0 && result<=9007199254740991L);
        return result;
    }

    static String transaction(String value) {
        require(value!=null && value.matches("[0-9]{1,64}"));
        return value;
    }

    static Instant instant(String value) { return LocalDateTime.parse(value,TIME).atZone(ZONE).toInstant(); }

    static String sign(PrivateKey key,String content) throws GeneralSecurityException {
        var rsa=Signature.getInstance("SHA256withRSA");
        rsa.initSign(key);
        rsa.update(content.getBytes(StandardCharsets.UTF_8));
        return Base64.getEncoder().encodeToString(rsa.sign());
    }

    static void verify(PublicKey key,String content,String encoded) throws GeneralSecurityException {
        var rsa=Signature.getInstance("SHA256withRSA");
        rsa.initVerify(key);
        rsa.update(content.getBytes(StandardCharsets.UTF_8));
        require(rsa.verify(Base64.getDecoder().decode(encoded)));
    }
}
