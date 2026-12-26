package com.lrj.trade.payment.statemachine;

import com.lrj.trade.core.TraceContext;
import com.lrj.trade.core.TradeException;
import com.lrj.trade.payment.statemachine.PaymentAttemptPolicy.*;
import io.micrometer.core.instrument.MeterRegistry;
import java.util.*;
import java.util.concurrent.*;
import org.slf4j.*;
import org.springframework.beans.factory.DisposableBean;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;

/** 灰度只影响新分配。提交结果由事务同步回报，影子线程不持有任何事务资源。 */
@Component
@EnableConfigurationProperties(PaymentAttemptPolicyRouter.Settings.class)
public final class PaymentAttemptPolicyRouter implements DisposableBean {
    /** 版本名固定在发布包中。 */
    public static final String LEGACY="LEGACY";
    /** 影子只在旧规则执行期间采样。 */
    public enum Mode { LEGACY, SHADOW, ENFORCE }
    /** 逐租户指定比较或分配的版本。 */
    public record Route(Mode mode,String version) {
        /** 拒绝拼错的规则，防止悄悄放行。 */
        public Route {
            Objects.requireNonNull(mode);
            if(version==null) version=mode==Mode.LEGACY?LEGACY:ColaPaymentAttemptPolicy.VERSION;
            if(!(mode==Mode.LEGACY?LEGACY:ColaPaymentAttemptPolicy.VERSION).equals(version))
                throw new IllegalArgumentException("未注册的支付规则");
        }
    }
    /** 未列出的租户只分配旧版。 */
    @ConfigurationProperties("trade.payment.attempt")
    public record Settings(Map<Long,Route> tenants) {
        /** 启动时复制，避免运行期间配置被部分修改。 */
        public Settings { tenants=tenants==null?Map.of():Map.copyOf(tenants); }
    }

    private static final Logger LOG=LoggerFactory.getLogger(PaymentAttemptPolicyRouter.class);
    private static final Route DEFAULT=new Route(Mode.LEGACY,LEGACY);
    private static final long SHADOW_LIMIT=TimeUnit.MILLISECONDS.toNanos(100);
    private final Settings settings;
    private final MeterRegistry meters;
    private final PaymentAttemptPolicy legacy=new LegacyPaymentAttemptPolicy();
    private final PaymentAttemptPolicy cola;
    private final ThreadPoolExecutor shadow=new ThreadPoolExecutor(1,1,30,TimeUnit.SECONDS,
        new ArrayBlockingQueue<>(128),Thread.ofPlatform().inheritInheritableThreadLocals(false).daemon().name("payment-shadow").factory());

    /** 仅启用强制规则的节点预热，纯旧版不依赖 COLA 初始化成功。 */
    @Autowired public PaymentAttemptPolicyRouter(Settings settings,MeterRegistry meters) {
        this(settings,meters,(snapshot,event)->Registry.POLICY.decide(snapshot,event));
        if(settings.tenants().values().stream().anyMatch(r->r.mode()==Mode.ENFORCE)) Objects.requireNonNull(Registry.POLICY);
    }
    /** 类初始化保证同一类加载器多上下文共享。 */
    private static final class Registry {
        static final PaymentAttemptPolicy POLICY=new ColaPaymentAttemptPolicy();
    }
    PaymentAttemptPolicyRouter(Settings settings,MeterRegistry meters,PaymentAttemptPolicy cola) {
        this.settings=settings; this.meters=meters; this.cola=cola;
    }
    /** 只在新建尝试时调用，不能用于重选历史版本。 */
    public String assign(long tenant) {
        var route=settings.tenants().getOrDefault(tenant,DEFAULT);
        return route.mode()==Mode.ENFORCE?route.version():LEGACY;
    }
    /** 未知版本不能进入风险授权或派发流程。 */
    public boolean supports(String rule) { return LEGACY.equals(rule) || ColaPaymentAttemptPolicy.VERSION.equals(rule); }

