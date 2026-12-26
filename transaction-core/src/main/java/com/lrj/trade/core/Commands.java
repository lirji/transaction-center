package com.lrj.trade.core;

import java.util.List;
import java.util.Map;
import java.util.function.Supplier;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;
import com.lrj.trade.core.mapper.CommandsMapper;
import com.lrj.trade.core.model.*;
import org.springframework.stereotype.Component;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

/** 数据库唯一键串行化相同命令，业务结果和幂等记录在同一事务提交。 */
@Component
public class Commands {
    private final CommandsMapper mapper;
    private final TransactionTemplate tx;
    /** 使用同一数据源事务管理器，允许后续订单组合库存端口。 */
    public Commands(CommandsMapper mapper, PlatformTransactionManager manager) {
        this.mapper=mapper; this.tx = new TransactionTemplate(manager);
        this.tx.setTimeout(10);
    }
    /** 只读已提交成功结果；完整作用域和摘要不匹配时拒绝，最终写入仍须run串行裁决。 */
    public String completed(Actor actor,String operation,String key,String hash) {
        Checks.text(key,128);
        var row=mapper.findCommand(actor.tenantId(),actor.key(),operation,key);
        if(row==null) return null;
        if(!hash.equals(row.requestHash())) throw new TradeException("IDEMPOTENCY_CONFLICT","相同幂等键的请求内容不同");
        return row.resultRef();
    }
    /** 仅适用于新建主单派生的唯一子命令，整单重放由上层裁决，禁止部分复用旧结果。 */
    @Transactional(propagation = Propagation.MANDATORY)
    public void runNewBatch(Actor actor, String operation, List<Pending> entries, Supplier<Map<String,String>> action) {
        if (entries.isEmpty() || entries.size() > 50)
            throw new TradeException("INVALID_ARGUMENT", "批量命令条数无效");
        long tenant = actor.tenantId();
        String owner = actor.key();
        // 唯一键先于余额锁取得。旧命令冲突时整笔回滚，不能覆盖或认领已有业务结果。
        try {
            if (mapper.insertNewBatch(tenant, owner, operation, entries) != entries.size())
                throw new TradeException("STATE_CONFLICT", "幂等命令写入不完整");
        } catch (DuplicateKeyException conflict) {
            throw new TradeException("IDEMPOTENCY_CONFLICT", "子命令已绑定其他操作");
        }
        var results = action.get();
        var receipts = entries.stream().map(entry -> {
            String ref = results.get(entry.key());
            Checks.text(ref, 64);
            return new Receipt(entry.key(), ref);
        }).toList();
        if (results.size() != entries.size() || mapper.saveBatch(tenant, owner, operation, receipts) != entries.size())
            throw new TradeException("STATE_CONFLICT", "幂等结果保存失败");
    }

    /** 子命令沿用单笔请求摘要，可通过原命令接口重放。 */
    public record Pending(String key, String hash) {}

    /** 通过稳定键绑定真实回执，不推算自增编号。 */
    public record Receipt(String key, String ref) {}

    /** 不在事务内等待外部系统；失败回滚命令，重试不会留下半个业务结果。 */
    public String run(Actor actor, String operation, String key, String hash, Supplier<String> action) {
        Checks.text(key, 128);
        return tx.execute(status -> {
            mapper.insertIfAbsent(actor.tenantId(),actor.key(),operation,key,hash);
            var row = mapper.lockCommand(actor.tenantId(),actor.key(),operation,key);
            if (!hash.equals(row.requestHash())) {
                throw new TradeException("IDEMPOTENCY_CONFLICT", "相同幂等键的请求内容不同");
            }
            if (row.resultRef() != null) return row.resultRef();
            String result = action.get();
            // 业务事实与幂等回执必须同时提交，避免重试时再次执行已成功的动作。
            if (mapper.saveResult(result, actor.tenantId(), actor.key(), operation, key) != 1)
                throw new TradeException("STATE_CONFLICT", "幂等结果保存失败");
            return result;
        });
    }
}
