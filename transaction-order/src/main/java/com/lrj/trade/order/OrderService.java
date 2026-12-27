package com.lrj.trade.order;

import com.lrj.trade.core.*;
import com.lrj.trade.catalog.QuotePort;
import com.lrj.trade.catalog.model.CheckoutPrice;
import com.lrj.trade.catalog.model.Quote;
import com.lrj.trade.member.MemberTradingPort;
import com.lrj.trade.member.MemberTradeFactPort;
import com.lrj.trade.inventory.InventoryTradingPort;
import com.lrj.trade.order.mapper.OrderMapper;
import com.lrj.trade.order.model.*;
import java.time.Clock;
import java.time.temporal.ChronoUnit;
import java.util.*;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;
import tools.jackson.core.type.TypeReference;
import tools.jackson.databind.json.JsonMapper;

/** 订单、明细、地址密文、库存及事件共用本地事务，不能留下部分成功订单。 */
@Service
public class OrderService implements OrderPaymentPort {
    public static final String CHECKOUT_FUNDING_PENDING = "CHECKOUT_PILOT_FUNDING_PENDING";
    private static final int ORDER_NUMBER_ATTEMPTS = 4;
    private static final JsonMapper JSON=JsonMapper.builder().build();
    // 仅按已联调租户切换触发源。API 与处理支付证据的 Worker 使用相同配置。
    @Value("${trade.fulfillment.batch-tenant:0}")
    private long batchTenant;
    private final OrderMapper mapper;
    private final com.lrj.trade.order.mapper.OrderAttributionMapper attributions;
    private final org.springframework.beans.factory.ObjectProvider<OrderAttributionVerifierPort> attributionVerifier;
    private final OrderAttributionReplayReader attributionReader;
    private final Commands commands;
    private final AdmissionService admission;
    private final QuotePort quotes;
    private final MemberTradingPort members;
    private final MemberTradeFactPort tradeFacts;
    private final JobSchedulerPort jobs;
    private final InventoryTradingPort inventory;
    private final MerchantService merchants;
    private final AddressProtector addresses;
    private final AuditWriter audit;
    private final Outbox outbox;
    private final Clock clock;
    private final TransactionTemplate orderRead;
    private final long ttl;
    /** 注入领域端口而不是他域Mapper，所有外部渠道网络调用留在后续支付模块。 */
    public OrderService(OrderMapper mapper,Commands commands,QuotePort quotes,MemberTradingPort members,
        com.lrj.trade.order.mapper.OrderAttributionMapper attributions,OrderAttributionReplayReader attributionReader,
        org.springframework.beans.factory.ObjectProvider<OrderAttributionVerifierPort> attributionVerifier,
        InventoryTradingPort inventory,MerchantService merchants,AddressProtector addresses,AuditWriter audit,
        Outbox outbox,Clock clock,AdmissionService admission,MemberTradeFactPort tradeFacts,JobSchedulerPort jobs,
        PlatformTransactionManager transactions,@Value("${trade.order.ttl-seconds:900}") long ttl) {
        if(ttl<1 || ttl>1800) throw new IllegalArgumentException("订单有效期配置无效");
        this.mapper=mapper; this.attributions=attributions; this.attributionReader=attributionReader; this.attributionVerifier=attributionVerifier; this.commands=commands; this.quotes=quotes; this.members=members; this.inventory=inventory;
        this.merchants=merchants; this.addresses=addresses; this.audit=audit; this.outbox=outbox; this.clock=clock; this.ttl=ttl;
        this.orderRead = new TransactionTemplate(transactions);
        // 独立回读只利用 Spring 同步作用域复用连接，保留原自动提交语义，避免额外的事务控制往返。
        this.orderRead.setPropagationBehavior(TransactionDefinition.PROPAGATION_SUPPORTS);
        this.tradeFacts=tradeFacts;
        this.jobs=jobs; this.admission=admission;
    }
    /** 仅接受报价引用；请求摘要显式使用地址字段，不能使用已脱敏的toString产生碰撞。 */
    public OrderView create(Actor actor,String key,long quoteId,Long warehouse,ShippingAddress address) {
        return create(actor,key,quoteId,warehouse,address,null);
    }
    /** 有令牌的新请求先在事务外验签；原成功在密钥退休或令牌过期后仍按完整请求回放。 */
    public OrderView create(Actor actor,String key,long quoteId,Long warehouse,ShippingAddress address,String referralToken) {
        Checks.text(key,128);
        Checks.positive(quoteId);
        if(warehouse!=null) Checks.positive(warehouse);
        String legacyHash=Checks.hash(quoteId,warehouse,address==null?null:address.recipient(),
            address==null?null:address.phone(),address==null?null:address.address());
        if(referralToken!=null && (referralToken.isBlank() || referralToken.length()>16384))
            throw new TradeException("ORDER_ATTRIBUTION_UNTRUSTED","订单归因令牌无效");
        String hash=referralToken==null?legacyHash:Checks.hash(legacyHash,Checks.hash(referralToken));
        // 先按命令作用域查永久记录，包括去掉token的变更请求，防Commands淘汰后重新解释原键。
        String previous=attributionReplay(attributions.replay(actor.tenantId(),actor.key(),"order.create",key),hash);
        if(previous!=null) return read(actor,previous);
        if(referralToken!=null) {
            previous=commands.completed(actor,"order.create",key,hash);
            if(previous!=null) return read(actor,previous);
            if(TransactionSynchronizationManager.isActualTransactionActive())
                throw new TradeException("ORDER_ATTRIBUTION_TRANSACTION","归因验签不能在业务事务内执行");
        }
        boolean outerTransaction=TransactionSynchronizationManager.isActualTransactionActive();
        VerifiedOrderAttribution attribution=null;
        if(referralToken!=null) {
            var verifier=attributionVerifier.getIfAvailable();
            if(verifier==null) throw new TradeException("ORDER_ATTRIBUTION_DISABLED","订单归因尚未接通");
            attribution=verifier.verify(actor,members.memberId(actor),quoteId,referralToken);
        }
        final VerifiedOrderAttribution verified=attribution;
        String number=commands.run(actor,"order.create",key,hash,()->{
            // 命令锁后再读永久结果；外层旧RR快照用独立短读，新事务首次一致性读不会锁空范围。
            String replay=attributionReplay(outerTransaction
                ?attributionReader.latest(actor.tenantId(),actor.key(),"order.create",key)
                :attributions.replay(actor.tenantId(),actor.key(),"order.create",key),hash);
            if(replay!=null) return replay;
            admission.acquire(actor.tenantId()).requireOrder();
            return place(actor, key, quotes.requireUsable(actor,quoteId), warehouse, address, verified, hash, null);
        });
        return read(actor,number);
    }

