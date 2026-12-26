package com.lrj.trade.jobs;

import com.lrj.trade.core.JobType;
import com.lrj.trade.core.TradeException;
import com.lrj.trade.jobs.mapper.JobLeaseMapper;
import java.util.ArrayList;
import java.util.List;
import java.util.OptionalLong;
import java.util.Optional;
import com.lrj.trade.jobs.model.TenantCandidate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.*;
import org.springframework.transaction.annotation.*;
import org.springframework.transaction.support.TransactionTemplate;

/** 后台受信任的全租户发现，不向用户开放，也不访问其他领域的Mapper。 */
@Service
public class JobTenantDiscovery {
    private final JobLeaseMapper mapper;
    private final TransactionTemplate tx;

    /** 每次发现独立短事务，返回前释放连接，不把发现连接带到下一任务事务。 */
    public JobTenantDiscovery(JobLeaseMapper mapper,PlatformTransactionManager transactions) {
        this.mapper=mapper; this.tx=new TransactionTemplate(transactions);
        this.tx.setTimeout(10); this.tx.setIsolationLevel(TransactionDefinition.ISOLATION_READ_COMMITTED);
    }

    /** 至多返回一个可运行任务租户，未来到期任务也可发现；实际领取仍检查主库时间。 */
    @Transactional(propagation=Propagation.NEVER)
    public OptionalLong next(JobType type,long after) {
        var row = candidate(type, after);
        return row.isEmpty() ? OptionalLong.empty() : OptionalLong.of(row.get().tenant());
    }

    /** 同一条语句定位下一租户并检查最早到期时间，保留未来租户的游标位置。 */
    @Transactional(propagation=Propagation.NEVER)
    public Optional<TenantCandidate> candidate(JobType type, long after) {
        if(type==null || after<0) throw new TradeException("INVALID_ARGUMENT","任务类型或租户游标无效");
        return tx.execute(status->{
            var rows=mapper.nextTenant(type.name(),after);
            return rows.stream().findFirst();
        });
    }

    /** 一次发现最多64个租户，只带到期提示。相同租户连续出现时取任一到期，不能重复占用轮转机会。 */
    @Transactional(propagation=Propagation.NEVER)
    public List<TenantCandidate> window(JobType type, long after) {
        if (type == null || after < 0) throw new TradeException("INVALID_ARGUMENT","任务类型或租户游标无效");
        return tx.execute(status -> {
            var rows = mapper.tenantWindow(type.name(), after);
            var tenants = new ArrayList<TenantCandidate>();
            int count = Math.min(64, rows.size());
            for (int i = 0; i < count; i++) {
                var row = rows.get(i);
                if (tenants.isEmpty() || tenants.getLast().tenant() != row.tenant()) {
                    tenants.add(row);
                } else if (row.due()) {
                    tenants.set(tenants.size() - 1, row);
                }
            }
            if (rows.size() > count) {
                var last = tenants.getLast();
                // 第65条与页尾同租户时，未读部分可能更早到期。用原到期索引补查，不能把并发消失后的下一租户当成它。
                if (!last.due() && rows.get(count).tenant() == last.tenant()) {
                    var earliest = mapper.nextTenant(type.name(), last.tenant() - 1);
                    if (!earliest.isEmpty() && earliest.getFirst().tenant() == last.tenant())
                        tenants.set(tenants.size() - 1, earliest.getFirst());
                }
            }
            return List.copyOf(tenants);
        });
    }
}
