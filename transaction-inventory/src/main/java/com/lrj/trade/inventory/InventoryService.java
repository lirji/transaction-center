package com.lrj.trade.inventory;

import com.lrj.trade.core.query.AdminQuery;
import com.lrj.trade.core.query.AdminNumberedPage;
import java.time.Instant;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;
import com.lrj.trade.catalog.CatalogPort;
import com.lrj.trade.core.*;
import java.util.HashMap;
import java.util.List;
import java.util.ArrayList;
import java.util.Map;
import com.lrj.trade.inventory.mapper.InventoryMapper;
import com.lrj.trade.inventory.model.*;
import org.springframework.stereotype.Service;

/** 库存以数据库条件更新和流水保证守恒，不依赖Redis锁的存活时间。 */
@Service
public class InventoryService implements InventoryTradingPort {
    private final InventoryMapper mapper;
    private final Commands commands;
    private final HotSkuAdmission admission;
    private final CatalogPort catalog;
    private final Outbox outbox;
    private final InventoryEventWriter events;
    /** 使用同一快照读取准确条数和页内记录，沿用当前租户与允许的业务筛选。 */
    @Transactional(readOnly = true, timeout = 3, isolation = Isolation.REPEATABLE_READ, propagation = Propagation.REQUIRES_NEW)
    public AdminNumberedPage<Warehouse> numberedWarehouses(long tenant, int limit, long page) {
        Checks.positive(tenant);
        return AdminNumberedPage.read(page, limit, Instant.now(),
                () -> mapper.listWarehousesCount(tenant),
                offset -> mapper.listWarehousesAtOffset(tenant, limit, offset));
    }

    /** 使用同一快照读取准确条数和页内记录，沿用当前租户与允许的业务筛选。 */
    @Transactional(readOnly = true, timeout = 3, isolation = Isolation.REPEATABLE_READ, propagation = Propagation.REQUIRES_NEW)
    public AdminNumberedPage<LedgerEntry> numberedLedger(long tenant, long warehouse, long sku, int limit, long page) {
        Checks.positive(tenant);
        Checks.positive(warehouse);
        Checks.positive(sku);
        return AdminNumberedPage.read(page, limit, Instant.now(),
                () -> mapper.listLedgerEntriesCount(tenant, warehouse, sku),
                offset -> mapper.listLedgerEntriesAtOffset(tenant, warehouse, sku, limit, offset));
    }

    /** 使用同一只读快照读取总量与指定页，并复用列表投影。 */
    @Transactional(readOnly = true, timeout = 3, isolation = Isolation.REPEATABLE_READ, propagation = Propagation.REQUIRES_NEW)
    public AdminNumberedPage<Balance> numberedPage(long tenant, AdminQuery query, long page) {
        Checks.positive(tenant);
        var at = Instant.now();
        return AdminNumberedPage.read(page, query.limit(), at,
                () -> mapper.listAdminBalancesCount(tenant, query),
                offset -> mapper.listAdminBalancesAtOffset(tenant, query, offset));
    }

    /** 管理端按已校验条件读取当前租户数据，保留原交易入口查询。 */
    public List<Balance> adminList(long tenant,AdminQuery query) {
        Checks.positive(tenant);
        return mapper.listAdminBalances(tenant,query);
    }