    /** 调用方持有试点引用锁，创建原生报价、订单与库存预占后同时提交关系。 */
    @Transactional(propagation = Propagation.MANDATORY)
    public OrderView createCheckout(Actor actor, CheckoutPrice price, Long warehouse, ShippingAddress address, String merchantNo) {
        admission.acquire(actor.tenantId()).requireOrder();
        var quote = quotes.createCheckout(actor, price);
        return read(actor, place(actor, null, quote, warehouse, address, null, null, merchantNo));
    }

    private String place(Actor actor, String key, Quote quote, Long warehouse, ShippingAddress address,
            VerifiedOrderAttribution verified, String hash, String checkoutMerchant) {
        long quoteId=Long.parseLong(quote.quoteId());
        long member=members.memberId(actor);
        var merchant=merchants.requireActive(actor.tenantId());
        if (checkoutMerchant != null && !checkoutMerchant.equals(merchant.merchantNo()))
            throw new TradeException("CHECKOUT_PILOT_SOURCE_CONFLICT", "收款商户与试点配对不符");
        boolean physical=quote.items().stream().anyMatch(item->item.stockType().equals("PHYSICAL"));
        if(physical && (warehouse==null || address==null)) throw new TradeException("INVALID_ARGUMENT","实物订单必须指定仓库和收货地址");
        if(!physical && (warehouse!=null || address!=null)) throw new TradeException("INVALID_ARGUMENT","纯服务订单不能附带仓库或收货个人信息");
        var now=clock.instant().truncatedTo(ChronoUnit.MILLIS);
        // 商户锁等待之后再验证，避免用刚刚过期的报价创建订单。
        if(!now.isBefore(quote.expiresAt())) throw new TradeException("QUOTE_EXPIRED","报价已过期");
        // 按报价顺序先取齐实物行许可，避免末行繁忙时回滚主单、明细和前序库存流水。
        for (var item : quote.items()) {
            if ("PHYSICAL".equals(item.stockType()))
                inventory.admitReservation(actor,warehouse,Long.parseLong(item.skuId()));
        }
        boolean free=quote.payableAmount()==0;
        long gross=quote.items().stream().mapToLong(item -> Math.multiplyExact(item.unitPrice(), item.quantity())).reduce(0, Math::addExact);
        String no = null;
        EncryptedAddress encrypted = null;
        for (int attempt = 0; attempt < ORDER_NUMBER_ATTEMPTS; attempt++) {
            String candidate = BusinessNumber.next(BusinessNumber.Type.ORDER, now);
            EncryptedAddress candidateAddress = physical ? addresses.encrypt(actor.tenantId(), candidate, address) : null;
            var checkedAt = clock.instant().truncatedTo(ChronoUnit.MILLIS);
            // 加密可能跨越报价或归因有效期，必须在本次插入和任何关联写入前统一再校验。
            if (!checkedAt.isBefore(quote.expiresAt())) throw new TradeException("QUOTE_EXPIRED","报价已过期");
            if (verified != null) verified.requireUsable(actor, member, quoteId, checkedAt);
            try {
                mapper.insertOrder(actor.tenantId(),candidate,member,quoteId,Long.parseLong(merchant.merchantId()),merchant.merchantNo(),
                    warehouse,free?"PAID":"PENDING_PAYMENT",free?"NO_PAYMENT_REQUIRED":"UNPAID",
                    gross,gross-quote.payableAmount(),quote.payableAmount(),quote.currency(),now,now.plusSeconds(ttl));
                no = candidate;
                encrypted = candidateAddress;
                break;
            } catch (DuplicateKeyException duplicate) {
                // 仅重试已被占用的编号，同报价重复下单等业务冲突仍由原约束裁决。
                if (attempt == ORDER_NUMBER_ATTEMPTS - 1 || !BusinessNumber.isNumberCollision(duplicate,"uk_order_business_no","uk_order_no")) {
                    throw duplicate;
                }
            }
        }
        long order=Long.parseLong(own(actor,member,no,false).orderId());
        if(verified!=null) {
            try { attributions.insert(actor.tenantId(),order,no,actor.key(),"order.create",key,hash,verified,now); }
            catch(org.springframework.dao.DuplicateKeyException conflict) {
                throw new TradeException("ORDER_ATTRIBUTION_CONSUMED","订单归因令牌已消费");
            }
        }
        // 一次写入冻结明细，再沿用报价顺序预占。任一行失败，主单、明细和库存一并回滚。
        var lines = new ArrayList<OrderMapper.NewItem>(quote.items().size());
        for (var item : quote.items()) {
            String reservation = item.stockType().equals("PHYSICAL") ? no + ":" + item.skuId() : null;
            long lineGross = Math.multiplyExact(item.unitPrice(), item.quantity());
            lines.add(new OrderMapper.NewItem(Long.parseLong(item.skuId()), item.skuRevision(), item.title(),
                JSON.writeValueAsString(item.specification()), item.stockType(), item.quantity(), item.unitPrice(),
                lineGross, lineGross - item.payableAmount(), item.payableAmount(), reservation));
        }
        if (mapper.insertItems(actor.tenantId(), order, lines, now) != lines.size())
            throw new TradeException("STATE_CONFLICT", "订单明细写入不完整");
        var allocations = lines.stream().filter(line -> line.reservation() != null)
            .map(line -> new InventoryTradingPort.Allocation(line.reservation(), line.sku(), line.quantity())).toList();
        if (allocations.size() > 1 && !free) {
            inventory.reserveForOrder(actor, warehouse, allocations);
        } else {
            // 单行不增加批处理开销。零元订单继续逐行预占后立即确认，保持历史事件次序。
            for (var line : allocations) {
                inventory.reserve(actor, line.key(), warehouse, line.sku(), line.quantity());
                if (free) inventory.confirm(actor, "zero:" + line.key(), line.key());
            }
        }
        if(encrypted!=null) mapper.insertAddress(actor.tenantId(),order,encrypted.recipient(),encrypted.phone(),
            encrypted.address(),encrypted.keyVersion(),now);
        audit.append(actor,"order.create","ORDER",no,"创建报价订单",0,0);
        outbox.append(actor.tenantId(),"order.created.internal.v0",no);
        if(free) qualify(actor.tenantId(),order,0,now,true);
        if(!free) jobs.schedule(actor.tenantId(),JobType.ORDER_RESOLVE,no,now.plusSeconds(ttl));
        return no;
    }
    private String attributionReplay(OrderAttributionReplay row,String hash) {
        if(row==null) return null;
        if(!hash.equals(row.requestHash())) throw new TradeException("IDEMPOTENCY_CONFLICT","相同幂等键的请求内容不同");
        return row.orderNo();
    }
    /** 冻结会员仍可查询历史订单，地址明文不通过普通查询返回。 */
    public OrderView read(Actor actor, String number) {
        // 外层组合事务沿用原连接与异常边界。独立回读把会员、主单、明细三次查询放在同一连接上。
        var snapshot = TransactionSynchronizationManager.isActualTransactionActive()
            ? loadOrder(actor, number)
            : orderRead.execute(status -> loadOrder(actor, number));
        // 独立回读在释放连接之后再解析规格。
        return view(snapshot.header(), snapshot.items());
    }

