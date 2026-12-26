package com.lrj.trade.refund;

import com.lrj.trade.core.TradeException;
import java.time.Instant;

/** 退款持久状态和允许的渠道动作。重复成功仍由资金端核实回执一致性。 */
enum RefundState {
    PENDING_APPROVAL("PENDING_APPROVAL", "WAIT_APPROVAL"),
    READY("READY", "CREATE"),
    SUBMITTED("SUBMITTED", "QUERY"),
    SUCCEEDED("SUCCEEDED", "DONE"),
    REJECTED("REJECTED", "DONE"),
    FAILED("FAILED", "DONE"),
    EXPIRED("EXPIRED", "DONE");

    private final String code;
    private final String action;

    RefundState(String code, String action) {
        this.code = code;
        this.action = action;
    }

    static RefundState from(String code) {
        for (var state : values()) if (state.code.equals(code)) return state;
        throw new TradeException("STATE_CONFLICT", "退款状态无效");
    }

    String action() { return action; }

    boolean needsApprovalEvidence() { return this == READY || this == SUBMITTED; }

    boolean accepts(RefundState result) {
        return (result == SUCCEEDED || result == FAILED) && (this == SUBMITTED || this == result);
    }

    boolean canApprove(Instant deadline, Instant now) {
        return this == PENDING_APPROVAL && deadline != null && now.isBefore(deadline);
    }

    boolean canExpire(Instant deadline, Instant now) {
        return this == PENDING_APPROVAL && deadline != null && !now.isBefore(deadline);
    }
}
