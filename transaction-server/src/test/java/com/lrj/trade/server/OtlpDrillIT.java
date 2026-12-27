package com.lrj.trade.server;

import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import java.nio.file.Files;
import java.nio.file.Path;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;

/** 仅显式演练时向本机随机端口发送合成跨度，供 Grafana 双向查询验证。 */
class OtlpDrillIT {
    @Test void exportSyntheticRequest() throws Exception {
        int port=Integer.getInteger("trade.drill.port",0);
        assertTrue(port>0 && port<=65535);
        var meters=new SimpleMeterRegistry();
        try(var recorder=new OtlpTraceRecorder("http://127.0.0.1:"+port,100,meters)) {
            var root=OtlpTraceRecorderTest.exercise(recorder);
            Files.writeString(Path.of("target/otlp-drill-id"),root.traceId());
        }
    }
}
