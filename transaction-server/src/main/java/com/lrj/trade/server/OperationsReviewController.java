package com.lrj.trade.server;

import com.lrj.trade.core.*;
import com.lrj.trade.server.mapper.OperationsReviewMapper;
import com.lrj.trade.server.mapper.OperationsReviewMapper.*;
import jakarta.validation.Valid;
import jakarta.validation.constraints.*;
import java.util.UUID;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.security.oauth2.server.resource.authentication.JwtAuthenticationToken;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.bind.annotation.*;

/** 运营入口按资源域隔离申请与复核权，差异意见不允许触发资金写入。 */
@RestController
@RequestMapping("/api/v1/trade/admin")
public class OperationsReviewController {
    private final OperationsReviewMapper mapper;
    private final Commands commands;
    private final AuditWriter audit;
    private final TransactionTemplate independent;
    private final boolean enabled;

    /** 成功审计与变更共用命令事务，失败记录在回滚后独立提交。 */
    public OperationsReviewController(OperationsReviewMapper mapper,Commands commands,AuditWriter audit,
            PlatformTransactionManager manager,@Value("${trade.operations.review-enabled:false}") boolean enabled) {
        this.mapper=mapper;
        this.commands=commands;
        this.audit=audit;
        this.enabled=enabled;
        this.independent=new TransactionTemplate(manager);
        independent.setTimeout(3);
        independent.setPropagationBehavior(TransactionTemplate.PROPAGATION_REQUIRES_NEW);
    }

    /** 只返回当前申请和调用者允许的操作，不返回身份摘要。 */
    public record View(boolean canRequest,boolean canReview,String reviewNo,String action,String ticket,String status) {}
    /** 申请不带申请号，复核必须指明原申请、版本和决定。 */
    public record Input(@NotNull @PositiveOrZero Long expectedVersion,
                        @NotBlank @Pattern(regexp="FREEZE|REOPEN|ESCALATE|VERIFIED|APPROVED|REJECTED") String action,
                        @Pattern(regexp="[A-Z][A-Z0-9]{1,15}-[0-9]{1,12}") String ticket,
                        @Pattern(regexp="[a-f0-9-]{36}") String reviewNo) {}
    /** 原申请号可用于恢复超时请求。 */
    public record Receipt(String reviewNo) {}

    /** 订单资金汇总包含异常原收款，正常可退仅计算正常收款余额。 */
    @GetMapping("/orders/{orderNo}/funds")
    public Funds funds(JwtAuthenticationToken token,@PathVariable String orderNo) {
        var row=mapper.funds(actor(token).tenantId(),Checks.text(orderNo,64));
        if(row==null) throw new TradeException("NOT_FOUND","订单不存在");
        return row;
    }

    /** 按原编号和版本恢复复核上下文。 */
    @GetMapping("/operations-reviews/{kind}/{target}")
    public View latest(JwtAuthenticationToken token,@PathVariable String kind,@PathVariable String target,@RequestParam long version) {
        Actor actor=actor(token);
        boolean request=allows(token,kind,"request"),review=allows(token,kind,"review");
        if(!request && !review) throw denied();
        var row=mapper.latest(actor.tenantId(),kind,Checks.text(target,64),version);
        if(row==null) return new View(enabled && request,false,null,null,null,null);
        return new View(enabled && request && "REJECTED".equals(row.status()),
                enabled && review && "PENDING".equals(row.status()) && !actor.key().equals(row.requester()),
                row.reviewNo(),row.action(),row.ticket(),row.status());
    }

    /** 强版本与动作一并参与幂等摘要，重放不重新执行授权后的业务变更。 */
    @PostMapping("/operations-reviews/{kind}/{target}")
    public Receipt write(JwtAuthenticationToken token,@PathVariable String kind,@PathVariable String target,
            @RequestHeader("Idempotency-Key") String key,@RequestHeader(value="If-Match",required=false) String match,
            @Valid @RequestBody Input input) {
        Actor actor=actor(token);
        boolean decision="APPROVED".equals(input.action()) || "REJECTED".equals(input.action());
        String operation=decision?"operations.decide":"operations.request";
        try {
            if(!enabled || !allows(token,kind,decision?"review":"request")) throw denied();
            Checks.text(target,64);
            return AdminVersion.execute(match,input.expectedVersion(),()->new Receipt(commands.run(actor,operation,key,
                    Checks.hash(kind,target,input.expectedVersion(),input.action(),input.ticket(),input.reviewNo()),
                    ()->apply(actor,kind,target,input,decision,operation))));
        } catch(TradeException failure) {
            independent.executeWithoutResult(tx->audit.append(actor,operation+".failed","OPERATIONS_REVIEW",
                    Checks.hash(kind,target),failure.code(),input.expectedVersion(),input.expectedVersion()));
            throw failure;
        }
    }