    /** 版本缺失时保留 Inbox，禁止派发或使用其他规则处理证据。 */
    public Decision decide(Snapshot s,Event event) {
        long start=System.nanoTime();
        var route=settings.tenants().getOrDefault(s.tenant(),DEFAULT);
        boolean old=LEGACY.equals(s.rule());
        Mode mode=old?(route.mode()==Mode.SHADOW?Mode.SHADOW:Mode.LEGACY):Mode.ENFORCE;
        String trace=TraceContext.currentParent();
        Decision result;
        try {
            if(old) result=legacy.decide(s,event);
            else if(ColaPaymentAttemptPolicy.VERSION.equals(s.rule())) result=cola.decide(s,event);
            else {
                meters.counter("payment.attempt.missing").increment();
                result=s.hold(Type.REVIEW,Reason.MISSING_RULE);
            }
        } catch(RuntimeException | LinkageError failure) {
            LOG.error("attempt failure trace={} input={} event={} error={}",trace,s,event,failure.getClass().getSimpleName());
            throw failure;
        }
        long duration=System.nanoTime()-start;
        meters.timer("payment.attempt.decision","mode",mode.name(),"event",event.name(),"type",result.type().name(),
            "rule",result.reason()==Reason.MISSING_RULE?"UNREGISTERED":s.rule()).record(duration,TimeUnit.NANOSECONDS);
        LOG.info("attempt decision trace={} mode={} input={} event={} plan={} nanos={}",trace,mode,s,event,result,duration);
        if(mode==Mode.SHADOW) compare(s,event,result,route.version(),trace);
        return result;
    }
    private void compare(Snapshot s,Event event,Decision actual,String candidate,String trace) {
        long submitted=System.nanoTime();
        try {
            shadow.execute(()->{
                try {
                    if(System.nanoTime()-submitted>SHADOW_LIMIT) { report("timeout",s,event,actual,null,candidate,trace); return; }
                    var comparison=cola.decide(s,event);
                    report(!actual.equals(comparison)?"difference":System.nanoTime()-submitted>SHADOW_LIMIT?"timeout":"match",
                        s,event,actual,comparison,candidate,trace);
                } catch(RuntimeException | LinkageError failure) {
                    report("error",s,event,actual,null,candidate,trace);
                }
            });
        } catch(RejectedExecutionException full) {
            report("rejected",s,event,actual,null,candidate,trace);
        }
    }
    private void report(String outcome,Snapshot s,Event event,Decision actual,Decision comparison,String candidate,String trace) {
        meters.counter("payment.attempt.shadow","outcome",outcome).increment();
        if(!"match".equals(outcome))
            LOG.warn("attempt shadow={} trace={} input={} event={} actual={} candidate={} comparison={}",
                outcome,trace,s,event,actual,candidate,comparison);
    }
    /** 仅在真正写状态时调用。零行使整笔事务失败，不能继续执行旧计划。 */
    public void written(long tenant,String attemptId,Decision plan,int rows) {
        if(rows!=1) {
            meters.counter("payment.attempt.conflict").increment();
            LOG.warn("attempt conflict tenant={} attempt={} plan={} rows={}",tenant,attemptId,plan,rows);
            throw new TradeException("STATE_CONFLICT","支付尝试已改变");
        }
        String trace=TraceContext.currentParent();
        TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
            /** 确认提交、回滚和未知必须区分。 */
            @Override public void afterCompletion(int status) {
                LOG.info("attempt completion={} trace={} tenant={} attempt={} plan={} committedVersion={}",
                    status==STATUS_COMMITTED?"COMMITTED":status==STATUS_ROLLED_BACK?"ROLLED_BACK":"UNKNOWN",
                    trace,tenant,attemptId,plan,status==STATUS_COMMITTED?plan.expectedVersion()+1:null);
            }
        });
    }
    /** 关闭时不阻塞资金处理线程。 */
    @Override public void destroy() { shadow.shutdownNow(); }
}
