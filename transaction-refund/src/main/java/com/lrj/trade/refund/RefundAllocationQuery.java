package com.lrj.trade.refund;

import com.lrj.trade.core.TradeException;
import com.lrj.trade.order.OrderRefundPort;
import com.lrj.trade.refund.mapper.RefundMapper;
import java.util.ArrayList;
import java.util.List;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** 只按退款原号交付成功时的明细，禁止从当前累计余额倒推历史冲正。 */
@Service
public class RefundAllocationQuery {
    private final RefundMapper refunds;
    private final OrderRefundPort orders;

    /** 订单域只提供历史签价行，退款域拥有成功版本和冲正额。 */
    public RefundAllocationQuery(RefundMapper refunds,OrderRefundPort orders) {
        this.refunds=refunds;
        this.orders=orders;
    }

    /** 同一权威订单的两种事件均读取同一份凭据。 */
    @Transactional(readOnly=true)
    public Evidence read(long tenant,String number,String callerKey) {
        var refund=refunds.findRefund(tenant,number).stream().findFirst().orElseThrow(RefundAllocationQuery::missing);
        var prices=orders.pricedItems(tenant,refund.orderId());
        if(prices.isEmpty() || !callerKey.equals(prices.getFirst().callerKey())) throw missing();
        var rows=refunds.allocations(tenant,refund.refundId());
        if(rows.isEmpty()) throw missing();
        if(!"SUCCEEDED".equals(refund.status()) || rows.getFirst().evidenceVersion()==null
            || rows.stream().mapToLong(item->item.amount()).sum()!=refund.amount()) throw pending();
        var first=prices.getFirst();
        var version=rows.getFirst().evidenceVersion();
        var details=new ArrayList<Line>();
        for(var row:rows) {
            if(!version.equals(row.evidenceVersion()) || row.reversalMinor()==null || row.itemId()==null) throw pending();
            var line=prices.stream().filter(item->item.itemId()==row.itemId()).findFirst().orElseThrow(RefundAllocationQuery::pending);
            details.add(new Line(row.componentKey(),row.itemId().toString(),line.lineKey(),row.quantity(),
                Long.toString(row.amount()),row.reversalMinor().toString()));
        }
        return new Evidence(Long.toString(tenant),first.reference(),first.application(),Long.toString(refund.orderId()),
            number,version.toString(),first.allocationVersion(),refund.currency(),first.campaign(),first.funder(),List.copyOf(details));
    }

    private static TradeException missing() { return new TradeException("NOT_FOUND","退款分摊不存在"); }
    private static TradeException pending() { return new TradeException("STATE_CONFLICT","退款未成功或分摊需核对"); }

    /** 受限营销证据，不包含会员信息、渠道凭证或原始签名。 */
    public record Evidence(String tradeTenantId,String tradeQuoteRef,String applicationId,String orderId,String refundNo,
                           String evidenceVersion,String allocationVersion,String currency,String campaignId,String funderId,
                           List<Line> lines) {}

    /** 金额一律以十进制整数字符串表示最小币种单位。 */
    public record Line(String componentKey,String orderItemId,String lineKey,long quantity,String refundedMinor,String reversalMinor) {}
}
