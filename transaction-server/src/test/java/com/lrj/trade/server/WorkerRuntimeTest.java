package com.lrj.trade.server;

import com.lrj.trade.core.JobType;
import com.lrj.trade.jobs.*;
import com.lrj.trade.jobs.model.TenantCandidate;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.*;
import java.util.function.BooleanSupplier;
import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.runner.ApplicationContextRunner;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

/** 使用可控制处理器检验生命周期和调度隔离，不冒充真实渠道或容量验收。 */
class WorkerRuntimeTest {
    @Test void namedCapacityIsCompleteImmutableAndBounded() {
        var legacy = new WorkerRuntime.Settings(2, 3, 1, 2, 1, 1, 0, 4, 250, 1000);
        var map = new EnumMap<>(legacy.capacity());
        assertEquals(3, map.get(JobType.PAYMENT_RECOVER));
        assertEquals(4, map.get(JobType.RECON_QUERY));
        var settings = new WorkerRuntime.Settings(map, 250, 1000);
        map.put(JobType.RECON_QUERY, 8);
        assertEquals(4, settings.threads(JobType.RECON_QUERY));
        assertThrows(IllegalArgumentException.class, () -> new WorkerRuntime.Settings(map, 250, 1000));
        map.put(JobType.RECON_QUERY, 0);
        map.put(JobType.REFUND_RECOVER, 0);
        assertThrows(IllegalArgumentException.class, () -> new WorkerRuntime.Settings(map, 250, 1000));
        map.remove(JobType.REFUND_RECOVER);
        assertThrows(IllegalArgumentException.class, () -> new WorkerRuntime.Settings(map, 250, 1000));
    }

    @Test void riskRoleAndHeartbeatRequireExplicitWorkerWithPublisher() {
        var context=new ApplicationContextRunner().withUserConfiguration(RiskPlatformPaymentRiskProvider.class)
            .withBean(java.time.Clock.class,java.time.Clock::systemUTC)
            .withBean(io.micrometer.core.instrument.MeterRegistry.class,SimpleMeterRegistry::new)
            .withPropertyValues("trade.payment.risk.enabled=true");
        context.run(c->assertTrue(c.getBeansOfType(RiskPlatformPaymentRiskProvider.class).isEmpty()));
        var worker=context.withPropertyValues("trade.worker.enabled=true");
        worker.run(c->assertNotNull(c.getStartupFailure()));
        worker.withPropertyValues("trade.payment.risk.origin=https://risk.invalid","trade.payment.risk.tenant=42",
            "trade.payment.risk.token="+UUID.randomUUID(),"trade.payment.risk.source=pilot","trade.payment.risk.ttl-seconds=30")
            .run(c->assertEquals(1,c.getBeansOfType(RiskPlatformPaymentRiskProvider.class).size()));
        var runtime=mock(WorkerRuntime.class);
        var jobs=mock(JobLeaseService.class);
        var signal=new PaymentWorkerHeartbeat(runtime,jobs,42);
        signal.sample();
        when(runtime.ready()).thenReturn(true);
        signal.sample();
        verifyNoInteractions(jobs);
        when(runtime.enabled(JobType.OUTBOX_PUBLISH)).thenReturn(true);
        signal.sample();
        verify(jobs).paymentHeartbeat(42);
    }

    private WorkerRuntime.Settings settings() { return new WorkerRuntime.Settings(1,1,1,50,1000); }
    private EnumMap<JobType,WorkerRuntime.Batch> batches() {
        var map=new EnumMap<JobType,WorkerRuntime.Batch>(JobType.class);
        for(var type:JobType.values()) map.put(type,(tenant,owner)->0);
        return map;
    }
    private JobTenantDiscovery discovery(int tenants) {
        var source=mock(JobTenantDiscovery.class);
        when(source.window(any(),anyLong())).thenAnswer(call->{
            long after=call.getArgument(1);
            return after<tenants?List.of(new TenantCandidate(after+1,true)):List.of();
        });
        return source;
    }
    private void await(BooleanSupplier condition) throws Exception {
        long deadline=System.nanoTime()+TimeUnit.SECONDS.toNanos(5);
        while(!condition.getAsBoolean() && System.nanoTime()<deadline) Thread.sleep(5);
        assertTrue(condition.getAsBoolean(),"有界等待内未满足条件");
    }