    private OrderSnapshot loadOrder(Actor actor, String number) {
        var header = own(actor, members.memberId(actor), number, false);
        return new OrderSnapshot(header, mapper.items(actor.tenantId(), Long.parseLong(header.orderId())));
    }

    /** 先完成会员归属校验，再按同一租户和内部订单编号取明细。 */
    private record OrderSnapshot(OrderHeader header, List<OrderItemRow> items) {}

    /** 本人订单列表只查主表，避免有界列表内部产生逐订单明细查询。 */
    public List<OrderHeader> list(Actor actor,long after,int limit) {
        if(after<0 || limit<1 || limit>100) throw new TradeException("INVALID_ARGUMENT","分页参数无效");
        return mapper.listOwn(actor.tenantId(),members.memberId(actor),after,limit);
    }
    /** 无支付尝试许可才可直接释放，有未决可能时只能持久化CLOSING。 */
    public OrderView cancel(Actor actor,String key,String number,String reason) {
        Checks.text(number,64); Checks.text(reason,255);
        String result=commands.run(actor,"order.cancel",key,Checks.hash(number,reason),()->{
            var order=own(actor,members.memberId(actor),number,true);
            if(order.status().equals("CANCELLED") || order.status().equals("CLOSING")) return number;
            if(!order.status().equals("PENDING_PAYMENT")) throw new TradeException("STATE_CONFLICT","当前订单不能直接取消");
            var now=clock.instant().truncatedTo(ChronoUnit.MILLIS);
            boolean safe=order.paymentStartedAt()==null;
            String target=safe?"CANCELLED":"CLOSING";
            if(mapper.cancel(actor.tenantId(),Long.parseLong(order.orderId()),order.version(),target,reason,safe?now:null,now)!=1)
                throw new TradeException("VERSION_CONFLICT","订单状态已改变");
            if (safe) settleInventory(actor, order, InventoryTradingPort.Settlement.CANCELLED);
            audit.append(actor,"order."+target,"ORDER",number,reason,order.version(),order.version()+1);
            outbox.append(actor.tenantId(),"order."+target.toLowerCase(Locale.ROOT)+".internal.v0",number);
            if(safe) outbox.orderCancelled(OrderCancelledEvent.create(actor.tenantId(),new OrderCancelledEvent.Data(
                order.orderId(),order.memberId(),now,order.version()+1,"CANCEL_REQUEST")));
            jobs.wake(actor.tenantId(),JobType.ORDER_RESOLVE,number);
            return number;
        });
        return read(actor,result);
    }
    /** 订单行锁裁决许可与取消；支付模块须把意图落库和许可置位放在同一事务。 */
    @Override
    @Transactional(propagation=Propagation.MANDATORY)
    public OrderHeader authorizePayment(Actor actor,String number) {
        long member=members.requireActive(actor);
        var order=own(actor,member,number,true);
        if(!order.status().equals("PENDING_PAYMENT") || order.payableAmount()==0)
            throw new TradeException("STATE_CONFLICT","订单不允许发起支付");
        var now=clock.instant().truncatedTo(ChronoUnit.MILLIS);
        if(!now.isBefore(order.expiresAt())) throw new TradeException("ORDER_EXPIRED","订单已过支付期限");
        // 支付写路径的门禁不依赖试点开关，关闭接入后存量订单仍须等待资金预留。
        if (mapper.pendingCheckoutOrder(actor.tenantId(), Long.parseLong(order.orderId())) != null)
            throw new TradeException(CHECKOUT_FUNDING_PENDING, "试点订单等待营销预算预留");
        if(order.paymentStartedAt()==null && mapper.markPaymentStarted(actor.tenantId(),Long.parseLong(order.orderId()),order.version(),now)!=1)
            throw new TradeException("VERSION_CONFLICT","订单已改变");
        return own(actor,member,number,true);
    }
    /** 从可信支付边界按租户锁定，不通过用户的会员状态判断已发生资金。 */
    @Override
    @Transactional(propagation=Propagation.MANDATORY)
    public OrderHeader lockPaymentOrder(long tenant,long order) {
        Checks.positive(tenant); Checks.positive(order);
        return mapper.lockPaymentOrder(tenant,order).stream().findFirst()
            .orElseThrow(()->new TradeException("NOT_FOUND","订单不存在"));
    }
    /** 订单级任务使用稳定订单号定位，不通过会员状态决定已存在订单的资金恢复。 */
    @Override
    @Transactional(propagation=Propagation.MANDATORY)
    public OrderHeader lockPaymentOrderByNumber(long tenant,String number) {
        Checks.positive(tenant); Checks.text(number,64);
        return mapper.lockByNumber(tenant,number).stream().findFirst()
            .orElseThrow(()->new TradeException("NOT_FOUND","订单不存在"));
    }

