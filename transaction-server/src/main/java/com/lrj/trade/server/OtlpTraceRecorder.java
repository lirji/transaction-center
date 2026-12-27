package com.lrj.trade.server;

import com.lrj.trade.core.TraceContext;
import com.lrj.trade.core.TraceRecorder;
import io.micrometer.core.instrument.MeterRegistry;
import io.opentelemetry.api.common.*;
import io.opentelemetry.api.logs.Severity;
import io.opentelemetry.api.trace.*;
import io.opentelemetry.context.Context;
import io.opentelemetry.exporter.otlp.http.logs.OtlpHttpLogRecordExporter;
import io.opentelemetry.exporter.otlp.http.trace.OtlpHttpSpanExporter;
import io.opentelemetry.sdk.logs.SdkLoggerProvider;
import io.opentelemetry.sdk.logs.export.BatchLogRecordProcessor;
import io.opentelemetry.sdk.resources.Resource;
import io.opentelemetry.sdk.trace.SdkTracerProvider;
import io.opentelemetry.sdk.trace.export.BatchSpanProcessor;
import java.net.URI;
import java.time.Duration;
import java.util.Set;
import java.util.concurrent.TimeUnit;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.stereotype.Component;

/** 进程内独立 SDK，仅导出白名单操作的跨度和结果摘要，不接管应用日志或全局上下文。 */
@Component
@ConditionalOnProperty(name="trade.tracing.otlp-enabled",havingValue="true")
final class OtlpTraceRecorder implements TraceRecorder, AutoCloseable {
    private final SdkTracerProvider traces;
    private final SdkLoggerProvider logs;
    private final Tracer tracer;
    private final io.opentelemetry.api.logs.Logger logger;
    private final io.micrometer.core.instrument.Counter limited;
    private final int limit;
    private final java.util.function.LongSupplier ticker;
    private long window;
    private int used;

    @org.springframework.beans.factory.annotation.Autowired
    OtlpTraceRecorder(@Value("${trade.tracing.otlp-endpoint:}") String endpoint,
                      @Value("${trade.tracing.max-spans-per-second:100}") int limit, MeterRegistry meters) {
        this(endpoint,limit,meters,System::nanoTime);
    }

    OtlpTraceRecorder(String endpoint,int limit,MeterRegistry meters,java.util.function.LongSupplier ticker) {
        this.ticker=ticker;
        window=ticker.getAsLong();
        if(limit<1 || limit>10000) throw new IllegalArgumentException("追踪每秒上限须在1至10000之间");
        this.limit=limit;
        String base=checkedOrigin(endpoint);
        limited=meters.counter("trade.tracing.limited");
        var resource=Resource.create(Attributes.of(AttributeKey.stringKey("service.name"),"transaction-center"));
        var spans=OtlpHttpSpanExporter.builder().setEndpoint(base+"/v1/traces").setTimeout(Duration.ofSeconds(2)).build();
        var records=OtlpHttpLogRecordExporter.builder().setEndpoint(base+"/v1/logs").setTimeout(Duration.ofSeconds(2)).build();
        traces=SdkTracerProvider.builder().setResource(resource).addSpanProcessor(BatchSpanProcessor.builder(spans)
            .setMaxQueueSize(1024).setMaxExportBatchSize(128).setScheduleDelay(Duration.ofSeconds(1)).build()).build();
        logs=SdkLoggerProvider.builder().setResource(resource).addLogRecordProcessor(BatchLogRecordProcessor.builder(records)
            .setMaxQueueSize(1024).setMaxExportBatchSize(128).setScheduleDelay(Duration.ofSeconds(1)).build()).build();
        tracer=traces.get("transaction-center");
        logger=logs.get("transaction-center");
    }

    /** 明文仅允许本机回环采集器，禁止把凭据、路径或查询串拼入地址。 */
    private static String checkedOrigin(String value) {
        try {
            URI uri=URI.create(value);
            if(uri.getHost()!=null && uri.getRawUserInfo()==null && uri.getRawQuery()==null && uri.getRawFragment()==null
                && uri.getRawPath().isEmpty() && uri.getPort()!=0 && uri.getPort()<=65535 &&
                ("https".equals(uri.getScheme()) || ("http".equals(uri.getScheme()) &&
                    Set.of("127.0.0.1","[::1]").contains(uri.getHost())))) return value;
        } catch(IllegalArgumentException ignored) { /* 不回显错误地址或凭据。 */ }
        throw new IllegalArgumentException("OTLP 需要 HTTPS 源地址或本机回环地址");
    }

    /** 上游可自行设定 sampled 位，所有采样入口和子调用都受同一进程预算控制。 */
    private synchronized boolean acquire() {
        long now=ticker.getAsLong();
        if(now-window>=TimeUnit.SECONDS.toNanos(1)) { window=now;used=0; }
        if(used>=limit) return false;
        used++;
        return true;
    }

    /** 显式指定父上下文，不读取执行器上可能残留的其他 SDK 上下文。 */
    @Override public Recording start(TraceContext parent,Operation operation) {
        if(!acquire()) { limited.increment();return null; }
        var kind=switch(operation) {
            case HTTP_SERVER -> SpanKind.SERVER;
            case REFUND_WORKFLOW,KAFKA_PUBLISH -> SpanKind.PRODUCER;
            case ALIPAY,WECHAT,RISK,CHECKOUT_QUOTE -> SpanKind.CLIENT;
            default -> SpanKind.CONSUMER;
        };
        var builder=tracer.spanBuilder(operation.name()).setSpanKind(kind);
        if(parent==null) builder.setNoParent();
        else {
            var previous=SpanContext.createFromRemoteParent(parent.traceId(),parent.spanId(),TraceFlags.getSampled(),TraceState.getDefault());
            builder.setParent(Context.root().with(Span.wrap(previous)));
        }
        var span=builder.startSpan();
        var id=span.getSpanContext();
        var current=new TraceContext(id.getTraceId(),id.getSpanId(),true);
        return new Recording(current,success->{
            try {
                if(!success) span.setStatus(StatusCode.ERROR);
                logger.logRecordBuilder().setContext(Context.root().with(span)).setSeverity(success?Severity.INFO:Severity.WARN)
                    .setBody("traceId="+current.traceId()+" spanId="+current.spanId()+" operation="+operation.name()
                        +" result="+(success?"completed":"error")).emit();
            } finally { span.end(); }
        });
    }

    /** 停机时同时排空两个有限队列，采集器不可达也不能无限阻塞。 */
    @Override public void close() {
        var spans=traces.shutdown();
        var records=logs.shutdown();
        spans.join(3,TimeUnit.SECONDS);
        records.join(3,TimeUnit.SECONDS);
    }
}
