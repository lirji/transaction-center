package com.lrj.trade.server.auditarchive;

import com.lrj.trade.core.*;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Duration;
import java.util.*;
import java.util.concurrent.Semaphore;
import java.util.zip.GZIPOutputStream;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import tools.jackson.databind.json.JsonMapper;

/** 仅复制本租户已确认的历史消息。原事件、受控重放回执和任务都不更新或删除。 */
public final class OutboxHistoryArchive {
    private static final JsonMapper JSON = JsonMapper.builder().build();
    private final long tenant;
    private final long seconds;
    private final OutboxArchiveMapper mapper;
    private final ArchiveObjects objects;
    private final Semaphore slot = new Semaphore(1);

    OutboxHistoryArchive(long tenant, Duration age, OutboxArchiveMapper mapper, ArchiveObjects objects) {
        this.tenant = Checks.positive(tenant);
        if (age.compareTo(Duration.ofDays(1)) < 0 || age.getNano() != 0 || age.compareTo(Duration.ofDays(36500)) > 0)
            throw new IllegalArgumentException("归档存龄须为一天至一百年范围内的整秒数");
        this.seconds = age.getSeconds();
        this.mapper = mapper;
        this.objects = objects;
    }

    /** 返回已核验版本和续扫位置。首次传两个零，失败必须用原位置重试，后续轮次从零覆盖迟到确认。 */
    public Page copy(long after, long upper) {
        if (after < 0 || upper < after) throw new IllegalArgumentException("归档游标无效");
        if (TransactionSynchronizationManager.isActualTransactionActive())
            throw new IllegalStateException("归档存储调用不能持有交易事务");
        if (!slot.tryAcquire()) throw new TradeException("EVIDENCE_UNAVAILABLE","历史消息归档正在执行");
        try {
            if (upper == 0) upper = Objects.requireNonNullElse(mapper.upper(tenant),0L);
            var rows = mapper.page(tenant,after,upper,seconds);
            var receipts = new ArrayList<Receipt>();
            for (var row : rows) {
                if (row.tenantId()!=tenant || row.id()<=after || row.id()>upper) throw invalid();
                if (row.eligible()) receipts.add(store(row));
                after = row.id();
            }
            return new Page(after,upper,rows.size(),after==upper || rows.isEmpty(),List.copyOf(receipts));
        } finally {
            slot.release();
        }
    }

    private Receipt store(OutboxArchiveMapper.Entry row) {
        // 只接受与发布时相同的规范合同。载荷以原始字符串保存，不能从当前业务状态重建。
        try {
            OutboxEventCatalog.validate(tenant,row.eventId(),row.eventType(),row.aggregateId(),row.payload());
            new EventPublisherPort.Receipt(row.eventId(),row.topic(),row.partition(),row.offset());
            if (row.publishedAt()==null || !UUID.fromString(row.eventId()).toString().equals(row.eventId())) throw invalid();
        } catch (RuntimeException malformed) {
            throw invalid();
        }
        byte[] bytes;
        String digest;
        try {
            var buffer = new ByteArrayOutputStream();
            try (var gzip = new GZIPOutputStream(buffer)) {
                gzip.write(JSON.writeValueAsBytes(new Snapshot(1,"SENT",row)));
            }
            bytes = buffer.toByteArray();
            digest = HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(bytes));
        } catch (IOException | NoSuchAlgorithmException failure) {
            throw invalid();
        }
        String key = "outbox/v1/"+tenant+"/"+row.eventId()+".json.gz";
        String version = objects.putOnce(key,bytes,digest);
        if (!Arrays.equals(bytes,objects.recover(key,version,bytes.length))) throw invalid();
        return new Receipt(row.id(),key,version,digest,bytes.length);
    }

    private static TradeException invalid() {
        return new TradeException("EVIDENCE_UNAVAILABLE","历史消息或归档版本核验失败");
    }

    /** 版本化档案保留原事件及确认状态，独立于当前业务表的快照。 */
    private record Snapshot(int schemaVersion,String status,OutboxArchiveMapper.Entry event) {}
    /** 只返回核验凭证，不输出原始载荷。 */
    public record Receipt(long id,String key,String version,String sha256,int bytes) {}
    /** 游标仅针对本轮已确认集合，不能作为删除依据。 */
    public record Page(long after,long upper,int scanned,boolean completed,List<Receipt> receipts) {}
}
