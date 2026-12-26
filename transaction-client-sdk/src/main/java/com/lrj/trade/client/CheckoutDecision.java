package com.lrj.trade.client;

import java.time.Instant;

/** 收银展示建议，不保存码值或推断支付结果。 */
public record CheckoutDecision(Action action,int pollSeconds) {
    /** 停止或等待时必须清除旧码，轮询只能读取原支付。 */
    public enum Action { DISPLAY_QR, WAIT, STOP }

    /** 未识别的状态、冲突响应或过期展示均停止，禁止据此换号重付。 */
    public static CheckoutDecision from(int httpStatus,String displayStatus,String nextAction,int seconds,
            String retryAfter,Instant expiresAt,Instant now) {
        var stop=new CheckoutDecision(Action.STOP,0);
        if(seconds<1 || seconds>300) return stop;
        if(httpStatus==200 && "WAITING_PAYMENT".equals(displayStatus) && "DISPLAY_QR".equals(nextAction)
            && now!=null && expiresAt!=null && now.isBefore(expiresAt))
            return new CheckoutDecision(Action.DISPLAY_QR,seconds);
        if(httpStatus!=202 || !"WAIT".equals(nextAction)
            || !("PROCESSING".equals(displayStatus) || "RISK_CHECKING".equals(displayStatus))
            || retryAfter==null || !retryAfter.matches("[0-9]{1,3}")) return stop;
        int delay=Math.max(seconds,Integer.parseInt(retryAfter));
        return delay>300?stop:new CheckoutDecision(Action.WAIT,delay);
    }
}
