package com.lrj.trade.server;

import com.lrj.trade.core.Checks;
import com.lrj.trade.payment.PaymentRiskPort.Action;
import com.lrj.trade.payment.PaymentRiskPort.Decision;
import com.lrj.trade.payment.PaymentRiskProvider;
import com.lrj.trade.payment.model.RiskEvaluation;
import io.micrometer.core.instrument.MeterRegistry;
import java.net.URI;
import java.net.http.*;
import java.nio.ByteBuffer;
import java.time.*;
import java.util.*;
import java.util.concurrent.*;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.stereotype.Component;
import tools.jackson.core.StreamReadFeature;
import tools.jackson.databind.*;
import tools.jackson.databind.json.JsonMapper;

/** 固定风控网关适配器。只允许受审租户的机器身份，禁止使用买家令牌或自动推断银行账户。 */
@Component
@ConditionalOnProperty(name={"trade.worker.enabled","trade.payment.risk.enabled"},havingValue="true")
public final class RiskPlatformPaymentRiskProvider implements PaymentRiskProvider,AutoCloseable {
    private static final JsonMapper JSON=JsonMapper.builder()
        .enable(StreamReadFeature.STRICT_DUPLICATE_DETECTION)
        .enable(DeserializationFeature.FAIL_ON_TRAILING_TOKENS).build();
    private static final int MAX_BYTES=16384;
    private final URI endpoint;
    private final String token;
    private final long tenant;
    private final String source;
    private final int ttl;
    private final Clock clock;
    private final MeterRegistry meters;
    private final HttpClient client;

    /** 只在显式启用的 Worker 校验固定 HTTPS 源和机器令牌，避免将配置原文写进异常。 */
    @Autowired
    public RiskPlatformPaymentRiskProvider(@Value("${trade.payment.risk.origin:}") String origin,
            @Value("${trade.payment.risk.token:}") String token,@Value("${trade.payment.risk.tenant:0}") long tenant,
            @Value("${trade.payment.risk.source:}") String source,@Value("${trade.payment.risk.ttl-seconds:0}") int ttl,
            Clock clock,MeterRegistry meters) {
        this(checkedOrigin(origin),token,tenant,source,ttl,clock,meters);
    }

    private static URI checkedOrigin(String origin) {
        try {
            URI uri=URI.create(origin);
            if("https".equals(uri.getScheme()) && uri.getHost()!=null && uri.getUserInfo()==null
                && uri.getRawPath().isEmpty() && uri.getQuery()==null && uri.getFragment()==null
                && uri.getPort()!=0 && uri.getPort()<=65535) return uri;
        } catch(IllegalArgumentException ignored) { /* 不回显可能含凭据的地址。 */ }
        throw new IllegalArgumentException("支付风控要求固定 HTTPS 源");
    }

