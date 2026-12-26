package com.lrj.trade.payment;

import com.lrj.trade.payment.mapper.PaymentMapper;
import com.lrj.trade.payment.model.VerifiedPaymentCallback;
import java.util.List;
import java.util.Map;
import org.springframework.stereotype.Service;

/** 外部通知只负责验签与耐久接收，不直接推进支付状态。 */
@Service
public class PaymentNotificationService {
    private final List<PaymentNotificationVerifier> verifiers;
    private final PaymentMapper payments;
    private final PaymentCallbackService inbox;

    /** 同一绑定只允许一个明确的验签器。 */
    public PaymentNotificationService(List<PaymentNotificationVerifier> verifiers,PaymentMapper payments,PaymentCallbackService inbox) {
        this.verifiers=List.copyOf(verifiers); this.payments=payments; this.inbox=inbox;
    }

    /** 冻结或轮换不取消历史通知资格，失败或多义绑定不应答成功。 */
    public boolean accept(String provider,String binding,Map<String,List<String>> headers,byte[] raw) {
        PaymentNotificationVerifier selected=null;
        long tenant=0;
        for(var verifier:verifiers) {
            var owner=verifier.tenant(provider,binding);
            if(owner.isEmpty()) continue;
            if(selected!=null) return false;
            selected=verifier; tenant=owner.get();
        }
        if(selected==null || tenant<=0 || raw.length==0 || raw.length>65536) return false;
        var profile=payments.notificationProfile(tenant,provider,binding).stream().findFirst().orElse(null);
        if(profile==null) return false;
        var fact=selected.verify(profile,headers,raw.clone()).orElse(null);
        if(fact==null || !profile.channelMerchantNo().equals(fact.merchant())) return false;
        var request=payments.originalRequest(tenant,profile,fact.externalNo()).stream().findFirst().orElse(null);
        if(request==null) return false;
        inbox.accept(tenant,new VerifiedPaymentCallback(provider,fact.merchant(),fact.eventId(),request,fact.kind(),
            fact.transactionNo(),fact.amount(),fact.currency(),fact.paidAt(),fact.signatureVersion(),raw));
        return true;
    }
}
