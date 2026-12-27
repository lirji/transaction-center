package com.lrj.trade.server.capacity;

import com.lrj.trade.catalog.*;
import com.lrj.trade.catalog.model.QuoteSelection;
import com.lrj.trade.core.*;
import com.lrj.trade.inventory.*;
import com.lrj.trade.member.MemberService;
import com.lrj.trade.order.OrderService;
import com.lrj.trade.order.MerchantService;
import com.lrj.trade.order.model.ShippingAddress;
import com.lrj.trade.server.TradeApplication;
import com.zaxxer.hikari.HikariDataSource;
import io.micrometer.core.instrument.MeterRegistry;
import java.nio.file.*;
import java.sql.Connection;
import java.util.*;
import java.util.concurrent.*;
import org.apache.ibatis.executor.statement.StatementHandler;
import org.apache.ibatis.plugin.*;
import org.junit.jupiter.api.*;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.*;
import org.springframework.context.annotation.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.*;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import org.testcontainers.junit.jupiter.*;
import org.testcontainers.mysql.MySQLContainer;
import tools.jackson.databind.json.JsonMapper;
import static org.junit.jupiter.api.Assertions.*;

/** 用隔离库和真实领域命令比较热点分布、实例许可与连接池预算。 */
@TestMethodOrder(MethodOrderer.OrderAnnotation.class)
@Testcontainers
@SpringBootTest(classes={TradeApplication.class,HotInventoryIT.Config.class},
        webEnvironment=SpringBootTest.WebEnvironment.RANDOM_PORT)
class HotInventoryIT {
    private static final String ISSUER="https://hot.test";
    @Container static final MySQLContainer MYSQL=new MySQLContainer("mysql:8.4.11").withDatabaseName("transaction_hot_it");
    @Autowired HikariDataSource pool;
    @Autowired MeterRegistry meters;
    @Autowired JdbcTemplate jdbc;
    @Autowired MemberService members;
    @Autowired MerchantService merchants;
    @Autowired CatalogService catalog;
    @Autowired InventoryService inventory;
    @Autowired QuoteService quotes;
    @Autowired OrderService orders;
    @Autowired Gate gate;

    @TestConfiguration(proxyBeanMethods=false)
    static class Config {
        @Bean @Primary Gate gate() {return new Gate();}
        @Bean Probe probe() {return new Probe();}
    }
    // 每组全部事务退出后替换实例，生产环境不增加动态配置入口。
    static class Gate extends HotSkuAdmission {
        Gate() {super(32,4096);}
        volatile HotSkuAdmission current;
        @Override public void acquire(long tenant,long warehouse,long sku) {current.acquire(tenant,warehouse,sku);}
    }
    @Intercepts(@Signature(type=StatementHandler.class,method="prepare",args={Connection.class,Integer.class}))
    public static class Probe implements Interceptor {
        static final ThreadLocal<Probe> active=new ThreadLocal<>();
        int statements;
        boolean insert;
        boolean checkAutoCommit;
        Runnable beforeInsert;
        @Override public Object intercept(Invocation invocation) throws Throwable {
            var sample=active.get();
            if(sample!=null) {
                sample.statements++;
                if (sample.checkAutoCommit) {
                    assertTrue(((Connection) invocation.getArgs()[0]).getAutoCommit());
                }
                var sql=((StatementHandler)invocation.getTarget()).getBoundSql().getSql();
                if(sql.stripLeading().toLowerCase(Locale.ROOT).startsWith("insert into tc_order(")) {
                    sample.insert=true;
                    if(sample.beforeInsert!=null) sample.beforeInsert.run();
                }
            }
            return invocation.proceed();
        }
    }
    @DynamicPropertySource static void settings(DynamicPropertyRegistry r) {
        r.add("spring.datasource.url",MYSQL::getJdbcUrl);
        r.add("spring.datasource.username",MYSQL::getUsername);
        r.add("spring.datasource.password",MYSQL::getPassword);
        r.add("spring.flyway.user",MYSQL::getUsername);
        r.add("spring.flyway.password",MYSQL::getPassword);
        r.add("trade.security.issuer",()->ISSUER);
        r.add("trade.security.jwk-set-uri",()->ISSUER+"/keys");
        r.add("trade.security.audience",()->"transaction-center");
        String key=Base64.getEncoder().encodeToString(new byte[32]);
        r.add("trade.address.key-base64",()->key);
        r.add("trade.address.key-version",()->"test");
        r.add("trade.callback.active-key-version",()->"test");
        r.add("trade.callback.keys",()->"test:"+key);
        r.add("trade.worker.enabled",()->false);
        r.add("trade.outbox.enabled",()->false);
    }

