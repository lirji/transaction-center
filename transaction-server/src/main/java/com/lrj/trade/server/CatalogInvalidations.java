package com.lrj.trade.server;

import java.util.HashSet;
import java.util.Set;
import java.util.concurrent.Executor;
import java.util.concurrent.RejectedExecutionException;
import java.util.function.LongConsumer;

/** 合并同一租户尚未开始的目录轮换。集合由单线程执行器的有界队列限制。 */
final class CatalogInvalidations {
    private final Set<Long> queued = new HashSet<>();
    private final Executor executor;
    private final LongConsumer rotate;
    private long coalesced;

    CatalogInvalidations(Executor executor, LongConsumer rotate) {
        this.executor = executor;
        this.rotate = rotate;
    }

    /** 登记与投递不可分割，投递失败不能使后续提交误以为已有失效任务。 */
    synchronized void submit(long tenant) {
        if (!queued.add(tenant)) {
            coalesced++;
            return;
        }
        try {
            executor.execute(() -> {
                // 网络调用开始前解除合并。轮换过程中再提交必须排入下一次轮换。
                synchronized (this) {
                    queued.remove(tenant);
                }
                rotate.accept(tenant);
            });
        } catch (RejectedExecutionException full) {
            queued.remove(tenant);
            throw full;
        }
    }

    synchronized long coalesced() { return coalesced; }
}