    /** 收款主事务内完成三项业务副作用，任一库存或首单失败使整笔收款处理回滚。 */
    @Override
    @Transactional(propagation=Propagation.MANDATORY)
    public PaymentConfirmation confirmPayment(long tenant,long id,long amount,String currency) {
        var order=lockPaymentOrder(tenant,id);
        if(amount<=0 || amount!=order.payableAmount() || !order.currency().equals(currency)
            || !Set.of("PENDING_PAYMENT","CLOSING").contains(order.status()) || !order.financialStatus().equals("UNPAID"))
            throw new TradeException("STATE_CONFLICT","订单不允许正常收款确认");
        var actor=new Actor(tenant,"urn:trade:payment","settlement");
        settleInventory(actor, order, InventoryTradingPort.Settlement.PAID);
        var fact=tradeFacts.confirmPaidOrder(tenant,Long.parseLong(order.memberId()),id,amount,currency);
        if(mapper.markPaid(tenant,id,order.version(),fact.confirmedAt())!=1)
            throw new TradeException("VERSION_CONFLICT","订单状态已改变");
        audit.append(actor,"order.paid","ORDER",order.orderNo(),"可信正常足额收款",order.version(),order.version()+1);
        outbox.append(tenant,"order.paid.internal.v0",order.orderNo());
        qualify(tenant,id,order.version()+1,fact.confirmedAt(),false);
        jobs.wake(tenant,JobType.ORDER_RESOLVE,order.orderNo());
        return new PaymentConfirmation(order.orderId(),fact.memberId(),fact.confirmedAt(),fact.firstOrderPolicy(),
            fact.firstConfirmedPaidOrder(),order.version()+1);
    }
    /** 过期或后台关闭检查不直接放库存，保留与渠道在途请求竞争的屏障。 */
    @Override
    @Transactional(propagation=Propagation.MANDATORY)
    public void beginPaymentClose(long tenant,long id) {
        var order=lockPaymentOrder(tenant,id);
        if(!order.status().equals("PENDING_PAYMENT")) return;
        var now=clock.instant().truncatedTo(ChronoUnit.MILLIS);
        if(mapper.cancel(tenant,id,order.version(),"CLOSING","支付关闭检查",null,now)!=1)
            throw new TradeException("VERSION_CONFLICT","订单状态已改变");
        outbox.append(tenant,"order.closing.internal.v0",order.orderNo());
    }
    /** 仅支付编排证明没有可支付尝试后调用；重复关闭不重复释放。 */
    @Override
    @Transactional(propagation=Propagation.MANDATORY)
    public void completePaymentClose(long tenant,long id) {
        var order=lockPaymentOrder(tenant,id);
        if(order.status().equals("CANCELLED")) return;
        if(!order.status().equals("CLOSING") || !order.financialStatus().equals("UNPAID"))
            throw new TradeException("STATE_CONFLICT","订单不允许关单释放");
        var actor=new Actor(tenant,"urn:trade:payment","close");
        settleInventory(actor, order, InventoryTradingPort.Settlement.CLOSED);
        var now=clock.instant().truncatedTo(ChronoUnit.MILLIS);
        if(mapper.finishClose(tenant,id,order.version(),now)!=1)
            throw new TradeException("VERSION_CONFLICT","订单状态已改变");
        audit.append(actor,"order.cancelled","ORDER",order.orderNo(),"支付渠道可靠关闭",order.version(),order.version()+1);
        outbox.append(tenant,"order.cancelled.internal.v0",order.orderNo());
        outbox.orderCancelled(OrderCancelledEvent.create(tenant,new OrderCancelledEvent.Data(
            order.orderId(),order.memberId(),now,order.version()+1,"PAYMENT_NONPAYABLE")));
    }
    private void settleInventory(Actor actor, OrderHeader order, InventoryTradingPort.Settlement settlement) {
        var lines = mapper.items(actor.tenantId(), Long.parseLong(order.orderId())).stream()
            .filter(item -> item.reservationKey() != null)
            .map(item -> new InventoryTradingPort.Allocation(item.reservationKey(),
                Long.parseLong(item.skuId()), item.quantity())).toList();
        if (!lines.isEmpty()) inventory.settleForOrder(actor, Long.parseLong(order.warehouseId()), lines, settlement);
    }

