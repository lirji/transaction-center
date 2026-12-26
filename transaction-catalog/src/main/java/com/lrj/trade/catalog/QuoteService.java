package com.lrj.trade.catalog;

import com.lrj.trade.core.*;
import com.lrj.trade.member.MemberTradingPort;
import com.lrj.trade.catalog.mapper.QuoteMapper;
import com.lrj.trade.catalog.model.*;
import java.time.Clock;
import java.time.temporal.ChronoUnit;
import java.util.*;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

/** 服务端报价是不可变事实，幂等重试不能重新定价或延长有效期。 */
@Service
public class QuoteService implements QuotePort {
    private final QuoteMapper mapper;
    private final Commands commands;
    private final AuditWriter audit;
    private final MemberTradingPort members;
    private final SkuService skus;
    private final PricingPolicy pricing;
    private final Clock clock;
    private final long ttlSeconds;
    /** 复用可控制时钟和定价策略，有效期配置错误必须在启动时失败。 */
    public QuoteService(QuoteMapper mapper,Commands commands,AuditWriter audit,MemberTradingPort members,SkuService skus,
                        PricingPolicy pricing,Clock clock,@Value("${trade.quote.ttl-seconds:300}") long ttlSeconds) {
        if(ttlSeconds<1 || ttlSeconds>900) throw new IllegalArgumentException("报价有效期必须在1至900秒");
        this.mapper=mapper; this.commands=commands; this.audit=audit; this.members=members; this.skus=skus;
        this.pricing=pricing; this.clock=clock; this.ttlSeconds=ttlSeconds;
    }
    /** 同键同一购物清单返回原快照，换序不产生新报价；金额始终从发布版本计算。 */
    public Quote create(Actor actor,String key,List<QuoteSelection> selections) {
        SortedMap<Long,Long> items=normalize(selections);
        String id=commands.run(actor,"quote.create",key,Checks.hash(items.toString()),()->{
            long member=members.requireActive(actor);
            List<QuoteItem> priced=new ArrayList<>();
            String currency=null;
            long total=0;
            var published = skus.publishedBatch(actor.tenantId(), items.keySet());
            for(var item:items.entrySet()) {
                Sku sku = published.get(item.getKey());
                if(currency!=null && !currency.equals(sku.currency()))
                    throw new TradeException("INVALID_ARGUMENT","同一报价不能混合币种");
                currency=sku.currency();
                QuoteItem line=pricing.price(sku,item.getValue());
                try {
                    total=Math.addExact(total,line.payableAmount());
                    if(total>9007199254740991L) throw new ArithmeticException();
                } catch(ArithmeticException overflow) {
                    throw new TradeException("INVALID_ARGUMENT","报价总额超出安全整数范围");
                }
                priced.add(line);
            }
            // 取得全部锁后再定有效期，避免锁等待耗尽刚生成的报价有效时间。
            var created=clock.instant().truncatedTo(ChronoUnit.MILLIS);
            insertQuote(actor.tenantId(),member,total,currency,pricing.version(),created,created.plusSeconds(ttlSeconds));
            // 紧跟INSERT且处于同一连接事务，LAST_INSERT_ID不会被其他请求或后续明细写入覆盖。
            long quote=mapper.lastInsertedQuoteId(actor.tenantId());
            insertItems(actor.tenantId(), quote, priced, created, false);
            audit.append(actor,"quote.create","QUOTE",Long.toString(quote),"创建不可变服务端报价",0,0);
            return Long.toString(quote);
        });
        return read(actor,Long.parseLong(id));
    }
    /** 历史报价始终可以由本人查询；冻结或过期不改写过去价格，也不延长有效期。 */
    public Quote read(Actor actor,long quoteId) {
        Checks.positive(quoteId);
        return load(actor.tenantId(),members.memberId(actor),quoteId);
    }
    /** 有效旧报价仍锁价，但商品当前必须可售；失效边界在全部锁等待后再次判断。 */
    @Override
    @Transactional(propagation=Propagation.MANDATORY)
    public Quote requireUsable(Actor actor,long quoteId) {
        Checks.positive(quoteId);
        long member=members.requireActive(actor);
        Quote quote=load(actor.tenantId(),member,quoteId);
        if (CheckoutPrice.POLICY.equals(quote.pricingPolicy()))
            throw new TradeException("CHECKOUT_PILOT_SOURCE_CONFLICT", "试点报价只能通过原结算入口创建订单");
        // 当前发布信息只裁决可售性，订单金额继续采用原报价。
        skus.publishedBatch(actor.tenantId(), quote.items().stream().map(item -> Long.parseLong(item.skuId())).toList());
        if(!clock.instant().isBefore(quote.expiresAt()))
            throw new TradeException("QUOTE_EXPIRED","报价已过期，请重新获取报价");
        return quote;
    }

