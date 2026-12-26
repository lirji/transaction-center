package com.lrj.trade.catalog;
import com.lrj.trade.core.*;
import com.lrj.trade.catalog.model.*;
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicLong;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.*;
import org.springframework.transaction.support.TransactionSynchronizationManager;
/** 有界单飞与独立主库预算保护展示缓存失效时的交易数据库。 */
@Service
public class CatalogQueryService {
    private final CatalogCachePort cache;
    private final CatalogQueryLoader loader;
    private final Semaphore flights, reads, waiters;
    private final int maxWaiters;
    private final AtomicLong waiterRejections = new AtomicLong(), timeouts = new AtomicLong();
    private final ConcurrentHashMap<Flight, CompletableFuture<CatalogCachePort.Value>> pending = new ConcurrentHashMap<>();
    private final long waitMillis;
    private final int rate;
    private double tokens;
    private long tick = System.nanoTime();
    private final AtomicLong negativeHits = new AtomicLong(), hits = new AtomicLong(), loads = new AtomicLong();
    private final AtomicLong rejected = new AtomicLong(), joined = new AtomicLong();
    private final AtomicLong waitsNanos = new AtomicLong(), waitsCompleted = new AtomicLong();

    /** 保留原有嵌入调用的默认等待预算。 */
    public CatalogQueryService(CatalogCachePort cache, CatalogQueryLoader loader, int maxKeys, int concurrency,
            int rate, long waitMillis) {
        this(cache, loader, maxKeys, concurrency, rate, waitMillis, 64);
    }

    /** 分开限制实例上的在途键、主库读取和等待线程，避免单一热点耗尽请求线程。 */
    @org.springframework.beans.factory.annotation.Autowired
    public CatalogQueryService(CatalogCachePort cache, CatalogQueryLoader loader,
            @Value("${trade.catalog.query-max-keys:1024}") int maxKeys,
            @Value("${trade.catalog.query-db-concurrency:2}") int concurrency,
            @Value("${trade.catalog.query-db-rate:64}") int rate,
            @Value("${trade.catalog.query-wait-ms:150}") long waitMillis,
            @Value("${trade.catalog.query-max-waiters:64}") int maxWaiters) {
        if (maxKeys < 1 || maxKeys > 65536 || concurrency < 1 || concurrency > 8 || rate < 1 || rate > 10000
                || waitMillis < 1 || waitMillis > 1000 || maxWaiters < 1 || maxWaiters > 4096)
            throw new IllegalArgumentException("商品展示回源预算无效");
        this.cache = cache;
        this.loader = loader;
        flights = new Semaphore(maxKeys);
        reads = new Semaphore(concurrency);
        this.maxWaiters = maxWaiters;
        waiters = new Semaphore(maxWaiters);
        this.rate = rate;
        this.tokens = rate;
        this.waitMillis = waitMillis;
    }
    /** 会员商品页只返回展示数据，后续报价仍走原主库。 */
    @Transactional(propagation=Propagation.NEVER)
    public List<Product> products(long tenant,long after,int limit) {return query(new CatalogCachePort.Query(tenant,CatalogCachePort.Kind.PRODUCTS,0,after,limit)).products();}
    /** 不存在商品采用短负缓存，跨租户也不能看见其存在性。 */
    @Transactional(propagation=Propagation.NEVER)
    public Product product(long tenant,long product) {return query(new CatalogCachePort.Query(tenant,CatalogCachePort.Kind.PRODUCT,product,0,1)).products().stream().findFirst().orElseThrow(()->new TradeException("NOT_FOUND","商品不存在或不可售"));}
    /** 发布SKU展示列表同样有界缓存，管理员草稿不经过此入口。 */
    @Transactional(propagation=Propagation.NEVER)
    public List<Sku> skus(long tenant,long product,long after,int limit) {return query(new CatalogCachePort.Query(tenant,CatalogCachePort.Kind.SKUS,product,after,limit)).skus();}
    private CatalogCachePort.Value query(CatalogCachePort.Query query) {
        if (TransactionSynchronizationManager.isActualTransactionActive())
            throw new IllegalStateException("商品展示缓存不能加入业务事务");
        var probe = lookup(query);
        if (probe.value() != null) return probe.value();

        var key = new Flight(query, probe.available() ? probe.generation() : "DEGRADED");
        var existing = pending.get(key);
        if (existing != null) return await(existing);
        var created = new CompletableFuture<CatalogCachePort.Value>();
        // 仅在确实要登记新键时占额度。同键并发抵达最后一个空位时仍能共享结果。
        var selected = pending.computeIfAbsent(key, ignored -> {
            if (!flights.tryAcquire()) throw busy();
            return created;
        });
        if (selected != created) return await(selected);

        try {
            var result = load(query);
            // 读事务已经结束。先唤醒同代次请求，保留占位直至写入完成，防止慢写期间重复回源。
            created.complete(result);
            if (probe.available()) {
                try {
                    cache.store(query, probe.generation(), result);
                } catch (RuntimeException ignored) {
                    // 展示缓存写入失败不改变已验证的主库结果。
                }
            }
            return result;
        } catch (RuntimeException | Error failure) {
            created.completeExceptionally(failure);
            throw failure;
        } finally {
            pending.remove(key, created);
            flights.release();
        }
    }

