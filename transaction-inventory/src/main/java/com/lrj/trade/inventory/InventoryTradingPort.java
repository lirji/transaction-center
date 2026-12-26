package com.lrj.trade.inventory;

import com.lrj.trade.core.Actor;
import java.util.List;

/** 订单组合库存的领域端口，禁止跨模块访问库存Mapper。 */
public interface InventoryTradingPort {
    /** 在下单事务中提前获取实物行许可，提交或回滚时自动释放，不改变库存。 */
    void admitReservation(Actor actor,long warehouse,long sku);
    /** 稳定预占键来自订单明细，加入调用方事务，失败时全部回滚。 */
    String reserve(Actor actor,String reservationKey,long warehouse,long sku,long quantity);
    /** 新订单的实物行按 SKU 升序传入，仅在主单创建事务内使用。 */
    void reserveForOrder(Actor actor, long warehouse, List<Allocation> lines);

    /** 稳定预占键沿用订单明细中的订单号和规格编号。 */
    record Allocation(String key, long sku, long quantity) {}

    /** 沿用单行命令的幂等键前缀，区分支付、直接取消和可靠关单。 */
    enum Settlement {
        PAID("paid:"), CANCELLED("cancel:"), CLOSED("close:");

        final String prefix;
        Settlement(String prefix) { this.prefix = prefix; }
    }

    /** 仅在订单已验证支付或释放条件后调用，按 SKU 升序结转实物行。 */
    void settleForOrder(Actor actor, long warehouse, List<Allocation> lines, Settlement settlement);

    /** 调用方必须先确认合法收款事实或零元订单，不能由前端直接调用。 */
    String confirm(Actor actor,String key,String reservationKey);
    /** 调用方必须有可靠关单屏障，不能依据本地TTL释放未决支付库存。 */
    String release(Actor actor,String key,String reservationKey);
}
