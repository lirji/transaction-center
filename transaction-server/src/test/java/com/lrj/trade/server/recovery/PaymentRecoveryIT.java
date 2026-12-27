package com.lrj.trade.server.recovery;

import com.github.dockerjava.api.model.Network.Ipam;
import com.lrj.trade.catalog.QuoteService;
import com.lrj.trade.catalog.model.QuoteSelection;
import com.lrj.trade.core.*;
import com.lrj.trade.inventory.InventoryService;
import com.lrj.trade.jobs.JobLeaseService;
import com.lrj.trade.jobs.OutboxPublishWorker;
import com.lrj.trade.order.OrderService;
import com.lrj.trade.order.model.ShippingAddress;
import com.lrj.trade.payment.*;
import com.lrj.trade.refund.RefundService;
import com.lrj.trade.server.KafkaEventPublisher;
import com.lrj.trade.server.TradeApplication;
import com.lrj.trade.server.console.ConsoleBusinessSeed;
import java.nio.file.*;
import java.time.*;
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicInteger;
import org.apache.kafka.clients.producer.KafkaProducer;
import org.junit.jupiter.api.*;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.*;
import org.springframework.context.ApplicationContext;
import org.springframework.context.annotation.Bean;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.*;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.*;
import org.testcontainers.DockerClientFactory;
import org.testcontainers.containers.Network;
import org.testcontainers.junit.jupiter.*;
import org.testcontainers.kafka.KafkaContainer;
import org.testcontainers.mysql.MySQLContainer;
import tools.jackson.databind.json.JsonMapper;
import static org.junit.jupiter.api.Assertions.*;

/** 独立支付恢复演练。种子和写入经过生产领域服务，渠道只注入模拟已验真事实。 */
@Testcontainers
@SpringBootTest(classes={TradeApplication.class,PaymentRecoveryIT.Config.class},
        webEnvironment=SpringBootTest.WebEnvironment.RANDOM_PORT)
class PaymentRecoveryIT {
    // 默认由 Docker 分配，地址池耗尽时仅为本轮双库创建独立子网。
    private static Network databaseNetwork() {
        String subnet=System.getenv("TRADE_DRILL_DB_SUBNET");
        if(subnet==null || subnet.isBlank()) return Network.newNetwork();
        return Network.builder().createNetworkCmdModifier(cmd->cmd.withIpam(
                new Ipam().withConfig(new Ipam.Config().withSubnet(subnet)))).build();
    }
    private static final Network NETWORK=databaseNetwork();
    @Container static final MySQLContainer SOURCE=RecoveryDatabase.node(NETWORK,11);
    @Container static final MySQLContainer REPLICA=RecoveryDatabase.node(NETWORK,12);
    @Container static final KafkaContainer KAFKA=new KafkaContainer("apache/kafka:3.9.1");
    private static final long TENANT=900001;
    private static final String ISSUER="https://drill.test";
    private static final Actor BUYER=new Actor(TENANT,ISSUER,"member");
    private static final Actor ADMIN=new Actor(TENANT,ISSUER,"admin");
    private static final Instant AT=Instant.parse("2026-09-07T08:00:00Z");
    private static final int SAMPLE=100;
    private final Map<String,Object> evidence=new LinkedHashMap<>();
    @Autowired ApplicationContext context;
    @Autowired JdbcTemplate jdbc;
    @Autowired RecoveryDatabase database;
    @Autowired PlatformTransactionManager transactions;
    @Autowired PaymentService payments;
    @Autowired PaymentObservationService observations;
    @Autowired RefundService refunds;

    @TestConfiguration(proxyBeanMethods=false)
    static class Config {
        @Bean @org.springframework.boot.flyway.autoconfigure.FlywayDataSource
        RecoveryDatabase dataSource() throws Exception { return new RecoveryDatabase(SOURCE,REPLICA); }
    }

    @DynamicPropertySource static void settings(DynamicPropertyRegistry r) {
        r.add("spring.datasource.url",SOURCE::getJdbcUrl);
        r.add("spring.datasource.username",SOURCE::getUsername);
        r.add("spring.datasource.password",SOURCE::getPassword);
        r.add("spring.flyway.user",SOURCE::getUsername);
        r.add("spring.flyway.password",SOURCE::getPassword);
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
        r.add("trade.fulfillment.enabled",()->true);
        for(String kind:List.of("delivery","completion","return"))
            r.add("trade.fulfillment.allowed-"+kind+"-actor-keys",ADMIN::key);
    }