    record Request(Actor actor,long warehouse,String key,long quote,String first,String second) {}
    record Result(Request request,String order,long micros,int statements,boolean insert) {}
    record Row(int pool,int permits,int hotPercent,int accepted,int busy,double acceptedPerSecond,
               long p95Micros,long p99Micros,double acceptedSql,double busySql,long busyInserts,long lockWaitMs,
               PoolSample connections) {}

    /** 使用同一连接池的累计计时器，借还次数用于识别组外流量，耗时不作为固定通过阈值。 */
    record PoolSample(long acquired, long returned, double acquireMicros, double usageMicros) {
        PoolSample since(PoolSample start) {
            return new PoolSample(acquired - start.acquired, returned - start.returned,
                acquireMicros - start.acquireMicros, usageMicros - start.usageMicros);
        }
    }

    private PoolSample poolSample() {
        var acquire = meters.get("hikaricp.connections.acquire").tag("pool", pool.getPoolName()).timer();
        var usage = meters.get("hikaricp.connections.usage").tag("pool", pool.getPoolName()).timer();
        return new PoolSample(acquire.count(), usage.count(),
            acquire.totalTime(TimeUnit.MICROSECONDS), usage.totalTime(TimeUnit.MICROSECONDS));
    }

    List<Request> seed(int id,int hot,int count) {
        var actor=new Actor(9100000L+id,ISSUER,"buyer");
        merchants.create(actor,"merchant","M"+id,"测试商户");
        long warehouse=Long.parseLong(inventory.warehouse(actor,"warehouse","W","测试仓库"));
        var skus=new ArrayList<String>();
        for(int i=0;i<25;i++) {
            long product=Long.parseLong(catalog.create(actor,"product-"+i,"P"+i,"商品","S"+i,100,"CNY"));
            catalog.publish(actor,"publish-"+i,product,0);
            String sku=catalog.detail(actor.tenantId(),product,true).skuId();
            inventory.adjust(actor,"stock-"+i,warehouse,Long.parseLong(sku),100,"隔离库存");
            skus.add(sku);
        }
        var requests=new ArrayList<Request>();
        for(int i=0;i<count;i++) {
            String first=skus.get(i%12),second=skus.get(i*37%100<hot?24:12+i%12);
            // 同一会员的当前读会先排队，每笔使用独立会员才能实际竞争热点库存。
            var buyer=new Actor(actor.tenantId(),ISSUER,"buyer-"+i);
            members.register(buyer,"测试会员");
            var quote=quotes.create(buyer,"quote-"+i,List.of(new QuoteSelection(first,1L),new QuoteSelection(second,1L)));
            requests.add(new Request(buyer,warehouse,"order-"+i,Long.parseLong(quote.quoteId()),first,second));
        }
        return requests;
    }

    Result submit(Request r) {
        var probe=new Probe();
        Probe.active.set(probe);
        long start=System.nanoTime();
        String no=null;
        try {
            no=orders.create(r.actor,r.key,r.quote,r.warehouse,new ShippingAddress("测试姓名","13800138000","隔离地址")).orderNo();
        } catch(TradeException error) {
            if(!"HOT_SKU_BUSY".equals(error.code())) throw error;
        } finally {
            Probe.active.remove();
        }
        return new Result(r,no,(System.nanoTime()-start)/1000,probe.statements,probe.insert);
    }

    @Autowired PlatformTransactionManager transactions;

