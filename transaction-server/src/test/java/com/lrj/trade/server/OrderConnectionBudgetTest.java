package com.lrj.trade.server;

import com.lrj.trade.core.TradeException;
import com.zaxxer.hikari.HikariDataSource;
import org.junit.jupiter.api.Test;
import static org.mockito.Mockito.*;
import static org.junit.jupiter.api.Assertions.*;

class OrderConnectionBudgetTest {
    @Test void invalidBudgetAndDisabledMode() {
        try(var pool=new HikariDataSource()) {
            pool.setMaximumPoolSize(2);
            for(int invalid:new int[]{-1,2,3})
                assertThrows(IllegalArgumentException.class,()->new OrderConnectionBudget(pool,invalid));
            var disabled=new OrderConnectionBudget(pool,0);
            assertEquals("ok",disabled.execute(()->disabled.execute(()->"ok")));
        }
    }

    @Test void sharedPoolPressureRejectsBeforeBusinessAndReleasesEveryPermit() {
        var source=mock(HikariDataSource.class);
        var pool=mock(com.zaxxer.hikari.HikariPoolMXBean.class);
        when(source.getMaximumPoolSize()).thenReturn(3);
        assertThrows(IllegalArgumentException.class,()->new OrderConnectionBudget(source,0,true));
        var budget=new OrderConnectionBudget(source,1,true);
        var registry=new io.micrometer.core.instrument.simple.SimpleMeterRegistry();
        budget.bindTo(registry);
        Runnable rejected=()->assertEquals(OrderConnectionBudget.BUSY,
            assertThrows(TradeException.class,()->budget.execute(()->fail("拒绝时不能执行业务"))).code());
        rejected.run();
        when(source.getHikariPoolMXBean()).thenReturn(pool);
        when(pool.getActiveConnections()).thenReturn(2);
        rejected.run();
        when(pool.getActiveConnections()).thenReturn(1);
        when(pool.getThreadsAwaitingConnection()).thenReturn(1);
        rejected.run();
        assertEquals(2,registry.get("trade.order.capacity.available").gauge().value());
        when(pool.getThreadsAwaitingConnection()).thenReturn(0);
        assertEquals("ok",budget.execute(()->budget.execute(()->{rejected.run();return "ok";})));
        assertEquals(3,registry.get("trade.order.capacity.rejected").tag("reason","pool").functionCounter().count());
        assertEquals(1,registry.get("trade.order.capacity.rejected").tag("reason","slots").functionCounter().count());
        assertEquals(2,registry.get("trade.order.capacity.available").gauge().value());
    }

    @Test void saturationIsRetryableAndExceptionReleasesSlot() {
        try(var pool=new HikariDataSource()) {
            pool.setMaximumPoolSize(2);
            var budget=new OrderConnectionBudget(pool,1);
            var error=assertThrows(TradeException.class,()->budget.execute(()->budget.execute(()->fail("不能进入业务"))));
            assertEquals("ORDER_CAPACITY_BUSY",error.code());
            var response=new Errors().business(error);
            assertEquals(429,response.getStatusCode().value());
            assertEquals("1",response.getHeaders().getFirst("Retry-After"));
            assertTrue(response.getBody().retryable());
            assertEquals("ok",budget.execute(()->"ok"));
        }
    }
}
