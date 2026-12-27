package com.lrj.trade.jobs.mapper;

import com.lrj.trade.jobs.model.JobLease;
import com.lrj.trade.jobs.model.TenantCandidate;
import java.util.List;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;

/** 任务表独立持久化边界，所有租约时间在数据库计算，不信任工作进程时钟。 */
@Mapper
public interface JobLeaseMapper {
    /** 使用主库时间续期。 */
    int paymentHeartbeat(@Param("tenant") long tenant);
    /** 按队列索引判断是否存在超期任务。 */
    boolean paymentReady(@Param("tenant") long tenant);
    /** 固定发布类型的租户内队列，包括坏事件键任务。 */
    List<com.lrj.trade.jobs.model.PublicationTask> publicationTasks(@Param("tenant") long tenant,@Param("state") String state,@Param("after") long after,@Param("limit") int limit);
    /** 与旧列表共享查询范围，计算指定条件下的全量条数。 */
    long publicationTasksCount(@Param("tenant") long tenant, @Param("state") String state);
    /** 按稳定顺序取指定偏移的页内记录，首页从零开始。 */
    List<com.lrj.trade.jobs.model.PublicationTask> publicationTasksAtOffset(@Param("tenant") long tenant, @Param("state") String state, @Param("limit") int limit, @Param("offset") long offset);
    /** 事件锁之后当前锁读隔离任务，不能从RR历史快照选重试基数。 */
    List<JobLease> lockReviewedPublication(@Param("tenant") long tenant,@Param("eventId") String eventId);
    /** 只重启发布隔离任务，不重置全局令牌和累计次数。 */
    int requeuePublication(@Param("tenant") long tenant,@Param("eventId") String eventId);
    /** 通过类型/可运行/租户索引直接定位下一个租户，不遍历该租户的所有任务。 */
    List<TenantCandidate> nextTenant(@Param("type") String type,@Param("after") long after);
    /** 固定读取至多64条队列记录及一条边界提示，禁止携带业务内容。 */
    List<TenantCandidate> tenantWindow(@Param("type") String type,@Param("after") long after);
    /** 唯一业务键只占位，重放不重置任务历史。 */
    int insertJob(@Param("tenant") long tenant, @Param("type") String type, @Param("business") String business,@Param("traceParent") String traceParent);
    /** 首次预约，不借重复插入重启已完成任务。 */
    int schedule(@Param("tenant") long tenant,@Param("type") String type,@Param("business") String business,
        @Param("runAt") java.time.Instant runAt,@Param("traceParent") String traceParent);
    /** 运行中只递增唤醒代数，不抢夺或延长租约。 */
    int wake(@Param("tenant") long tenant,@Param("type") String type,@Param("business") String business);
    /** 跳过已锁任务，单租户单类型有界领取，锁保留至本地租约提交。 */
    List<Long> claimable(@Param("tenant") long tenant, @Param("type") String type, @Param("limit") int limit);
    /** 已持行锁后递增接管令牌和尝试次数。 */
    int claim(@Param("tenant") long tenant, @Param("id") long id, @Param("owner") String owner, @Param("leaseMicros") long leaseMicros);
    /** 当前事务内读取刚写入的租约凭据。 */
    List<JobLease> read(@Param("tenant") long tenant, @Param("id") long id);
    /** 先取得行锁再执行带数据库当前时间的条件更新，避免锁等待使时间判断过时。 */
    List<JobLease> lock(@Param("tenant") long tenant, @Param("id") long id);
    /** 原工作者只能延长仍有效的租约，不能续活过期令牌。 */
    int renew(@Param("tenant") long tenant, @Param("id") long id, @Param("owner") String owner,
              @Param("token") long token, @Param("leaseMicros") long leaseMicros, @Param("type") String type, @Param("business") String business);
    /** 完成或退避必须匹配当前有效令牌，与调用方业务写入共享事务。 */
    int finish(@Param("tenant") long tenant, @Param("id") long id, @Param("owner") String owner,
               @Param("token") long token, @Param("state") String state, @Param("delayMicros") long delayMicros,
               @Param("error") String error, @Param("type") String type, @Param("business") String business);

    /** 补漏时普通读取所有既有业务键，避免积压期间反复锁住发布中的任务。 */
    List<String> existingPublications(@Param("tenant") long tenant, @Param("events") List<String> events);
    /** 并发补漏撞到唯一键时不修改原任务。 */
    int backfillPublications(@Param("tenant") long tenant, @Param("events") List<String> events,
                             @Param("traceParent") String traceParent);

    /** 新事件批次不得重置已有任务，遇到键冲突整笔回滚。 */
    int insertNewPublications(@Param("tenant") long tenant, @Param("events") List<String> events,
                              @Param("traceParent") String traceParent);
}