    @Test void defaultConfigurationDoesNotCreateOrStartWorker() {
        new ApplicationContextRunner().withUserConfiguration(WorkerRuntimeConfiguration.class)
            .run(context->assertTrue(context.getBeansOfType(WorkerRuntime.class).isEmpty()));
    }

    @Test void explicitConfigurationStartsAllTypesAndRegistersLowCardinalityMetrics() {
        var source=discovery(1); var callbacks=mock(PaymentCallbackWorker.class);
        var payments=mock(PaymentRecoveryWorker.class); var orders=mock(OrderResolutionWorker.class);
        var refunds=mock(RefundCallbackWorker.class); var refundStarted=new CountDownLatch(1);
        var refundRecovery=mock(RefundRecoveryWorker.class); var recoveryStarted=new CountDownLatch(1);
        var compensation=mock(RefundCompensationWorker.class); var compensationStarted=new CountDownLatch(1);
        when(compensation.runBatch(anyLong(),anyString(),eq(1))).thenAnswer(c->{ compensationStarted.countDown(); return List.of(); });
        when(refundRecovery.runBatch(anyLong(),anyString(),eq(1))).thenAnswer(c->{ recoveryStarted.countDown(); return List.of(); });
        when(refunds.runBatch(anyLong(),anyString(),eq(1))).thenAnswer(c->{ refundStarted.countDown(); return List.of(); });
        var callbackStarted=new CountDownLatch(1); var paymentStarted=new CountDownLatch(1); var orderStarted=new CountDownLatch(1);
        when(callbacks.runBatch(anyLong(),anyString(),eq(1))).thenAnswer(c->{ callbackStarted.countDown(); return List.of(); });
        when(payments.runBatch(anyLong(),anyString(),eq(1))).thenAnswer(c->{ paymentStarted.countDown(); return List.of(); });
        when(orders.runBatch(anyLong(),anyString(),eq(1))).thenAnswer(c->{ orderStarted.countDown(); return List.of(); });
        var meters=new SimpleMeterRegistry();
        new ApplicationContextRunner().withUserConfiguration(WorkerRuntimeConfiguration.class)
            .withPropertyValues("trade.worker.enabled=true","trade.worker.callback-threads=1","trade.worker.idle-millis=50")
            .withBean(JobTenantDiscovery.class,()->source).withBean(PaymentCallbackWorker.class,()->callbacks)
            .withBean(PaymentRecoveryWorker.class,()->payments).withBean(OrderResolutionWorker.class,()->orders)
            .withBean(RefundCallbackWorker.class,()->refunds)
            .withBean(RefundRecoveryWorker.class,()->refundRecovery)
            .withBean(RefundCompensationWorker.class,()->compensation)
            .withBean(ReconciliationQueryWorker.class,()->mock(ReconciliationQueryWorker.class))
            .withBean(OutboxPublishWorker.class,()->mock(OutboxPublishWorker.class))
            .withBean(com.lrj.trade.core.EventPublisherPort.class,()->mock(com.lrj.trade.core.EventPublisherPort.class))
            .withBean(io.micrometer.core.instrument.MeterRegistry.class,()->meters).run(context->{
                assertNull(context.getStartupFailure()); assertTrue(callbackStarted.await(5,TimeUnit.SECONDS));
                assertTrue(paymentStarted.await(5,TimeUnit.SECONDS)); assertTrue(orderStarted.await(5,TimeUnit.SECONDS));
                assertTrue(refundStarted.await(5,TimeUnit.SECONDS));
                assertTrue(recoveryStarted.await(5,TimeUnit.SECONDS));
                assertTrue(compensationStarted.await(5,TimeUnit.SECONDS));
                assertTrue(context.getBean(WorkerRuntime.class).isRunning());
                var health=context.getBean(org.springframework.boot.health.contributor.HealthIndicator.class);
                await(()->health.health().getStatus().getCode().equals("UP"));
                assertEquals(1,meters.get("trade.worker.healthy").tag("job_type","PAYMENT_RECOVER").gauge().value());
                assertEquals(0,meters.get("trade.worker.enabled").tag("job_type","OUTBOX_PUBLISH").gauge().value());
                assertEquals(1,meters.get("trade.worker.running").gauge().value());
                assertTrue(meters.getMeters().stream().flatMap(m->m.getId().getTags().stream())
                    .allMatch(tag->tag.getKey().equals("job_type")));
            });
        verify(callbacks,atLeastOnce()).runBatch(eq(1L),anyString(),eq(1));
        verify(source,never()).window(eq(JobType.OUTBOX_PUBLISH),anyLong());
        verify(source,never()).window(eq(JobType.RECON_QUERY),anyLong());
    }

