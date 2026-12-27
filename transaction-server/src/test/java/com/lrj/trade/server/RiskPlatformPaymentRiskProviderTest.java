package com.lrj.trade.server;

import com.lrj.trade.payment.PaymentRiskPort.Action;
import com.lrj.trade.payment.model.RiskEvaluation;
import com.sun.net.httpserver.HttpServer;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.time.*;
import java.util.*;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;
import static org.junit.jupiter.api.Assertions.*;

/** 真实回环 HTTP 验证严格解析、权限、原号重放和响应时限，测试端不持有生产密钥。 */
class RiskPlatformPaymentRiskProviderTest {
    static final Instant NOW=Instant.parse("2026-09-07T08:00:00.123Z");

    static final class Gateway implements AutoCloseable {
        final String token=UUID.randomUUID().toString();
        final String decision=UUID.randomUUID().toString();
        final HttpServer server;
        final AtomicInteger calls=new AtomicInteger();
        volatile String mode="ALLOW";
        volatile String trace;
        volatile String auth;
        volatile JsonNode request;
        final SimpleMeterRegistry meters=new SimpleMeterRegistry();
        Gateway() throws Exception {
            server=HttpServer.create(new InetSocketAddress("127.0.0.1",0),4);
            server.createContext("/api/v1/risk/evaluations",exchange->{
                try(exchange) {
                    calls.incrementAndGet();
                    trace=exchange.getRequestHeaders().getFirst("traceparent");
                    auth=exchange.getRequestHeaders().getFirst("Authorization");
                    request=JsonMapper.builder().build().readTree(exchange.getRequestBody().readAllBytes());
                    String txn=request.path("txnId").asString();
                    String type=mode;
                    String level=switch(type) {
                        case "REJECT"->"REJECT";
                        case "REVIEW"->"HIGH";
                        case "CHALLENGE"->"MEDIUM";
                        default->"LOW";
                    };
                    String action=Set.of("REJECT","REVIEW","CHALLENGE","UNSUPPORTED").contains(type)?type:"ALLOW";
                    String result="""
                        {"decisionId":"%s","txnId":"%s","riskLevel":"%s","action":"%s","fraudScore":0.1,
                         "hitRules":[],"ruleVersion":"r1","modelVersion":"m1","costMs":10}
                        """.formatted(decision,txn,level,action);
                    result=switch(type) {
                        case "MISMATCH" -> result.replace(txn,"wrong");
                        case "DEGRADED" -> result.replace("[]","[\"DEGRADED_ENGINE_UNAVAILABLE\"]");
                        case "DUPLICATE" -> result.replace("{","{\"action\":\"REJECT\",");
                        case "OVERSIZE" -> result+" ".repeat(20000);
                        case "CONFLICT" -> result.replace("LOW","HIGH");
                        case "TRAILING" -> result+"{}";
                        default -> result;
                    };
                    exchange.getResponseHeaders().set("Content-Type","application/json");
                    if(type.equals("REDIRECT")) exchange.getResponseHeaders().set("Location","/api/v1/risk/evaluations");
                    exchange.sendResponseHeaders(type.equals("FORBIDDEN")?403:type.equals("REDIRECT")?307:200,0);
                    if("SLOW".equals(type)) {
                        try { Thread.sleep(1200); } catch(InterruptedException ignored) { Thread.currentThread().interrupt(); }
                    }
                    exchange.getResponseBody().write(result.getBytes(StandardCharsets.UTF_8));
                }
            });
            server.start();
        }
        RiskPlatformPaymentRiskProvider provider(long tenant,Clock clock) {
            return new RiskPlatformPaymentRiskProvider(URI.create("http://127.0.0.1:"+server.getAddress().getPort()),
                token,tenant,"trade-test",45,clock,meters);
        }
        @Override public void close() { server.stop(0); meters.close(); }
    }