    /** 通过商品公开端口校验SKU，不跨领域访问商品数据表。 */
    public InventoryService(InventoryMapper mapper,Commands commands,CatalogPort catalog,Outbox outbox,InventoryEventWriter events,HotSkuAdmission admission) {
        this.mapper=mapper; this.commands=commands; this.catalog=catalog; this.outbox=outbox; this.events=events; this.admission=admission;
    }
    /** 仓库创建和幂等记录同事务，业务编号重复交由唯一约束拒绝。 */
    public String warehouse(Actor actor,String key,String number,String name) {
        Checks.text(number,64); Checks.text(name,200);
        return commands.run(actor,"warehouse.create",key,Checks.hash(number,name),()->{
            mapper.insertWarehouse(actor.tenantId(),number,name);
            return mapper.findWarehouseId(actor.tenantId(),number);
        });
    }
    /** 盘点只修改可售量与总量；不能通过盘点释放仍有支付风险的订单预占。 */
    public String adjust(Actor actor,String key,long warehouse,long sku,long delta,String reason) {
        Checks.positive(warehouse); Checks.positive(sku); Checks.text(reason,255);
        if(delta==0 || delta>1_000_000_000L || delta< -1_000_000_000L)
            throw new TradeException("INVALID_ARGUMENT","调整数量超出单次限制");
        return commands.run(actor,"inventory.adjust",key,Checks.hash(warehouse,sku,delta,reason),()->{
            catalog.requireSku(actor.tenantId(),sku,false);
            requireWarehouse(actor.tenantId(),warehouse);
            mapper.insertBalanceIfAbsent(actor.tenantId(),warehouse,sku);
            int changed=mapper.adjustBalance(delta,delta,actor.tenantId(),warehouse,sku,Math.max(0,-delta));
            if(changed!=1) throw new TradeException("INSUFFICIENT_STOCK","盘点不能使可售库存为负");
            return ledger(actor, warehouse, InventoryMovement.adjust(sku, delta, reason));
        });
    }
    /** 同一事务的订单预检和实际预占共用许可，独立预占仍在幂等命令内部准入。 */
    @Override public void admitReservation(Actor actor, long warehouse, long sku) {
        admission.acquire(actor.tenantId(), warehouse, sku);
    }
    /** 独立预占和旧订单仍按单键重放，返回原预占编号。 */
    public String reserve(Actor actor,String reservationKey,long warehouse,long sku,long quantity) {
        validateReservation(warehouse, sku, quantity);
        return commands.run(actor,"inventory.reserve",reservationKey,Checks.hash(warehouse,sku,quantity),()->{
            admission.acquire(actor.tenantId(), warehouse, sku);
            catalog.requireSku(actor.tenantId(), sku, true);
            deductAvailable(actor.tenantId(), warehouse, sku, quantity);
            mapper.insertReservation(actor.tenantId(),reservationKey,warehouse,sku,quantity);
            ledger(actor, warehouse, InventoryMovement.reserve(sku, quantity, reservationKey));
            return mapper.findReservationId(actor.tenantId(),reservationKey);
        });
    }

    /** 新订单持有主单唯一键与商品共享锁。先取齐热点许可，再按规格升序扣减，任一失败整单回滚。 */
    @Override
    @Transactional(propagation = Propagation.MANDATORY)
    public void reserveForOrder(Actor actor, long warehouse, List<Allocation> lines) {
        validateAllocations(warehouse, lines);
        var pending = lines.stream().map(line -> new Commands.Pending(line.key(),
            Checks.hash(warehouse, line.sku(), line.quantity()))).toList();
        long tenant = actor.tenantId();
        commands.runNewBatch(actor, "inventory.reserve", pending, () -> {
            for (var line : lines) admission.acquire(tenant, warehouse, line.sku());
            catalog.requirePublishedSkus(tenant, lines.stream().map(Allocation::sku).toList());
            var ledgers = lines.stream().map(line ->
                InventoryMovement.reserve(line.sku(), line.quantity(), line.key())).toList();
            if (mapper.moveOrderBalances(tenant, warehouse, ledgers) != ledgers.size())
                throw new TradeException("INSUFFICIENT_STOCK", "可售库存不足");
            if (mapper.insertReservations(tenant, warehouse, lines) != lines.size())
                throw new TradeException("STATE_CONFLICT", "预占记录写入不完整");
            var rows = mapper.insertedReservations(tenant, lines);
            if (rows.size() != lines.size()) throw new TradeException("STATE_CONFLICT", "预占记录读取不完整");
            var results = new HashMap<String, String>();
            // 必须使用实际回读的编号。每个预占生成独立操作号，流水与事件共用。
            for (int i = 0; i < lines.size(); i++) {
                var line = lines.get(i);
                var row = rows.get(i);
                if (!row.key().equals(line.key()) || row.warehouse() != warehouse || row.sku() != line.sku() || row.quantity() != line.quantity()
                    || !"RESERVED".equals(row.status()))
                    throw new TradeException("STATE_CONFLICT", "预占记录与订单明细不符");
                results.put(line.key(), row.id());
            }
            appendLedgers(actor, warehouse, ledgers);
            return results;
        });
    }