    @Test void deferredTenantsAdvanceWithoutClaimingUntilDue() throws Exception {
        var source = discovery(0);
        var ready = new AtomicBoolean();
        when(source.window(eq(JobType.PAYMENT_CALLBACK), anyLong())).thenAnswer(call -> {
            long after = call.getArgument(1);
            return after == 0 ? List.of(new TenantCandidate(1, ready.get())) : List.of();
        });
        var calls = new AtomicInteger();
        var map = batches();
        map.put(JobType.PAYMENT_CALLBACK, (tenant, owner) -> { calls.incrementAndGet(); return 0; });
        try (var runtime = new WorkerRuntime(source, map, settings())) {
            runtime.start();
            await(() -> runtime.statistics(JobType.PAYMENT_CALLBACK).deferred() >= 2);
            assertEquals(0, calls.get());
            ready.set(true);
            await(() -> calls.get() > 0);
        }
    }

    @Test void onlyTheDueTenantTriggersClaimAcrossSparseQueues() throws Exception {
        for (int deferred : List.of(10, 100, 1000)) {
            var source = discovery(0);
            when(source.window(eq(JobType.PAYMENT_CALLBACK), anyLong())).thenAnswer(call -> {
                long after = call.getArgument(1);
                var page = new ArrayList<TenantCandidate>();
                for (long id=after+1;id<=Math.min(after+64,deferred+1);id++)
                    page.add(new TenantCandidate(id,id==deferred+1));
                return page;
            });
            var map = batches();
            var seen = new LinkedBlockingQueue<Long>();
            map.put(JobType.PAYMENT_CALLBACK, (tenant, owner) -> { seen.add(tenant); return 0; });
            try (var runtime = new WorkerRuntime(source, map, settings())) {
                runtime.start();
                assertEquals((long) deferred+1, seen.poll(5, TimeUnit.SECONDS));
                assertTrue(runtime.statistics(JobType.PAYMENT_CALLBACK).deferred() >= deferred);
            }
        }
    }

    @Test void manyFutureTenantsDoNotAddOneIdleDelayPerTenant() throws Exception {
        var source=discovery(1001); var map=batches(); var reached=new CountDownLatch(1);
        map.put(JobType.PAYMENT_CALLBACK,(tenant,owner)->{ if(tenant==1001) reached.countDown(); return 0; });
        try(var runtime=new WorkerRuntime(source,map,new WorkerRuntime.Settings(1,1,1,250,1000))) {
            runtime.start();
            assertTrue(reached.await(5,TimeUnit.SECONDS),"不应由1000个空租户累加250秒等待");
        }
    }

    @Test void hotTenantRotatesToOtherTenantsWithoutWaitingForItsQueueToDrain() throws Exception {
        var map=batches(); var seen=ConcurrentHashMap.<Long>newKeySet(); var reached=new CountDownLatch(2);
        map.put(JobType.PAYMENT_CALLBACK,(tenant,owner)->{
            if(seen.add(tenant)) reached.countDown(); return 1;
        });
        try(var runtime=new WorkerRuntime(discovery(2),map,settings())) {
            runtime.start(); assertTrue(reached.await(5,TimeUnit.SECONDS));
            assertEquals(Set.of(1L,2L),seen);
        }
    }

    @Test void futureFirstTenantDoesNotThrottleContinuouslyBusySecondTenant() throws Exception {
        var map=batches(); var processed=new CountDownLatch(20);
        map.put(JobType.PAYMENT_CALLBACK,(tenant,owner)->{
            if(tenant==1) return 0;
            processed.countDown(); return 1;
        });
        try(var runtime=new WorkerRuntime(discovery(2),map,new WorkerRuntime.Settings(1,1,1,1000,1000))) {
            runtime.start();
            assertTrue(processed.await(5,TimeUnit.SECONDS),"有持续工作的整轮不得因首个租户为空累计19秒等待");
        }
    }

