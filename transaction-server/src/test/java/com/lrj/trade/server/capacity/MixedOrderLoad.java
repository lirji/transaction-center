package com.lrj.trade.server.capacity;

import com.lrj.trade.core.Actor;
import com.lrj.trade.core.TradeException;
import com.lrj.trade.order.model.ShippingAddress;
import com.lrj.trade.refund.model.RefundSelection;
import com.lrj.trade.server.OrderConnectionBudget;
import com.lrj.trade.server.OrderController;
import com.lrj.trade.server.capacity.HotInventoryIT.*;
import java.nio.file.*;
import java.time.Instant;
import java.util.*;
import java.util.concurrent.*;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.transaction.support.TransactionTemplate;
import tools.jackson.databind.json.JsonMapper;
import static org.junit.jupiter.api.Assertions.*;

/** 在隔离库中暂停已借连接的下单事务，注入模拟已验真资金事实，比较同池争用与入口限流。 */
final class MixedOrderLoad {
    private static final int ROUNDS=10;
    private static final Instant AT=Instant.parse("2026-09-07T08:00:00Z");
    private final HotInventoryIT app;
    private final TransactionTemplate tx;
    private record Funds(long tenant,String attempt,String refund,String reference) {}
    private record Sample(int headroom,int round,int accepted,int rejected,int waiting,
                          int fundsBeforeRelease,long paymentMicros,long refundMicros) {}

    MixedOrderLoad(HotInventoryIT app) {
        this.app=app;
        tx=new TransactionTemplate(app.transactions);
    }

    void run() throws Exception {
        assertEquals(10,app.pool.getMaximumPoolSize());
        var samples=new ArrayList<Sample>();
        try(var threads=Executors.newFixedThreadPool(12)) {
            for(int headroom:new int[]{0,2}) {
                var controller=new OrderController(app.merchants,app.orders,new OrderConnectionBudget(app.pool,headroom));
                var requests=app.seed(200+headroom,100,10*ROUNDS);
                var funds=prepare(300+headroom);
                var accepted=new ArrayList<Result>();
                var rejected=new ArrayList<Request>();
                for(int i=0;i<ROUNDS;i++) {
                    samples.add(burst(threads,controller,headroom,i,requests.subList(i*10,i*10+10),
                        funds.get(i),accepted,rejected));
                }
                long tenant=requests.getFirst().actor().tenantId();
                app.verifyStock(tenant,accepted);
                // 重发原业务键，验证容量拒绝没有写入命令或消耗报价。
                for(var request:rejected) {
                    var retry=order(controller,request,null);
                    assertNotNull(retry.order());
                    assertEquals(retry.order(),order(controller,request,null).order());
                    accepted.add(retry);
                }
                app.verifyStock(tenant,accepted);
                for(var f:funds) {
                    receive(f);
                    refund(f);
                }
                long moneyTenant=funds.getFirst().tenant();
                checkLedger(moneyTenant,"RECEIPT",2*ROUNDS,200);
                checkLedger(moneyTenant,"REFUND",ROUNDS,50);
                assertEquals(0,app.gate.current.trackedKeys());
            }
        }
        var dir=Files.createDirectories(Path.of("target/capacity"));
        Files.writeString(dir.resolve("mixed.json"),JsonMapper.builder().build().writerWithDefaultPrettyPrinter().writeValueAsString(samples));
    }

    private List<Funds> prepare(int id) {
        var requests=app.seed(id,100,2*ROUNDS);
        var operator=requests.getFirst().actor();
        long tenant=operator.tenantId();
        app.channels.create(operator,"channel","MIXED","mixed-"+id,"CNY","test:isolated","return","https://shop.test/return");
        var approver=new Actor(tenant,operator.issuer(),"approver");
        var facts=new ArrayList<Funds>();
        for(int i=0;i<ROUNDS;i++) {
            var pending=requests.get(i*2);
            var paid=requests.get(i*2+1);
            String attempt=payment(pending);
            String ref="mixed-"+id+"-"+i;
            String number=app.submit(paid).order();
            var order=app.orders.read(paid.actor(),number);
            var target=app.payments.create(paid.actor(),paid.key(),number,"MIXED","return");
            assertEquals("NORMAL",app.observations.received(tenant,target.activeAttemptNo(),ref+"-paid",200,"CNY",AT,"test:paid").disposition());
            var request=app.refunds.request(paid.actor(),ref,number,50,
                List.of(new RefundSelection("GOODS",order.items().getFirst().itemId(),0,50)),"混合负载部分退款");
            tx.executeWithoutResult(s->app.refunds.applyApproval(approver,request.refundNo(),request.approvalRef(),1,true,"test:trusted"));
            tx.executeWithoutResult(s->app.refunds.prepare(tenant,request.refundNo()));
            facts.add(new Funds(tenant,attempt,request.refundNo(),ref));
        }
        return facts;
    }

