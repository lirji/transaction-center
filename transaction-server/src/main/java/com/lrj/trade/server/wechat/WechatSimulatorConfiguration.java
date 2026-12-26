package com.lrj.trade.server.wechat;

import io.micrometer.core.instrument.MeterRegistry;
import java.time.Clock;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

/** 微信模拟默认关闭，API 负责验签解密，只有 Worker 可加载应用私钥及出站客户端。 */
@Configuration(proxyBeanMethods=false)
@ConditionalOnProperty(name="trade.wechat.simulator.enabled",havingValue="true")
public class WechatSimulatorConfiguration {
    @Bean WechatBindings wechatBindings(@Value("${trade.wechat.simulator.file:}") String file,
                                         @Value("${trade.worker.enabled:false}") boolean worker) {
        return WechatBindings.load(file,worker);
    }

    @Bean WechatNotificationVerifier wechatVerifier(WechatBindings bindings,Clock clock) {
        return new WechatNotificationVerifier(bindings,clock);
    }

    /** 出站凭据和客户端限定在任务实例。 */
    @Configuration(proxyBeanMethods=false)
    @ConditionalOnProperty(name={"trade.wechat.simulator.enabled","trade.worker.enabled"},havingValue="true")
    static class Worker {
        @Bean(destroyMethod="close") WechatGateway wechatGateway(Clock clock,MeterRegistry meters,@Value("${trade.wechat.simulator.port:0}") int port) {
            return new WechatGateway(clock,meters,port);
        }

        @Bean WechatPaymentAdapter wechatPayment(WechatBindings bindings,WechatGateway gateway,Clock clock) {
            return new WechatPaymentAdapter(bindings,gateway,clock);
        }

        @Bean WechatRefundAdapter wechatRefund(WechatBindings bindings,WechatGateway gateway) {
            return new WechatRefundAdapter(bindings,gateway);
        }
    }
}
