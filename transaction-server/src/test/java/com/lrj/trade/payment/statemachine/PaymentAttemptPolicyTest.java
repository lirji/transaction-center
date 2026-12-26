package com.lrj.trade.payment.statemachine;

import com.alibaba.cola.statemachine.StateMachineFactory;
import com.lrj.trade.payment.statemachine.PaymentAttemptPolicy.*;
import com.lrj.trade.payment.statemachine.PaymentAttemptPolicyRouter.*;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import java.nio.file.*;
import java.util.*;
import java.util.concurrent.*;
import java.util.stream.IntStream;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;
import static org.awaitility.Awaitility.await;

/** 由同一迁移清单生成矩阵并逐格对照独立旧实现。 */
class PaymentAttemptPolicyTest {
    private final PaymentAttemptPolicy legacy=new LegacyPaymentAttemptPolicy();
    private final PaymentAttemptPolicy cola=new ColaPaymentAttemptPolicy();

    private Snapshot sample(State state,int flags,Permit permit,String rule,long version) {
        return new Snapshot(version+1,"1","2","3",state,version,rule,Source.DISPATCH,(flags&1)!=0,
            (flags&2)!=0,(flags&4)!=0,permit,(flags&8)!=0);
    }

    @Test void matrixAndGuards() throws Exception {
        StringBuilder md=new StringBuilder("""
            # 支付尝试 COLA_V1 迁移矩阵

            由 PaymentAttemptPolicyTest 生成。每格对照 16 种提交、活动、屏障、可信标记组合及 3 种风险许可。
            表中列出条件通过的结果。拒绝、等待及复核不写尝试。详见[接入与运维](COLA_STATE_MACHINE_IMPLEMENTATION.md)。

            |原状态|事件|条件|目标|结果|原因|动作|与旧版差异数|
            |---|---|---|---|---|---|---|---|
            """);
        var edges=ColaPaymentAttemptPolicy.EDGES;
        var reached=EnumSet.of(State.PREPARED);
        for(int n=0;n<State.values().length;n++) for(var edge:edges)
            if(reached.contains(edge.from())) reached.add(edge.to());
        assertEquals(EnumSet.allOf(State.class),reached);
        for(Event event:Event.values()) assertTrue(edges.stream().anyMatch(e->e.event()==event));
        for(State state:State.values()) for(Event event:Event.values()) {
            var matches=edges.stream().filter(e->e.from()==state && e.event()==event).toList();
            assertTrue(matches.size()<=1);
            int authorized=0;
            for(int f=0;f<16;f++) for(Permit permit:Permit.values()) {
                var snapshot=sample(state,f,permit,"LEGACY",f);
                var plan=cola.decide(snapshot,event);
                assertEquals(legacy.decide(snapshot,event),plan,snapshot+" "+event);
                assertEquals(state,plan.from());
                assertEquals(f,plan.expectedVersion());
                if(plan.action()!=Action.NONE) authorized++;
                if(plan.type()!=Type.ACCEPT && plan.action()!=Action.QUERY_ORIGINAL) assertEquals(Action.NONE,plan.action());
                if(plan.type()!=Type.ACCEPT || state==State.CLOSED || state==State.SUCCEEDED) assertEquals(state,plan.target());
                if(matches.isEmpty()) assertEquals(snapshot.hold(Type.REJECT,Reason.ILLEGAL),plan);
            }
            md.append("|").append(state).append("|").append(event).append("|");
            if(matches.isEmpty()) md.append("无合法边|").append(state).append("|REJECT|ILLEGAL|NONE|0|\n");
            else {
                var e=matches.getFirst();
                assertEquals(e.action()!=Action.NONE,authorized>0);
                md.append("%s|%s|%s|%s|%s|0|%n".formatted(e.guard(),e.to(),e.type(),e.reason(),e.action()));
            }
        }
        md.append("\n```mermaid\nstateDiagram-v2\n    [*] --> PREPARED\n");
        for(var e:edges) if(e.type()==Type.ACCEPT)
            md.append("    %s --> %s : %s [%s] / %s%n".formatted(e.from(),e.to(),e.event(),e.guard(),e.action()));
        md.append("```\n");
        var path=Path.of("../docs/COLA_STATE_MACHINE_FLOW.md");
        if(Boolean.getBoolean("trade.generate.attempt")) Files.writeString(path,md);
        assertEquals(md.toString(),Files.readString(path));
    }

