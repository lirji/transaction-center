package com.lrj.trade.payment;

import com.lrj.trade.payment.model.ChannelProfile;
import java.util.List;
import org.springframework.stereotype.Component;

/** 受控扫码产品在创建尝试和最终提交时分别复核；历史查证不经过新单准入。 */
@Component
public final class PaymentProductGate {
    public static final String ALIPAY_QR="ALIPAY_QR";
    private final List<Registration> products;

    /** 未配置受控产品时默认拒绝，不改变其他历史渠道合同。 */
    public PaymentProductGate(List<Registration> products) { this.products=List.copyOf(products); }

    /** 固定一个明确的支付归属，禁止无配置时先把尝试标成已提交。 */
    public boolean allows(String code,String currency,List<ChannelProfile> profiles) {
        if(!ALIPAY_QR.equals(code)) return true;
        return "CNY".equals(currency) && profiles.size()==1 && code.equals(profiles.getFirst().channelCode())
            && products.stream().filter(p->p.accepts(profiles.getFirst())).count()==1;
    }

    /** 仅从本地已审核的绑定快照判断，不在事务内访问凭据服务。 */
    public interface Registration {
        /** 此版本当前是否允许创建新交易。 */
        boolean accepts(ChannelProfile profile);
    }
}
