package com.lrj.trade.core;

/** 领域只提交业务引用，任务持久化由独立模块实现，防止支付反向依赖任务执行器。 */
public interface JobSchedulerPort {
    /** 仅新增尝试前检查试点租户的工作进程与积压。 */
    void requirePaymentCapacity(long tenant);

    /** 必须加入业务事务；重复提交不重置已完成或待人工核对任务。 */
    void enqueue(long tenant, JobType type, String businessKey);

    /** 业务事务内首次预约UTC执行时间；重放不改变原任务或重启终态。 */
    void schedule(long tenant,JobType type,String businessKey,java.time.Instant runAt);

    /** 业务事务内唤醒；运行中也持久记录新唤醒，旧工作者退避不得吞掉它。 */
    void wake(long tenant,JobType type,String businessKey);

    /** 历史发布补漏只填缺失任务，任何已存在的状态、租约和重试证据都保留。 */
    void backfillPublications(long tenant, java.util.List<String> eventIds);

    /** 仅供同一事务刚插入的全新事件使用，不允许覆盖历史任务。 */
    void enqueueNewPublications(long tenant, java.util.List<String> eventIds);
}
