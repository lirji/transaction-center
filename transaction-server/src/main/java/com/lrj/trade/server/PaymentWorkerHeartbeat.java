package com.lrj.trade.server;

import com.lrj.trade.core.JobType;
import com.lrj.trade.jobs.JobLeaseService;
import com.lrj.trade.jobs.WorkerRuntime;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.scheduling.annotation.EnableScheduling;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

/** 只有启用风控的 Worker 可为已绑定租户续期。多实例共享最后一次健康采样。 */
@Component
@EnableScheduling
@ConditionalOnProperty(name={"trade.worker.enabled","trade.payment.risk.enabled"},havingValue="true")
public class PaymentWorkerHeartbeat {
    private final WorkerRuntime runtime;
    private final JobLeaseService jobs;
    private final long tenant;

    /** 风控适配器完成身份配置校验后才能启用信号。 */
    public PaymentWorkerHeartbeat(WorkerRuntime runtime,JobLeaseService jobs,
            @Value("${trade.payment.risk.tenant}") long tenant) {
        this.runtime=runtime;
        this.jobs=jobs;
        this.tenant=tenant;
    }

    /** 失败不覆盖最后成功时间，API 按数据库时间自动停止新增。 */
    @Scheduled(fixedDelay=5000)
    public void sample() {
        if(runtime.ready() && runtime.enabled(JobType.OUTBOX_PUBLISH)) jobs.paymentHeartbeat(tenant);
    }
}
