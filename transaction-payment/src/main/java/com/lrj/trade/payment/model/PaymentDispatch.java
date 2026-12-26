package com.lrj.trade.payment.model;

/** 内部调用计划；CREATE仅首次许可，后续QUERY或CLOSE都使用原请求号。不是任务租约。 */
public record PaymentDispatch(String action,String requestNo,String channelCode,String channelMerchantNo,
    String credentialRef,long amount,String currency,String returnUrl,long attemptVersion,PaymentRoute route,long epoch) {
    /** 从原计划复制并绑定本次数据库操作代次。 */
    public PaymentDispatch withFence(String operation,long fence) {
        return new PaymentDispatch(operation,requestNo,channelCode,channelMerchantNo,credentialRef,
            amount,currency,returnUrl,attemptVersion,route,fence);
    }
    /** 历史查单映射和旧适配器仍使用原有构造。 */
    public PaymentDispatch(String action,String requestNo,String channelCode,String channelMerchantNo,
            String credentialRef,long amount,String currency,String returnUrl,long attemptVersion) {
        this(action,requestNo,channelCode,channelMerchantNo,credentialRef,amount,currency,returnUrl,attemptVersion,null,0);
    }
    /** 只覆盖为原请求固定的凭据版本。 */
    public PaymentDispatch withRoute(PaymentRoute original) {
        return original==null?this:new PaymentDispatch(action,requestNo,channelCode,channelMerchantNo,
            original.credentialVersionRef(),amount,currency,returnUrl,attemptVersion,original,epoch);
    }
    /** 凭据托管引用和渠道参数不能被默认日志输出。 */
    @Override public String toString() { return "PaymentDispatch[REDACTED]"; }
}
