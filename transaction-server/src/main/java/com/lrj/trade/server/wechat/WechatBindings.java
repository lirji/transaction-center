package com.lrj.trade.server.wechat;

import com.lrj.trade.payment.PaymentProductGate;
import com.lrj.trade.payment.model.ChannelProfile;
import com.lrj.trade.payment.model.PaymentRoute;
import java.nio.file.*;
import java.security.*;
import java.security.interfaces.RSAKey;
import java.security.spec.*;
import java.util.*;
import javax.crypto.SecretKey;
import javax.crypto.spec.SecretKeySpec;
import tools.jackson.core.StreamReadFeature;
import tools.jackson.databind.*;
import tools.jackson.databind.json.JsonMapper;

/** 微信直连隔离目录。通知绑定永久归属原版本，公钥轮换允许短期并存。 */
final class WechatBindings implements PaymentProductGate.Registration {
    static final String CODE=PaymentProductGate.WECHAT_NATIVE;
    static final JsonMapper JSON=JsonMapper.builder().enable(StreamReadFeature.STRICT_DUPLICATE_DETECTION)
        .disable(MapperFeature.ALLOW_COERCION_OF_SCALARS)
        .enable(DeserializationFeature.FAIL_ON_TRAILING_TOKENS,DeserializationFeature.FAIL_ON_UNKNOWN_PROPERTIES).build();
    private final Map<String,Entry> routes;

    /** API 只持解密材料，签名私钥限定在 Worker。 */
    record Entry(ChannelProfile profile,String appId,String serial,Map<String,PublicKey> platforms,
                 SecretKey decryption,PrivateKey signer,boolean createEnabled) {
        /** 禁止记录密钥和商户。 */
        @Override public String toString() { return "WechatBinding[REDACTED]"; }
    }

    /** 绑定使用独立测试文件，禁止明文密钥出现在应用配置。 */
    private record Config(long tenantId,long channelId,long version,String bindingRef,String appRef,String credentialRef,
            String appId,String merchant,String serial,Map<String,String> platforms,String apiV3Key,
            String merchantPrivateKey,boolean createEnabled) {
        /** 配置不进入错误上下文。 */
        @Override public String toString() { return "WechatConfig[REDACTED]"; }
    }

    private WechatBindings(Map<String,Entry> entries) { routes=Map.copyOf(entries); }

    static WechatBindings load(String file,boolean worker) {
        try(var stream=Files.newInputStream(Path.of(file))) {
            byte[] bytes=stream.readNBytes(262145);
            if(bytes.length>262144) throw invalid();
            var configs=JSON.readValue(bytes,Config[].class);
            if(configs.length<1 || configs.length>32) throw invalid();
            var entries=new HashMap<String,Entry>();
            var versions=new HashSet<String>();
            var factory=KeyFactory.getInstance("RSA");
            for(var c:configs) {
                if(c.tenantId()<1 || c.channelId()<1 || c.version()<1
                    || !versions.add(c.tenantId()+"/"+c.channelId()+"/"+c.version())
                    || !c.bindingRef().matches("[A-Za-z0-9_-]{16,64}") || !c.appRef().matches("[A-Za-z0-9_:/.-]{1,255}")
                    || !c.credentialRef().matches("vault:[A-Za-z0-9_:/.-]{1,249}")
                    || !c.merchant().matches("[0-9]{1,32}") || !c.appId().matches("wx[a-zA-Z0-9]{16}")
                    || !c.serial().matches("[A-F0-9]{1,64}") || !c.apiV3Key().matches("[a-zA-Z0-9]{32}")
                    || worker!=(c.merchantPrivateKey()!=null) || c.platforms().isEmpty() || c.platforms().size()>2) throw invalid();
                var signer=worker?factory.generatePrivate(new PKCS8EncodedKeySpec(Base64.getDecoder().decode(c.merchantPrivateKey()))):null;
                if(worker && ((RSAKey)signer).getModulus().bitLength()!=2048) throw invalid();
                var keys=new HashMap<String,PublicKey>();
                for(var pair:c.platforms().entrySet()) {
                    var key=factory.generatePublic(new X509EncodedKeySpec(Base64.getDecoder().decode(pair.getValue())));
                    if(!pair.getKey().matches("PUB_KEY_ID_[0-9]{1,64}") || ((RSAKey)key).getModulus().bitLength()!=2048
                        || worker && ((RSAKey)signer).getModulus().equals(((RSAKey)key).getModulus())) throw invalid();
                    keys.put(pair.getKey(),key);
                }
                var profile=new ChannelProfile(c.tenantId(),c.channelId(),c.version(),c.bindingRef(),"TEST",c.appRef(),
                    c.credentialRef(),CODE,CODE,c.merchant());
                var secret=new SecretKeySpec(c.apiV3Key().getBytes(java.nio.charset.StandardCharsets.US_ASCII),"AES");
                var entry=new Entry(profile,c.appId(),c.serial(),Map.copyOf(keys),secret,signer,c.createEnabled());
                if(entries.putIfAbsent(c.bindingRef(),entry)!=null) throw invalid();
            }
            return new WechatBindings(entries);
        } catch(Exception error) { throw invalid(); }
    }

    private static IllegalArgumentException invalid() { return new IllegalArgumentException("微信模拟绑定配置无效"); }

    Entry get(String ref) { return ref==null?null:routes.get(ref); }

    /** 受理与首次派发均核对完整产品版本。 */
    @Override public boolean accepts(ChannelProfile profile) {
        var e=get(profile.bindingRef());
        return e!=null && e.createEnabled() && profile.equals(e.profile());
    }

    Entry resolve(PaymentRoute route) {
        if(route==null || route.externalNo()==null || !route.externalNo().matches("[a-f0-9]{32}")) return null;
        var e=get(route.bindingRef());
        if(e==null) return null;
        var p=e.profile();
        return p.tenantId()==route.tenantId() && p.channelId()==route.channelId() && p.bindingVersion()==route.bindingVersion()
            && p.environment().equals(route.environment()) && p.productCode().equals(route.productCode())
            && p.appRef().equals(route.appRef()) && p.credentialVersionRef().equals(route.credentialVersionRef())?e:null;
    }
}
