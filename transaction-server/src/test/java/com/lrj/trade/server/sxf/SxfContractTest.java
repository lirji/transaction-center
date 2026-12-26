package com.lrj.trade.server.sxf;

import com.lrj.trade.payment.PaymentChannelAdapter;
import com.lrj.trade.payment.PaymentChannelBindingPort;
import com.lrj.trade.payment.model.PaymentDispatch;
import com.lrj.trade.payment.model.PaymentRoute;
import com.lrj.trade.refund.RefundChannelAdapter;
import com.lrj.trade.refund.RefundExecutionPort;
import java.time.*;
import java.util.concurrent.*;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;

/** 只验证内部聚合路由约束，不推断签约接口的字段或状态码。 */
class SxfContractTest {
    private static final Instant NOW=Instant.parse("2026-12-26T15:59:59Z");
    private static final Duration TIMEOUT=Duration.ofSeconds(1);
    private static final String REF="test-binding-012345",NUMBER="a".repeat(32);
    private final SxfSimulator simulator=new SxfSimulator(Clock.fixed(NOW,ZoneOffset.UTC));
    private final SxfSimulator.Account account=simulator.install(1,2,REF,"merchant","sub");
    private final PaymentRoute route=new PaymentRoute(1,2,1,REF,"TEST","test-institution","vault:test/sxf",
        "SXF_QR",NUMBER,NOW.plusSeconds(90),3,4,"return");
    private final PaymentDispatch plan=new PaymentDispatch("CREATE","request","SXF_QR","merchant","vault:test/sxf",
        100,"CNY",null,1,route,1);

    @Test void closeAndPaymentHaveOneWinnerAndRepeatedCreateCannotChargeAgain() throws Exception {
        assertFalse(simulator.supportsSafeCreateReplay());
        assertFalse(simulator.supportsSafeCloseReplay());
        assertNotNull(simulator.execute(plan,TIMEOUT).qr());
        assertEquals(PaymentChannelAdapter.State.UNKNOWN,simulator.execute(plan,TIMEOUT).state());
        var start=new CyclicBarrier(2);
        try(var pool=Executors.newFixedThreadPool(2)) {
            var pay=pool.submit(()->{ start.await(3,TimeUnit.SECONDS); return account.pay(NUMBER,"WECHAT"); });
            var close=pool.submit(()->{ start.await(3,TimeUnit.SECONDS); return simulator.execute(plan.withFence("CLOSE",2),TIMEOUT); });
            boolean paid=pay.get(5,TimeUnit.SECONDS);
            var proof=close.get(5,TimeUnit.SECONDS).evidence();
            assertEquals(paid?"RECEIVED":"CLOSED",proof.kind());
            assertFalse(account.pay(NUMBER,"ALIPAY"));
            assertEquals(paid?1:0,account.bill().size());
            var query=simulator.execute(plan.withFence("QUERY",3),TIMEOUT).evidence();
            assertEquals(proof.kind(),query.kind());
            assertEquals(proof.transactionNo(),query.transactionNo());
        }
    }

    @Test void onlyOriginalMerchantVersionAndAggregateChannelCanRefund() {
        assertNotNull(simulator.execute(plan,TIMEOUT).qr());
        assertTrue(account.pay(NUMBER,"WECHAT"));
        String tx=account.bill().getFirst().transaction();
        account.enabled=false;
        var create=new RefundExecutionPort.Plan(1,"refund","merchant-refund","receipt","4","SXF_QR","merchant",tx,30,"CNY","CREATE",100L);
        var query=new RefundExecutionPort.Plan(1,"refund","merchant-refund","receipt","4","SXF_QR","merchant",tx,30,"CNY","QUERY",100L);
        for(String code:new String[]{"ALIPAY_QR","WECHAT_NATIVE"}) {
            var direct=new PaymentChannelBindingPort.Binding(1,4,"2",code,"merchant","CNY","vault:test/sxf",1,route);
            assertEquals(RefundChannelAdapter.State.UNKNOWN,simulator.execute(create,direct,TIMEOUT).state());
        }
        var wrong=new PaymentChannelBindingPort.Binding(1,4,"2","SXF_QR","merchant","CNY","vault:test/sxf",2,route);
        assertEquals(RefundChannelAdapter.State.UNKNOWN,simulator.execute(create,wrong,TIMEOUT).state());
        var binding=new PaymentChannelBindingPort.Binding(1,4,"2","SXF_QR","merchant","CNY","vault:test/sxf",1,route);
        assertEquals(RefundChannelAdapter.State.UNKNOWN,simulator.execute(query,binding,TIMEOUT).state());
        assertEquals(RefundChannelAdapter.State.PENDING,simulator.execute(create,binding,TIMEOUT).state());
        assertEquals(RefundChannelAdapter.State.UNKNOWN,simulator.execute(create,binding,TIMEOUT).state());
        var first=simulator.execute(query,binding,TIMEOUT).evidence();
        var repeated=simulator.execute(query,binding,TIMEOUT).evidence();
        assertEquals(first.providerRefundNo(),repeated.providerRefundNo());
        assertEquals(tx,first.providerTransactionNo());
        assertEquals(30L,first.amount());
        assertEquals(2,account.bill().size());
    }
}
