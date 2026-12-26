package com.lrj.trade.server.auditarchive;

import java.time.Instant;
import java.util.List;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;

/** 历史发布档案只读同租户 SENT 事实，按数据库时间判断存龄。 */
@Mapper
public interface OutboxArchiveMapper {
    /** 固定原事件和发布确认位置，保留失败历史与重放轮次。 */
    record Entry(long id, long tenantId, String eventId, String eventType, String aggregateId, String payload,
                 long version, Instant createdAt, Instant updatedAt, Instant publishedAt, String topic,
                 int partition, long offset, long failureCount, String lastPublishError, Instant firstFailureAt,
                 Instant lastFailureAt, long publishAttemptBase, long replayCount, Instant lastReplayedAt,
                 boolean eligible) {
        /** 日志不展开历史消息。 */
        @Override public String toString() { return "OutboxArchiveEntry[REDACTED]"; }
    }

    /** 固定本轮上界，不追赶归档过程中新增的确认。 */
    Long upper(@Param("tenant") long tenant);

    /** 每页最多五个确认事件，未到存龄的行也推进本轮游标。 */
    List<Entry> page(@Param("tenant") long tenant, @Param("after") long after, @Param("upper") long upper,
                     @Param("seconds") long seconds);
}
