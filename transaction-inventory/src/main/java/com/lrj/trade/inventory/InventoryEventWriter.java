package com.lrj.trade.inventory;
import com.lrj.trade.core.*;
import com.lrj.trade.inventory.mapper.InventoryMapper;
import com.lrj.trade.inventory.model.Balance;
import com.lrj.trade.inventory.model.InventoryMovement;
import java.util.ArrayList;
import java.util.List;
import java.time.Clock;
import java.time.temporal.ChronoUnit;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.*;
/** 在已更新余额的原事务中当前读，禁止使用旧RR快照拼接新流水版本。 */
@Component
public class InventoryEventWriter {
    private final InventoryMapper mapper;
    private final Outbox outbox;
    private final Clock clock;
    /** 调用者已持有余额锁；复用同一数据源，不新增跨仓锁序。 */
    public InventoryEventWriter(InventoryMapper mapper,Outbox outbox,Clock clock) { this.mapper=mapper; this.outbox=outbox; this.clock=clock; }
    /** 每条实际流水生成对应仓库的完整快照，重复业务提前返回时不调用。 */
    @Transactional(propagation=Propagation.MANDATORY)
    public void append(long tenant,long warehouse,long sku,String operation) {
        var rows=mapper.lockBalance(tenant,warehouse,sku);
        if(rows.size()!=1) throw new TradeException("STATE_CONFLICT","库存流水缺少对应余额");
        outbox.inventoryChanged(snapshot(tenant, rows.getFirst(), operation));
    }

    /** 预占和结转共用当前读，按持锁的仓库和规格逐项核实快照归属。 */
    @Transactional(propagation = Propagation.MANDATORY)
    void appendReservations(long tenant, long warehouse, List<InventoryMovement> lines) {
        var balances = mapper.lockReservedBalances(tenant, warehouse, lines);
        if (balances.size() != lines.size()) throw new TradeException("STATE_CONFLICT", "预占余额读取不完整");
        var events = new ArrayList<InventoryChangedEvent>(lines.size());
        for (int i = 0; i < lines.size(); i++) {
            var balance = balances.get(i);
            var line = lines.get(i);
            if (!Long.toString(warehouse).equals(balance.warehouseId())
                    || !Long.toString(line.sku()).equals(balance.skuId())
                    || balance.reserved() < line.reservedDelta() || balance.sold() < line.soldDelta()
                    || balance.available() < line.availableDelta())
                throw new TradeException("STATE_CONFLICT", "预占流水与余额不符");
            events.add(snapshot(tenant, balance, line.operation()));
        }
        outbox.inventoryReservations(tenant, events);
    }

    private InventoryChangedEvent snapshot(long tenant, Balance b, String operation) {
        return InventoryChangedEvent.create(tenant, clock.instant().truncatedTo(ChronoUnit.MILLIS),
            new InventoryChangedEvent.Data(b.warehouseId(), b.skuId(), operation, b.available(),
                b.reserved(), b.sold(), b.stockTotal(), b.version()));
    }
}
