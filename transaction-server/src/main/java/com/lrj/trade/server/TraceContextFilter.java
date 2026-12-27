package com.lrj.trade.server;
import com.lrj.trade.core.TraceContext;
import com.lrj.trade.core.TraceRecorder;
import jakarta.servlet.*;
import jakarta.servlet.http.*;
import java.io.IOException;
import org.springframework.core.Ordered;
import org.springframework.core.annotation.Order;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;
/** 身份过滤前建立请求观测上下文，坏追踪头不能绕过或阻断业务权限。 */
@Component
@Order(Ordered.HIGHEST_PRECEDENCE+20)
public class TraceContextFilter extends OncePerRequestFilter {
    private final int rootSampling;
    @org.springframework.beans.factory.annotation.Autowired(required=false)
    TraceRecorder recorder;
    /** 缺省关闭新根采样，现有父链保持原有传播约定。 */
    public TraceContextFilter(@org.springframework.beans.factory.annotation.Value("${trade.tracing.root-sampling-per-ten-thousand:0}") int rootSampling) {
        if(rootSampling<0 || rootSampling>10000) throw new IllegalArgumentException("追踪采样万分比应在0至10000之间");
        this.rootSampling=rootSampling;
    }
    /** 不记录原始头或baggage，响应头关联请求；finally清理复用线程。 */
    @Override protected void doFilterInternal(HttpServletRequest request,HttpServletResponse response,FilterChain chain) throws ServletException,IOException {
        var values=request.getHeaders("traceparent");String parent=null;
        if(values!=null && values.hasMoreElements()) {parent=values.nextElement();if(values.hasMoreElements())parent=null;}
        try(var scope=TraceContext.open(parent,rootSampling,recorder,TraceRecorder.Operation.HTTP_SERVER)) {
            response.setHeader("traceparent",TraceContext.currentParent());
            chain.doFilter(request,response);
            if(response.getStatus()<500) scope.completed();
        }
    }
}