    private String payment(Request r) {
        return app.payments.create(r.actor(),r.key(),app.submit(r).order(),"MIXED","return").activeAttemptNo();
    }

    private void receive(Funds f) {
        assertEquals("NORMAL",app.observations.received(f.tenant,f.attempt,f.reference,200,"CNY",AT,"test:verified").disposition());
    }

    private void refund(Funds f) {
        tx.executeWithoutResult(s->assertEquals("SUCCEEDED",app.refunds.confirmSucceeded(f.tenant,f.refund,
            f.reference+"-refund",50,"CNY",AT,"test:refund").status()));
    }

    private void checkLedger(long tenant,String type,int expected,int amount) {
        assertEquals(expected,app.jdbc.queryForObject("SELECT COUNT(*) FROM tc_money_ledger WHERE tenant_id=? AND entry_type=?",
            Integer.class,tenant,type));
        assertEquals(expected*amount,app.jdbc.queryForObject("SELECT SUM(amount) FROM tc_money_ledger WHERE tenant_id=? AND entry_type=?",
            Integer.class,tenant,type));
    }

    private Sample burst(ExecutorService threads,OrderController controller,int headroom,int round,List<Request> requests,
                         Funds funds,List<Result> accepted,List<Request> rejected) throws Exception {
        var ready=new CountDownLatch(10);
        var release=new CountDownLatch(1);
        var jobs=new ArrayList<Future<Result>>();
        Runnable pause=()->{
            ready.countDown();
            try {assertTrue(release.await(15,TimeUnit.SECONDS));}
            catch(InterruptedException e) {Thread.currentThread().interrupt();throw new AssertionError(e);}
        };
        Future<Long> receipt,refund;
        int waiting,completed;
        try {
            for(var r:requests) jobs.add(threads.submit(()->{
                var result=order(controller,r,pause);
                if(result.order()==null) ready.countDown();
                return result;
            }));
            assertTrue(ready.await(8,TimeUnit.SECONDS));
            var pool=app.pool.getHikariPoolMXBean();
            assertEquals(10-headroom,pool.getActiveConnections());
            receipt=threads.submit(()->timed(()->receive(funds)));
            refund=threads.submit(()->timed(()->refund(funds)));
            if(headroom==0) {
                // 观察真实的连接等待队列，避免以调度延迟推断资金线程已经开始。
                long deadline=System.nanoTime()+TimeUnit.SECONDS.toNanos(2);
                while(pool.getThreadsAwaitingConnection()<2 && System.nanoTime()<deadline) Thread.sleep(5);
                assertEquals(2,pool.getThreadsAwaitingConnection());
                Thread.sleep(200);
            } else {
                receipt.get(5,TimeUnit.SECONDS);
                refund.get(5,TimeUnit.SECONDS);
            }
            waiting=pool.getThreadsAwaitingConnection();
            completed=(receipt.isDone()?1:0)+(refund.isDone()?1:0);
            assertEquals(headroom,completed);
        } finally {release.countDown();}
        int busy=0;
        for(var job:jobs) {
            var result=job.get(10,TimeUnit.SECONDS);
            if(result.order()!=null) accepted.add(result);
            else {busy++;rejected.add(result.request());}
        }
        assertEquals(headroom,busy);
        return new Sample(headroom,round,10-busy,busy,waiting,completed,receipt.get(),refund.get());
    }

    private static long timed(Runnable action) {
        long start=System.nanoTime();
        action.run();
        return (System.nanoTime()-start)/1000;
    }

    private Result order(OrderController controller,Request r,Runnable pause) {
        var actor=r.actor();
        var jwt=Jwt.withTokenValue("test").header("alg","test").issuer(actor.issuer()).subject(actor.subject())
            .claim("tenant_id",Long.toString(actor.tenantId())).build();
        var body=new OrderController.OrderInput(Long.toString(r.quote()),Long.toString(r.warehouse()),
            new ShippingAddress("测试姓名","13800138000","隔离地址"));
        var probe=new Probe();
        probe.beforeInsert=pause;
        Probe.active.set(probe);
        String number=null;
        long start=System.nanoTime();
        try {
            number=controller.order(jwt,r.key(),body).orderNo();
        } catch(TradeException error) {
            assertEquals(OrderConnectionBudget.BUSY,error.code());
            assertEquals(0,probe.statements);
        } finally {Probe.active.remove();}
        return new Result(r,number,(System.nanoTime()-start)/1000,probe.statements,probe.insert);
    }
}
