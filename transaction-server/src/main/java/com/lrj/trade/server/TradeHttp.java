package com.lrj.trade.server;

import com.lrj.trade.core.*;
import jakarta.validation.constraints.NotNull;
import org.springframework.security.oauth2.jwt.Jwt;

/** 交易接口共享身份解析和写入回执，身份只来自已验签的 JWT。 */
public final class TradeHttp {
    private TradeHttp() {}

    /** 缺少租户或主体时拒绝请求。 */
    static Actor actor(Jwt jwt) {
        try {
            String tenant=jwt.getClaimAsString("tenant_id");
            if(jwt.getIssuer()==null || jwt.getSubject()==null) throw new IllegalArgumentException();
            return new Actor(Long.parseLong(tenant),jwt.getIssuer().toString(),jwt.getSubject());
        } catch(RuntimeException invalid) { throw new TradeException("INVALID_IDENTITY","令牌缺少有效租户或主体声明"); }
    }

    /** 写命令返回稳定资源引用，客户端再GET当前视图。 */
    public record Resource(String resourceId) {}

    /** 后台冻结或解冻动作必须提供原因和资源版本。 */
    public record MemberStatusInput(@NotNull Long expectedVersion,String targetStatus,String reason) {}
}