    /** 复用原生规格锁与快照写入，商品价格已变化时整笔试点下单回滚。 */
    @Override
    @Transactional(propagation = Propagation.MANDATORY)
    public Quote createCheckout(Actor actor, CheckoutPrice price) {
        long tenant = actor.tenantId();
        long member = members.requireActive(actor);
        List<QuoteItem> items = new ArrayList<>();
        long payable = 0;
        var sorted = price.lines().stream().sorted(Comparator.comparingLong(CheckoutPrice.Line::skuId)).toList();
        if (sorted.isEmpty())
            throw new TradeException("CHECKOUT_PILOT_SOURCE_CONFLICT", "试点报价已失效或应付校验失败");
        var published = skus.publishedBatch(tenant, sorted.stream().map(CheckoutPrice.Line::skuId).toList());
        for (var line : sorted) {
            var sku = published.get(line.skuId());
            if (line.skuRevision() != sku.revision() || !price.currency().equals(sku.currency()) || line.unitPrice() != sku.unitPrice())
                throw new TradeException("CHECKOUT_PILOT_SOURCE_CONFLICT", "原生商品规格版本或价格已变化，请重新报价");
            items.add(new QuoteItem(sku.skuId(), sku.revision(), sku.title(), sku.specification(), sku.stockType(),
                line.quantity(), sku.unitPrice(), line.payableAmount()));
            payable = Math.addExact(payable, line.payableAmount());
        }
        var created = clock.instant().truncatedTo(ChronoUnit.MILLIS);
        if (payable <= 0 || payable != price.payableAmount() || !created.isBefore(price.expiresAt()))
            throw new TradeException("CHECKOUT_PILOT_SOURCE_CONFLICT", "试点报价已失效或应付校验失败");
        String number=insertQuote(tenant, member, payable, price.currency(), CheckoutPrice.POLICY, created, price.expiresAt());
        long quote = mapper.lastInsertedQuoteId(tenant);
        insertItems(tenant, quote, items, created, true);
        audit.append(actor, "quote.create", "QUOTE", Long.toString(quote), "创建试点原生报价", 0, 0);
        return new Quote(Long.toString(quote), payable, price.currency(), CheckoutPrice.POLICY, created, price.expiresAt(),
            List.copyOf(items),number);
    }
    /** 普通与试点原生报价共用唯一号空间，签名引用仍使用原生报价键。 */
    private String insertQuote(long tenant,long member,long amount,String currency,String policy,java.time.Instant created,java.time.Instant expires) {
        for(int attempt=0;attempt<BusinessNumber.MAX_ISSUE_ATTEMPTS;attempt++) {
            String number=BusinessNumber.next(BusinessNumber.Type.QUOTE,created);
            try {
                mapper.insertQuote(tenant,member,amount,currency,policy,created,expires,number);
                return number;
            } catch(org.springframework.dao.DuplicateKeyException duplicate) {
                if(attempt==BusinessNumber.MAX_ISSUE_ATTEMPTS-1 || !BusinessNumber.isNumberCollision(duplicate,"uk_quote_business_no")) throw duplicate;
            }
        }
        throw new IllegalStateException("quote number allocation exhausted");
    }
    private Quote load(long tenant,long member,long quoteId) {
        QuoteHeader header=mapper.findOwn(tenant,member,quoteId).stream().findFirst()
            .orElseThrow(()->new TradeException("NOT_FOUND","报价不存在"));
        return new Quote(header.quoteId(),header.payableAmount(),header.currency(),header.pricingPolicy(),
            header.createdAt(),header.expiresAt(),List.copyOf(mapper.listItems(tenant,quoteId)),header.businessNo());
    }
    // 普通报价沿用零折扣，试点报价按已冻结的行应付还原分摊折扣。
    private void insertItems(long tenant, long quote, List<QuoteItem> items, java.time.Instant created, boolean checkout) {
        var lines = items.stream().map(item -> new QuoteMapper.NewItem(
            Long.parseLong(item.skuId()), item.skuRevision(), item.title(), Specifications.encode(item.specification()),
            item.stockType(), item.quantity(), item.unitPrice(),
            checkout ? Math.multiplyExact(item.unitPrice(), item.quantity()) - item.payableAmount() : 0,
            item.payableAmount())).toList();
        if (mapper.insertItems(tenant, quote, lines, created) != lines.size())
            throw new TradeException("STATE_CONFLICT", "报价明细写入不完整");
    }

    private SortedMap<Long,Long> normalize(List<QuoteSelection> selections) {
        if(selections==null || selections.isEmpty() || selections.size()>50)
            throw new TradeException("INVALID_ARGUMENT","报价必须包含1至50个不同SKU");
        SortedMap<Long,Long> items=new TreeMap<>();
        for(QuoteSelection selection:selections) {
            if(selection==null || selection.skuId()==null || !selection.skuId().matches("[1-9][0-9]{0,18}")
                || selection.quantity()==null || selection.quantity()<1 || selection.quantity()>1_000_000_000L)
                throw new TradeException("INVALID_ARGUMENT","SKU或购买数量无效");
            long sku;
            try { sku=Long.parseLong(selection.skuId()); }
            catch(NumberFormatException invalid) { throw new TradeException("INVALID_ARGUMENT","SKU编号超限"); }
            if(items.putIfAbsent(sku,selection.quantity())!=null)
                throw new TradeException("INVALID_ARGUMENT","报价不允许重复SKU");
        }
        return items;
    }
}
