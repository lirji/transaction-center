package com.lrj.trade.refund;

import com.lrj.trade.core.TradeException;
import com.lrj.trade.order.OrderRefundPort;
import com.lrj.trade.refund.model.RefundSelection;
import java.time.Instant;
import java.util.List;
import java.util.stream.IntStream;
import org.junit.jupiter.api.Test;
import static com.lrj.trade.refund.RefundState.*;
import static org.junit.jupiter.api.Assertions.*;

/** 验证退款纯规则，跨事务重放和资金守恒另在真实数据库中验证。 */
class RefundRulesTest {
    @Test void approvalAndExpiryDoNotOverlap() {
        var now = Instant.EPOCH;
        assertTrue(PENDING_APPROVAL.canApprove(now.plusMillis(1), now));
        assertFalse(PENDING_APPROVAL.canApprove(now, now));
        assertTrue(PENDING_APPROVAL.canExpire(now, now));
        assertFalse(PENDING_APPROVAL.canExpire(now.plusMillis(1), now));
        for (var state : values()) {
            if (state != PENDING_APPROVAL) {
                assertFalse(state.canApprove(now.plusMillis(1), now));
                assertFalse(state.canExpire(now, now));
            }
        }
    }

    @Test void onlySubmittedOrMatchingReplayAcceptsChannelOutcome() {
        for (var state : values()) {
            assertEquals(state == SUBMITTED || state == SUCCEEDED, state.accepts(SUCCEEDED));
            assertEquals(state == SUBMITTED || state == FAILED, state.accepts(FAILED));
            assertFalse(state.accepts(READY));
            assertEquals(state == READY || state == SUBMITTED, state.needsApprovalEvidence());
        }
        assertEquals("QUERY", from("SUBMITTED").action());
        assertEquals("CREATE", from("READY").action());
        assertThrows(TradeException.class, () -> from("UNKNOWN"));
    }

    @Test void lookupUsesFrozenAmountsAndKeepsCanonicalOrder() {
        var items = IntStream.rangeClosed(1, 100)
            .mapToObj(i -> new OrderRefundPort.Item(String.valueOf(i), 1, i)).toList();
        var order = new OrderRefundPort.Snapshot("1", "O", "2", 5050, "CNY", 0, 0, items);
        var input = items.reversed().stream()
            .map(i -> new RefundSelection("GOODS", i.itemId(), 1, i.payableAmount())).toList();
        var selected = RefundComponents.normalize(input);
        var components = RefundComponents.components(order, selected);
        assertEquals(selected, components.stream().map(RefundComponents.Component::selection).toList());
        for (var part : components) assertEquals(part.selection().amount(), part.limit());
        assertThrows(TradeException.class, () -> RefundComponents.normalize(List.of(input.getFirst(), input.getFirst())));
        assertThrows(TradeException.class, () -> RefundComponents.components(order,
            List.of(new RefundSelection("GOODS", "101", 1, 1))));
        assertThrows(TradeException.class, () -> RefundComponents.components(order,
            List.of(new RefundSelection("GOODS", "1", 1, 2))));
    }
}
