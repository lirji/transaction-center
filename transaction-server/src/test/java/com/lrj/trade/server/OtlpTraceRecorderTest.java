package com.lrj.trade.server;

import com.lrj.trade.core.TraceContext;
import com.lrj.trade.core.TraceRecorder;
import com.lrj.trade.core.TraceRecorder.Operation;
import com.sun.net.httpserver.HttpServer;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.HexFormat;
import java.util.List;
import java.util.concurrent.CopyOnWriteArrayList;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.*;
import static org.junit.jupiter.api.Assertions.*;

/** 通过回环接收端核验真实 OTLP/HTTP 请求，业务标识与异常原文不能出站。 */
class OtlpTraceRecorderTest {
    private static final String SECRET="should-never-appear";

    static TraceContext exercise(OtlpTraceRecorder recorder) throws Exception {
        var filter=new TraceContextFilter(10000);
        filter.recorder=recorder;
        var request=new MockHttpServletRequest("POST","/private/"+SECRET);
        request.addHeader("Authorization","Bearer "+SECRET);
        request.setContent(SECRET.getBytes(StandardCharsets.UTF_8));
        var response=new MockHttpServletResponse();
        filter.doFilter(request,response,(req,res)->{
            var server=TraceContext.current();
            try(var child=TraceContext.outbound(Operation.RISK)) {
                assertEquals(server.traceId(),TraceContext.current().traceId());
                assertNotEquals(server.spanId(),TraceContext.current().spanId());
                child.completed();
            }
            assertSame(server,TraceContext.current());
        });
        var root=TraceContext.parse(response.getHeader("traceparent"));
        assertTrue(root.sampled());
        // 模拟持久化父头恢复，第二层调用异常退出也应恢复 MDC。
        try(var worker=TraceContext.open(root.parent(),0,recorder,Operation.REFUND_RECOVER)) {
            assertThrows(IllegalStateException.class,()->{
                try(var child=TraceContext.outbound(Operation.WECHAT)) {
                    throw new IllegalStateException(SECRET);
                }
            });
            worker.completed();
        }
        assertNull(TraceContext.current());
        return root;
    }

    @Test void exportsMatchingIdsWithoutRequestOrExceptionText() throws Exception {
        var server=HttpServer.create(new InetSocketAddress("127.0.0.1",0),8);
        var traces=new CopyOnWriteArrayList<String>();
        var logs=new CopyOnWriteArrayList<String>();
        server.createContext("/v1/",exchange->{
            try(exchange) {
                var path=exchange.getRequestURI().getPath();
                var raw=new String(exchange.getRequestBody().readAllBytes(),StandardCharsets.ISO_8859_1);
                if(path.equals("/v1/traces")) traces.add(raw);
                if(path.equals("/v1/logs")) logs.add(raw);
                exchange.getResponseHeaders().add("Content-Type","application/x-protobuf");
                exchange.sendResponseHeaders(200,-1);
            }
        });
        server.start();
        try {
            String endpoint="http://127.0.0.1:"+server.getAddress().getPort();
            TraceContext root;
            try(var recorder=new OtlpTraceRecorder(endpoint,100,new SimpleMeterRegistry())) {
                root=exercise(recorder);
                try(var ignored=TraceContext.open(TraceContextTest.PARENT.substring(0,53)+"00",0,recorder,Operation.ALIPAY)) {
                    assertFalse(TraceContext.current().sampled());
                }
            }
            String trace=String.join("",traces),log=String.join("",logs);
            for(String raw:List.of(trace,log)) {
                assertTrue(raw.contains("transaction-center"));
                assertTrue(raw.contains(new String(HexFormat.of().parseHex(root.traceId()),StandardCharsets.ISO_8859_1)));
                assertTrue(raw.contains(new String(HexFormat.of().parseHex(root.spanId()),StandardCharsets.ISO_8859_1)));
                assertFalse(raw.contains(SECRET));
                assertFalse(raw.contains("ALIPAY"));
            }
            assertTrue(log.contains("traceId="+root.traceId()+" spanId="+root.spanId()+" operation=HTTP_SERVER result=completed"));
            assertTrue(log.contains("operation=WECHAT result=error"));
        } finally { server.stop(0); }
    }

    @Test void remoteSamplingCannotExceedBudgetAndLimitResets() throws Exception {
        var server=HttpServer.create(new InetSocketAddress("127.0.0.1",0),8);
        server.createContext("/v1/",exchange->{
            try(exchange) {
                exchange.getRequestBody().readAllBytes();
                exchange.getResponseHeaders().add("Content-Type","application/x-protobuf");
                exchange.sendResponseHeaders(200,-1);
            }
        });
        server.start();
        var clock=new java.util.concurrent.atomic.AtomicLong();
        var meters=new SimpleMeterRegistry();
        String endpoint="http://127.0.0.1:"+server.getAddress().getPort();
        try(var recorder=new OtlpTraceRecorder(endpoint,1,meters,clock::get)) {
            for(int i=0;i<2;i++) {
                try(var first=TraceContext.open(TraceContextTest.PARENT,0,recorder,Operation.HTTP_SERVER)) {
                    var current=TraceContext.current();
                    try(var limited=TraceContext.outbound(Operation.RISK)) {
                        assertEquals(current.traceId(),TraceContext.current().traceId());
                        assertTrue(TraceContext.current().sampled());
                        assertNotEquals(current.spanId(),TraceContext.current().spanId());
                        limited.completed();
                    }
                    assertSame(current,TraceContext.current());
                    first.completed();
                }
                assertEquals(i+1,meters.counter("trade.tracing.limited").count());
                clock.addAndGet(1_000_000_000L);
            }
        } finally { server.stop(0); }
    }

    @Test void badEndpointIsRejectedBeforeStartup() {
        for(var url:List.of("", "http://remote.test","https://user:pass@remote.test","https://remote.test/path",
                "https://remote.test?secret","https://remote.test#secret")) {
            assertThrows(IllegalArgumentException.class,()->new OtlpTraceRecorder(url,1,new SimpleMeterRegistry()));
        }
        assertThrows(IllegalArgumentException.class,()->new OtlpTraceRecorder("https://remote.test",0,new SimpleMeterRegistry()));
    }

    @Test void collectorFailureAtStartOrFinishDoesNotChangeRequestResult() {
        TraceRecorder broken=(parent,op)->{throw new IllegalStateException("down");};
        TraceRecorder failingClose=(parent,op)->new TraceRecorder.Recording(parent.child(),ok->{throw new IllegalStateException("down");});
        for(var recorder:List.of(broken,failingClose)) {
            try(var scope=TraceContext.open(TraceContextTest.PARENT,0,recorder,Operation.HTTP_SERVER)) {
                assertEquals(TraceContext.parse(TraceContextTest.PARENT).traceId(),TraceContext.current().traceId());
                scope.completed();
            }
            assertNull(TraceContext.current());
        }
    }
}