    private CatalogCachePort.Probe lookup(CatalogCachePort.Query query) {
        try {
            var probe = cache.lookup(query);
            if (probe.value() != null) {
                query.validate(probe.value());
                hits.incrementAndGet();
                if (probe.value().empty()) negativeHits.incrementAndGet();
            }
            return probe;
        } catch (RuntimeException invalidCache) {
            return new CatalogCachePort.Probe(null, null, false);
        }
    }

    private CatalogCachePort.Value load(CatalogCachePort.Query query) {
        if (!reads.tryAcquire()) throw busy();
        try {
            if (!ratePermit()) throw busy();
            loads.incrementAndGet();
            var result = loader.load(query);
            query.validate(result);
            return result;
        } finally {
            reads.release();
        }
    }

    private CatalogCachePort.Value await(CompletableFuture<CatalogCachePort.Value> future) {
        // Redis 慢写期间结果已可读，直接复用，不占用阻塞等待额度。
        boolean waiting = !future.isDone();
        if (waiting && !waiters.tryAcquire()) {
            waiterRejections.incrementAndGet();
            throw busy();
        }
        joined.incrementAndGet();
        long start = System.nanoTime();
        try {
            return future.get(waitMillis, TimeUnit.MILLISECONDS);
        } catch (InterruptedException error) {
            Thread.currentThread().interrupt();
            throw busy();
        } catch (TimeoutException error) {
            timeouts.incrementAndGet();
            throw busy();
        } catch (ExecutionException error) {
            if (error.getCause() instanceof RuntimeException runtime) throw runtime;
            throw new TradeException("CATALOG_QUERY_UNAVAILABLE", "商品展示暂不可用");
        } finally {
            if (waiting) waiters.release();
            waitsNanos.addAndGet(System.nanoTime() - start);
            waitsCompleted.incrementAndGet();
        }
    }
    private synchronized boolean ratePermit() {long now=System.nanoTime();tokens=Math.min(rate,tokens+(now-tick)/1_000_000_000d*rate);tick=now;if(tokens<1) return false;tokens-=1;return true;}
    private TradeException busy() {rejected.incrementAndGet();return new TradeException("CATALOG_QUERY_BUSY","商品展示繁忙，请稍后重试");}
    /** 低基数累计指标，不将租户或请求键用于时序标签。 */
    public Statistics statistics() {return new Statistics(hits.get(),loads.get(),rejected.get(),joined.get(),pending.size(),negativeHits.get(),waitsCompleted.get(),waitsNanos.get(),
        maxWaiters - waiters.availablePermits(), waiterRejections.get(), timeouts.get());}
    /** 等待者不会跨目录发布代次共享旧结果。 */
    private record Flight(CatalogCachePort.Query query,String generation) {}
    /** 观测只读快照，不从清理后的Map推测累计计数。 */
    public record Statistics(long hits,long loads,long rejected,long joined,int pendingKeys,long negativeHits,long waitsCompleted,long waitsNanos,
        int waiting, long waiterRejections, long timeouts) {}
}
