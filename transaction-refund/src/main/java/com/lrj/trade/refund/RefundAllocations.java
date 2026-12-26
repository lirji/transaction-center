package com.lrj.trade.refund;

import com.lrj.trade.core.TradeException;
import com.lrj.trade.order.OrderRefundPort;
import com.lrj.trade.refund.mapper.RefundMapper;
import com.lrj.trade.refund.model.AllocationRow;
import com.lrj.trade.refund.model.RefundRow;
import java.math.BigInteger;

/** 单一出资方、同价同优惠商品的累计分摊。仅生成营销凭据，交易不写营销余额。 */
final class RefundAllocations {
    private RefundAllocations() {}

    /** 在订单及退款组件锁内，以成功提交的先后顺序分摊。不可还原时仍保留真实退款。 */
    static void seal(RefundMapper mapper,OrderRefundPort orders,long tenant,RefundRow refund,long version) {
        var lines=orders.pricedItems(tenant,refund.orderId());
        if(lines.isEmpty()) return;
        var rows=mapper.allocations(tenant,refund.refundId());
        if(rows.stream().mapToLong(AllocationRow::amount).sum()!=refund.amount()) throw conflict();
        for(var row:rows) {
            if(row.itemId()==null) continue;
            var original=lines.stream().filter(line->line.itemId()==row.itemId()).findFirst().orElseThrow(RefundAllocations::conflict);
            Long reversal=reversal(original,row);
            Long before=row.previousQuantity();
            // 仅金额退款及不符合逐件实付的组合须人工核对，后续也不能从零重新分摊。
            if(original.discount()>0 && before!=null && mapper.advanceQuantity(tenant,refund.orderId(),row.componentKey(),before,
                    reversal==null?null:before+row.quantity())!=1) throw conflict();
            if(mapper.sealAllocation(tenant,refund.refundId(),row.componentKey(),version,reversal)!=1) throw conflict();
        }
    }

    /** 每次取新旧累计目标差，最后一次自然清尾差。金额和数量相乘可能超出 long。 */
    static Long reversal(OrderRefundPort.PricedItem line,AllocationRow row) {
        if(!"QUANTITY_V1".equals(line.allocationVersion())) return null;
        if(line.discount()==0) return 0L;
        if(row.previousQuantity()==null || row.quantity()<=0 || row.previousQuantity()>line.quantity()-row.quantity()) return null;
        long before=row.previousQuantity(),after=before+row.quantity();
        long prior=target(line,before),next=target(line,after);
        if(row.refundedAmount()-row.amount()!=before*line.unitPrice()-prior
                || row.refundedAmount()!=after*line.unitPrice()-next) return null;
        return next-prior;
    }

    private static long target(OrderRefundPort.PricedItem line,long quantity) {
        return BigInteger.valueOf(line.discount()).multiply(BigInteger.valueOf(quantity))
            .divide(BigInteger.valueOf(line.quantity())).longValueExact();
    }

    private static TradeException conflict() {
        return new TradeException("REFUND_BINDING_CONFLICT","退款组件与签价证据不一致");
    }
}