    @Test void concurrentCallsDoNotSharePlans() {
        IntStream.range(0,10000).parallel().forEach(i->{
            var sample=sample(State.values()[i%4],i/4,Permit.values()[i%3],"COLA_V1",i);
            var event=Event.values()[i%Event.values().length];
            assertEquals(legacy.decide(sample,event),cola.decide(sample,event));
        });
    }

    @Test void contextsShareOneRegisteredMachineAndRejectIdCollision() {
        var registered=StateMachineFactory.get(ColaPaymentAttemptPolicy.ID);
        for(int i=0;i<2;i++) {
            try(var context=new org.springframework.context.annotation.AnnotationConfigApplicationContext()) {
                context.registerBean(SimpleMeterRegistry.class,()->new SimpleMeterRegistry());
                context.register(PaymentAttemptPolicyRouter.class);
                context.refresh();
                var router=context.getBean(PaymentAttemptPolicyRouter.class);
                assertEquals(Action.SUBMIT_ONCE,router.decide(sample(State.PREPARED,2,Permit.ALLOW,"COLA_V1",i),Event.SUBMIT).action());
                assertSame(registered,StateMachineFactory.get(ColaPaymentAttemptPolicy.ID));
            }
        }
        assertThrows(com.alibaba.cola.statemachine.impl.StateMachineException.class,
            ()->StateMachineFactory.register(registered));
    }

    @Test void versionPinningAndFailureIsolation() {
        var registry=new SimpleMeterRegistry();
        var settings=new Settings(Map.of(1L,new Route(Mode.SHADOW,null),2L,new Route(Mode.ENFORCE,null)));
        var router=new PaymentAttemptPolicyRouter(settings,registry,(s,e)->{throw new IllegalStateException();});
        var fallback=new PaymentAttemptPolicyRouter(new Settings(null),registry);
        try {
            assertEquals("LEGACY",router.assign(1));
            assertEquals("COLA_V1",router.assign(2));
            assertEquals("LEGACY",fallback.assign(2));
            var old=sample(State.PREPARED,2,Permit.ALLOW,"LEGACY",0);
            assertEquals(Action.SUBMIT_ONCE,router.decide(old,Event.SUBMIT).action());
            await().until(()->registry.find("payment.attempt.shadow").tag("outcome","error").counter()!=null);
            var pinned=sample(State.PREPARED,2,Permit.ALLOW,"COLA_V1",1);
            assertThrows(IllegalStateException.class,()->router.decide(pinned,Event.SUBMIT));
            assertEquals(Action.SUBMIT_ONCE,fallback.decide(pinned,Event.SUBMIT).action());
            assertEquals(1,registry.get("payment.attempt.decision").tag("mode","ENFORCE").timer().count());
            assertEquals(Reason.MISSING_RULE,router.decide(sample(State.PREPARED,2,Permit.ALLOW,"V9",1),Event.SUBMIT).reason());
            assertThrows(IllegalArgumentException.class,()->new Route(Mode.ENFORCE,"V9"));
        } finally { router.destroy(); fallback.destroy(); }
    }

    @Test void shadowCannotBlockCallerOrAuthorizeWrites() throws Exception {
        var registry=new SimpleMeterRegistry();
        var gate=new CountDownLatch(1);
        var entered=new CountDownLatch(1);
        var router=new PaymentAttemptPolicyRouter(new Settings(Map.of(1L,new Route(Mode.SHADOW,null))),registry,(s,e)->{
            entered.countDown();
            try { gate.await(2,TimeUnit.SECONDS); } catch(InterruptedException ex) { Thread.currentThread().interrupt(); }
            return s.hold(Type.REJECT,Reason.BLOCKED);
        });
        try {
            var s=sample(State.PREPARED,2,Permit.ALLOW,"LEGACY",0);
            assertEquals(Action.SUBMIT_ONCE,router.decide(s,Event.SUBMIT).action());
            assertTrue(entered.await(1,TimeUnit.SECONDS));
            for(int i=0;i<130;i++) assertEquals(legacy.decide(s,Event.SUBMIT),router.decide(s,Event.SUBMIT));
            assertTrue(registry.get("payment.attempt.shadow").tag("outcome","rejected").counter().count()>0);
            Thread.sleep(120);
            gate.countDown();
            for(String outcome:List.of("difference","timeout"))
                await().until(()->registry.find("payment.attempt.shadow").tag("outcome",outcome).counter()!=null);
        } finally { gate.countDown(); router.destroy(); }
    }
}
