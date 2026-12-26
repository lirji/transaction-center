package com.lrj.trade.server.mapper;

import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;

/** 仅读取已落库交易事实，消费凭据使用独立追加表。 */
@Mapper
public interface SettlementMapper {
    /** 本地事件索引与原始载荷须交叉核对。 */
    record Source(String eventType,String aggregateId,String payload) {}
    /** 已确认动作和永久凭据，重放不能覆盖。 */
    record Receipt(String basisHash,String effect,String voucherNo) {}
    /** 本消费方最后确认的成功金额水位。 */
    record Progress(long version,long cumulative) {}
    /** 资金业务键不含传输事件号。 */
    record Basis(String stream,long orderId,long version,String reference,long amount,long cumulative,
                 String currency,Long subsidyMinor,String basisHash) {}

    /** 原事件必须属于当前租户。 */
    Source source(@Param("tenant") long tenant,@Param("event") String event);
    /** 仅写入时锁原订单，串行化同单不同事件的检查和追加。 */
    Long lockOrder(@Param("tenant") long tenant,@Param("order") long order);
    /** 营销核销限定原签价调用者和已经确认的分摊协议。 */
    Long subsidy(@Param("tenant") long tenant,@Param("order") long order,@Param("caller") String caller);
    /** 双通知按本地成功业务号收敛。 */
    Receipt receipt(@Param("tenant") long tenant,@Param("stream") String stream,@Param("reference") String reference);
    /** 按消费方隔离进度，不使用自增流水顺序推测业务时间。 */
    Progress progress(@Param("tenant") long tenant,@Param("stream") String stream,@Param("order") long order);
    /** 写入独立凭据，唯一约束阻止跨单复用凭据行号。 */
    int append(@Param("tenant") long tenant,@Param("basis") Basis basis,@Param("event") String event,
               @Param("receipt") Receipt receipt,@Param("actor") String actor);
}
