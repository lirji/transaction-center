package com.lrj.trade.payment.mapper;

import com.lrj.trade.payment.model.DispatchGuard;
import com.lrj.trade.payment.model.PaymentDispatch;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;

/** 订单、意图、尝试锁之后分配操作代次，按数据库时间失效。 */
@Mapper
public interface DispatchGuardMapper {
    /** 锁定当前尝试读取跨任务许可。 */
    DispatchGuard lock(@Param("tenant") long tenant,@Param("request") String request);
    /** 与支付许可和任务令牌同一事务占用。 */
    int reserve(@Param("tenant") long tenant,@Param("plan") PaymentDispatch plan);
    /** 原子领取当前代次的唯一网络执行权。 */
    int start(@Param("tenant") long tenant,@Param("plan") PaymentDispatch plan);
    /** 持久化展示材料前复核。 */
    boolean valid(@Param("tenant") long tenant,@Param("plan") PaymentDispatch plan);
    /** 旧响应不得释放已接管的代次。 */
    int finish(@Param("tenant") long tenant,@Param("plan") PaymentDispatch plan,@Param("safeClose") boolean safeClose);
}
