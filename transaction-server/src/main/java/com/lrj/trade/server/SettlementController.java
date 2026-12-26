package com.lrj.trade.server;

import com.lrj.trade.core.*;
import com.lrj.trade.server.mapper.SettlementMapper.Receipt;
import jakarta.validation.Valid;
import jakarta.validation.constraints.*;
import java.util.HashMap;
import java.util.Map;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.*;

/** 三种机器主体独立授权，消费方从已验证身份派生，不接受客户端选择租户或业务域。 */
@RestController
@RequestMapping("/internal/v1/settlement-receipts")
public class SettlementController {
    private final Map<String,String> streams=new HashMap<>();
    private final SettlementService service;

    /** 空配置关闭对应消费方，禁止同一机器身份跨域复用。 */
    public SettlementController(SettlementService service,
            @Value("${trade.settlement.benefit-key:}") String benefit,
            @Value("${trade.settlement.marketing-key:}") String marketing,
            @Value("${trade.settlement.erp-key:}") String erp) {
        this.service=service;
        bind(benefit,"BENEFIT");
        bind(marketing,"MARKETING");
        bind(erp,"ERP");
    }

    private void bind(String key,String stream) {
        if(key.isEmpty()) return;
        if(!key.matches("[a-f0-9]{64}") || streams.putIfAbsent(key,stream)!=null)
            throw new IllegalArgumentException("核销主体摘要无效或重复");
    }

    /** 原收款和退款事件均支持按事件号查证，拒绝客户端缓存过期进度。 */
    @GetMapping("/{eventId}")
    public ResponseEntity<SettlementService.View> read(@AuthenticationPrincipal Jwt jwt,@PathVariable String eventId) {
        Actor actor=actor(jwt);
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(service.read(actor,stream(actor),eventId));
    }

    /** 调用方本地事务完成后再回写，凭据行号不能跨业务事实复用。 */
    @PostMapping("/{eventId}")
    public SettlementService.View accept(@AuthenticationPrincipal Jwt jwt,@PathVariable String eventId,@Valid @RequestBody Input input) {
        Actor actor=actor(jwt);
        return service.accept(actor,stream(actor),eventId,new Receipt(input.basisHash(),input.effect(),input.voucherNo()));
    }

    /** 仅传事实摘要、固定动作与脱敏凭据行号。 */
    public record Input(@NotNull @Pattern(regexp="[a-f0-9]{64}") String basisHash,
                        @NotNull @Pattern(regexp="GRANT|RECLAIM|NO_CHANGE|POST|REDEEM|REVERSE") String effect,
                        @NotNull @Pattern(regexp="[A-Za-z0-9][A-Za-z0-9._:-]{0,95}") String voucherNo) {}

    private Actor actor(Jwt jwt) {
        try {return new Actor(Long.parseLong(jwt.getClaimAsString("tenant_id")),jwt.getIssuer().toString(),jwt.getSubject());}
        catch(RuntimeException invalid) {throw new TradeException("INVALID_IDENTITY","令牌缺少有效身份");}
    }

    private String stream(Actor actor) {
        String stream=streams.get(actor.key());
        if(stream==null) throw new TradeException("SETTLEMENT_UNTRUSTED","未授权的核销服务");
        return stream;
    }
}
