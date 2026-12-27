package com.lrj.trade.server;

import com.lrj.trade.core.EventPublisherPort.Receipt;
import com.lrj.trade.core.TraceContext;
import com.lrj.trade.refund.model.WorkflowStart;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.time.Duration;
import java.util.Base64;
import java.util.concurrent.*;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import org.apache.kafka.clients.producer.*;
import org.springframework.transaction.support.TransactionSynchronizationManager;

/** 只签发审批发起命令，密钥与审批回执 RSA 信任集独立。 */
final class RefundWorkflowPublisher implements AutoCloseable {
    private final Producer<String,String> producer;
    private final SecretKeySpec key;
    RefundWorkflowPublisher(Producer<String,String> producer,SecretKeySpec key) {
        this.producer=producer;
        this.key=key;
    }

    static SecretKeySpec signingKey(String encoded) {
        byte[] bytes=Base64.getUrlDecoder().decode(encoded);
        try {
            if(bytes.length<32) throw new IllegalArgumentException("流程签名密钥至少需要32字节");
            return new SecretKeySpec(bytes,"HmacSHA256");
        } finally { java.util.Arrays.fill(bytes,(byte)0); }
    }

    Receipt publish(WorkflowStart item) {
        if(TransactionSynchronizationManager.isActualTransactionActive()) throw new IllegalStateException("禁止事务内投递");
        var record=new ProducerRecord<String,String>(WorkflowStart.TOPIC,item.refundNo(),item.payload());
        try {
            var mac=Mac.getInstance(key.getAlgorithm());
            mac.init(key);
            var signature=mac.doFinal(item.payload().getBytes(StandardCharsets.UTF_8));
            record.headers().add("workflow-signature-v1",Base64.getUrlEncoder().withoutPadding().encode(signature));
            // 追踪头只用于观测，流程签名与实例去重仍只依赖原始合同。
            record.headers().add("traceparent",TraceContext.currentParent().getBytes(StandardCharsets.US_ASCII));
            var ack=producer.send(record).get(15,TimeUnit.SECONDS);
            if(!ack.hasOffset()) throw new IllegalStateException("缺少审批投递位置");
            return new Receipt(item.eventId(),ack.topic(),ack.partition(),ack.offset());
        } catch(InterruptedException interrupted) {
            Thread.currentThread().interrupt();
            throw new IllegalStateException("流程投递中断");
        } catch(GeneralSecurityException | ExecutionException | TimeoutException uncertain) {
            throw new IllegalStateException("流程投递未确认");
        }
    }

    /** 等待网络资源有界释放。 */
    @Override public void close() { producer.close(Duration.ofSeconds(5)); }
}
