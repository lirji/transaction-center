package com.lrj.trade.server.mapper;

import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;

/** 运营复核持久层，先锁目标再读申请，复核与渠道变更共享事务。 */
@Mapper
public interface OperationsReviewMapper {
    /** 当前资源版本与状态。 */
    record Guard(long version,String status) {}
    /** 申请快照，身份摘要只用于服务内比较。 */
    record Review(String reviewNo,String action,String ticket,String requester,String status) {}
    /** 单订单全量实收，按最小货币单位传输。 */
    record Funds(String currency,String normal,String abnormal,String refunded,String reserved,String available) {}
    /** 与新支付共享锁互斥。 */
    Guard channel(@Param("tenant") long tenant,@Param("id") long id);
    /** 查单会推进版本，旧意见不得沿用。 */
    Guard incident(@Param("tenant") long tenant,@Param("target") String target);
    /** 只读取当前版本最新一笔，写路径使用当前读。 */
    Review latest(@Param("tenant") long tenant,@Param("kind") String kind,@Param("target") String target,
                  @Param("version") long version);
    /** 保存申请原文中允许公开的字段。 */
    int submit(@Param("tenant") long tenant,@Param("kind") String kind,@Param("target") String target,
               @Param("version") long version,@Param("row") Review row);
    /** 禁止覆盖终态及自审。 */
    int decide(@Param("tenant") long tenant,@Param("number") String number,@Param("actor") String actor,@Param("status") String status);
    /** 仅允许切换已验证的渠道状态。 */
    int change(@Param("tenant") long tenant,@Param("id") long id,@Param("version") long version,@Param("before") String before,@Param("after") String after);
    /** 同一语句读取订单与对应收款，不依赖前端分页。 */
    Funds funds(@Param("tenant") long tenant,@Param("orderNo") String orderNo);
}
