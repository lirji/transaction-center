package com.lrj.trade.server.alipay;

import io.micrometer.core.instrument.MeterRegistry;
import java.time.Clock;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

/** 沙箱默认关闭，API 只验签，只有 Worker 可加载应用私钥及出站客户端。 */
@Configuration(proxyBeanMethods=false)
@ConditionalOnProperty(name="trade.alipay.sandbox.enabled",havingValue="true")
public class AlipaySandboxConfiguration {
    @Bean AlipayBindings alipayBindings(@Value("${trade.alipay.sandbox.file:}") String file,
                                         @Value("${trade.worker.enabled:false}") boolean worker) {
        return AlipayBindings.load(file,worker);
    }

    @Bean AlipayNotificationVerifier alipayVerifier(AlipayBindings bindings) {
        return new AlipayNotificationVerifier(bindings);
    }

    /** 出站凭据和客户端限定在任务实例。 */
    @Configuration(proxyBeanMethods=false)
    @ConditionalOnProperty(name={"trade.alipay.sandbox.enabled","trade.worker.enabled"},havingValue="true")
    static class Worker {
        @Bean(destroyMethod="close") AlipayGateway alipayGateway(Clock clock,MeterRegistry meters) {
            return new AlipayGateway(clock,meters);
        }

        @Bean AlipayPaymentAdapter alipayPayment(AlipayBindings bindings,AlipayGateway gateway,Clock clock) {
            return new AlipayPaymentAdapter(bindings,gateway,clock);
        }

        @Bean AlipayRefundAdapter alipayRefund(AlipayBindings bindings,AlipayGateway gateway) {
            return new AlipayRefundAdapter(bindings,gateway);
        }
    }
}
