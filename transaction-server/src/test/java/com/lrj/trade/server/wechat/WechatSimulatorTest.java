package com.lrj.trade.server.wechat;

import com.lrj.trade.core.TraceContext;
import static com.lrj.trade.server.wechat.WechatFixture.*;
import static org.junit.jupiter.api.Assertions.*;
import com.lrj.trade.payment.*;
import com.lrj.trade.payment.model.*;
import com.lrj.trade.refund.*;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import java.nio.file.*;
import java.time.*;
import java.util.*;
import org.junit.jupiter.api.*;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.boot.test.context.runner.ApplicationContextRunner;

class WechatSimulatorTest {
    static final Instant NOW=Instant.parse("2026-09-07T00:00:00Z");
    static final Duration TIMEOUT=Duration.ofSeconds(3);
    static final String REF="wx_test_123456789",NUMBER="c".repeat(32);
    final PaymentRoute route=new PaymentRoute(1,2,1,REF,"TEST","app","vault:wx/1",CODE,NUMBER,NOW.plusSeconds(120),3,4,"return");
    final PaymentDispatch plan=new PaymentDispatch("CREATE","request",CODE,MERCHANT,"vault:wx/1",123,"CNY",null,1,route,1);
    @TempDir Path dir;
    WechatFixture f;
    ChannelProfile profile;

    @BeforeEach void setup() throws Exception {
        f=new WechatFixture();
        f.install(1,2,REF,NOW,dir);
        profile=f.bindings.get(REF).profile();
    }

    @Test void onlyWorkerMaySignAndHistoricalBindingSurvivesFreeze() throws Exception {
        var file=dir.resolve("role.json");
        var runner=new ApplicationContextRunner().withUserConfiguration(WechatSimulatorConfiguration.class)
            .withBean(Clock.class,Clock::systemUTC).withBean(SimpleMeterRegistry.class,SimpleMeterRegistry::new);
        runner.withPropertyValues("trade.worker.enabled=true").run(c->assertTrue(c.getBeansOfType(PaymentChannelAdapter.class).isEmpty()));
        var enabled=runner.withPropertyValues("trade.wechat.simulator.enabled=true","trade.wechat.simulator.file="+file);
        var api=f.config(1,2,REF,false);
        api.put("createEnabled",false);
        Files.write(file,WechatBindings.JSON.writeValueAsBytes(List.of(api)));
        enabled.run(c->{
            assertTrue(c.getBeansOfType(WechatGateway.class).isEmpty());
            var b=c.getBean(WechatBindings.class);
            assertFalse(b.accepts(profile));
            assertNotNull(b.resolve(route));
            assertEquals(1L,c.getBean(PaymentNotificationVerifier.class).tenant(CODE,REF).orElseThrow());
        });
        assertThrows(IllegalArgumentException.class,()->WechatBindings.load(file.toString(),true));
        var worker=f.config(1,2,REF,true);
        Files.write(file,WechatBindings.JSON.writeValueAsBytes(List.of(worker)));
        assertThrows(IllegalArgumentException.class,()->WechatBindings.load(file.toString(),false));
        enabled.withPropertyValues("trade.worker.enabled=true","trade.wechat.simulator.port=19100").run(c->{
            assertTrue(c.getBean(PaymentChannelAdapter.class).supportsRoute(route));
            assertFalse(c.getBean(RefundChannelAdapter.class).supportsSafeCreateReplay());
        });
        Files.write(file,WechatBindings.JSON.writeValueAsBytes(List.of(worker,worker)));
        assertThrows(IllegalArgumentException.class,()->WechatBindings.load(file.toString(),true));
        assertThrows(IllegalArgumentException.class,()->new WechatGateway(f.clock,new SimpleMeterRegistry(),0));
    }

    @Test void oldAndNewPlatformKeysRequireFreshSignatureAndAuthenticatedCiphertext() throws Exception {
        var paid=f.paid(NUMBER,123);
        byte[] raw=f.notification(paid,"transaction");
        long now=NOW.getEpochSecond();
        for(boolean old:List.of(true,false)) {
            var headers=f.headers(raw,now,old);
            var fact=f.verify(profile,headers,raw).orElseThrow();
            assertEquals(123L,fact.amount());
            assertEquals(NOW,fact.paidAt());
            assertEquals(TRANSACTION,fact.transactionNo());
            assertTrue(f.verify(profile,f.headers(raw,now-301,old),raw).isEmpty());
            assertTrue(f.verify(profile,f.headers(raw,now+301,old),raw).isEmpty());
            headers.put("Wechatpay-Serial",List.of("PUB_KEY_ID_102"));
            assertTrue(f.verify(profile,headers,raw).isEmpty());
            headers.put("Wechatpay-Serial",List.of(KEY,KEY));
            assertTrue(f.verify(profile,headers,raw).isEmpty());
        }
        var invalid=f.notification(paid,"changed");
        assertTrue(f.verify(profile,f.headers(invalid,now,false),invalid).isEmpty());
        var headers=f.headers(raw,now,false);
        raw[1]^=1;
        assertTrue(f.verify(profile,headers,raw).isEmpty());
    }