    /** 独立回读及时归还连接，组合事务能读取未提交订单，跨会员失败不污染调用方事务。 */
    @Test
    void orderReadReleasesConnectionsAndRespectsOwnership() {
        gate.current = new HotSkuAdmission(32, 4096);
        var requests = seed(101, 100, 2);
        var first = requests.getFirst();
        var other = requests.getLast();
        var created = submit(first);
        assertNotNull(created.order);
        var baseline = poolSample();
        var probe = new Probe();
        probe.checkAutoCommit = true;
        Probe.active.set(probe);
        try {
            assertEquals(2, orders.read(first.actor, created.order).items().size());
            assertTrue(probe.statements > 0);
        } finally {
            Probe.active.remove();
        }
        var delta = poolSample().since(baseline);
        assertTrue(delta.acquired() > 0);
        assertEquals(delta.acquired(), delta.returned());
        var deniedRead = assertThrows(TradeException.class, () -> orders.read(other.actor, created.order));
        assertEquals("NOT_FOUND", deniedRead.code());
        var afterFailure = poolSample().since(baseline);
        assertTrue(afterFailure.acquired() > delta.acquired());
        assertEquals(afterFailure.acquired(), afterFailure.returned());
        new TransactionTemplate(transactions).executeWithoutResult(status -> {
            var nested = submit(other);
            assertNotNull(nested.order);
            assertEquals(nested.order, orders.read(other.actor, nested.order).orderNo());
            var denied = assertThrows(TradeException.class, () -> orders.read(other.actor, created.order));
            assertEquals("NOT_FOUND", denied.code());
            assertFalse(status.isRollbackOnly());
            status.setRollbackOnly();
        });
        assertEquals(0, gate.current.trackedKeys());
        verifyStock(first.actor.tenantId(), List.of(created));
    }

    @Test @Timeout(60)
    void busyLastSkuSkipsWritesAndAllowsReplayAndRetry() throws Exception {
        gate.current=new HotSkuAdmission(1,4096);
        var requests=seed(100,100,2);
        var first=submit(requests.getFirst());
        assertNotNull(first.order);
        assertTrue(first.insert);
        var next=requests.getLast();
        long tenant=next.actor.tenantId();
        var held=new CountDownLatch(1);
        var release=new CountDownLatch(1);
        // 另一笔事务只持有末行许可，确保前一行的许可随拒绝回滚释放。
        try(var executor=Executors.newSingleThreadExecutor()) {
            var holder=executor.submit(()->new TransactionTemplate(transactions).executeWithoutResult(tx->{
                gate.acquire(tenant,next.warehouse,Long.parseLong(next.second));
                held.countDown();
                try {assertTrue(release.await(20,TimeUnit.SECONDS));}
                catch(InterruptedException e) {Thread.currentThread().interrupt();throw new AssertionError(e);}
            }));
            try {
                assertTrue(held.await(10,TimeUnit.SECONDS));
                assertEquals(first.order,submit(first.request).order);
                var rejected=submit(next);
                assertNull(rejected.order);
                assertFalse(rejected.insert);
                assertEquals(1,gate.current.trackedKeys());
                assertEquals(1,gate.current.rejectedCount());
                assertEquals(0,jdbc.queryForObject("SELECT COUNT(*) FROM tc_command WHERE tenant_id=? AND operation='order.create' AND request_key=?",
                    Integer.class,tenant,next.key));
                verifyStock(tenant,List.of(first));
            } finally {release.countDown();}
            holder.get();
        }
        assertEquals(0,gate.current.trackedKeys());
        var retry=submit(next);
        assertNotNull(retry.order);
        assertEquals(retry.order,submit(next).order);
        verifyStock(tenant,List.of(first,retry));
        assertEquals(0,gate.current.trackedKeys());
    }

    @Autowired com.lrj.trade.payment.ChannelConfigurationService channels;
    @Autowired com.lrj.trade.payment.PaymentService payments;
    @Autowired com.lrj.trade.payment.PaymentObservationService observations;
    @Autowired com.lrj.trade.refund.RefundService refunds;

    // 固定在扩池矩阵之前运行，直接使用应用启动时的十连接池。
    @Test @Order(1) @Timeout(300)
    void fundsProgressDuringOrderSaturation() throws Exception {
        gate.current=new HotSkuAdmission(32,4096);
        new MixedOrderLoad(this).run();
    }

    @Autowired CatalogQueryLoader catalogLoader;

    @Test @Order(2) @Timeout(150)
    void catalogGenerationAndRedisOutageStayBounded() throws Exception {
        new CatalogRedisLoad(this).run();
    }

