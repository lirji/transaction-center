package com.lrj.trade.server.alipay;

import com.lrj.trade.payment.PaymentProductGate;
import com.lrj.trade.payment.model.ChannelProfile;
import com.lrj.trade.payment.model.PaymentRoute;
import java.net.URI;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.*;
import java.security.interfaces.RSAKey;
import java.security.spec.*;
import java.util.*;
import tools.jackson.core.StreamReadFeature;
import tools.jackson.databind.DeserializationFeature;
import tools.jackson.databind.json.JsonMapper;

/** 沙箱单商户直连产品目录。按通知引用定位原版本，不允许用新商户或新密钥兜底。 */
final class AlipayBindings implements PaymentProductGate.Registration {
    static final String CODE=PaymentProductGate.ALIPAY_QR;
    static final JsonMapper JSON=JsonMapper.builder().enable(StreamReadFeature.STRICT_DUPLICATE_DETECTION)
        .disable(tools.jackson.databind.MapperFeature.ALLOW_COERCION_OF_SCALARS)
        .enable(DeserializationFeature.FAIL_ON_TRAILING_TOKENS,DeserializationFeature.FAIL_ON_UNKNOWN_PROPERTIES).build();
    private final Map<String,Entry> routes;

    /** 每个版本独立登记。API 进程禁止装载应用私钥。 */
    record Entry(ChannelProfile profile,String appId,String notifyUrl,PublicKey platform,PrivateKey signer,boolean createEnabled) {
        /** 不输出认证材料。 */
        @Override public String toString() { return "AlipayBinding[REDACTED]"; }
    }

    /** 只读取由部署方提供的只读文件，键值不经过 Spring 属性展开或日志。 */
    private record Config(long tenantId,long channelId,long version,String bindingRef,String appRef,String credentialRef,
                          String appId,String sellerId,String notifyOrigin,String platformPublicKey,String appPrivateKey,boolean createEnabled) {
        /** 禁止配置进入异常上下文。 */
        @Override public String toString() { return "AlipayConfig[REDACTED]"; }
    }

    AlipayBindings(List<Entry> entries) {
        Map<String,Entry> map=new HashMap<>();
        for(var entry:entries) {
            if(map.putIfAbsent(entry.profile().bindingRef(),entry)!=null) throw invalid();
        }
        if(map.isEmpty() || map.size()>32) throw invalid();
        routes=Map.copyOf(map);
    }

    static AlipayBindings load(String file,boolean worker) {
        try(var input=Files.newInputStream(Path.of(file))) {
            byte[] bytes=input.readNBytes(262145);
            if(bytes.length>262144) throw invalid();
            var configs=JSON.readValue(bytes,Config[].class);
            List<Entry> entries=new ArrayList<>();
            var factory=KeyFactory.getInstance("RSA");
            Set<String> versions=new HashSet<>();
            for(var c:configs) {
                var origin=URI.create(c.notifyOrigin());
                if(c.tenantId()<1 || c.channelId()<1 || c.version()<1
                    || !versions.add(c.tenantId()+"/"+c.channelId()+"/"+c.version())
                    || !c.appId().matches("[0-9]{16}") || !c.sellerId().matches("[0-9]{16}")
                    || !c.bindingRef().matches("[A-Za-z0-9_-]{16,64}") || !c.appRef().matches("[A-Za-z0-9_:/.-]{1,255}")
                    || !c.credentialRef().matches("vault:[A-Za-z0-9_:/.-]{1,249}")
                    || !"https".equals(origin.getScheme()) || origin.getHost()==null || origin.getUserInfo()!=null
                    || !origin.getRawPath().isEmpty() || origin.getQuery()!=null || origin.getFragment()!=null
                    || origin.getPort()==0 || origin.getPort()>65535 || worker!=(c.appPrivateKey()!=null)) throw invalid();
                var key=factory.generatePublic(new X509EncodedKeySpec(Base64.getDecoder().decode(c.platformPublicKey())));
                var signer=worker?factory.generatePrivate(new PKCS8EncodedKeySpec(Base64.getDecoder().decode(c.appPrivateKey()))):null;
                if(((RSAKey)key).getModulus().bitLength()<2048 || (worker && (((RSAKey)signer).getModulus().bitLength()<2048
                    || ((RSAKey)key).getModulus().equals(((RSAKey)signer).getModulus())))) throw invalid();
                var profile=new ChannelProfile(c.tenantId(),c.channelId(),c.version(),c.bindingRef(),"SANDBOX",c.appRef(),
                    c.credentialRef(),CODE,CODE,c.sellerId());
                entries.add(new Entry(profile,c.appId(),origin+"/callbacks/v1/"+CODE+"/"+c.bindingRef()+"/payment",
                    key,signer,c.createEnabled()));
            }
            return new AlipayBindings(entries);
        } catch(Exception failure) { throw invalid(); }
    }

    private static IllegalArgumentException invalid() { return new IllegalArgumentException("支付宝沙箱绑定或密钥配置无效"); }

    Entry get(String ref) { return routes.get(ref); }

    /** 只有当前允许新增的完整绑定才能取得支付许可。 */
    @Override public boolean accepts(ChannelProfile profile) {
        var entry=get(profile.bindingRef());
        return entry!=null && entry.createEnabled() && profile.equals(entry.profile());
    }

    Entry resolve(PaymentRoute route) {
        if(route==null || route.bindingRef()==null || route.externalNo()==null || !route.externalNo().matches("[0-9a-f]{32}")) return null;
        var entry=get(route.bindingRef());
        if(entry==null) return null;
        var p=entry.profile();
        return p.tenantId()==route.tenantId() && p.channelId()==route.channelId() && p.bindingVersion()==route.bindingVersion()
            && p.environment().equals(route.environment()) && p.productCode().equals(route.productCode())
            && p.appRef().equals(route.appRef()) && p.credentialVersionRef().equals(route.credentialVersionRef())?entry:null;
    }
}
