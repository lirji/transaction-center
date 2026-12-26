package com.lrj.trade.server;

import com.lrj.trade.core.OutboxFlow;
import io.micrometer.core.instrument.FunctionCounter;
import io.micrometer.core.instrument.binder.MeterBinder;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

/** API 和 Worker 都可能写事件，按进程采集，抓取不访问数据库。 */
@Configuration(proxyBeanMethods = false)
public class OutboxFlowMetrics {
    /** 分离产生与确认速率，避免将队列重放或网络重试当作吞吐。 */
    @Bean
    public MeterBinder outboxFlowBinder(OutboxFlow flow) {
        return registry -> {
            FunctionCounter.builder("trade.outbox.events.enqueued", flow, OutboxFlow::created).register(registry);
            FunctionCounter.builder("trade.outbox.events.sent", flow, OutboxFlow::sent).register(registry);
        };
    }
}
