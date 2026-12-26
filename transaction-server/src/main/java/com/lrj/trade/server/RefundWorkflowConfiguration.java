package com.lrj.trade.server;

import com.lrj.trade.core.Checks;
import com.lrj.trade.refund.RefundWorkflowService;
import io.micrometer.core.instrument.MeterRegistry;
import java.util.concurrent.*;
import org.apache.kafka.clients.producer.KafkaProducer;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.*;

/** 默认关闭，每个流程工作者仅能发送已配置租户的命令。 */
@Configuration(proxyBeanMethods=false)
@ConditionalOnProperty(name={"trade.worker.enabled","trade.refund-workflow.enabled"},havingValue="true")
public class RefundWorkflowConfiguration {
    @Bean
    RefundWorkflowPublisher refundWorkflowPublisher(@Value("${trade.refund-workflow.key:}") String encoded,
        @Value("${trade.refund-workflow.bootstrap:}") String bootstrap) {
        var key=RefundWorkflowPublisher.signingKey(encoded);
        var config=KafkaEventPublisher.producerProperties(bootstrap);
        config.setProperty("client.id","transaction-center-refund-workflow");
        return new RefundWorkflowPublisher(new KafkaProducer<String,String>(config),key);
    }

    /** 独立串行轮询避免网络超时阻塞支付心跳或到期释放，不累计排队任务。 */
    @Bean(destroyMethod="close")
    AutoCloseable refundWorkflowPoller(RefundWorkflowService service,RefundWorkflowPublisher publisher,
        @Value("${trade.refund-workflow.tenant:0}") long tenant,MeterRegistry meters) {
        Checks.positive(tenant);
        var executor=Executors.newSingleThreadScheduledExecutor(Thread.ofPlatform().name("refund-workflow").factory());
        executor.scheduleWithFixedDelay(()->{
            String outcome;
            try { outcome=service.dispatch(tenant,publisher::publish).name(); }
            catch(RuntimeException failure) { outcome="ERROR"; }
            try { meters.counter("trade.refund.workflow","outcome",outcome).increment(); }
            catch(RuntimeException unavailable) { /* 指标故障不能取消后续轮询。 */ }
        },1,1,TimeUnit.SECONDS);
        return executor::shutdownNow;
    }
}
