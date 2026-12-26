package com.lrj.trade.server;

import com.lrj.trade.core.*;
import com.lrj.trade.payment.ChannelConfigurationService;
import com.lrj.trade.payment.PaymentService;
import com.lrj.trade.payment.model.ChannelView;
import com.lrj.trade.payment.model.PaymentView;
import com.lrj.trade.server.TradeHttp.Resource;
import java.util.List;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.*;
import static com.lrj.trade.server.TradeHttp.actor;

/** 支付与渠道的 HTTP 入口。 */
@RestController
@RequestMapping("/api/v1/trade")
public class PaymentController {
    private final PaymentService payments;
    private final com.lrj.trade.payment.PaymentCheckoutService checkout;
    private final ChannelConfigurationService channels;

    /** 仅注入本组路由使用的应用服务。 */
    public PaymentController(PaymentService payments,
            com.lrj.trade.payment.PaymentCheckoutService checkout,
            ChannelConfigurationService channels) {
        this.payments = payments;
        this.checkout = checkout;
        this.channels = channels;
    }

    /** 仅后台管理员预登记商户渠道和回跳地址，不触发渠道网络请求。 */
    @PostMapping("/admin/payment-channels")
    public Resource configureChannel(@AuthenticationPrincipal Jwt jwt,@RequestHeader("Idempotency-Key") String key,
            @RequestBody ChannelInput body) {
        return new Resource(channels.create(actor(jwt),key,body.channelCode(),body.channelMerchantNo(),body.currency(),
            body.credentialRef(),body.returnUrlId(),body.returnUrl()));
    }

    /** 渠道列表不返回密钥托管引用或直接可执行的支付参数。 */
    @GetMapping("/admin/payment-channels")
    public List<ChannelView> paymentChannels(@AuthenticationPrincipal Jwt jwt,@RequestParam(defaultValue="0") long after,
            @RequestParam(defaultValue="20") int limit) {
        return channels.list(actor(jwt).tenantId(),after,limit);
    }

    /** 异步受理支付，不因本地受理成功而宣称渠道已支付。 */
    @PostMapping("/orders/{orderNo}/payments")
    @ResponseStatus(org.springframework.http.HttpStatus.ACCEPTED)
    public PaymentView createPayment(@AuthenticationPrincipal Jwt jwt,@RequestHeader("Idempotency-Key") String key,
            @PathVariable String orderNo,@RequestBody PaymentInput body) {
        return payments.create(actor(jwt),key,orderNo,body.channelCode(),body.returnUrlId());
    }

    /** 查询本人本地支付事实，回跳页面不能写成功状态。 */
    @GetMapping("/payments/{paymentNo}")
    public PaymentView payment(@AuthenticationPrincipal Jwt jwt,@PathVariable String paymentNo) {
        return payments.read(actor(jwt),paymentNo);
    }

    /** 只读本人原单，任何展示结果均禁止缓存。 */
    @GetMapping("/payments/{paymentNo}/checkout")
    public org.springframework.http.ResponseEntity<com.lrj.trade.payment.model.CheckoutView> checkout(
            @AuthenticationPrincipal Jwt jwt,@PathVariable String paymentNo) {
        var view=checkout.read(actor(jwt),paymentNo);
        int status=switch(view.nextAction()) {
            case "DISPLAY_QR" -> 200;
            case "WAIT" -> 202;
            default -> 409;
        };
        var response=org.springframework.http.ResponseEntity.status(status).header("Cache-Control","no-store");
        if(status==202) response.header("Retry-After",Integer.toString(view.retryAfterSeconds()));
        return response.body(view);
    }

    /** 只能选择预登记渠道和回跳别名，不接收应付金额或任意回跳URL。 */
    public record PaymentInput(String channelCode,String returnUrlId) {}

    /** 管理配置不接收密钥内容，托管引用也不输出默认日志。 */
    public record ChannelInput(String channelCode,String channelMerchantNo,String currency,String credentialRef,String returnUrlId,String returnUrl) {

        /** 避免配置被错误记录到访问日志。 */
        @Override public String toString() { return "ChannelInput[REDACTED]"; }
    }
}