    @Test void blockedChannelDoesNotBlockCallbacksAndStopDrainsAcceptedBatch() throws Exception {
        var entered=new CountDownLatch(1); var release=new CountDownLatch(1); var callback=new CountDownLatch(1);
        var map=batches();
        map.put(JobType.PAYMENT_RECOVER,(tenant,owner)->{
            entered.countDown();
            try { release.await(); } catch(InterruptedException e) { Thread.currentThread().interrupt(); }
            return 1;
        });
        map.put(JobType.PAYMENT_CALLBACK,(tenant,owner)->{ callback.countDown(); return 0; });
        try(var runtime=new WorkerRuntime(discovery(1),map,settings()); var pool=Executors.newSingleThreadExecutor()) {
            runtime.start();
            assertTrue(entered.await(5,TimeUnit.SECONDS)); assertTrue(callback.await(5,TimeUnit.SECONDS));
            var stopped=pool.submit(()->{ runtime.stop(); }); await(()->!runtime.isRunning());
            release.countDown(); stopped.get(5,TimeUnit.SECONDS);
            for(var type:JobType.values()) assertEquals(0,runtime.statistics(type).active());
        } finally { release.countDown(); }
    }

    @Test void temporaryHandlerAndDiscoveryFailuresDoNotPermanentlyStopLoops() throws Exception {
        var source=discovery(1); var failDiscovery=new AtomicBoolean(true); var failHandler=new AtomicBoolean(true);
        when(source.window(eq(JobType.PAYMENT_CALLBACK),anyLong())).thenAnswer(c->{
            if(failDiscovery.getAndSet(false)) throw new IllegalStateException("敏感测试内容不得记录");
            return (long)c.getArgument(1)==0?List.of(new TenantCandidate(1,true)):List.of();
        });
        var recovered=new CountDownLatch(1); var map=batches();
        map.put(JobType.PAYMENT_CALLBACK,(tenant,owner)->{
            if(failHandler.getAndSet(false)) throw new IllegalStateException("临时失败");
            recovered.countDown(); return 0;
        });
        try(var runtime=new WorkerRuntime(source,map,settings())) {
            runtime.start(); assertTrue(recovered.await(5,TimeUnit.SECONDS));
            assertEquals(2,runtime.statistics(JobType.PAYMENT_CALLBACK).errors());
        }
    }

    @Test void shutdownTimeoutDoesNotAllowReplacementThreadsWhileOldCallIsAlive() throws Exception {
        var entered=new CountDownLatch(1); var release=new CountDownLatch(1); var map=batches();
        map.put(JobType.PAYMENT_RECOVER,(tenant,owner)->{
            entered.countDown();
            boolean released=false;
            while(!released) try { release.await(); released=true; } catch(InterruptedException ignored) { /* 模拟错误适配器不响应中断。 */ }
            return 1;
        });
        var runtime=new WorkerRuntime(discovery(1),map,new WorkerRuntime.Settings(1,1,1,50,100));
        try {
            runtime.start(); assertTrue(entered.await(5,TimeUnit.SECONDS));
            runtime.stop(); assertFalse(runtime.isRunning());
            assertEquals(1,runtime.statistics(JobType.PAYMENT_RECOVER).active());
            assertThrows(IllegalStateException.class,runtime::start);
        } finally {
            release.countDown(); runtime.close();
        }
        await(()->runtime.statistics(JobType.PAYMENT_RECOVER).active()==0);
    }

    @Test void stoppingDuringDiscoveryDoesNotInvokeAnotherBusinessBatch() throws Exception {
        var source=discovery(1); var entered=new CountDownLatch(1); var release=new CountDownLatch(1);
        when(source.window(eq(JobType.PAYMENT_RECOVER),anyLong())).thenAnswer(c->{
            entered.countDown(); release.await(); return List.of(new TenantCandidate(1,true));
        });
        var invoked=new AtomicInteger(); var map=batches();
        map.put(JobType.PAYMENT_RECOVER,(tenant,owner)->{ invoked.incrementAndGet(); return 1; });
        try(var runtime=new WorkerRuntime(source,map,settings()); var pool=Executors.newSingleThreadExecutor()) {
            runtime.start(); assertTrue(entered.await(5,TimeUnit.SECONDS));
            var stop=pool.submit(()->{ runtime.stop(); }); await(()->!runtime.isRunning()); release.countDown(); stop.get(5,TimeUnit.SECONDS);
            assertEquals(0,invoked.get());
        } finally { release.countDown(); }
    }