    private RiskEvaluation input(long tenant,String account) {
        return new RiskEvaluation("risk",tenant,"2","request","3","4","TEST","merchant",100,"CNY","hash",
            "PENDING",null,null,null,null,NOW,NOW.plusSeconds(300),account,null,null,null);
    }

    @Test void originalMappingNeverUsesMemberNumberAndNeverRenewsApproval() throws Exception {
        try(var gateway=new Gateway();var provider=gateway.provider(1,Clock.fixed(NOW.plusSeconds(7),ZoneOffset.UTC))) {
            var e=input(1,"acct_alias_1");
            try(var scope=com.lrj.trade.core.TraceContext.open(TraceContextTest.PARENT)) {
                provider.evaluate(e,Duration.ofSeconds(3));
                var child=com.lrj.trade.core.TraceContext.parse(gateway.trace);
                assertEquals(com.lrj.trade.core.TraceContext.current().traceId(),child.traceId());
                assertTrue(child.sampled());
            }
            var result=provider.evaluate(e,Duration.ofSeconds(3));
            assertEquals(Action.ALLOW,result.action());
            assertEquals(NOW.plusSeconds(45),result.validUntil());
            assertEquals("Bearer "+gateway.token,gateway.auth);
            var body=gateway.request;
            assertEquals("acct_alias_1",body.path("accountNo").asString());
            assertEquals(100,body.path("amount").asLong());
            assertEquals("PAYMENT",body.path("bizType").asString());
            assertFalse(body.has("memberId")); assertFalse(body.has("deviceId")); assertFalse(body.has("ip"));
            assertEquals(result,provider.evaluate(e,Duration.ofSeconds(3)));
            assertEquals(body,gateway.request);
            gateway.mode="REJECT";
            assertEquals(Action.DENY,provider.evaluate(e,Duration.ofSeconds(3)).action());
            for(String action:List.of("REVIEW","CHALLENGE")) {
                gateway.mode=action;
                var review=provider.evaluate(e,Duration.ofSeconds(3));
                assertEquals(Action.WAIT,review.action()); assertEquals(gateway.decision,review.decisionId());
            }
        }
    }

    @Test void unauthorizedDegradedAmbiguousOrSlowNeverAllows() throws Exception {
        try(var gateway=new Gateway();var provider=gateway.provider(1,Clock.fixed(NOW,ZoneOffset.UTC))) {
            var e=input(1,"account-alias");
            for(var wrong:List.of(input(2,"account-alias"),input(1,null)))
                assertEquals(Action.WAIT,provider.evaluate(wrong,Duration.ofSeconds(3)).action());
            assertEquals(0,gateway.calls.get());
            for(String mode:List.of("FORBIDDEN","MISMATCH","DUPLICATE","CONFLICT","UNSUPPORTED","REDIRECT","OVERSIZE","DEGRADED","TRAILING")) {
                gateway.mode=mode;
                int before=gateway.calls.get();
                var decision=provider.evaluate(e,Duration.ofSeconds(3));
                assertEquals(Action.WAIT,decision.action(),mode);
                assertNull(decision.decisionId(),mode);
                assertEquals(before+1,gateway.calls.get());
            }
            gateway.mode="SLOW";
            assertTimeout(Duration.ofMillis(900),()->{
                assertEquals(Action.WAIT,provider.evaluate(e,Duration.ofMillis(150)).action());
            });
        }
    }

    @Test void replayAtDeadlineAndUnsafeConfigurationAreRejected() throws Exception {
        try(var gateway=new Gateway();var provider=gateway.provider(1,Clock.fixed(NOW.plusSeconds(45),ZoneOffset.UTC))) {
            assertEquals(Action.WAIT,provider.evaluate(input(1,"account-alias"),Duration.ofSeconds(3)).action());
            for(String url:List.of("http://localhost","https://user@host","https://host/custom","https://host?q=1"))
                assertThrows(IllegalArgumentException.class,()->new RiskPlatformPaymentRiskProvider(url,gateway.token,
                    1,"trade-test",45,Clock.systemUTC(),gateway.meters));
        }
    }
}
