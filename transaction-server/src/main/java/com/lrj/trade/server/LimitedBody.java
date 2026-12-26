package com.lrj.trade.server;

import java.net.http.HttpResponse;
import java.nio.ByteBuffer;
import java.util.List;
import java.util.concurrent.CompletionStage;
import java.util.concurrent.Flow;

/** 即使服务未声明长度或使用分块响应，也在聚合前限制内存。 */
public final class LimitedBody implements HttpResponse.BodySubscriber<byte[]> {
    private final HttpResponse.BodySubscriber<byte[]> delegate=HttpResponse.BodySubscribers.ofByteArray();
    private Flow.Subscription subscription;
    private int remaining;
    /** 每次请求独立限制累计字节，避免分块响应耗尽内存。 */
    public LimitedBody(int maximum) { remaining=maximum; }
    /** 返回受限聚合结果。 */
    @Override public CompletionStage<byte[]> getBody() { return delegate.getBody(); }
    /** 保存取消句柄。 */
    @Override public void onSubscribe(Flow.Subscription value) { subscription=value; delegate.onSubscribe(value); }
    /** 超限立即取消并拒绝解析。 */
    @Override public void onNext(List<ByteBuffer> chunks) {
        for(var chunk:chunks) {
            if(chunk.remaining()>remaining) {
                subscription.cancel();
                delegate.onError(new IllegalArgumentException("外部响应超限"));
                return;
            }
            remaining-=chunk.remaining();
        }
        delegate.onNext(chunks);
    }
    /** 错误只供本次调用分类。 */
    @Override public void onError(Throwable error) { delegate.onError(error); }
    /** 完成原文接收。 */
    @Override public void onComplete() { delegate.onComplete(); }
}
