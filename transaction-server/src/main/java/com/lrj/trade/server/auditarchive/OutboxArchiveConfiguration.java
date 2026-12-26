package com.lrj.trade.server.auditarchive;

import com.xxl.job.core.context.XxlJobHelper;
import com.xxl.job.core.executor.impl.XxlJobSpringExecutor;
import com.xxl.job.core.handler.annotation.XxlJob;
import java.net.URI;
import java.time.Duration;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.*;

/** 发布档案默认关闭，身份、来源租户、存龄与存储均独立配置。 */
@Configuration(proxyBeanMethods=false)
@ConditionalOnProperty(prefix="trade.outbox-archive",name="enabled",havingValue="true")
class OutboxArchiveConfiguration {
    @Bean
    S3ArchiveObjects outboxArchiveObjects(@Value("${trade.outbox-archive.endpoint}") URI endpoint,
            @Value("${trade.outbox-archive.bucket}") String bucket,
            @Value("${trade.outbox-archive.region:us-east-1}") String region,
            @Value("${trade.outbox-archive.write-key}") String writeKey,
            @Value("${trade.outbox-archive.write-secret}") String writeSecret,
            @Value("${trade.outbox-archive.restore-key}") String restoreKey,
            @Value("${trade.outbox-archive.restore-secret}") String restoreSecret) {
        return S3ArchiveObjects.open(endpoint,bucket,region,writeKey,writeSecret,restoreKey,restoreSecret);
    }

    @Bean
    OutboxHistoryArchive outboxHistoryArchive(OutboxArchiveMapper mapper,
            @Qualifier("outboxArchiveObjects") ArchiveObjects objects,
            @Value("${trade.outbox-archive.tenant-id}") long tenant,
            @Value("${trade.outbox-archive.minimum-age}") Duration age) {
        return new OutboxHistoryArchive(tenant,age,mapper,objects);
    }

    /** 调度处理器和执行器均需显式启用。 */
    @Configuration(proxyBeanMethods=false)
    @ConditionalOnProperty(name={"trade.outbox-archive.enabled","trade.outbox-archive.scheduler-enabled"},havingValue="true")
    static class Scheduler {
        @Bean
        XxlJobSpringExecutor outboxArchiveExecutor(@Value("${trade.outbox-archive.scheduler-admin}") String admin,
                @Value("${trade.outbox-archive.scheduler-token}") String token,
                @Value("${trade.outbox-archive.scheduler-port}") int port,
                @Value("${trade.refund-archive.enabled:false}") boolean refundArchive) {
            // XXL-JOB 同进程扫描处理器，独立运行避免退款档案处理器注册到消息归档执行器。
            if (refundArchive || admin.isBlank() || token.isBlank() || port < 1024 || port > 65535)
                throw new IllegalArgumentException("消息归档需独立执行器及有效的调度地址、凭据和端口");
            var executor = new XxlJobSpringExecutor();
            executor.setAdminAddresses(admin);
            executor.setAccessToken(token);
            executor.setAppname("trade-outbox-archive");
            executor.setPort(port);
            return executor;
        }

        @Bean
        ArchiveJob outboxArchiveJob(OutboxHistoryArchive archive) { return new ArchiveJob(archive); }
    }

    /** 调度参数只接受本轮游标，不能传递存储位置、租户或存龄。 */
    record ArchiveJob(OutboxHistoryArchive archive) {
        /** 调度端只在整页核验通过后才可采用新位置。 */
        @XxlJob("tradeOutboxArchivePage")
        public void run() {
            String input = XxlJobHelper.getJobParam();
            if (input==null || !input.matches("[0-9]{1,19},[0-9]{1,19}")) throw new IllegalArgumentException("归档游标无效");
            var pair = input.split(",");
            var page = archive.copy(Long.parseLong(pair[0]),Long.parseLong(pair[1]));
            XxlJobHelper.handleSuccess("after="+page.after()+",upper="+page.upper()+",scanned="+page.scanned()
                    +",verified="+page.receipts().size()+",completed="+page.completed());
        }
    }
}