    private void appendLedgers(Actor actor, long warehouse, List<InventoryMovement> ledgers) {
        if (ledgers.isEmpty()) return;
        if (mapper.insertReservationLedgers(actor.tenantId(), warehouse, actor.key(), ledgers) != ledgers.size())
            throw new TradeException("STATE_CONFLICT", "预占流水写入不完整");
        events.appendReservations(actor.tenantId(), warehouse, ledgers);
    }

    private void validateAllocations(long warehouse, List<Allocation> lines) {
        if (lines.isEmpty() || lines.size() > 50)
            throw new TradeException("INVALID_ARGUMENT", "订单预占明细数量无效");
        long previous = 0;
        for (var line : lines) {
            Checks.text(line.key(), 128);
            validateReservation(warehouse, line.sku(), line.quantity());
            if (line.sku() <= previous)
                throw new TradeException("INVALID_ARGUMENT", "订单预占规格必须严格递增");
            previous = line.sku();
        }
    }

    private void validateReservation(long warehouse, long sku, long quantity) {
        Checks.positive(warehouse);
        Checks.positive(sku);
        Checks.positive(quantity);
        if (quantity > 1_000_000_000L) throw new TradeException("INVALID_ARGUMENT", "预占数量超限");
    }

    private void deductAvailable(long tenant, long warehouse, long sku, long quantity) {
        if (mapper.reserveBalance(quantity, quantity, tenant, warehouse, sku, quantity) != 1)
            throw new TradeException("INSUFFICIENT_STOCK", "可售库存不足");
    }

    /** 调用方必须已持久确认支付事实；预占只能从RESERVED转到CONFIRMED一次。 */
    public String confirm(Actor actor,String key,String reservationKey) { return transition(actor,key,reservationKey,true); }
    /** 调用方必须取得可靠关单终态；本服务不依据TTL主动释放库存。 */
    public String release(Actor actor,String key,String reservationKey) { return transition(actor,key,reservationKey,false); }

    /** 持有主单锁后先锁命令，再按预占唯一键锁定事实，余额仍按 SKU 数值升序结转。 */
    @Override
    @Transactional(propagation = Propagation.MANDATORY)
    public void settleForOrder(Actor actor, long warehouse, List<Allocation> lines, Settlement settlement) {
        validateAllocations(warehouse, lines);
        boolean confirm = settlement == Settlement.PAID;
        var ledgers = new ArrayList<InventoryMovement>(lines.size());
        commands.runReplayableBatch(actor, "inventory." + targetStatus(confirm), lines,
            line -> new Commands.Pending(settlement.prefix + line.key(), Checks.hash(line.key())),
            missing -> settlePending(actor.tenantId(), warehouse, missing, settlement, ledgers));
        appendLedgers(actor, warehouse, ledgers);
    }

    private Map<String, String> settlePending(long tenant, long warehouse, List<Allocation> lines,
                                               Settlement settlement, List<InventoryMovement> ledgers) {
        boolean confirm = settlement == Settlement.PAID;
        var keys = lines.stream().map(Allocation::key).toList();
        var locked = new HashMap<String, Reservation>();
        for (var row : mapper.lockReservations(tenant, keys)) locked.put(row.key(), row);
        var changed = new ArrayList<String>();
        var results = new HashMap<String, String>();
        // 预占键的字典序与 SKU 数值顺序不同，不能按查询返回顺序操作余额。
        for (var line : lines) {
            var row = locked.get(line.key());
            if (row == null) throw new TradeException("NOT_FOUND", "库存预占不存在");
            if (row.warehouse() != warehouse || row.sku() != line.sku() || row.quantity() != line.quantity())
                throw new TradeException("STATE_CONFLICT", "预占记录与订单明细不符");
            if (!targetStatus(confirm).equals(row.status())) {
                ledgers.add(settlementMovement(row, confirm));
                changed.add(row.id());
            }
            results.put(settlement.prefix + line.key(), row.id());
        }
        // 只结转真实变化的行。同向重放没有余额变化，不能生成空 IN 或重复增加版本。
        if (!ledgers.isEmpty()) {
            settleBalances(tenant, warehouse, ledgers);
            finishReservations(tenant, confirm, changed);
        }
        return results;
    }

    private String targetStatus(boolean confirm) {
        return confirm ? "CONFIRMED" : "RELEASED";
    }