    @Test void signedForeignMerchantProductOrNonIntegralMoneyDoesNotPass() throws Exception {
        for(var entry:Map.<String,Object>of("appid","wrong","mchid","other","trade_type","JSAPI","trade_state","REFUND",
            "transaction_id","", "out_trade_no","other","amount",Map.of("currency","CNY","total",1.2),
            "sub_mchid","other","success_time","2026-01-01").entrySet()) {
            var paid=f.paid(NUMBER,123);
            paid.put(entry.getKey(),entry.getValue());
            var raw=f.notification(paid,"transaction");
            assertTrue(f.verify(profile,f.headers(raw,NOW.getEpochSecond(),false),raw).isEmpty(),entry.getKey());
        }
        assertTrue(f.tenant("ALIPAY_QR",REF).isEmpty());
        assertFalse(new PaymentProductGate(List.of()).allows(CODE,"CNY",123,List.of(profile)));
        var gate=new PaymentProductGate(List.of(f));
        assertFalse(gate.allows(CODE,"USD",123,List.of(profile)));
        assertFalse(gate.allows(CODE,"CNY",2147483648L,List.of(profile)));
        assertTrue(gate.allows(CODE,"CNY",123,List.of(profile)));
    }

    @Test void noCloseEvidenceUntilOriginalOrderQueryConfirmsClosed() throws Exception {
        try(var s=f.server();var scope=TraceContext.open(null)) {
            var unknown=PaymentChannelAdapter.State.UNKNOWN;
            assertEquals(unknown,s.adapter.execute(plan.withFence("CREATE",0),TIMEOUT).state());
            assertEquals(unknown,s.adapter.execute(plan.withFence("CLOSE",0),TIMEOUT).state());
            assertTrue(s.paths.isEmpty());
            assertEquals(QR,s.adapter.execute(plan,TIMEOUT).qr().value());
            assertEquals(PaymentChannelAdapter.State.PENDING,s.adapter.execute(plan.withFence("CLOSE",2),TIMEOUT).state());
            var query=plan.withFence("QUERY",3);
            for(String state:List.of("USERPAYING","NOTPAY","REFUND")) {
                s.status=state;
                assertEquals(PaymentChannelAdapter.State.PENDING,s.adapter.execute(query,TIMEOUT).state());
            }
            s.status="CLOSED";
            assertEquals("CLOSED",s.adapter.execute(query,TIMEOUT).evidence().kind());
            s.corrupt=true;
            assertEquals(unknown,s.adapter.execute(query,TIMEOUT).state());
            assertFalse(s.adapter.supportsSafeCloseReplay());
            assertFalse(s.adapter.supportsSafeCreateReplay());
            assertEquals(s.paths.size(),s.traces.size());
            assertEquals(s.traces.size(),s.traces.stream().distinct().count());
            for(var value:s.traces) {
                var child=TraceContext.parse(value);
                assertEquals(TraceContext.current().traceId(),child.traceId());
                assertNotEquals(TraceContext.current().spanId(),child.spanId());
            }
        }
    }

    @Test void lostCreateResponseRecoversOnlyByOriginalNumber() throws Exception {
        try(var s=f.server()) {
            s.delay=450;
            assertEquals(PaymentChannelAdapter.State.UNKNOWN,s.adapter.execute(plan,Duration.ofMillis(250)).state());
            s.delay=0;
            var evidence=s.adapter.execute(plan.withFence("QUERY",2),TIMEOUT).evidence();
            assertEquals("RECEIVED",evidence.kind());
            assertEquals(123L,evidence.amount());
            assertEquals(List.of("/v3/pay/transactions/native","/v3/pay/transactions/out-trade-no/"+NUMBER+"?mchid="+MERCHANT),s.paths);
        }
    }

    @Test void missingOriginalTotalOrWrongVersionPreventsRefundSubmission() throws Exception {
        try(var s=f.server()) {
            var binding=new PaymentChannelBindingPort.Binding(1,4,"2",CODE,MERCHANT,"CNY","vault:wx/1",1,route);
            var wrong=new PaymentChannelBindingPort.Binding(1,4,"2",CODE,MERCHANT,"CNY","vault:wx/1",2,route);
            for(Long total:Arrays.asList(null,29L,123L)) {
                var create=new RefundExecutionPort.Plan(1,"refund","MRF-1","receipt","4",CODE,MERCHANT,TRANSACTION,30,"CNY","CREATE",total);
                assertEquals(RefundChannelAdapter.State.UNKNOWN,s.refunds.execute(create,Objects.equals(total,123L)?wrong:binding,TIMEOUT).state());
            }
            assertTrue(s.paths.isEmpty());
        }
    }
}
