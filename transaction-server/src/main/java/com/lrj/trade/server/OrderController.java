package com.lrj.trade.server;

import com.lrj.trade.core.*;
import com.lrj.trade.order.MerchantService;
import com.lrj.trade.order.OrderService;
import com.lrj.trade.order.model.Merchant;
import com.lrj.trade.order.model.OrderHeader;
import com.lrj.trade.order.model.OrderView;
import com.lrj.trade.order.model.ShippingAddress;
import com.lrj.trade.server.TradeHttp.MemberStatusInput;
import com.lrj.trade.server.TradeHttp.Resource;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotNull;
import java.util.List;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.*;
import static com.lrj.trade.server.TradeHttp.actor;

/** 商户与订单的 HTTP 入口。 */
@RestController
@RequestMapping("/api/v1/trade")
public class OrderController {
    private final MerchantService merchants;
    private final OrderService orders;
    private final OrderConnectionBudget budget;

    /** 仅注入本组路由使用的应用服务。 */
    public OrderController(MerchantService merchants,
            OrderService orders, OrderConnectionBudget budget) {
        this.budget = budget;
        this.merchants = merchants;
        this.orders = orders;
    }

    /** 租户管理员显式配置逻辑商户，不能由会员下单请求决定收款主体。 */
    @PostMapping("/admin/merchant")
    public Resource merchant(@AuthenticationPrincipal Jwt jwt,@RequestHeader("Idempotency-Key") String key,
            @RequestBody MerchantInput body) {
        return new Resource(merchants.create(actor(jwt),key,body.merchantNo(),body.name()));
    }

    /** 商户配置只对本租户管理端可见，不返回渠道密钥。 */
    @GetMapping("/admin/merchant")
    public org.springframework.http.ResponseEntity<Merchant> merchant(@AuthenticationPrincipal Jwt jwt) { var value=merchants.read(actor(jwt).tenantId());return org.springframework.http.ResponseEntity.ok().eTag("\""+value.version()+"\"").body(value); }

    /** 冻结商户阻止新订单，不删除历史资金事实。 */
    @PostMapping("/admin/merchant:change-status")
    public Resource merchantStatus(@AuthenticationPrincipal Jwt jwt,@RequestHeader("Idempotency-Key") String key,
            @RequestHeader(value="If-Match",required=false) String match,@Valid @RequestBody MemberStatusInput body) {
        return new Resource(AdminVersion.execute(match,body.expectedVersion(),()->merchants.changeStatus(actor(jwt),key,body.expectedVersion(),body.targetStatus(),body.reason())));
    }

    /** 订单只引用服务端报价，全部实物SKU预占与订单同事务提交。 */
    @PostMapping("/orders")
    public OrderView order(@AuthenticationPrincipal Jwt jwt,@RequestHeader("Idempotency-Key") String key,
            @Valid @RequestBody OrderInput body) {
        return budget.execute(() -> orders.create(actor(jwt),key,identifier(body.quoteId()),
            body.warehouseId()==null?null:identifier(body.warehouseId()),body.address(),body.referralToken()));
    }

    /** 本人订单有界分页，不在列表里解密收货信息或查询渠道。 */
    @GetMapping("/orders")
    public List<OrderHeader> orders(@AuthenticationPrincipal Jwt jwt,@RequestParam(defaultValue="0") long after,
            @RequestParam(defaultValue="20") int limit) { return orders.list(actor(jwt),after,limit); }

    /** 精确读取本人冻结商品和价格快照，不暴露地址明文。 */
    @GetMapping("/orders/{orderNo}")
    public OrderView order(@AuthenticationPrincipal Jwt jwt,@PathVariable String orderNo) {
        return orders.read(actor(jwt),orderNo);
    }

    /** 取消可能仅进入CLOSING，前端不能把受理响应解释成已经关单释放。 */
    @PostMapping("/orders/{orderNo}:cancel")
    public OrderView cancelOrder(@AuthenticationPrincipal Jwt jwt,@RequestHeader("Idempotency-Key") String key,
            @PathVariable String orderNo,@RequestBody CancelInput body) {
        return orders.cancel(actor(jwt),key,orderNo,body.reason());
    }
    private long identifier(String value) {
        if(value==null || !value.matches("[1-9][0-9]{0,18}")) throw new TradeException("INVALID_ARGUMENT","资源编号无效");
        try { return Long.parseLong(value); }
        catch(NumberFormatException invalid) { throw new TradeException("INVALID_ARGUMENT","资源编号超限"); }
    }

    /** 逻辑商户编号不等于真实支付渠道商户授权。 */
    public record MerchantInput(String merchantNo,String name) {}

    /** 实物必须有仓库及地址，纯服务不能附加无用途的个人信息。 */
    public record OrderInput(@NotNull String quoteId,String warehouseId,ShippingAddress address,String referralToken) {

        /** 保持内部旧调用构造兼容，缺省令牌不改变订单含义。 */
        public OrderInput(String quoteId,String warehouseId,ShippingAddress address) { this(quoteId,warehouseId,address,null); }

        /** 请求对象即使被误记日志也不得输出地址。 */
        @Override public String toString() { return "OrderInput[REDACTED]"; }
    }

    /** 取消原因作为审计依据，不接受客户端指定目标状态。 */
    public record CancelInput(String reason) {}
}
