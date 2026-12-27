package com.lrj.trade.server.alipay;

import com.lrj.trade.core.TraceContext;
import static com.lrj.trade.server.alipay.AlipayFixture.*;
import static org.junit.jupiter.api.Assertions.*;
import com.lrj.trade.payment.*;
import com.lrj.trade.payment.model.*;
import com.lrj.trade.refund.*;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import java.nio.file.*;
import java.time.*;
import java.util.*;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.boot.test.context.runner.ApplicationContextRunner;

class AlipaySandboxTest {
    final Instant now=Instant.parse("2026-09-07T00:00:00Z");
    final Duration timeout=Duration.ofSeconds(3);
    final String ref="sandbox_123456789",external="a".repeat(32);
    final PaymentRoute route=new PaymentRoute(1,2,1,ref,"SANDBOX","app","vault:ali/1",CODE,external,now.plusSeconds(90),3,4,"return");
    final PaymentDispatch plan=new PaymentDispatch("CREATE","request",CODE,SELLER,"vault:ali/1",123,"CNY",null,1,route,1);
    final AlipayFixture f=new AlipayFixture();
    final String original="\"out_trade_no\":\""+external+"\",\"trade_no\":\"123\"";

    AlipaySandboxTest() throws Exception { f.install(1,2,ref); }

    @Test void rolesAndCredentialRotation(@TempDir Path dir) throws Exception {
        var config=new HashMap<String,Object>(Map.of("tenantId",1,"channelId",2,"version",1,"bindingRef",ref,"appRef","app",
            "credentialRef","vault:ali/1","appId",APP,"sellerId",SELLER,"notifyOrigin","https://shop.test",
            "platformPublicKey",Base64.getEncoder().encodeToString(f.platform.getPublic().getEncoded())));
        Path file=dir.resolve("sandbox.json");
        var runner=new ApplicationContextRunner().withUserConfiguration(AlipaySandboxConfiguration.class)
            .withBean(Clock.class,Clock::systemUTC).withBean(SimpleMeterRegistry.class,SimpleMeterRegistry::new);
        runner.withPropertyValues("trade.worker.enabled=true").run(c->assertTrue(c.getBeansOfType(PaymentChannelAdapter.class).isEmpty()));
        var enabled=runner.withPropertyValues("trade.alipay.sandbox.enabled=true","trade.alipay.sandbox.file="+file);
        config.put("createEnabled",false);
        Files.write(file,AlipayBindings.JSON.writeValueAsBytes(List.of(config)));
        enabled.run(c->{
            assertTrue(c.getBeansOfType(AlipayGateway.class).isEmpty());
            var b=c.getBean(AlipayBindings.class);
            assertFalse(b.accepts(b.get(ref).profile()));
            assertNotNull(b.resolve(route));
            assertEquals(1L,c.getBean(PaymentNotificationVerifier.class).tenant(CODE,ref).orElseThrow());
        });
        assertThrows(IllegalArgumentException.class,()->AlipayBindings.load(file.toString(),true));
        config.put("appPrivateKey",Base64.getEncoder().encodeToString(f.app.getPrivate().getEncoded()));
        config.put("createEnabled",true);
        Files.write(file,AlipayBindings.JSON.writeValueAsBytes(List.of(config)));
        assertThrows(IllegalArgumentException.class,()->AlipayBindings.load(file.toString(),false));
        enabled.withPropertyValues("trade.worker.enabled=true").run(c->{
            assertTrue(c.getBean(PaymentChannelAdapter.class).supportsRoute(route));
            assertFalse(c.getBean(RefundChannelAdapter.class).supportsSafeCreateReplay());
        });
        Files.write(file,AlipayBindings.JSON.writeValueAsBytes(List.of(config,config)));
        assertThrows(IllegalArgumentException.class,()->AlipayBindings.load(file.toString(),true));
    }

    @Test void signedFormRequiresExactOwnershipAmountAndUniqueFields() throws Exception {
        var headers=Map.of("Content-Type",List.of("application/x-www-form-urlencoded"));
        var p=f.bindings.get(ref).profile();
        String good=f.form(external,123,now,Map.of());
        var fact=f.verify(p,headers,good.getBytes()).orElseThrow();
        assertEquals(123L,fact.amount());
        assertEquals(now,fact.paidAt());
        for(String suffix:List.of("&%61pp_id="+APP,"&x=%ff","&x=%26","&x=%","1"))
            assertTrue(f.verify(p,headers,(good+suffix).getBytes()).isEmpty());
        for(var override:List.of(Map.of("app_id","2"),Map.of("seller_id","2"),Map.of("auth_app_id","2"),
            Map.of("total_amount","1.234"),Map.of("trade_status","TRADE_CLOSED"),Map.of("trans_currency","USD"),
            Map.of("refund_fee","1.23"),Map.of("gmt_payment","2026-02-30 01:02:03")))
            assertTrue(f.verify(p,headers,f.form(external,123,now,override).getBytes()).isEmpty());
        assertTrue(f.verify(p,Map.of(),good.getBytes()).isEmpty());
    }

