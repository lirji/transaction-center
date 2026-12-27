package com.lrj.trade.server.recovery;

import com.lrj.trade.core.*;
import com.lrj.trade.server.OutboxQueueObservation;
import io.micrometer.prometheusmetrics.*;
import java.net.URI;
import java.net.http.*;
import java.nio.file.*;
import java.time.Duration;
import java.util.*;
import java.util.concurrent.TimeUnit;
import static org.junit.jupiter.api.Assertions.*;

/** 只观测首次失败的事件，实际发送和确认仍由生产发布器执行。 */
final class RecoveryObservation implements EventPublisherPort {
    private final EventPublisherPort publisher;
    private final OutboxQueueSnapshotPort queue;
    private final Integer port=Integer.getInteger("trade.drill.relay");
    private String event;
    private TraceContext failed,recovered;
    private long firing;

    RecoveryObservation(EventPublisherPort publisher,OutboxQueueSnapshotPort queue) {
        this.publisher=publisher;
        this.queue=queue;
    }

    /** 保持原发布开关。 */
    @Override public boolean enabled() { return publisher.enabled(); }

    /** 第一笔必须真实抛出发布异常，成功重试须沿用同一事件和追踪根。 */
    @Override public Receipt publish(OutboxEventCatalog.Message message) {
        if(event==null) event=message.eventId();
        if(!event.equals(message.eventId())) return publisher.publish(message);
        var attempt=TraceContext.current();
        assertTrue(attempt.sampled());
        assertEquals(message.traceId(),attempt.uuid());
        try {
            var receipt=publisher.publish(message);
            assertNotNull(failed);
            assertEquals(failed.traceId(),attempt.traceId());
            assertNotEquals(failed.spanId(),attempt.spanId());
            recovered=attempt;
            return receipt;
        } catch(RuntimeException failure) {
            if(failed==null) failed=attempt;
            throw failure;
        }
    }

    // 普通 Maven 单测可独立执行，只有完整演练才会产生通知与链路验收证据。
    void awaitNotification(boolean drained,Map<String,Object> evidence) throws Exception {
        if(drained) assertNotNull(recovered);
        else assertNotNull(failed);
        if(port==null) return;
        if(drained) assertTrue(System.nanoTime()-firing<TimeUnit.SECONDS.toNanos(55),"上次采样可能已过期");
        var url=URI.create("http://127.0.0.1:"+port+(drained?"/drained":"/backlog"));
        long start=System.nanoTime();
        var meters=new PrometheusMeterRegistry(PrometheusConfig.DEFAULT);
        try(var client=HttpClient.newHttpClient();AutoCloseable registry=meters::close;
            var observation=new OutboxQueueObservation(queue,meters,5000)) {
            do {
                observation.refresh();
                assertEquals(0,meters.get("trade.outbox.queue.observation.failures").functionCounter().count());
                var request=HttpRequest.newBuilder(url).timeout(Duration.ofSeconds(3))
                        .POST(HttpRequest.BodyPublishers.ofString(meters.scrape())).build();
                var response=client.send(request,HttpResponse.BodyHandlers.ofString());
                assertEquals(200,response.statusCode());
                if(response.body().equals(drained?"firing,resolved":"firing")) {
                    if(!drained) firing=System.nanoTime();
                    evidence.put(drained?"resolvedWaitMs":"firingWaitMs",
                            Math.max(1,TimeUnit.NANOSECONDS.toMillis(System.nanoTime()-start)));
                    return;
                }
                assertEquals(drained?"firing":"",response.body());
                Thread.sleep(1000);
            } while(System.nanoTime()-start<TimeUnit.SECONDS.toNanos(90));
            fail("未收到预期的发布积压通知 "+url.getPath());
        }
    }

    // 仅供本轮 Grafana 查询，不将关联标识上传到验收报告。
    void writeCorrelation(Path directory) throws Exception {
        if(port!=null) Files.write(directory.resolve("correlation.txt"),
                List.of(failed.traceId(),failed.spanId(),recovered.spanId()));
    }
}
