package com.lrj.trade.server;

import com.lrj.trade.core.*;
import com.lrj.trade.refund.RefundAllocationQuery;
import com.lrj.trade.server.mapper.SettlementMapper;
import com.lrj.trade.server.mapper.SettlementMapper.*;
import java.util.Objects;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;

/** 从本地不可变事件核对下游完成凭据。外部执行、发放资格及会计规则仍由各消费方负责。 */
@Service
public class SettlementService {
    private final SettlementMapper mapper;
    private final RefundAllocationQuery allocations;
    private final AuditWriter audit;

    /** 只依赖当前库的事实、分摊查询和事务审计。 */
    public SettlementService(SettlementMapper mapper,RefundAllocationQuery allocations,AuditWriter audit) {
        this.mapper=mapper;
        this.allocations=allocations;
        this.audit=audit;
    }

    /** 仅返回核对所需字段，主键与金额使用十进制字符串。 */
    public record View(String orderId,String reference,String evidenceVersion,String amountMinor,String currency,
                       String cumulativeRefundedMinor,String subsidyMinor,String basisHash,String effect,String voucherNo) {}

    /** 预读不占用执行权，调用者仍须在本地按业务号做幂等。 */
    @Transactional(readOnly=true,timeout=4,isolation=Isolation.REPEATABLE_READ)
    public View read(Actor actor,String stream,String event) {
        return reconcile(actor,stream,event,null);
    }

    /** 读已提交保证等待目标锁后读取前一笔最新凭据，不沿用等待前快照。 */
    @Transactional(timeout=5,isolation=Isolation.READ_COMMITTED)
    public View accept(Actor actor,String stream,String event,Receipt request) {
        return reconcile(actor,stream,event,Objects.requireNonNull(request));
    }

    private View reconcile(Actor actor,String stream,String event,Receipt request) {
        long tenant=actor.tenantId();
        Basis basis=basis(actor,stream,event);
        if(request!=null) {
            if(!basis.basisHash().equals(request.basisHash())) throw conflict();
            boolean paid=basis.cumulative()==0;
            boolean allowed=switch(stream) {
                case "ERP" -> (paid?"POST":"REVERSE").equals(request.effect());
                case "MARKETING" -> (paid?"REDEEM":"REVERSE").equals(request.effect());
                case "BENEFIT" -> (paid?"GRANT":"RECLAIM").equals(request.effect()) || "NO_CHANGE".equals(request.effect());
                default -> false;
            };
            if(!allowed) throw new TradeException("INVALID_ARGUMENT","动作与消费方或资金方向不符");
            if(mapper.lockOrder(tenant,basis.orderId())==null) throw missing();
        }
        Receipt current=mapper.receipt(tenant,stream,basis.reference());
        // 旧凭据先于水位检查，丢失响应后即使后续退款已完成仍可按原号恢复。
        if(current!=null) {
            if(!current.basisHash().equals(basis.basisHash()) || (request!=null && !current.equals(request))) throw conflict();
        } else {
            Progress previous=mapper.progress(tenant,stream,basis.orderId());
            // 申请、释放及履约会跳过订单版本。只有成功退款的累计本金必须连续。
            if(basis.cumulative()==0 ? previous!=null :
                    previous==null || previous.version()>=basis.version() || previous.cumulative()!=basis.cumulative()-basis.amount())
                throw new TradeException("STATE_CONFLICT","请先补齐该消费方的收款或较早成功退款凭据");
            if(request!=null) {
                if(mapper.append(tenant,basis,event,request,actor.key())!=1) throw conflict();
                audit.append(actor,"settlement.confirm","SETTLEMENT_RECEIPT",basis.reference(),
                    stream+" "+request.effect()+" "+event,previous==null?0:previous.version(),basis.version());
                current=request;
            }
        }
        return new View(Long.toString(basis.orderId()),basis.reference(),Long.toString(basis.version()),
                Long.toString(basis.amount()),basis.currency(),Long.toString(basis.cumulative()),
                Objects.toString(basis.subsidyMinor(),null),basis.basisHash(),
                current==null?null:current.effect(),current==null?null:current.voucherNo());
    }

    private Basis basis(Actor actor,String stream,String event) {
        long tenant=actor.tenantId();
        if(!event.matches("[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}")) throw missing();
        Source source=mapper.source(tenant,event);
        if(source==null) throw missing();
        V1EventEnvelope envelope=switch(source.eventType()) {
            case "trade.order-paid.v1" -> OrderPaidEventCodec.decode(source.payload());
            case "trade.refund-succeeded.v1","trade.order-evidence-changed.v1" -> RefundEvidenceEventCodec.decode(source.payload());
            default -> throw missing();
        };
        if(!envelope.eventId().equals(event) || !envelope.tenantId().equals(Long.toString(tenant))
                || !envelope.aggregateId().equals(source.aggregateId()) || !envelope.eventType().equals(source.eventType())) throw conflict();
        long order=Long.parseLong(envelope.aggregateId()),version=envelope.aggregateVersion();
        String reference,currency;
        long amount,cumulative;
        Long subsidy=null;
        if("MARKETING".equals(stream)) {
            subsidy=mapper.subsidy(tenant,order,actor.key());
            if(subsidy==null) throw missing();
        }
        if(envelope instanceof OrderPaidEvent paid) {
            var data=paid.data();
            reference=data.receiptNo();
            amount=data.paidAmount();
            currency=data.currency();
            cumulative=0;
        } else {
            var data=((RefundEvidenceEvent)envelope).data();
            if(!"REFUND_SUCCEEDED".equals(data.changeReason())) throw new TradeException("STATE_CONFLICT","在途和释放不能确认冲正");
            reference=data.refundNo();
            amount=data.refundAmount();
            currency=data.currency();
            cumulative=data.cumulativeRefundedAmount();
            if(subsidy!=null) {
                var evidence=allocations.read(tenant,reference,actor.key());
                if(!Long.toString(version).equals(evidence.evidenceVersion()) || !source.aggregateId().equals(evidence.orderId())
                        || !currency.equals(evidence.currency())) throw conflict();
                long reversal=0,principal=0;
                for(var line:evidence.lines()) {
                    reversal=Math.addExact(reversal,Long.parseLong(line.reversalMinor()));
                    principal=Math.addExact(principal,Long.parseLong(line.refundedMinor()));
                }
                if(reversal>subsidy || principal!=amount) throw conflict();
                subsidy=reversal;
            }
        }
        String hash=Checks.hash(tenant,stream,order,version,reference,amount,cumulative,currency,subsidy);
        return new Basis(stream,order,version,reference,amount,cumulative,currency,subsidy,hash);
    }

    private TradeException conflict() { return new TradeException("IDEMPOTENCY_CONFLICT","该业务事实或已有凭据与请求不一致"); }
    private TradeException missing() { return new TradeException("NOT_FOUND","未找到可核对的资金事件"); }
}
