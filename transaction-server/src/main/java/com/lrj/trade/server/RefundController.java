package com.lrj.trade.server;

import com.lrj.trade.core.*;
import com.lrj.trade.refund.RefundPolicyService;
import com.lrj.trade.refund.RefundService;
import com.lrj.trade.refund.model.RefundPolicy;
import com.lrj.trade.refund.model.RefundSelection;
import com.lrj.trade.refund.model.RefundView;
import com.lrj.trade.server.TradeHttp.Resource;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotNull;
import java.util.List;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.*;
import static com.lrj.trade.server.TradeHttp.actor;

/** 退款与审批的 HTTP 入口。 */
@RestController
@RequestMapping("/api/v1/trade")
public class RefundController {
    private final RefundService refunds;
    private final RefundPolicyService refundPolicies;
    private final RefundApprovalIngress approvalIngress;

    /** 仅注入本组路由使用的应用服务。 */
    public RefundController(RefundService refunds,
            RefundPolicyService refundPolicies,
            RefundApprovalIngress approvalIngress) {
        this.refunds = refunds;
        this.refundPolicies = refundPolicies;
        this.approvalIngress = approvalIngress;
    }

    /** 本人退款申请仅代表本地受理，待审批或渠道处理中均不是退款成功。 */
    @PostMapping("/orders/{orderNo}/refunds")
    @ResponseStatus(org.springframework.http.HttpStatus.ACCEPTED)
    public RefundView requestRefund(@AuthenticationPrincipal Jwt jwt,@RequestHeader("Idempotency-Key") String key,
            @PathVariable String orderNo,@Valid @RequestBody RefundInput body) {
        return refunds.request(actor(jwt),key,orderNo,body.amount(),body.items()==null?null:body.items().stream()
            .map(i->new RefundSelection(i.componentType(),i.orderItemId(),i.quantity(),i.amount())).toList(),body.reason());
    }

    /** 当前仅本人读取申请；审批结果和渠道成功不开放给会员提交。 */
    @GetMapping("/refunds/{refundNo}")
    public RefundView refund(@AuthenticationPrincipal Jwt jwt,@PathVariable String refundNo) { return refunds.read(actor(jwt),refundNo); }

    /** 专用流程作用域接收签名回执；同步事务提交后返回编号，不能提交任意审批人或结果字段。 */
    @PostMapping("/integrations/refund-approvals")
    public Resource approvalReceipt(@AuthenticationPrincipal Jwt jwt,@Valid @RequestBody ApprovalReceiptInput body) {
        return new Resource(approvalIngress.accept(actor(jwt),body.signedReceipt()));
    }

    /** 只接受完整签名载荷；大小限制先于远端JWKS请求，未知JSON字段按既有严格配置拒绝。 */
    public record ApprovalReceiptInput(@jakarta.validation.constraints.NotBlank @jakarta.validation.constraints.Size(max=16384) String signedReceipt) {}

    /** 后台读取免审策略，未配置时零版本零门槛要求审批。 */
    @GetMapping("/admin/refund-policy")
    public org.springframework.http.ResponseEntity<RefundPolicy> refundPolicy(@AuthenticationPrincipal Jwt jwt) { var value=refundPolicies.read(actor(jwt).tenantId());return org.springframework.http.ResponseEntity.ok().eTag("\""+value.version()+"\"").body(value); }

    /** 管理作用域加幂等和版本变更，策略只影响新申请，不自动批准旧申请。 */
    @PatchMapping("/admin/refund-policy")
    public RefundPolicy configureRefundPolicy(@AuthenticationPrincipal Jwt jwt,@RequestHeader("Idempotency-Key") String key,
            @RequestHeader(value="If-Match",required=false) String match,@Valid @RequestBody RefundPolicyInput body) {
        return AdminVersion.execute(match,body.expectedVersion(),()->refundPolicies.configure(actor(jwt),key,body.currency(),body.autoApproveLimit(),body.expectedVersion()));
    }

    /** 禁止客户端指定租户、收款、渠道或审批状态；金额仍按原订单组件验证。 */
    public record RefundInput(@NotNull Long amount,List<@NotNull @Valid RefundItemInput> items,String reason) {

        /** 退款原因可能由用户填写，默认不输出到日志。 */
        @Override public String toString() { return "RefundInput[REDACTED]"; }
    }

    /** HTTP显式要求金额和数量，不能将缺字段默认为零后静默接受。 */
    public record RefundItemInput(String componentType,String orderItemId,@NotNull Long quantity,@NotNull Long amount) {}

    /** 策略金额按订单成功加在途累计比较，零门槛不代表无限免审。 */
    public record RefundPolicyInput(String currency,@NotNull Long autoApproveLimit,@NotNull Long expectedVersion) {}
}
