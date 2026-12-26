package com.lrj.trade.core;

import java.util.List;
import java.util.UUID;
import com.lrj.trade.core.mapper.OutboxMapper;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

/** 持久化事务事件；完整V1与历史内部引用共存，待发送不代表已投递。 */
@Component
public class Outbox {
    private final OutboxMapper mapper;
    private final JobSchedulerPort jobs;
    private final OutboxFlow flow;

    /** 注入共享事务数据源，保证消息与业务事实同生共死。 */
    @org.springframework.beans.factory.annotation.Autowired
    public Outbox(OutboxMapper mapper, JobSchedulerPort jobs, OutboxFlow flow) {
        this.mapper = mapper;
        this.jobs = jobs;
        this.flow = flow;
    }

    /** 兼容独立装配，统计仅在本对象内生效。 */
    public Outbox(OutboxMapper mapper, JobSchedulerPort jobs) { this(mapper, jobs, new OutboxFlow()); }
    /** 完整注册载荷必须与会员创建共事务；序列化失败同样回滚，不在发布时重建。 */
    @Transactional(propagation = Propagation.MANDATORY)
    public void memberRegistered(MemberRegisteredEvent event) {
        insertV1(event, MemberEventCodec.encode(event));
    }
    /** 库存确认与实物履约资格同事务，不依赖是否有渠道收款。 */
    @Transactional(propagation = Propagation.MANDATORY)
    public void fulfillmentReady(FulfillmentReadyEvent event) {
        insertV1(event, FulfillmentReadyEventCodec.encode(event));
    }
    /** 首次正常收款事务内追加；索引与完整载荷来自同一已验证事件。 */
    @Transactional(propagation = Propagation.MANDATORY)
    public void orderPaid(OrderPaidEvent event) {
        insertV1(event, OrderPaidEventCodec.encode(event));
    }
    /** 与订单状态及库存/履约事实共事务，失败不得留下部分完成结果。 */
    @Transactional(propagation = Propagation.MANDATORY)
    public void orderCompleted(OrderCompletedEvent event) {
        insertV1(event, OrderCompletedEventCodec.encode(event));
    }
    /** 与订单状态及库存/履约事实共事务，失败不得留下部分完成结果。 */
    @Transactional(propagation = Propagation.MANDATORY)
    public void orderCancelled(OrderCancelledEvent event) {
        insertV1(event, OrderCancelledEventCodec.encode(event));
    }
    /** 正常退款金额/订单版本与事件共事务；两种通知共享同一已冻结快照。 */
    @Transactional(propagation = Propagation.MANDATORY)
    public void refundEvidence(RefundEvidenceEvent event) {
        insertV1(event, RefundEvidenceEventCodec.encode(event));
    }
    /** 库存快照与确定性流水同事务，失败不能只保留余额变动。 */
    @Transactional(propagation = Propagation.MANDATORY)
    public void inventoryChanged(InventoryChangedEvent event) {
        insertV1(event, InventoryChangedEventCodec.encode(event));
    }

    /** 同一订单的预占或结转事件在原事务成对追加，按完整事件号批量入队。 */
    @Transactional(propagation = Propagation.MANDATORY)
    public void inventoryReservations(long tenant, List<InventoryChangedEvent> events) {
        if (events.isEmpty() || events.size() > 50)
            throw new TradeException("INVALID_ARGUMENT", "预占事件批次数量无效");
        var pairs = events.stream().map(event -> {
            if (!Long.toString(tenant).equals(event.tenantId()))
                throw new TradeException("OUTBOX_STATE_CONFLICT", "预占事件租户不一致");
            return new OutboxMapper.InventoryPair(UUID.randomUUID().toString(), event.data().operationNo(),
                event.eventId(), event.eventType(), event.aggregateId(), InventoryChangedEventCodec.encode(event));
        }).toList();
        if (mapper.insertInventoryPairs(tenant, pairs) != 2 * pairs.size())
            throw new TradeException("OUTBOX_STATE_CONFLICT", "预占事件写入不完整");
        jobs.enqueueNewPublications(tenant, pairs.stream().map(OutboxMapper.InventoryPair::eventId).toList());
        flow.recordCreated(pairs.size());
    }

    // 入队失败必须回滚领域事实和事件，关闭发布器只停止领取，不停止持久入队。
    private void insertV1(V1EventEnvelope event, String payload) {
        long tenant = Long.parseLong(event.tenantId());
        requireInserted(mapper.insertV1Event(tenant, event.eventId(), event.eventType(), event.aggregateId(), payload));
        jobs.enqueue(tenant, JobType.OUTBOX_PUBLISH, event.eventId());
        flow.recordCreated(1);
    }
    /** 最小内部事件只携带引用，后续完整V1合同启用前不得投递给外部消费者。 */
    @Transactional(propagation = Propagation.MANDATORY)
    public void append(long tenant, String type, String aggregate) {
        requireInserted(mapper.insertEvent(tenant, UUID.randomUUID().toString(), type, aggregate, aggregate));
    }

    private void requireInserted(int rows) {
        if (rows != 1) throw new IllegalStateException("事务事件未完整写入");
    }
}
