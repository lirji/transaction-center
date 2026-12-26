package com.lrj.trade.core;

import java.util.concurrent.atomic.LongAdder;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;

/** 仅统计本实例事务已提交的可发布事件与 SENT 状态变更，不保留租户或载荷。 */
@Component
public final class OutboxFlow {
    private final LongAdder created = new LongAdder();
    private final LongAdder sent = new LongAdder();

    /** V1 事件和任务一同提交的数量，不含历史内部引用。 */
    public long created() { return created.sum(); }

    /** ACK 后本地成功提交的数量，不代表下游已消费。 */
    public long sent() { return sent.sum(); }

    void recordCreated(int count) { pending().createdCount += count; }
    void recordSent() { pending().sentCount++; }

    // 多规格订单在同一事务产生多条事件，共用一份计数，挂起与恢复由 Spring 管理。
    private Pending pending() {
        if (TransactionSynchronizationManager.getResource(this) instanceof Pending existing) return existing;
        var pending = new Pending();
        TransactionSynchronizationManager.bindSynchronizedResource(this, pending);
        TransactionSynchronizationManager.registerSynchronization(pending);
        return pending;
    }

    /** 每笔事务独立暂存，回滚时整体丢弃。 */
    private final class Pending implements TransactionSynchronization {
        private long createdCount;
        private long sentCount;

        /** 租约失效、提交失败和结果未知均不计作本地成功。 */
        @Override public void afterCompletion(int status) {
            if (status == STATUS_COMMITTED) {
                if (createdCount > 0) created.add(createdCount);
                if (sentCount > 0) sent.add(sentCount);
            }
        }
    }
}
