package com.lrj.trade.refund;

import com.lrj.trade.core.Checks;
import com.lrj.trade.core.TradeException;
import com.lrj.trade.order.OrderRefundPort;
import com.lrj.trade.refund.model.RefundSelection;
import java.util.*;

/** 先规范化幂等摘要输入，再按原订单冻结金额核验组件，不接触数据库。 */
final class RefundComponents {
    private RefundComponents() {}

    static List<RefundSelection> normalize(List<RefundSelection> input) {
        if(input==null || input.isEmpty() || input.size()>100) throw new TradeException("INVALID_ARGUMENT","退款明细数量必须为1至100");
        var result=new ArrayList<RefundSelection>(); var keys=new HashSet<String>();
        for(var item:input) {
            if(item==null || item.componentType()==null || !Set.of("GOODS","FREIGHT","TAX").contains(item.componentType()) || item.quantity()<0)
                throw new TradeException("REFUND_ALLOCATION_INVALID","退款组件类型或数量无效");
            money(item.amount()); String id=null;
            if(item.componentType().equals("GOODS")) {
                if(item.orderItemId()==null || !item.orderItemId().matches("[1-9][0-9]{0,18}"))
                    throw new TradeException("REFUND_ALLOCATION_INVALID","商品明细编号格式无效");
                try { id=Long.toString(Checks.positive(Long.parseLong(item.orderItemId()))); }
                catch(NumberFormatException invalid) { throw new TradeException("REFUND_ALLOCATION_INVALID","商品明细编号无效"); }
            } else if(item.orderItemId()!=null || item.quantity()!=0) throw new TradeException("REFUND_ALLOCATION_INVALID","非商品组件不能附带商品编号或数量");
            var normalized=new RefundSelection(item.componentType(),id,item.quantity(),item.amount());
            if(!keys.add(componentKey(normalized))) throw new TradeException("REFUND_ALLOCATION_INVALID","同一退款不能重复金额组件");
            result.add(normalized);
        }
        result.sort(Comparator.comparing(RefundComponents::componentKey)); return List.copyOf(result);
    }
    static List<Component> components(OrderRefundPort.Snapshot order,List<RefundSelection> selected) {
        // 只索引已锁定的订单快照，按规范化申请顺序访问额度，避免改变锁顺序。
        var items = new HashMap<String, OrderRefundPort.Item>();
        for (var item : order.items()) items.putIfAbsent(item.itemId(), item);
        var result=new ArrayList<Component>();
        for(var item:selected) {
            long limit;
            if(item.componentType().equals("GOODS")) {
                var original = items.get(item.orderItemId());
                if (original == null) throw new TradeException("REFUND_ALLOCATION_INVALID","商品明细不属于原订单");
                if(item.quantity()>original.quantity()) throw new TradeException("REFUND_ALLOCATION_INVALID","涉及商品数量超过原订单");
                limit=original.payableAmount();
            } else limit=item.componentType().equals("FREIGHT")?order.freightAmount():order.taxAmount();
            if(item.amount()>limit) throw new TradeException("REFUND_COMPONENT_EXCEEDED","本次金额超过组件冻结上限");
            result.add(new Component(componentKey(item),limit,item));
        }
        return result;
    }
    private static String componentKey(RefundSelection item) { return item.componentType().equals("GOODS")?"GOODS:"+item.orderItemId():item.componentType(); }
    static void money(long amount) { if(amount<=0 || amount>9007199254740991L) throw new TradeException("INVALID_ARGUMENT","退款金额必须为有效正整数"); }
    /** 服务端冻结组件上限与规范化申请，不能由前端提供limit。 */
    record Component(String key,long limit,RefundSelection selection) {}
}
