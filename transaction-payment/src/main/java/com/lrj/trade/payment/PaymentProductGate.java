package com.lrj.trade.payment;

import com.lrj.trade.payment.model.ChannelProfile;
import java.util.List;
import org.springframework.stereotype.Component;

/** 受控扫码产品在创建尝试和最终提交时分别复核；历史查证不经过新单准入。 */
@Component
public final class PaymentProductGate {
    public static final String ALIPAY_QR="ALIPAY_QR";
    public static final String WECHAT_NATIVE="WECHAT_NATIVE";
    public static final String SXF_QR="SXF_QR";
    private final List<Registration> products;

    /** 未配置受控产品时默认拒绝，不改变其他历史渠道合同。 */
    public PaymentProductGate(List<Registration> products) { this.products=List.copyOf(products); }

    /** 固定一个明确的支付归属，禁止无配置时先把尝试标成已提交。 */
    public boolean allows(String code,String currency,long amount,List<ChannelProfile> profiles) {
        // 聚合产品未签收。只有测试进程注册的精确绑定可用，不能套用旧渠道默认许可。
        if(SXF_QR.equals(code)) {
            if(profiles.size()!=1 || !SXF_QR.equals(profiles.getFirst().productCode())
                || !"TEST".equals(profiles.getFirst().environment()) || amount<=0) return false;
        } else {
            if(profiles.stream().anyMatch(p->SXF_QR.equals(p.productCode()))) return false;
            if(!ALIPAY_QR.equals(code) && !WECHAT_NATIVE.equals(code)) return true;
        }
        // 微信 Native 总额为正整数分，超出协议范围必须在提交许可之前拒绝。
        if(WECHAT_NATIVE.equals(code) && (amount<1 || amount>Integer.MAX_VALUE)) return false;
        return "CNY".equals(currency) && profiles.size()==1 && code.equals(profiles.getFirst().channelCode())
            && products.stream().filter(p->p.accepts(profiles.getFirst())).count()==1;
    }

    /** 仅从本地已审核的绑定快照判断，不在事务内访问凭据服务。 */
    public interface Registration {
        /** 此版本当前是否允许创建新交易。 */
        boolean accepts(ChannelProfile profile);
    }
}
