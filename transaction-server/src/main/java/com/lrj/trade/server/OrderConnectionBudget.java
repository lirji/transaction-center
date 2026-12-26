package com.lrj.trade.server;

import com.lrj.trade.core.TradeException;
import com.zaxxer.hikari.HikariDataSource;
import io.micrometer.core.instrument.FunctionCounter;
import io.micrometer.core.instrument.Gauge;
import io.micrometer.core.instrument.MeterRegistry;
import io.micrometer.core.instrument.binder.MeterBinder;
import java.util.concurrent.Semaphore;
import java.util.concurrent.atomic.LongAdder;
import org.springframework.beans.factory.annotation.Autowired;
import java.util.function.Supplier;
import javax.sql.DataSource;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

/** 两个同步下单入口共用实例预算，在第一次借连接前限制并发，不占用资金处理线程排队。 */
@Component
public final class OrderConnectionBudget implements MeterBinder {
    public static final String BUSY = "ORDER_CAPACITY_BUSY";
    private final Semaphore slots;

    private final HikariDataSource monitored;
    private final int reserve;
    private final LongAdder slotRejected = new LongAdder();
    private final LongAdder poolRejected = new LongAdder();

    /** 兼容只按下单并发数限流的调用方。 */
    public OrderConnectionBudget(DataSource source, int headroom) {
        this(source, headroom, false);
    }

    /** 以实际连接池上限扣除预留量，零表示兼容原行为。预留只限制下单，不排斥其他业务借用。 */
    @Autowired
    public OrderConnectionBudget(DataSource source, @Value("${trade.order.pool-headroom:0}") int headroom,
            @Value("${trade.order.pool-pressure-enabled:false}") boolean pressureEnabled) {
        reserve = headroom;
        if (pressureEnabled && headroom == 0)
            throw new IllegalArgumentException("动态下单保护需要正数连接预留量");
        if (headroom == 0) {
            monitored = null;
            slots = null;
            return;
        }
        if (!(source instanceof HikariDataSource pool) || headroom < 0 || headroom >= pool.getMaximumPoolSize())
            throw new IllegalArgumentException("下单预留量必须小于 Hikari 连接池上限且不能为负");
        monitored = pressureEnabled ? pool : null;
        slots = new Semaphore(pool.getMaximumPoolSize() - headroom);
    }

    /** 拒绝计数只按固定原因区分，抓取指标不借用连接。 */
    @Override public void bindTo(MeterRegistry registry) {
        FunctionCounter.builder("trade.order.capacity.rejected",slotRejected,LongAdder::sum)
                .tag("reason","slots").register(registry);
        FunctionCounter.builder("trade.order.capacity.rejected",poolRejected,LongAdder::sum)
                .tag("reason","pool").register(registry);
        if (slots != null) Gauge.builder("trade.order.capacity.available",slots,Semaphore::availablePermits).register(registry);
    }

    private TradeException reject(LongAdder counter) {
        counter.increment();
        return new TradeException(BUSY, "下单繁忙，请保留原幂等键稍后重试");
    }

    /** 包括回放查询在内，拒绝时不读写命令表。业务异常和提交失败均释放许可。 */
    public <T> T execute(Supplier<T> action) {
        if (slots == null) return action.get();
        if (!slots.tryAcquire()) throw reject(slotRejected);
        try {
            // 只读取本地瞬时值，不能保证跨业务原子预留。拒绝同样走 finally 释放许可。
            if (monitored != null) {
                var pool = monitored.getHikariPoolMXBean();
                if (pool == null || pool.getThreadsAwaitingConnection() > 0
                        || pool.getActiveConnections() >= monitored.getMaximumPoolSize() - reserve)
                    throw reject(poolRejected);
            }
            return action.get();
        } finally {
            slots.release();
        }
    }
}