    @Test @Timeout(900)
    void hotInventoryMatrix() throws Exception {
        var rows=new ArrayList<Row>();
        for(int size:new int[]{10,16,20}) {
            pool.getHikariConfigMXBean().setMaximumPoolSize(size);
            pool.getHikariConfigMXBean().setMinimumIdle(size);
            var connections=new ArrayList<Connection>();
            try {
                for(int i=0;i<size;i++) connections.add(pool.getConnection());
            } finally {
                for(var connection:connections) connection.close();
            }
            for(int permits:new int[]{2,4,6,32}) for(int hot:new int[]{20,50,90}) {
                gate.current=new HotSkuAdmission(permits,4096);
                var requests=seed(rows.size(),hot,100);
                var results=new ArrayList<Result>();
                long before=lockTime(),elapsed;
                PoolSample poolDelta;
                try(var executor=Executors.newFixedThreadPool(24)) {
                    var start=new CountDownLatch(1);
                    var jobs=new ArrayList<Future<Result>>();
                    for(var request:requests) jobs.add(executor.submit(()->{start.await();return submit(request);}));
                    // 仅包围并发下单，排除造数、锁等待查询和库存核对本身对连接池的占用。
                    var baseline = poolSample();
                    long begin=System.nanoTime();
                    start.countDown();
                    for(var job:jobs) results.add(job.get(90,TimeUnit.SECONDS));
                    elapsed=System.nanoTime()-begin;
                    poolDelta = poolSample().since(baseline);
                    assertTrue(poolDelta.acquired() >= requests.size());
                    assertTrue(poolDelta.returned() >= requests.size());
                    assertTrue(poolDelta.acquireMicros() >= 0 && poolDelta.usageMicros() >= 0);
                }
                long wait=lockTime()-before;
                var ok=results.stream().filter(r->r.order!=null).sorted(Comparator.comparingLong(Result::micros)).toList();
                var busy=results.stream().filter(r->r.order==null).toList();
                assertFalse(ok.isEmpty());
                assertTrue(busy.stream().noneMatch(Result::insert));
                assertTrue(ok.stream().allMatch(Result::insert));
                assertEquals(0,gate.current.trackedKeys());
                assertEquals(busy.size(),gate.current.rejectedCount());
                if(permits>=size) assertTrue(busy.isEmpty());
                verifyStock(requests.getFirst().actor.tenantId(),ok);
                rows.add(new Row(size,permits,hot,ok.size(),busy.size(),ok.size()*1e9/elapsed,
                    ok.get((ok.size()*95-1)/100).micros,ok.get((ok.size()*99-1)/100).micros,
                    ok.stream().mapToInt(Result::statements).average().orElseThrow(),
                    busy.stream().mapToInt(Result::statements).average().orElse(0),
                    busy.stream().filter(Result::insert).count(),wait,poolDelta));
            }
        }
        assertEquals(36,rows.size());
        // 防止种子退回单会员，被更早的会员锁串行化而没有实际覆盖热点拒绝。
        assertTrue(rows.stream().anyMatch(r->r.permits==2 && r.hotPercent==90 && r.busy>0));
        var dir=Files.createDirectories(Path.of("target/capacity"));
        Files.writeString(dir.resolve("hot.json"),JsonMapper.builder().build().writerWithDefaultPrettyPrinter().writeValueAsString(rows));
    }

    private long lockTime() {
        return jdbc.queryForObject("SHOW GLOBAL STATUS LIKE 'Innodb_row_lock_time'",(rs,n)->rs.getLong(2));
    }

    void verifyStock(long tenant,List<Result> ok) {
        var expected=new HashMap<String,Long>();
        for(var result:ok) {
            expected.merge(result.request.first,1L,Long::sum);
            expected.merge(result.request.second,1L,Long::sum);
        }
        var balances=inventory.balances(tenant,0,100);
        assertEquals(25,balances.size());
        for(var balance:balances) {
            long reserved=expected.getOrDefault(balance.skuId(),0L);
            assertEquals(100,balance.stockTotal());
            assertEquals(reserved,balance.reserved());
            assertEquals(100-reserved,balance.available());
            assertEquals(0,balance.sold());
        }
        assertEquals(ok.size(),jdbc.queryForObject("SELECT COUNT(*) FROM tc_order WHERE tenant_id=?",Integer.class,tenant));
        assertEquals(2*ok.size(),jdbc.queryForObject("SELECT COUNT(*) FROM tc_order_item WHERE tenant_id=?",Integer.class,tenant));
        assertEquals(2*ok.size(),jdbc.queryForObject("SELECT COUNT(*) FROM tc_inventory_reservation WHERE tenant_id=?",Integer.class,tenant));
        assertEquals(2*ok.size(),jdbc.queryForObject("SELECT COUNT(*) FROM tc_inventory_ledger WHERE tenant_id=? AND operation_type='RESERVE'",Integer.class,tenant));
        assertEquals(25+2*ok.size(),jdbc.queryForObject("SELECT COUNT(*) FROM tc_outbox WHERE tenant_id=? AND event_type='trade.inventory-changed.v1'",Integer.class,tenant));
    }
}
