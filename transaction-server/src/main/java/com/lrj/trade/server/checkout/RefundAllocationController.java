package com.lrj.trade.server.checkout;

import com.lrj.trade.core.Actor;
import com.lrj.trade.core.TradeException;
import com.lrj.trade.refund.RefundAllocationQuery;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.*;

/** 营销机器仅凭原退款号读取本租户已签收的逐行冲正，不允许写入预算。 */
@RestController
@RequestMapping("/internal/v1/refunds")
@ConditionalOnProperty(name="trade.checkout-pilot.enabled",havingValue="true")
public class RefundAllocationController {
    private final CheckoutPilotQuoteService quotes;
    private final RefundAllocationQuery query;

    /** 复用试点机器主体，独立要求分摊读取作用域。 */
    public RefundAllocationController(CheckoutPilotQuoteService quotes,RefundAllocationQuery query) {
        this.quotes=quotes;
        this.query=query;
    }

    /** 禁止缓存，未授权的机器不能探测退款号是否存在。 */
    @GetMapping("/{refundNo}/allocations")
    public ResponseEntity<RefundAllocationQuery.Evidence> read(@AuthenticationPrincipal Jwt jwt,@PathVariable String refundNo) {
        var actor=new Actor(Long.parseLong(jwt.getClaimAsString("tenant_id")),jwt.getIssuer().toString(),jwt.getSubject());
        quotes.requireCaller(actor);
        if(!refundNo.matches("RF-"+CheckoutPilotQuoteService.QUOTE_ID_PATTERN)) throw new TradeException("NOT_FOUND","退款分摊不存在");
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(query.read(actor.tenantId(),refundNo,actor.key()));
    }
}
