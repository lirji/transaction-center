package com.lrj.trade.client;

import java.time.Instant;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;
import static com.lrj.trade.client.CheckoutDecision.Action.*;

class CheckoutDecisionTest {
    @Test void displayOnlyWithinWindowAndRespectOriginalRetry() {
        Instant end=Instant.EPOCH.plusSeconds(30);
        assertEquals(DISPLAY_QR,CheckoutDecision.from(200,"WAITING_PAYMENT","DISPLAY_QR",3,null,end,Instant.EPOCH).action());
        assertEquals(STOP,CheckoutDecision.from(200,"WAITING_PAYMENT","DISPLAY_QR",3,null,end,end).action());
        assertEquals(new CheckoutDecision(WAIT,6),CheckoutDecision.from(202,"PROCESSING","WAIT",3,"6",null,end));
        assertEquals(STOP,CheckoutDecision.from(202,"UNKNOWN","WAIT",3,"3",null,end).action());
        assertEquals(STOP,CheckoutDecision.from(409,"SUCCEEDED","STOP",0,null,null,end).action());
    }
}