    // 包内构造仅供隔离 HTTP 合同测试注入回环源。
    RiskPlatformPaymentRiskProvider(URI origin,String token,long tenant,String source,int ttl,Clock clock,MeterRegistry meters) {
        if(tenant<=0 || ttl<1 || ttl>60 || !source.matches("[A-Za-z0-9_-]{1,64}")
            || !token.matches("[A-Za-z0-9._~-]{32,8192}"))
            throw new IllegalArgumentException("支付风控缺少有效租户、来源、机器令牌或许可窗口");
        endpoint=origin.resolve("/api/v1/risk/evaluations");
        this.token=token; this.tenant=tenant; this.source=source; this.ttl=ttl; this.clock=clock; this.meters=meters;
        client=HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(1)).followRedirects(HttpClient.Redirect.NEVER).build();
    }

    /** 总预算覆盖连接、响应头和分块响应体；迟到结果不能因重试重新获得完整有效期。 */
    @Override public Decision evaluate(RiskEvaluation e,Duration timeout) {
        long start=System.nanoTime();
        long budget=Math.min(timeout.toNanos(),TimeUnit.SECONDS.toNanos(3));
        if(tenant!=e.tenantId() || e.accountRef()==null || e.reviewRef()!=null || !"PENDING".equals(e.state()))
            return waitFor(e,"unbound");
        if(!clock.instant().isBefore(e.deadline()) || budget<=0) return waitFor(e,"expired");
        // 平台仅回显 txnId。将原四元组和受审映射绑定在同一稳定交易号内，重试不换号。
        String txn=Checks.hash("TRADE_RISK_V1",source,tenant,e.evaluationNo(),e.requestNo(),e.inputHash(),e.accountRef(),e.requestedAt());
        var body=Map.of("sourceId",source,"txnId",txn,"channel","API","bizType","PAYMENT",
            "accountNo",e.accountRef(),"amount",e.amount(),"currency",e.currency(),
            "eventTime",e.requestedAt().toString(),"transactionStatus","UNKNOWN");
        CompletableFuture<HttpResponse<byte[]>> pending=null;
        try {
            var request=HttpRequest.newBuilder(endpoint).timeout(Duration.ofNanos(budget))
                .header("Authorization","Bearer "+token).header("Content-Type","application/json")
                .header("X-Correlation-Id",e.evaluationNo())
                .POST(HttpRequest.BodyPublishers.ofByteArray(JSON.writeValueAsBytes(body))).build();
            pending=client.sendAsync(request,info->new LimitedBody());
            var response=pending.get(budget-(System.nanoTime()-start),TimeUnit.NANOSECONDS);
            if(response.statusCode()==401 || response.statusCode()==403) return waitFor(e,"unauthorized");
            if(response.statusCode()!=200) return waitFor(e,"unavailable");
            if(!response.headers().firstValue("Content-Type").orElse("").split(";",2)[0].trim().equalsIgnoreCase("application/json"))
                return waitFor(e,"invalid");
            var result=parse(e,txn,JSON.readTree(response.body()));
            if(System.nanoTime()-start>=budget) return waitFor(e,"timeout");
            count(result.action()==Action.WAIT?"review":result.action().name());
            return result;
        } catch(InterruptedException interrupted) {
            Thread.currentThread().interrupt();
            return waitFor(e,"interrupted");
        } catch(TimeoutException timeoutError) {
            return waitFor(e,"timeout");
        } catch(ExecutionException error) {
            return waitFor(e,error.getCause() instanceof HttpTimeoutException?"timeout":"unavailable");
        } catch(RuntimeException malformed) {
            return waitFor(e,"invalid");
        } finally {
            if(pending!=null && !pending.isDone()) pending.cancel(true);
            meters.timer("trade.payment.risk.duration").record(System.nanoTime()-start,TimeUnit.NANOSECONDS);
        }
    }

    private Decision parse(RiskEvaluation e,String txn,JsonNode json) {
        String decision=field(json,"decisionId"),rule=field(json,"ruleVersion"),model=field(json,"modelVersion");
        var hits=json.path("hitRules");
        var score=json.path("fraudScore");
        var cost=json.path("costMs");
        if(!txn.equals(field(json,"txnId")) || !UUID.fromString(decision).toString().equals(decision)
            || !hits.isArray() || !score.isNumber() || !(score.asDouble()>=0 && score.asDouble()<=1)
            || !cost.isIntegralNumber() || !cost.canConvertToLong() || cost.asLong()<0)
            throw new IllegalArgumentException();
        for(var hit:hits) if(!hit.isString() || hit.asString().startsWith("DEGRADED_")) throw new IllegalArgumentException();
        Action action=switch(field(json,"riskLevel")+"/"+field(json,"action")) {
            case "LOW/ALLOW" -> Action.ALLOW;
            case "REJECT/REJECT" -> Action.DENY;
            case "HIGH/REVIEW","MEDIUM/CHALLENGE" -> Action.WAIT;
            default -> throw new IllegalArgumentException();
        };
        // 网关幂等重放不提供 validUntil。只从本轮发起时间计算，严禁从收到响应时续期。
        Instant end=action==Action.ALLOW?e.requestedAt().plusSeconds(ttl):null;
        if(end!=null && (!clock.instant().isBefore(end) || end.isAfter(e.deadline())
            || "unavailable".equals(rule) || Set.of("unavailable","not-evaluated").contains(model)))
            throw new IllegalArgumentException();
        return new Decision(e.evaluationNo(),tenant,e.requestNo(),e.inputHash(),action,decision,rule,model,end);
    }

    private static String field(JsonNode json,String key) {
        var value=json.path(key);
        if(!value.isString() || value.asString().isBlank() || value.asString().length()>128) throw new IllegalArgumentException();
        return value.asString();
    }

    private Decision waitFor(RiskEvaluation e,String reason) {
        count(reason);
        return new Decision(e.evaluationNo(),e.tenantId(),e.requestNo(),e.inputHash(),Action.WAIT,null,null,null,null);
    }

    private void count(String result) { meters.counter("trade.payment.risk.requests","result",result).increment(); }

    /** 关闭进程内复用的 HTTP 客户端。 */
    @Override public void close() { client.shutdownNow(); }

    /** 即使服务未声明长度或使用分块响应，也在聚合前限制内存。 */
    private static final class LimitedBody implements HttpResponse.BodySubscriber<byte[]> {
        private final HttpResponse.BodySubscriber<byte[]> delegate=HttpResponse.BodySubscribers.ofByteArray();
        private Flow.Subscription subscription;
        private int remaining=MAX_BYTES;
        /** 返回受限聚合结果。 */
        @Override public CompletionStage<byte[]> getBody() { return delegate.getBody(); }
        /** 保存取消句柄。 */
        @Override public void onSubscribe(Flow.Subscription value) { subscription=value; delegate.onSubscribe(value); }
        /** 超限立即取消并拒绝解析。 */
        @Override public void onNext(List<ByteBuffer> chunks) {
            for(var chunk:chunks) {
                if(chunk.remaining()>remaining) {
                    subscription.cancel();
                    delegate.onError(new IllegalArgumentException("风控响应超限"));
                    return;
                }
                remaining-=chunk.remaining();
            }
            delegate.onNext(chunks);
        }
        /** 错误只供本次调用分类。 */
        @Override public void onError(Throwable error) { delegate.onError(error); }
        /** 完成原文接收。 */
        @Override public void onComplete() { delegate.onComplete(); }
    }
}
