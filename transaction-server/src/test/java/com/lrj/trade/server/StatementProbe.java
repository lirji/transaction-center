package com.lrj.trade.server;

import java.sql.Connection;
import java.util.function.Supplier;
import org.apache.ibatis.executor.statement.StatementHandler;
import org.apache.ibatis.plugin.*;

/** 仅统计当前测试线程实际准备的 MyBatis 语句，排除造数和其他线程的操作。 */
@Intercepts(@Signature(type = StatementHandler.class, method = "prepare", args = {Connection.class, Integer.class}))
final class StatementProbe implements Interceptor {
    private final ThreadLocal<int[]> current = new ThreadLocal<>();

    @Override public Object intercept(Invocation invocation) throws Throwable {
        var result = invocation.proceed();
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
