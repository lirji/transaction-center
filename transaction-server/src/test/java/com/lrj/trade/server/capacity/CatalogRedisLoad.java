package com.lrj.trade.server.capacity;

import com.lrj.trade.catalog.*;
import com.lrj.trade.core.Actor;
import com.lrj.trade.core.TradeException;
import com.lrj.trade.server.RedisCatalogCache;
import java.util.UUID;
import java.util.concurrent.*;
import org.springframework.transaction.support.TransactionTemplate;
import org.testcontainers.containers.GenericContainer;
import org.testcontainers.images.builder.Transferable;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

/** 使用临时 ACL 和隔离 MySQL，实际停止本次测试的 Redis，验证断连后的受限回源。 */
final class CatalogRedisLoad {
    private static final long TENANT = 9200010;
    private final HotInventoryIT app;

    CatalogRedisLoad(HotInventoryIT app) { this.app = app; }

    void run() throws Exception {
        var actor = new Actor(TENANT,"https://hot.test","catalog");
        long product = Long.parseLong(app.catalog.create(actor,"product","P","商品","S",100,"CNY"));
        app.catalog.publish(actor,"publish",product,0);
        var expected = app.catalog.detail(TENANT,product,false);
        String password = UUID.randomUUID().toString();
        String acl = "user default off\nuser display on >"+password+" ~trade:load:* +hello +ping +getrange +set +client|setinfo\n";
        try (var redis = new GenericContainer<>("redis:7.4-alpine").withExposedPorts(6379)
                .withCopyToContainer(Transferable.of(acl,0644),"/tmp/display.acl")
                .withCommand("redis-server","--aclfile","/tmp/display.acl")) {
            redis.start();
            try (var cache = new RedisCatalogCache(true,"load",redis.getHost(),redis.getMappedPort(6379),
                    "display",password,16,200)) {
                var query = new CatalogCachePort.Query(TENANT,CatalogCachePort.Kind.PRODUCT,product,0,1);
                var first = cache.lookup(query);
                assertTrue(first.available());
                var service = new CatalogQueryService(cache,app.catalogLoader,4,1,64,1000,4);
                assertEquals(expected,service.product(TENANT,product));
                assertEquals(expected,service.product(TENANT,product));
                assertEquals(1,service.statistics().loads());
                assertEquals(1,service.statistics().hits());
                for (int i=0;i<2;i++)
                    assertEquals("NOT_FOUND",assertThrows(TradeException.class,()->service.product(TENANT,product+1)).code());
                assertEquals(1,service.statistics().negativeHits());
                var tx = new TransactionTemplate(app.transactions);
                tx.executeWithoutResult(status -> {
                    cache.invalidateAfterCommit(TENANT);
                    status.setRollbackOnly();
                });
                assertEquals(first.generation(),cache.lookup(query).generation());
                tx.executeWithoutResult(status -> cache.invalidateAfterCommit(TENANT));
                long until = System.nanoTime()+TimeUnit.SECONDS.toNanos(3);
                while (cache.statistics().invalidations()==0 && System.nanoTime()<until) Thread.sleep(5);
                assertEquals(1,cache.statistics().invalidations());
                var next = cache.lookup(query);
                assertTrue(next.available());
                assertNotEquals(first.generation(),next.generation());
                cache.store(query,first.generation(),new CatalogCachePort.Value(java.util.List.of(expected),java.util.List.of()));
                assertNull(cache.lookup(query).value());
                assertEquals(expected,service.product(TENANT,product));
                assertEquals(3,service.statistics().loads());
                redis.stop();
                assertFalse(cache.lookup(query).available());
                outage(cache,product);
            }
        }
    }

    private void outage(RedisCatalogCache cache,long product) throws Exception {
        var entered = new CountDownLatch(1);
        var release = new CountDownLatch(1);
        // 只暂停进入只读事务的时机，返回值仍来自真实 MySQL。
        var loader = mock(CatalogQueryLoader.class);
        when(loader.load(any())).thenAnswer(call -> {
            entered.countDown();
            assertTrue(release.await(5,TimeUnit.SECONDS));
            return app.catalogLoader.load(call.getArgument(0));
        });
        var service = new CatalogQueryService(cache,loader,4,1,64,1000,1);
        try (var threads = Executors.newFixedThreadPool(2)) {
            var first = threads.submit(()->service.product(TENANT,product));
            try {
                assertTrue(entered.await(3,TimeUnit.SECONDS));
                var second = threads.submit(()->service.product(TENANT,product));
                long until=System.nanoTime()+TimeUnit.SECONDS.toNanos(2);
                while (service.statistics().waiting()==0 && System.nanoTime()<until) Thread.sleep(1);
                assertEquals(1,service.statistics().waiting());
                for (long id:new long[]{product,product+1})
                    assertEquals("CATALOG_QUERY_BUSY",assertThrows(TradeException.class,()->service.product(TENANT,id)).code());
                release.countDown();
                assertEquals(first.get(2,TimeUnit.SECONDS),second.get(2,TimeUnit.SECONDS));
            } finally { release.countDown(); }
        }
        assertEquals(1,service.statistics().loads());
        assertEquals(2,service.statistics().rejected());
        assertEquals(1,service.statistics().waiterRejections());
        assertEquals(0,service.statistics().pendingKeys());
        assertEquals(0,service.statistics().waiting());
    }
}
