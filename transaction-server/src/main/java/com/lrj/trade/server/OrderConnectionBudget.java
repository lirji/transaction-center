package com.lrj.trade.server;

import com.lrj.trade.core.TradeException;
import com.zaxxer.hikari.HikariDataSource;
import java.util.concurrent.Semaphore;
import java.util.function.Supplier;
import javax.sql.DataSource;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

/** 两个同步下单入口共用实例预算，在第一次借连接前限制并发，不占用资金处理线程排队。 */
@Component
public final class OrderConnectionBudget {
    public static final String BUSY = "ORDER_CAPACITY_BUSY";
    private final Semaphore slots;

    /** 以实际连接池上限扣除预留量，零表示兼容原行为。预留只限制下单，不排斥其他业务借用。 */
    public OrderConnectionBudget(DataSource source, @Value("${trade.order.pool-headroom:0}") int headroom) {
        if (headroom == 0) {
            slots = null;
            return;
        }
        if (!(source instanceof HikariDataSource pool) || headroom < 0 || headroom >= pool.getMaximumPoolSize())
            throw new IllegalArgumentException("下单预留量必须小于 Hikari 连接池上限且不能为负");
        slots = new Semaphore(pool.getMaximumPoolSize() - headroom);
    }

    /** 包括回放查询在内，拒绝时不读写命令表。业务异常和提交失败均释放许可。 */
    public <T> T execute(Supplier<T> action) {
        if (slots == null) return action.get();
        if (!slots.tryAcquire()) throw new TradeException(BUSY, "下单繁忙，请保留原幂等键稍后重试");
        try {
            return action.get();
        } finally {
            slots.release();
        }
    }
}
