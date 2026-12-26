package com.lrj.trade.server.sxf;

import com.lrj.trade.payment.PaymentProductGate;
import com.lrj.trade.payment.model.ChannelProfile;
import java.util.List;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;

class SxfAdmissionTest {
    @Test void aRegistrationAloneCannotEnableLiveOrMismatchedProducts() {
        PaymentProductGate.Registration any=p->true;
        var gate=new PaymentProductGate(List.of(any));
        for(String environment:List.of("PROD","SANDBOX","TEST")) {
            var p=new ChannelProfile(1,2,1,"test-binding-123",environment,"org","vault:test/v1","SXF_QR","SXF_QR","merchant");
            assertEquals("TEST".equals(environment),gate.allows("SXF_QR","CNY",100,List.of(p)));
            assertFalse(gate.allows("SXF_QR","USD",100,List.of(p)));
            assertFalse(new PaymentProductGate(List.of(any,any)).allows("SXF_QR","CNY",100,List.of(p)));
        }
        var wrong=new ChannelProfile(1,2,1,"test-binding-123","TEST","org","vault:test/v1","ALIPAY_QR","SXF_QR","merchant");
        assertFalse(gate.allows("SXF_QR","CNY",100,List.of(wrong)));
    }

    @Test void unapprovedAggregateCannotUseLegacyChannelFallback() {
        var gate=new PaymentProductGate(List.of());
        assertTrue(gate.allows("TEST_A","CNY",100,List.of()));
        assertFalse(gate.allows("SXF_QR","CNY",100,List.of()));
        var profile=new ChannelProfile(1,2,1,"test-binding-123","TEST","org","vault:test/v1","SXF_QR","SXF_QR","merchant");
        assertFalse(gate.allows("SXF_QR","CNY",100,List.of(profile)));
        assertFalse(gate.allows("TEST_A","CNY",100,List.of(profile)));
    }
}