    @Test void probeRequiresEverySlotAndSurvivesIdleTenantDiscovery() throws Exception {
        var entered=new CountDownLatch(1);
        var release=new CountDownLatch(1);
        var map=batches();
        map.put(JobType.PAYMENT_RECOVER,(tenant,owner)->{
            if(owner.endsWith(":0")) {
                entered.countDown();
                try { release.await(); } catch(InterruptedException error) { Thread.currentThread().interrupt(); }
            }
            return 0;
        });
        try(var runtime=new WorkerRuntime(discovery(1),map,new WorkerRuntime.Settings(1,2,1,50,1000))) {
            assertFalse(runtime.ready());
            runtime.start();
            assertTrue(entered.await(5,TimeUnit.SECONDS));
            await(()->runtime.statistics(JobType.PAYMENT_RECOVER).polls()>0);
            assertFalse(runtime.ready());
            release.countDown();
            await(runtime::ready);
            runtime.stop();
            assertFalse(runtime.ready());
        } finally { release.countDown(); }
        try(var idle=new WorkerRuntime(discovery(0),batches(),settings())) {
            idle.start(); await(idle::ready);
            assertFalse(idle.enabled(JobType.OUTBOX_PUBLISH));
        }
    }

    @Test void emptyTailAfterFailureCannotMarkBlockedSlotHealthy() throws Exception {
        var type=JobType.PAYMENT_RECOVER;
        var attempts=new AtomicInteger();
        var blocked=new CountDownLatch(1);
        var release=new CountDownLatch(1);
        var map=batches();
        map.put(type,(tenant,owner)->{
            if (attempts.getAndIncrement()==0) throw new IllegalStateException("首次处理失败");
            blocked.countDown();
            try { release.await(5,TimeUnit.SECONDS); }
            catch (InterruptedException e) { Thread.currentThread().interrupt(); }
            return 1;
        });
        // 唯一线程首次失败后必然先遇到空尾页，第二次进入处理器前不能获得成功心跳。
        try (var runtime=new WorkerRuntime(discovery(1),map,settings())) {
            runtime.start();
            try {
                assertTrue(blocked.await(5,TimeUnit.SECONDS));
                assertEquals(0,runtime.statistics(type).polls());
                assertFalse(runtime.healthy(type));
            } finally { release.countDown(); }
            await(()->runtime.healthy(type));
        }
    }

    @Test void slotsShareOneWindowAndRestartDropsUnconsumedHints() throws Exception {
        var source=discovery(0);
        var type=JobType.PAYMENT_CALLBACK;
        var restart=new AtomicBoolean();
        when(source.window(eq(type),eq(0L))).thenAnswer(call->restart.get()
            ? List.of(new TenantCandidate(4,true))
            : List.of(new TenantCandidate(1,true),new TenantCandidate(2,true),new TenantCandidate(3,true)));
        var seen=new LinkedBlockingQueue<Long>();
        var release=new CountDownLatch(1);
        var map=batches();
        map.put(type,(tenant,owner)->{
            seen.add(tenant);
            try { release.await(5,TimeUnit.SECONDS); }
            catch(InterruptedException e) { Thread.currentThread().interrupt(); }
            return 0;
        });
        try(var runtime=new WorkerRuntime(source,map,new WorkerRuntime.Settings(2,1,1,50,1000));
            var pool=Executors.newSingleThreadExecutor()) {
            runtime.start();
            try {
                assertEquals(Set.of(1L,2L),Set.of(seen.poll(3,TimeUnit.SECONDS),seen.poll(3,TimeUnit.SECONDS)));
                assertEquals(1,runtime.statistics(type).discoveries());
                var stopping=pool.submit(()->runtime.stop());
                await(()->!runtime.isRunning());
                release.countDown();
                stopping.get(3,TimeUnit.SECONDS);
            } finally { release.countDown(); }
            restart.set(true);
            runtime.start();
            assertEquals(4L,seen.poll(3,TimeUnit.SECONDS));
        }
    }

    @Test void invalidCapacityOrMissingTaskTypeCannotStart() {
        assertThrows(IllegalArgumentException.class,()->new WorkerRuntime.Settings(1,1,1,1,1,1,3,8,50,1000));
        assertThrows(IllegalArgumentException.class,()->new WorkerRuntime.Settings(1,1,1,1,1,1,0,-1,50,1000));
        assertThrows(IllegalArgumentException.class,()->new WorkerRuntime.Settings(9,1,1,50,1000));
        assertThrows(IllegalArgumentException.class,()->new WorkerRuntime.Settings(1,1,1,0,1000));
        assertThrows(IllegalArgumentException.class,()->new WorkerRuntime.Settings(1,1,1,50,30001));
        assertThrows(IllegalArgumentException.class,()->new WorkerRuntime(discovery(1),Map.of(),settings()));
    }
}
