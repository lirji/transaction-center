package com.lrj.trade.order.mapper;

import com.lrj.trade.order.model.FulfillmentRecord;
import com.lrj.trade.order.model.ShipmentFact;
import java.time.Instant;
import java.util.List;
import org.apache.ibatis.annotations.*;

/** 履约持久化只操作订单域表；所有转换在已锁订单的本地事务内。 */
@Mapper
public interface FulfillmentMapper {
    /** 订单锁后当前读全部未交齐的行，旧整单入口也必须检查。 */
    List<Long> incomplete(@Param("tenant") long tenant,@Param("order") long order);
    /** 锁定资格并验证本批次属于原订单。 */
    List<Long> line(@Param("tenant") long tenant,@Param("order") long order,@Param("item") long item);
    /** 先占批次阶段唯一键，重复时保留原始内容。 */
    int insertFact(@Param("tenant") long tenant,@Param("batch") String batch,@Param("stage") String stage,
                   @Param("fact") ShipmentFact fact);
    /** 重放校验和交付前置检查均读取最新已提交事实。 */
    List<ShipmentFact> lockFact(@Param("tenant") long tenant,@Param("batch") String batch,@Param("stage") String stage);
    /** 同一订单按行条件推进，不对实物库存再次扣减。 */
    int ship(@Param("tenant") long tenant,@Param("fact") ShipmentFact fact);
    /** 交付不得超过本行实际出库数量。 */
    int deliver(@Param("tenant") long tenant,@Param("fact") ShipmentFact fact);

    /** 唯一订单/来源事件先占位再当前读，不对不存在事件加范围锁。 */
    /** 每个订单只能提交一次整单交付和来源证明。 */
    int insertDelivery(@Param("tenant") long tenant,@Param("order") long order,@Param("number") String number,@Param("actor") String actor,@Param("event") String event,@Param("evidence") String evidence,@Param("at") Instant at,@Param("hash") String hash,@Param("now") Instant now);
    /** 订单锁后读取永久整单履约，不依据短期命令记录判断已交付。 */
    List<FulfillmentRecord> lockByOrder(@Param("tenant") long tenant,@Param("order") long order);
    /** 首次实际交付只推进履约状态，不修改财务和支付时间。 */
    int markDelivered(@Param("tenant") long tenant,@Param("order") long order,@Param("version") long version,@Param("now") Instant now);
    /** 商业完成与来源事件唯一键同事务，不能覆盖已有完成证据。 */
    int complete(@Param("tenant") long tenant,@Param("order") long order,@Param("version") long version,@Param("actor") String actor,@Param("event") String event,@Param("evidence") String evidence,@Param("at") Instant at,@Param("hash") String hash);
    /** 独立商业完成才写订单completedAt，财务状态保持原值。 */
    int markCompleted(@Param("tenant") long tenant,@Param("order") long order,@Param("version") long version,@Param("at") Instant at,@Param("now") Instant now);
}
