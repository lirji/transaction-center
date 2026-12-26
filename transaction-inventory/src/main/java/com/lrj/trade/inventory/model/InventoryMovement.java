package com.lrj.trade.inventory.model;

import java.util.UUID;

/** 库存流水增量，操作号同时关联内部引用和完整库存快照。 */
public record InventoryMovement(long sku, String key, String operation, String type,
                                long availableDelta, long reservedDelta, long soldDelta) {
    /** 调整只改变可售量和总量。 */
    public static InventoryMovement adjust(long sku, long quantity, String reason) {
        return new InventoryMovement(sku, reason, UUID.randomUUID().toString(), "ADJUST", quantity, 0, 0);
    }

    /** 从分项计算总量变化，预占与结转均为零。 */
    public long totalDelta() {
        return Math.addExact(Math.addExact(availableDelta, reservedDelta), soldDelta);
    }

    /** 预占将可售库存转入冻结量。 */
    public static InventoryMovement reserve(long sku, long quantity, String key) {
        return new InventoryMovement(sku, key, UUID.randomUUID().toString(), "RESERVE", -quantity, quantity, 0);
    }

    /** 仅从已锁定的预占事实派生结转数量。 */
    public static InventoryMovement settle(Reservation row, String key, boolean confirm) {
        long quantity = row.quantity();
        return new InventoryMovement(row.sku(), key, UUID.randomUUID().toString(),
            confirm ? "CONFIRM" : "RELEASE", confirm ? 0 : quantity, -quantity, confirm ? quantity : 0);
    }
}
