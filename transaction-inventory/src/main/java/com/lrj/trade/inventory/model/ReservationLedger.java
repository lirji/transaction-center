package com.lrj.trade.inventory.model;

/** 预占流水的不可变写入参数，操作号同时关联内部引用和完整库存快照。 */
public record ReservationLedger(long sku, long quantity, String key, String operation) {}
