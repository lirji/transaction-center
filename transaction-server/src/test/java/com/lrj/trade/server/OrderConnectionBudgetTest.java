package com.lrj.trade.server;

import com.lrj.trade.core.TradeException;
import com.zaxxer.hikari.HikariDataSource;
import org.junit.jupiter.api.Test;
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