    @Test void verifiedQueryAndUncertainCloseNeverCreateAgain() throws Exception {
        try(var s=f.server(now)) {
            var unknown=PaymentChannelAdapter.State.UNKNOWN;
            var query=plan.withFence("QUERY",2);
            assertEquals(unknown,s.adapter.execute(plan.withFence("CREATE",0),timeout).state());
            assertEquals(unknown,s.adapter.execute(plan.withFence("CLOSE",0),timeout).state());
            assertTrue(s.paths.isEmpty());
            assertNotNull(s.adapter.execute(plan,timeout).qr());
            assertEquals("1.23",s.amount);
            s.response="{"+original+",\"trade_status\":\"TRADE_CLOSED\"}";
            assertEquals(PaymentChannelAdapter.State.PENDING,s.adapter.execute(query,timeout).state());
            var close=plan.withFence("CLOSE",3);
            assertEquals(unknown,s.adapter.execute(close,timeout).state());
            s.response="{"+original+"}";
            assertEquals("CLOSED",s.adapter.execute(close,timeout).evidence().kind());
            String paid="{"+original+",\"trade_status\":\"TRADE_SUCCESS\",\"total_amount\":\"2.01\",\"send_pay_date\":\"2026-09-07 08:00:00\"}";
            s.response=paid;
            var fact=s.adapter.execute(query,timeout).evidence();
            assertEquals(201L,fact.amount());
            assertEquals("RECEIVED",fact.kind());
            assertEquals(now,fact.providerPaidAt());
            for(String bad:List.of(paid.replace(external,"other"),paid.replace("2.01","0.001"),
                paid.replace("{","{\"seller_id\":\"other\","),paid.replace("{","{\"trade_no\":\"123\","),"x".repeat(47000))) {
                s.response=bad;
                assertEquals(unknown,s.adapter.execute(query,timeout).state());
            }
            s.response=paid;
            s.corrupt=true;
            assertEquals(unknown,s.adapter.execute(query,timeout).state());
            s.delay=300;
            assertEquals(unknown,s.adapter.execute(query,Duration.ofMillis(70)).state());
            assertEquals(1,Collections.frequency(s.paths,"/v3/alipay/trade/precreate"));
        }
    }

    @Test void refundNeedsOriginalTransactionAndIndependentQuery() throws Exception {
        try(var s=f.server(now);var scope=TraceContext.open(null)) {
            var refunds=new AlipayRefundAdapter(f.bindings,s.gateway);
            var binding=new PaymentChannelBindingPort.Binding(1,4,"2",CODE,SELLER,"CNY","vault:ali/1",1,route);
            var create=new RefundExecutionPort.Plan(1,"rf","MRF-1","rc","4",CODE,SELLER,"123",30,"CNY","CREATE");
            var query=new RefundExecutionPort.Plan(1,"rf","MRF-1","rc","4",CODE,SELLER,"123",30,"CNY","QUERY");
            s.response="{"+original+",\"fund_change\":\"Y\"}";
            assertEquals(RefundChannelAdapter.State.PENDING,refunds.execute(create,binding,timeout).state());
            s.response="{"+original+",\"refund_amount\":\"0.30\",\"out_request_no\":\"MRF-1\",\"refund_status\":\"REFUND_SUCCESS\",\"gmt_refund_pay\":\"2026-09-07 08:00:00\"}";
            var evidence=refunds.execute(query,binding,timeout).evidence();
            assertEquals(30L,evidence.amount());
            assertEquals("123:MRF-1",evidence.providerRefundNo());
            s.response=s.response.replace("MRF-1","MRF-2");
            assertEquals(RefundChannelAdapter.State.UNKNOWN,refunds.execute(query,binding,timeout).state());
            assertEquals(List.of("/v3/alipay/trade/refund","/v3/alipay/trade/fastpay/refund/query","/v3/alipay/trade/fastpay/refund/query"),s.paths);
            assertEquals(s.paths.size(),s.traces.size());
            assertEquals(s.traces.size(),s.traces.stream().distinct().count());
            for(var value:s.traces) {
                var child=TraceContext.parse(value);
                assertEquals(TraceContext.current().traceId(),child.traceId());
                assertNotEquals(TraceContext.current().spanId(),child.spanId());
            }
        }
    }
}
