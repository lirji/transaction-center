package com.lrj.trade.server.wechat;

import static java.nio.charset.StandardCharsets.UTF_8;
import static com.lrj.trade.server.wechat.WechatProtocol.*;
import static com.lrj.trade.server.wechat.WechatBindings.JSON;
import com.lrj.trade.core.Checks;
import com.lrj.trade.server.LimitedBody;
import io.micrometer.core.instrument.MeterRegistry;
import java.net.*;
import java.net.http.*;
import java.security.Signature;
import java.time.*;
import java.util.*;
import java.util.concurrent.*;
import tools.jackson.databind.JsonNode;

/** 微信 APIv3 合同模拟器。只允许回环直连，不经过系统代理或重定向。 */
final class WechatGateway implements AutoCloseable {
    private final URI origin;
    private final HttpClient client;
    private final Clock clock;
    private final MeterRegistry meters;
    private final Map<String,Semaphore> permits=new ConcurrentHashMap<>();

    WechatGateway(Clock clock,MeterRegistry meters,int port) {
        require(port>0 && port<=65535);
        origin=URI.create("http://127.0.0.1:"+port);
        this.clock=clock;
        this.meters=meters;
        client=HttpClient.newBuilder().proxy(HttpClient.Builder.NO_PROXY).connectTimeout(Duration.ofSeconds(2))
            .followRedirects(HttpClient.Redirect.NEVER).version(HttpClient.Version.HTTP_1_1).build();
    }

    /** 路径模板和请求方法固定，不接受外部传入的网关地址。 */
    enum Operation {
        CREATE("POST","/v3/pay/transactions/native"),
        QUERY("GET","/v3/pay/transactions/out-trade-no/%s?mchid=%s"),
        CLOSE("POST","/v3/pay/transactions/out-trade-no/%s/close"),
        REFUND("POST","/v3/refund/domestic/refunds"),
        REFUND_QUERY("GET","/v3/refund/domestic/refunds/%s");
        final String method,path;
        Operation(String method,String path) { this.method=method; this.path=path; }
    }

    /** 已验签响应只供当前调用使用，不将支付原文输出到日志。 */
    record Signed(JsonNode body,String id,byte[] envelope) {
        /** 隐藏已认证原文。 */
        @Override public String toString() { return "WechatResponse[REDACTED]"; }
    }

    Signed call(WechatBindings.Entry entry,Operation operation,String number,Map<String,?> fields,Duration timeout) {
        long start=System.nanoTime(),budget=Math.min(timeout.toNanos(),TimeUnit.SECONDS.toNanos(10));
        String merchant=entry.profile().channelMerchantNo();
        var limit=permits.computeIfAbsent(merchant,key->new Semaphore(4));
        if(!limit.tryAcquire()) { count(operation,"busy"); return null; }
        CompletableFuture<HttpResponse<byte[]>> future=null;
        try(var scope=com.lrj.trade.core.TraceContext.outbound(com.lrj.trade.core.TraceRecorder.Operation.WECHAT)) {
            String path=operation.path.formatted(number,merchant);
            String nonce=UUID.randomUUID().toString().replace("-",""),time=Long.toString(clock.instant().getEpochSecond());
            String body=fields.isEmpty()?"":JSON.writeValueAsString(fields);
            var rsa=Signature.getInstance("SHA256withRSA");
            rsa.initSign(entry.signer());
            rsa.update((operation.method+"\n"+path+"\n"+time+"\n"+nonce+"\n"+body+"\n").getBytes(UTF_8));
            String auth=RSA+" mchid=\""+merchant+"\",nonce_str=\""+nonce+"\",timestamp=\""+time
                +"\",serial_no=\""+entry.serial()+"\",signature=\""+Base64.getEncoder().encodeToString(rsa.sign())+"\"";
            var builder=HttpRequest.newBuilder(origin.resolve(path)).header("Authorization",auth)
                .header("traceparent",com.lrj.trade.core.TraceContext.currentParent())
                .header("Accept","application/json").header("Content-Type","application/json")
                .timeout(Duration.ofNanos(budget-(System.nanoTime()-start)));
            var request=("GET".equals(operation.method)?builder.GET():builder.POST(HttpRequest.BodyPublishers.ofString(body))).build();
            future=client.sendAsync(request,info->new LimitedBody(46080));
            var response=future.get(budget-(System.nanoTime()-start),TimeUnit.NANOSECONDS);
            boolean close=operation==Operation.CLOSE;
            if(response.statusCode()!=(close?204:200)) { count(operation,"non_success"); return null; }
            byte[] raw=response.body();
            var headers=response.headers().map();
            String proof=verify(entry,clock,headers,raw);
            require(!close || raw.length==0);
            var node=close?null:json(raw);
            byte[] evidence=JSON.writeValueAsBytes(List.of(single(headers,"Wechatpay-Serial"),single(headers,"Wechatpay-Timestamp"),
                single(headers,"Wechatpay-Nonce"),proof,Base64.getEncoder().encodeToString(raw)));
            require(System.nanoTime()-start<budget);
            scope.completed();
            count(operation,"verified");
            return new Signed(node,"wx-v3-"+Checks.hash(operation.name(),number,proof),evidence);
        } catch(InterruptedException interrupted) {
            Thread.currentThread().interrupt();
            count(operation,"interrupted");
        } catch(TimeoutException late) { count(operation,"timeout"); }
        catch(Exception invalid) { count(operation,"unverified"); }
        finally {
            if(future!=null && !future.isDone()) future.cancel(true);
            limit.release();
            meters.timer("trade.wechat.duration","operation",operation.name()).record(System.nanoTime()-start,TimeUnit.NANOSECONDS);
        }
        return null;
    }

    private void count(Operation operation,String result) {
        meters.counter("trade.wechat.requests","operation",operation.name(),"result",result).increment();
    }

    /** 容器关闭时取消未完成请求。 */
    @Override public void close() { client.shutdownNow(); }
}
