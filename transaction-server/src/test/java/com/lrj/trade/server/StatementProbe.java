package com.lrj.trade.server;

import java.sql.Connection;
import java.sql.Statement;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import java.util.function.Supplier;
import org.apache.ibatis.executor.statement.StatementHandler;
import org.apache.ibatis.plugin.*;

/** 仅统计当前测试线程实际准备的 MyBatis 语句，排除造数和其他线程的操作。 */
@Intercepts({@Signature(type = StatementHandler.class, method = "prepare", args = {Connection.class, Integer.class}),
    @Signature(type = StatementHandler.class, method = "update", args = {Statement.class})})
final class StatementProbe implements Interceptor {
    private final ThreadLocal<int[]> current = new ThreadLocal<>();

    private final ThreadLocal<LockWindow> window = new ThreadLocal<>();

    /** 仅测首个余额更新成功返回到事务提交回调的间隔，不含首次等待。 */
    private static final class LockWindow implements TransactionSynchronization {
        long start;
        long end;
        @Override public void afterCommit() { end = System.nanoTime(); }
    }

    Timing timeSettlement(Runnable action) {
        var lock = new LockWindow();
        window.set(lock);
        try {
            long start = System.nanoTime();
            action.run();
            if (lock.start == 0 || lock.end < lock.start) throw new AssertionError("未观测到余额更新和提交");
            return new Timing((System.nanoTime() - start) / 1000, (lock.end - lock.start) / 1000);
        } finally {
            window.remove();
        }
    }

    record Timing(long elapsedUs, long windowUs) {}

    @Override public Object intercept(Invocation invocation) throws Throwable {
        var result = invocation.proceed();
        if ("update".equals(invocation.getMethod().getName())) {
            var lock = window.get();
            if (lock != null && lock.start == 0 && result instanceof Integer rows && rows > 0
                    && ((StatementHandler) invocation.getTarget()).getBoundSql().getSql().stripLeading()
                        .startsWith("UPDATE tc_inventory_balance ")) {
                lock.start = System.nanoTime();
                TransactionSynchronizationManager.registerSynchronization(lock);
            }
            return result;
        }
        var counter = current.get();
        if (counter != null) counter[0]++;
        return result;
    }

    <T> Sample<T> measure(Supplier<T> action) {
        int[] counter = {0};
        current.set(counter);
        try {
            var value = action.get();
            return new Sample<>(value, counter[0]);
        } finally {
            current.remove();
        }
    }

    record Sample<T>(T value, int statements) {}
}