    @Test @Timeout(540)
    void fencedSwitchAndBrokerRecoveryConserveFunds() throws Exception {
        Map<String,String> data;
        try(var scope=TraceContext.open(null,10000)) {
            data=new ConsoleBusinessSeed(context,ISSUER).seed();
        }
        switchDatabase(data);
        var docker=DockerClientFactory.instance().client();
        String bootstrap=KAFKA.getBootstrapServers();
        try(var publisher=new KafkaEventPublisher(new KafkaProducer<String,String>(
                KafkaEventPublisher.producerProperties(bootstrap)),"drill.")) {
            var probe=new RecoveryObservation(publisher,context.getBean(OutboxQueueSnapshotPort.class));
            var worker=new OutboxPublishWorker(context.getBean(JobLeaseService.class),
                    context.getBean(OutboxDeliveryPort.class),probe,transactions);
            long outage=System.nanoTime();
            docker.pauseContainerCmd(KAFKA.getContainerId()).exec();
            try {
                assertEquals(List.of(OutboxPublishWorker.Outcome.RETRY),worker.runBatch(TENANT,"offline",1));
                long warehouse=Long.parseLong(data.get("warehouseId"));
                String sku=data.get("skuId");
                context.getBean(InventoryService.class).adjust(ADMIN,"drill-stock",warehouse,Long.parseLong(sku),
                        2L*SAMPLE,"隔离演练");
                evidence.put("baseline",load(2,warehouse,sku));
                evidence.put("burst",load(4,warehouse,sku));
                assertEquals(0,count("SELECT COUNT(*) FROM tc_outbox WHERE status='SENT'"));
                assertEquals(2*SAMPLE+2,count("SELECT COUNT(*) FROM tc_payment_receipt WHERE disposition='NORMAL'"));
                assertEquals(2*SAMPLE+2,count("SELECT COUNT(*) FROM tc_outbox WHERE event_type='trade.order-paid.v1'"));
                probe.awaitNotification(false,evidence);
            } finally {
                docker.unpauseContainerCmd(KAFKA.getContainerId()).exec();
            }
            evidence.put("brokerPauseMs",elapsed(outage));
            drain(worker,bootstrap);
            probe.awaitNotification(true,evidence);
            probe.writeCorrelation(Files.createDirectories(Path.of("target/recovery")));
        }
        Path file=Path.of("target/recovery/payment.json");
        Files.createDirectories(file.getParent());
        Files.writeString(file,JsonMapper.builder().build().writerWithDefaultPrettyPrinter().writeValueAsString(evidence));
    }

