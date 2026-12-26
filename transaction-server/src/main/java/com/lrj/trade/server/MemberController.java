package com.lrj.trade.server;

import com.lrj.trade.core.*;
import com.lrj.trade.member.ConsentDocumentService;
import com.lrj.trade.member.MemberService;
import com.lrj.trade.member.model.Consent;
import com.lrj.trade.member.model.Document;
import com.lrj.trade.member.model.Member;
import com.lrj.trade.server.TradeHttp.MemberStatusInput;
import com.lrj.trade.server.TradeHttp.Resource;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotNull;
import java.util.List;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.util.MultiValueMap;
import org.springframework.web.bind.annotation.*;
import static com.lrj.trade.server.TradeHttp.actor;

/** 会员与同意记录的 HTTP 入口。 */
@RestController
@RequestMapping("/api/v1/trade")
public class MemberController {
    private final MemberService member;
    private final ConsentDocumentService consentDocuments;

    /** 仅注入本组路由使用的应用服务。 */
    public MemberController(MemberService member,
            ConsentDocumentService consentDocuments) {
        this.member = member;
        this.consentDocuments = consentDocuments;
    }

    /** 业务注册幂等键为登录身份，重复注册不会覆盖原展示资料。 */
    @PostMapping("/members:register")
    public Resource register(@AuthenticationPrincipal Jwt jwt,@RequestBody Registration body) {
        return new Resource(member.register(actor(jwt),body.displayName()));
    }

    /** 返回当前可信登录主体自己的会员，不接受查询他人会员ID。 */
    @GetMapping("/members/me")
    public Member me(@AuthenticationPrincipal Jwt jwt) { return member.me(actor(jwt)); }

    /** 只能修改当前会员的展示资料；不能通过请求体改租户、身份或消费历史。 */
    @PatchMapping("/members/me")
    public Resource profile(@AuthenticationPrincipal Jwt jwt,@RequestHeader("Idempotency-Key") String key,@Valid @RequestBody ProfileInput body) {
        return new Resource(member.updateProfile(actor(jwt),key,body.expectedVersion(),body.displayName()));
    }

    /** 后台会员列表不返回认证主体详情。 */
    @GetMapping("/admin/members")
    public List<Member> members(@AuthenticationPrincipal Jwt jwt,@RequestParam MultiValueMap<String,String> params) {
        return member.adminList(actor(jwt).tenantId(),AdminQueryParameters.parse("member",params));
    }

    /** 状态操作在服务内校验租户、版本及合法状态，HTTP层另需管理作用域。 */
    @PostMapping("/admin/members/{id}:change-status")
    public Resource memberStatus(@AuthenticationPrincipal Jwt jwt,@RequestHeader("Idempotency-Key") String key,
            @PathVariable long id,@RequestHeader(value="If-Match",required=false) String match,@Valid @RequestBody MemberStatusInput body) {
        return new Resource(AdminVersion.execute(match,body.expectedVersion(),()->member.changeStatus(actor(jwt),key,id,body.expectedVersion(),body.targetStatus(),body.reason())));
    }

    /** 同意或撤回引用已发布的条款版本，幂等重放不会二次改变状态。 */
    @PostMapping("/members/me/consents")
    public Resource consent(@AuthenticationPrincipal Jwt jwt,@RequestHeader("Idempotency-Key") String key,@Valid @RequestBody ConsentInput body) {
        return new Resource(member.consent(actor(jwt),key,body.expectedVersion(),body.purpose(),body.documentVersion(),body.action()));
    }

    /** 会员可查询本人的同意历史，包括冻结状态下的历史。 */
    @GetMapping("/members/me/consents")
    public List<Consent> consents(@AuthenticationPrincipal Jwt jwt,@RequestParam(defaultValue="0") long after,
            @RequestParam(defaultValue="20") int limit) {
        return member.consents(actor(jwt),after,limit);
    }

    /** 条款发布是管理操作，发布后不提供覆盖和删除历史内容的入口。 */
    @PostMapping("/admin/consent-documents")
    public Resource publishConsentDocument(@AuthenticationPrincipal Jwt jwt,@RequestHeader("Idempotency-Key") String key,
            @RequestBody ConsentDocumentInput body) {
        return new Resource(consentDocuments.publish(actor(jwt),key,body.purpose(),body.documentVersion(),body.title(),body.contentUrl(),body.contentHash()));
    }

    /** 查询条款供前端展示，不把任何一个版本暗中当成会员已同意。 */
    @GetMapping("/consent-documents")
    public List<Document> consentDocuments(@AuthenticationPrincipal Jwt jwt,
            @RequestParam(defaultValue="0") long after,@RequestParam(defaultValue="20") int limit) {
        return consentDocuments.list(actor(jwt).tenantId(),after,limit);
    }

    /** 注册输入不接受tenantId或subject。 */
    public record Registration(String displayName) {}

    /** 资料修改必须带版本，防止用缺省零值覆盖已更新资料。 */
    public record ProfileInput(@NotNull Long expectedVersion,String displayName) {}


    /** 同意动作与资料修改共享会员版本，以明确并发顺序。 */
    public record ConsentInput(@NotNull Long expectedVersion,String purpose,String documentVersion,String action) {}

    /** 条款发布输入只保存HTTPS内容引用和摘要，不允许直接覆盖旧版本。 */
    public record ConsentDocumentInput(String purpose,String documentVersion,String title,String contentUrl,String contentHash) {}
}
