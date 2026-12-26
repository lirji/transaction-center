package com.lrj.trade.server;

import com.lrj.trade.core.*;
import com.lrj.trade.core.mapper.OutboxMapper;
import java.time.Instant;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

/** 没有持久化事件时，事务必须失败，不能生成孤立发布任务。 */
class OutboxWriteTest {
    @Test void missingEventStopsPublication() {
        var jobs = mock(JobSchedulerPort.class);
        var outbox = new Outbox(mock(OutboxMapper.class), jobs);
        var event = MemberRegisteredEvent.create(1, 2, Instant.parse("2026-01-01T00:00:00Z"));
        assertThrows(IllegalStateException.class, () -> outbox.memberRegistered(event));
        assertThrows(IllegalStateException.class, () -> outbox.append(1, "test.internal.v0", "2"));
        verifyNoInteractions(jobs);
    }

    @Test void incompleteOrCrossTenantPairsCannotEnqueue() {
        var jobs = mock(JobSchedulerPort.class);
        var mapper = mock(OutboxMapper.class);
        var outbox = new Outbox(mapper, jobs);
        var at = Instant.parse("2026-01-01T00:00:00Z");
        var data = new InventoryChangedEvent.Data("1", "2", "op", 8, 2, 0, 10, 2);
        var first = InventoryChangedEvent.create(1, at, data);
        var second = InventoryChangedEvent.create(2, at, data);
        assertThrows(TradeException.class, () -> outbox.inventoryReservations(1, java.util.List.of(first, second)));
        verifyNoInteractions(mapper);
        when(mapper.insertInventoryPairs(eq(1L), anyList())).thenReturn(1);
        assertThrows(TradeException.class, () -> outbox.inventoryReservations(1, java.util.List.of(first)));
        verifyNoInteractions(jobs);
    }

    @Test void suspendedTransactionsKeepSeparateCounters() throws Exception {
        var source = mock(javax.sql.DataSource.class);
        when(source.getConnection()).thenAnswer(call -> mock(java.sql.Connection.class));
        var tx = new org.springframework.transaction.support.TransactionTemplate(
            new org.springframework.jdbc.datasource.DataSourceTransactionManager(source));
        tx.setPropagationBehavior(org.springframework.transaction.TransactionDefinition.PROPAGATION_REQUIRES_NEW);
        var mapper = mock(OutboxMapper.class);
        when(mapper.insertV1Event(anyLong(), anyString(), anyString(), anyString(), anyString())).thenReturn(1);
        var flow = new OutboxFlow();
        var outbox = new Outbox(mapper, mock(JobSchedulerPort.class), flow);
        var at = Instant.parse("2026-01-01T00:00:00Z");
        tx.executeWithoutResult(outer -> {
            outbox.memberRegistered(MemberRegisteredEvent.create(1, 1, at));
            tx.executeWithoutResult(inner -> {
                outbox.memberRegistered(MemberRegisteredEvent.create(1, 2, at));
                outbox.memberRegistered(MemberRegisteredEvent.create(1, 3, at));
                assertEquals(0, flow.created());
            });
            assertEquals(2, flow.created());
            outbox.memberRegistered(MemberRegisteredEvent.create(1, 4, at));
            outer.setRollbackOnly();
        });
        assertEquals(2, flow.created());
        assertFalse(org.springframework.transaction.support.TransactionSynchronizationManager.hasResource(flow));
        var registry = new io.micrometer.prometheusmetrics.PrometheusMeterRegistry(
                io.micrometer.prometheusmetrics.PrometheusConfig.DEFAULT);
        try {
            new OutboxFlowMetrics().outboxFlowBinder(flow).bindTo(registry);
            String metrics = registry.scrape();
            assertTrue(metrics.contains("trade_outbox_events_enqueued_total 2"), metrics);
            assertTrue(metrics.contains("trade_outbox_events_sent_total 0"), metrics);
        } finally {
            registry.close();
        }
    }
}