    /** 第一次收款在提交前回滚。另一笔退款在提交后模拟应答丢失，切换后按原号重试两者。 */
    private void switchDatabase(Map<String,String> data) throws Exception {
        var tx=new TransactionTemplate(transactions);
        var payment=payments.read(BUYER,data.get("pendingPayment"));
        String number=data.get("submittedRefund");
        var before=ledger();
        tx.executeWithoutResult(status->{
            receive(payment.activeAttemptNo(),"before-commit",payment.expectedAmount());
            status.setRollbackOnly();
        });
        assertEquals(before,ledger());
        assertThrows(LostResponse.class,()->tx.executeWithoutResult(status->{
            confirm(number);
            TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
                @Override public void afterCommit() { throw new LostResponse(); }
            });
        }));
        var committed=ledger();
        assertEquals(before.size()+1,committed.size());
        var events=jdbc.queryForList("SELECT event_id FROM tc_outbox ORDER BY id",String.class);
        long started=System.nanoTime();
        database.promote();
        assertEquals(12,count("SELECT @@server_id"));
        assertEquals(committed,ledger());
        assertEquals(events,jdbc.queryForList("SELECT event_id FROM tc_outbox ORDER BY id",String.class));
        tx.executeWithoutResult(status->confirm(number));
        assertEquals(committed,ledger());
        assertEquals(events,jdbc.queryForList("SELECT event_id FROM tc_outbox ORDER BY id",String.class));
        receive(payment.activeAttemptNo(),"before-commit",payment.expectedAmount());
        evidence.put("switchThroughFirstNewReceiptMs",elapsed(started));
        receive(payment.activeAttemptNo(),"before-commit",payment.expectedAmount());
        assertEquals(committed.size()+1,ledger().size());
        assertEquals(2,count("SELECT COUNT(*) FROM tc_money_ledger WHERE entry_type='REFUND'"));
        evidence.put("verifiedLedgerRowsAtSwitch",committed.size());
        evidence.put("verifiedEventsAtSwitch",events.size());
        evidence.put("missingCommittedLedgerRows",0);
    }

    private static final class LostResponse extends RuntimeException {}

    private void confirm(String number) {
        assertEquals("SUCCEEDED",refunds.confirmSucceeded(TENANT,number,"drill-refund",1000,"CNY",AT,"test:refund").status());
    }

    private void receive(String attempt,String provider,long amount) {
        var receipt=observations.received(TENANT,attempt,provider,amount,"CNY",AT,"test:verified");
        assertEquals("NORMAL",receipt.disposition());
        assertEquals(amount,receipt.amount());
    }

    /** 闭环并发，只计正常收款本地事务耗时。每次使用不同的真实订单和尝试，不把幂等命中计为吞吐。 */
    private Map<String,Object> load(int concurrency,long warehouse,String sku) throws Exception {
        var quotes=context.getBean(QuoteService.class);
        var orders=context.getBean(OrderService.class);
        var attempts=new ArrayList<String>();
        for(int i=0;i<SAMPLE;i++) {
            String key="drill-"+concurrency+"-"+i;
            var quote=quotes.create(BUYER,key,List.of(new QuoteSelection(sku,1L)));
            var order=orders.create(BUYER,key,Long.parseLong(quote.quoteId()),warehouse,
                    new ShippingAddress("测试收件人","13800138000","隔离测试地址"));
            attempts.add(payments.create(BUYER,key,order.orderNo(),"INTEGRATION","return").activeAttemptNo());
        }
        var peak=new AtomicInteger();
        long[] micros=new long[SAMPLE];
        long start=System.nanoTime();
        try(var pool=Executors.newFixedThreadPool(concurrency)) {
            var tasks=new ArrayList<Future<?>>();
            for(int i=0;i<SAMPLE;i++) {
                final int index=i;
                tasks.add(pool.submit(()->{
                    long begin=System.nanoTime();
                    receive(attempts.get(index),"drill-"+concurrency+"-"+index,10000);
                    micros[index]=TimeUnit.NANOSECONDS.toMicros(System.nanoTime()-begin);
                }));
            }
            while(tasks.stream().anyMatch(task->!task.isDone())) {
                peak.accumulateAndGet(database.activeConnections(),Math::max);
                Thread.sleep(2);
            }
            for(var task:tasks) task.get();
        }
        long millis=Math.max(1,elapsed(start));
        Arrays.sort(micros);
        return Map.of("concurrency",concurrency,"receipts",SAMPLE,"elapsedMs",millis,
                "receiptsPerSecond",1000.0*SAMPLE/millis,"p95Micros",micros[94],"p99Micros",micros[98],
                "peakSampledConnections",peak.get(),"poolLimit",10);
    }

    /** 恢复期间不改数据库时钟和任务状态，生产发布器按租约和退避策略清空全部 V1 待办。 */
    private void drain(OutboxPublishWorker worker,String bootstrap) throws Exception {
        var money=ledger();
        long backlog=count("SELECT COUNT(*) FROM tc_outbox WHERE event_type LIKE '%.v1' AND status='PENDING'");
        assertTrue(backlog>=2*SAMPLE);
        long start=System.nanoTime();
        long done=0;
        while(done<backlog && elapsed(start)<180000) {
            var results=worker.runBatch(TENANT,"drain",20);
            for(var outcome:results) {
                if(outcome==OutboxPublishWorker.Outcome.DONE) done++;
                else assertEquals(OutboxPublishWorker.Outcome.RETRY,outcome);
            }
            if(results.isEmpty()) Thread.sleep(100);
        }
        evidence.put("drainMs",elapsed(start));
        evidence.put("backlog",backlog);
        assertEquals(backlog,done);
        assertEquals(backlog,count("SELECT COUNT(*) FROM tc_outbox WHERE event_type LIKE '%.v1' AND status='SENT' AND published_offset IS NOT NULL"));
        assertTrue(worker.runBatch(TENANT,"recheck",1).isEmpty());
        long pending=count("SELECT COUNT(*) FROM tc_outbox WHERE event_type LIKE '%.v1' AND status<>'SENT'");
        assertEquals(0,pending);
        evidence.put("pendingAfterDrain",pending);
        assertEquals(money,ledger());
        assertEquals(0,count("""
            SELECT COUNT(*) FROM tc_payment_receipt r WHERE r.amount<>(
              SELECT COALESCE(SUM(l.amount),0) FROM tc_money_ledger l
              WHERE l.tenant_id=r.tenant_id AND l.receipt_id=r.id AND l.currency=r.currency AND l.entry_type='RECEIPT')
            OR r.refunded_amount<>(
              SELECT COALESCE(SUM(l.amount),0) FROM tc_money_ledger l
              WHERE l.tenant_id=r.tenant_id AND l.receipt_id=r.id AND l.currency=r.currency AND l.entry_type='REFUND')
            OR r.refunded_amount+r.refund_reserved_amount>r.amount
            """));
        evidence.put("verifiedFinalLedgerRows",money.size());
        evidence.put("paidEventsRead",PaidEventCheck.read(bootstrap,jdbc));
    }

    private List<String> ledger() {
        return jdbc.queryForList("SELECT CONCAT_WS('|',tenant_id,ledger_no,receipt_id,entry_type,amount,currency,COALESCE(refund_no,'')) FROM tc_money_ledger ORDER BY id",String.class);
    }

    private long count(String sql) { return jdbc.queryForObject(sql,Long.class); }
    private long elapsed(long start) { return TimeUnit.NANOSECONDS.toMillis(System.nanoTime()-start); }
}
