package com.lrj.trade.core.query;

import java.time.Instant;
import java.util.List;
import java.util.function.LongFunction;
import java.util.function.LongSupplier;

/** 页码、总数和结果须由调用方在同一个数据库快照内读取。 */
public record AdminNumberedPage<T>(
        List<T> items, long page, int pageSize, long totalCount, long totalPages, Instant observedAt) {

    /** 精确分页。仅适用于按相同条件、排序与页容量查询，且映射时不丢弃行的列表。 */
    public static <T> AdminNumberedPage<T> read(long requestedPage, int pageSize, Instant observedAt,
            LongSupplier count, LongFunction<List<T>> readRows) {
        if (requestedPage < 1 || requestedPage > AdminNumbers.MAX_SAFE_INTEGER
                || pageSize < 1 || pageSize > AdminQuery.MAX_LIMIT) {
            throw AdminQuery.invalid();
        }
        if (requestedPage != 1) {
            // 先归正页码，避免按客户端传入的大偏移量扫描。
            return of(requestedPage, pageSize, count.getAsLong(), observedAt, readRows);
        }
        // 首页不足一页时行数即总数。恰好满页仍需计数，复用首次读取的行。
        var rows = readRows.apply(0);
        long total = rows.size() < pageSize ? rows.size() : count.getAsLong();
        return of(1, pageSize, total, observedAt, ignored -> rows);
    }

    /** 先按真实总量归正页码，避免无效深页触发大偏移查询。 */
    public static <T> AdminNumberedPage<T> of(long requestedPage, int pageSize, long totalCount,
            Instant observedAt, LongFunction<List<T>> readRows) {
        AdminNumbers.require(totalCount);
        if (totalCount == 0) {
            return new AdminNumberedPage<>(List.of(), 1, pageSize, 0, 0, observedAt);
        }
        long totalPages = (totalCount - 1) / pageSize + 1;
        long page = Math.min(requestedPage, totalPages);
        long offset = (page - 1) * pageSize;
        return new AdminNumberedPage<>(List.copyOf(readRows.apply(offset)),
                page, pageSize, totalCount, totalPages, observedAt);
    }
}
