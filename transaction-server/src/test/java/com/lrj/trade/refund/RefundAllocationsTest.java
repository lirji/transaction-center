package com.lrj.trade.refund;

import com.lrj.trade.order.OrderRefundPort;
import com.lrj.trade.refund.model.AllocationRow;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;

/** 独立核算累计尾差与不可自动推算的金额售后。 */
class RefundAllocationsTest {
    private OrderRefundPort.PricedItem line(long quantity,long unit,long discount) {
        return new OrderRefundPort.PricedItem(1,"sku",quantity,unit,discount,"ref","app","activity","funder","QUANTITY_V1","machine");
    }

    private AllocationRow part(Long before,long units,long amount,long total) {
        return new AllocationRow("GOODS:1",1L,units,amount,total,before,null,null);
    }

    @Test void amountOnlyOrMixedHistoryStaysUnresolved() {
        var original=line(3,5900,100);
        assertNull(RefundAllocations.reversal(original,part(0L,0,100,100)));
        assertNull(RefundAllocations.reversal(original,part(0L,1,5866,5866)));
        assertNull(RefundAllocations.reversal(original,part(1L,1,5867,12000)));
        assertNull(RefundAllocations.reversal(original,part(null,1,5867,5867)));
        assertNull(RefundAllocations.reversal(original,part(2L,2,11733,23467)));
        assertEquals(0L,RefundAllocations.reversal(line(1,4100,0),part(0L,0,100,100)));
    }

    @Test void cumulativeRemainderAndLargeAmountsAreExact() {
        var original=line(3,5900,100);
        assertEquals(66L,RefundAllocations.reversal(original,part(0L,2,11734,11734)));
        assertEquals(34L,RefundAllocations.reversal(original,part(2L,1,5866,17600)));
        long discount=8_000_000_000_000_000L;
        assertEquals(discount,RefundAllocations.reversal(line(10000,900_000_000_000L,discount),
            part(0L,10000,1_000_000_000_000_000L,1_000_000_000_000_000L)));
    }
}