    private String apply(Actor actor,String kind,String target,Input input,boolean decision,String operation) {
        long tenant=actor.tenantId(),version=input.expectedVersion();
        boolean channel="CHANNEL".equals(kind);
        if(!channel && !target.matches("[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}"))
            throw new TradeException("INVALID_ARGUMENT","差异编号无效");
        long id=channel?channelId(target):0;
        Guard guard=channel?mapper.channel(tenant,id):mapper.incident(tenant,target);
        if(guard==null) throw new TradeException("NOT_FOUND","复核目标不存在");
        if(guard.version()!=version) throw new TradeException("VERSION_CONFLICT","目标版本已变化");
        if(!channel && !("OPEN".equals(guard.status()) || "PROCESSING".equals(guard.status()))) throw conflict();
        var row=mapper.latest(tenant,kind,target,version);
        long after=version;
        if(!decision) {
            if(input.reviewNo()!=null || input.ticket()==null) throw new TradeException("INVALID_ARGUMENT","申请需提供工单号");
            if(row!=null && !"REJECTED".equals(row.status())) throw conflict();
            if(channel ? !("ACTIVE".equals(guard.status())?"FREEZE":"REOPEN").equals(input.action())
                    : !("ESCALATE".equals(input.action()) || "VERIFIED".equals(input.action()))) throw conflict();
            row=new Review(UUID.randomUUID().toString(),input.action(),input.ticket(),actor.key(),"PENDING");
            written(mapper.submit(tenant,kind,target,version,row));
        } else {
            // 复核只采纳锁内原申请，不能替换动作、工单或复用驳回前的申请号。
            if(input.ticket()!=null || row==null || !"PENDING".equals(row.status()) || !row.reviewNo().equals(input.reviewNo())) throw conflict();
            if(row.requester().equals(actor.key())) throw denied();
            written(mapper.decide(tenant,row.reviewNo(),actor.key(),input.action()));
            if(channel && "APPROVED".equals(input.action())) {
                boolean freeze="FREEZE".equals(row.action());
                written(mapper.change(tenant,id,version,freeze?"ACTIVE":"FROZEN",freeze?"FROZEN":"ACTIVE"));
                after++;
            }
        }
        audit.append(actor,operation,channel?"PAYMENT_CHANNEL":"RECONCILIATION_CASE",target,
                row.reviewNo()+" "+row.action()+" "+(decision?input.action():"PENDING"),version,after);
        return row.reviewNo();
    }

    private boolean allows(JwtAuthenticationToken token,String kind,String role) {
        String domain=switch(kind) {
            case "CHANNEL" -> "channel";
            case "CASE" -> "reconciliation";
            default -> throw new TradeException("INVALID_ARGUMENT","复核类型无效");
        };
        return token.getAuthorities().stream().anyMatch(a->a.getAuthority().equals("SCOPE_trade."+domain+"."+role));
    }

    private Actor actor(JwtAuthenticationToken token) {
        var jwt=token.getToken();
        try {return new Actor(Long.parseLong(jwt.getClaimAsString("tenant_id")),jwt.getIssuer().toString(),jwt.getSubject());}
        catch(RuntimeException invalid) {throw new TradeException("INVALID_IDENTITY","令牌缺少有效身份");}
    }

    private long channelId(String target) {
        try {
            long id=Long.parseLong(target);
            if(id>0 && Long.toString(id).equals(target)) return id;
        } catch(NumberFormatException ignored) { /* 统一返回业务错误 */ }
        throw new TradeException("INVALID_ARGUMENT","渠道编号无效");
    }

    private void written(int count) { if(count!=1) throw conflict(); }
    private TradeException conflict() { return new TradeException("STATE_CONFLICT","复核状态已变化，请刷新"); }
    private TradeException denied() { return new TradeException("OPERATIONS_REVIEW_DENIED","未启用、权限不足或不能复核本人申请"); }
}