    private OrderHeader own(Actor actor,long member,String number,boolean lock) {
        Checks.text(number,64);
        return (lock?mapper.lockOwn(actor.tenantId(),member,number):mapper.findOwn(actor.tenantId(),member,number))
            .stream().findFirst().orElseThrow(()->new TradeException("NOT_FOUND","订单不存在"));
    }
    private OrderView view(OrderHeader row, List<OrderItemRow> items) {
        List<OrderLine> lines=items.stream().map(item->new OrderLine(
            item.itemId(),item.skuId(),item.skuRevision(),item.title(),
            Map.copyOf(JSON.readValue(item.specification(),new TypeReference<Map<String,String>>() {})),
            item.stockType(),item.quantity(),item.unitPrice(),item.payableAmount())).toList();
        return new OrderView(row.orderId(),row.orderNo(),row.quoteId(),row.merchantNo(),row.warehouseId(),row.status(),
            row.financialStatus(),row.payableAmount(),row.currency(),row.expiresAt(),row.paidAt(),row.completedAt(),row.createdAt(),row.version(),lines,row.businessNo());
    }

    // 只对全实物订单建一次行预算，服务和混合订单保留既有履约路径。
    private void qualify(long tenant,long order,long version,java.time.Instant at,boolean free) {
        if(tenant!=batchTenant) return;
        var items=mapper.items(tenant,order);
        if(items.isEmpty() || items.stream().anyMatch(i->!"PHYSICAL".equals(i.stockType()))) return;
        if(items.stream().anyMatch(i->i.reservationKey()==null) || mapper.initializeShipmentLines(tenant,order)!=items.size())
            throw new TradeException("STATE_CONFLICT","实物库存或履约明细不完整");
        outbox.fulfillmentReady(FulfillmentReadyEvent.create(tenant,new FulfillmentReadyEvent.Data(
            Long.toString(order),"PHYSICAL",free?"NO_PAYMENT_REQUIRED":"PAID",at,version)));
    }
}
