package com.lrj.trade.server.alipay;

import static com.lrj.trade.server.alipay.AlipayProtocol.*;
import com.lrj.trade.core.Checks;
import com.lrj.trade.server.LimitedBody;
import io.micrometer.core.instrument.MeterRegistry;
import java.net.URI;
import java.net.http.*;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.time.*;
import java.util.*;
import java.util.concurrent.*;
import tools.jackson.databind.JsonNode;

/** 固定沙箱网关。每次仅一次 POST，原文验签完成前禁止解释业务返回值。 */
final class AlipayGateway implements AutoCloseable {
    private static final URI SANDBOX=URI.create("https://openapi-sandbox.dl.alipaydev.com");
    private final HttpClient client=HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(2))
        .version(HttpClient.Version.HTTP_1_1).followRedirects(HttpClient.Redirect.NEVER).build();
    private final Map<String,Semaphore> permits=new ConcurrentHashMap<>();
    private final Clock clock;
    private final URI origin;
    private final MeterRegistry meters;

    AlipayGateway(Clock clock,MeterRegistry meters) { this(clock,meters,SANDBOX); }

    // 回环地址仅用于进程内合同测试，部署配置不能改变网关。
    AlipayGateway(Clock clock,MeterRegistry meters,URI origin) {
        require(SANDBOX.equals(origin) || ("http".equals(origin.getScheme()) && "127.0.0.1".equals(origin.getHost())));
        this.clock=clock;
        this.meters=meters;
        this.origin=origin;
    }

    /** 对每份已验签的观测单独编号，最终收款仍按原渠道流水去重。 */
    record Signed(JsonNode body,byte[] envelope,String eventId) {
        /** 禁止输出原始证据。 */
        @Override public String toString() { return "VerifiedAlipayResponse[REDACTED]"; }
    }

    /** 固定路径避免参数可控的出站地址和高基数标签。 */
    enum Operation {
        PRECREATE("precreate"), QUERY("query"), CLOSE("close"), REFUND("refund"), REFUND_QUERY("fastpay/refund/query");
        private final String path;
        Operation(String suffix) { path="/v3/alipay/trade/"+suffix; }
    }

    Signed post(AlipayBindings.Entry entry,Operation operation,Map<String,?> fields,Duration timeout) {
        long start=System.nanoTime();
        long budget=Math.min(TimeUnit.SECONDS.toNanos(10),timeout.toNanos());
        var limit=permits.computeIfAbsent(entry.profile().channelMerchantNo(),key->new Semaphore(4));
        if(!limit.tryAcquire()) { count(operation,"busy"); return null; }
        CompletableFuture<HttpResponse<byte[]>> future=null;
        try(var scope=com.lrj.trade.core.TraceContext.outbound(com.lrj.trade.core.TraceRecorder.Operation.ALIPAY)) {
            String body=AlipayBindings.JSON.writeValueAsString(fields);
            String auth="app_id="+entry.appId()+",nonce="+UUID.randomUUID()+",timestamp="+clock.millis();
            String signature=sign(entry.signer(),auth+"\nPOST\n"+operation.path+"\n"+body+"\n");
            var request=HttpRequest.newBuilder(origin.resolve(operation.path))
                .header("Content-Type","application/json; charset=utf-8").header("Accept","application/json")
                .header("traceparent",com.lrj.trade.core.TraceContext.currentParent())
                .header("alipay-request-id",UUID.randomUUID().toString())
                .header("Authorization",V3+" "+auth+",sign="+signature)
                .POST(HttpRequest.BodyPublishers.ofString(body)).timeout(Duration.ofNanos(budget-(System.nanoTime()-start))).build();
            future=client.sendAsync(request,info->new LimitedBody(46080));
            var response=future.get(budget-(System.nanoTime()-start),TimeUnit.NANOSECONDS);
            if(response.statusCode()!=200) { count(operation,"non_success"); return null; }
            var headers=response.headers();
            String timestamp=single(headers,"alipay-timestamp"),nonce=single(headers,"alipay-nonce");
            String proof=single(headers,"alipay-signature");
            require(timestamp.matches("[0-9]{13}") && Math.abs(clock.millis()-Long.parseLong(timestamp))<=300000
                && nonce.matches("[A-Za-z0-9_-]{1,128}") && proof.length()<=1024);
            String raw=StandardCharsets.UTF_8.newDecoder().decode(ByteBuffer.wrap(response.body())).toString();
            verify(entry.platform(),timestamp+"\n"+nonce+"\n"+raw+"\n",proof);
            JsonNode json=AlipayBindings.JSON.readTree(raw);
            require(json.isObject() && !json.has("code") && !json.has("sub_code"));
            require(!json.has("app_id") || entry.appId().equals(text(json,"app_id")));
            require(!json.has("seller_id") || entry.profile().channelMerchantNo().equals(text(json,"seller_id")));
            require(!json.has("trans_currency") || CNY.equals(text(json,"trans_currency")));
            byte[] envelope=AlipayBindings.JSON.writeValueAsBytes(List.of(timestamp,nonce,proof,
                Base64.getEncoder().encodeToString(response.body())));
            require(System.nanoTime()-start<budget);
            scope.completed();
            count(operation,"verified");
            return new Signed(json,envelope,"ali-v3-"+Checks.hash(operation.name(),timestamp,nonce,proof));
        } catch(InterruptedException interrupted) {
            Thread.currentThread().interrupt();
            count(operation,"interrupted");
        } catch(TimeoutException timeoutError) {
            count(operation,"timeout");
        } catch(Exception invalid) {
            // 不输出签名、请求、响应体和网络异常中的商户材料。
            count(operation,"unverified");
        } finally {
            if(future!=null && !future.isDone()) future.cancel(true);
            limit.release();
            meters.timer("trade.alipay.duration","operation",operation.name()).record(System.nanoTime()-start,TimeUnit.NANOSECONDS);
        }
        return null;
    }

    private static String single(HttpHeaders headers,String name) {
        var values=headers.allValues(name);
        require(values.size()==1);
        return values.getFirst();
    }

    private void count(Operation operation,String outcome) {
        meters.counter("trade.alipay.requests","operation",operation.name(),"result",outcome).increment();
    }

    /** 停止发起新请求并取消未完成的 HTTP 调用。 */
    @Override public void close() { client.shutdownNow(); }
}
