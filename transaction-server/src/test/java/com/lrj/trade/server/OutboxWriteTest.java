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
}