    private String transition(Actor actor, String key, String reservationKey, boolean confirm) {
        Checks.text(reservationKey, 128);
        String target = targetStatus(confirm);
        long tenant = actor.tenantId();
        return commands.run(actor, "inventory." + target, key, Checks.hash(reservationKey), () -> {
            var rows = mapper.lockReservation(tenant, reservationKey);
            if (rows.isEmpty()) throw new TradeException("NOT_FOUND", "库存预占不存在");
            var row = rows.getFirst();
            if (target.equals(row.status())) return row.id();
            var change = settlementMovement(row, confirm);
            settleBalances(tenant, row.warehouse(), List.of(change));
            finishReservations(tenant, confirm, List.of(row.id()));
            ledger(actor, row.warehouse(), change);
            return row.id();
        });
    }

    private InventoryMovement settlementMovement(Reservation row, boolean confirm) {
        // 相反终态不可互转，否则同一份库存可能既售出又重新可售。
        if (!"RESERVED".equals(row.status())) throw new TradeException("STATE_CONFLICT", "库存预占已进入相反终态");
        return InventoryMovement.settle(row, row.key(), confirm);
    }

    private void settleBalances(long tenant, long warehouse, List<InventoryMovement> movements) {
        int updated;
        if (movements.size() == 1) {
            var line = movements.getFirst();
            long quantity = -line.reservedDelta();
            updated = mapper.settleReservedBalance(line.availableDelta(), quantity, line.soldDelta(),
                tenant, warehouse, line.sku(), quantity);
        } else {
            updated = mapper.moveOrderBalances(tenant, warehouse, movements);
        }
        // 条件不符时 MySQL 可能已写入其他行，抛错使整个事务回滚。
        if (updated != movements.size()) throw new IllegalStateException("库存预占余额与事实不一致");
    }

    private void finishReservations(long tenant, boolean confirm, List<String> changed) {
        // 同向重放不重复增加版本，任何一个条件更新落空都必须撤销整批余额变化。
        if (!changed.isEmpty() && mapper.updateReservationStatus(targetStatus(confirm), tenant, changed) != changed.size())
            throw new TradeException("STATE_CONFLICT", "库存预占状态已改变");
    }

    /** 管理查询采用限定数量游标，不允许跨租户查看库存。 */
    public List<Balance> balances(long tenant,long after,int limit) {
        Checks.positive(tenant);
        if(after<0 || limit<1 || limit>100) throw new TradeException("INVALID_ARGUMENT","分页参数无效");
        return mapper.listBalances(tenant,after,limit);
    }
    /** 仓库按内部主键有界分页，使前端不必硬编码仓库编号。 */
    public List<Warehouse> warehouses(long tenant,long after,int limit) {
        Checks.positive(tenant);
        if(after<0 || limit<1 || limit>100) throw new TradeException("INVALID_ARGUMENT","分页参数无效");
        return mapper.listWarehouses(tenant,after,limit);
    }
    /** 流水查询必须指定SKU和仓库以命中索引，禁止无界扫描所有库存操作。 */
    public List<LedgerEntry> ledgers(long tenant,long warehouse,long sku,long after,int limit) {
        Checks.positive(tenant); Checks.positive(warehouse); Checks.positive(sku);
        if(after<0 || limit<1 || limit>100) throw new TradeException("INVALID_ARGUMENT","分页参数无效");
        return mapper.listLedgerEntries(tenant,warehouse,sku,after,limit);
    }
    private void requireWarehouse(long tenant,long warehouse) {
        if(mapper.countWarehouse(tenant,warehouse)!=1)
            throw new TradeException("NOT_FOUND","仓库不存在");
    }

    private String ledger(Actor actor, long warehouse, InventoryMovement change) {
        String ref = change.operation();
        if (mapper.insertLedger(actor.tenantId(), ref, warehouse, change.sku(), change.type(),
                change.availableDelta(), change.reservedDelta(), change.soldDelta(), change.totalDelta(),
                change.key(), actor.key()) != 1)
            throw new TradeException("STATE_CONFLICT", "库存流水写入不完整");
        outbox.append(actor.tenantId(), "inventory.changed.internal.v0", ref);
        events.append(actor.tenantId(), warehouse, change.sku(), ref);
        return ref;
    }
}
