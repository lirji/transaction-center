package com.lrj.trade.order.mapper;
import com.lrj.trade.order.model.*;
import com.lrj.trade.core.query.AdminQuery;
import java.time.Instant;
import java.util.List;
import org.apache.ibatis.annotations.*;
/** 专用只读Mapper，不提供写入、锁定或跨租户扫描。 */
@Mapper
public interface AdminReturnMapper {
    /** 租户限定的根记录分页，多读一条用于判断末页。 */
    List<AdminReturnView> page(@Param("tenant") long tenant,@Param("q") AdminQuery q);
    /** 查询总量使用与游标列表相同的租户及筛选条件。 */
    long pageCount(@Param("tenant") long tenant,@Param("q") AdminQuery q);
    /** 按稳定顺序取指定偏移的页内记录，首页从零开始。 */
    List<AdminReturnView> pageAtOffset(@Param("tenant") long tenant,@Param("q") AdminQuery q, @Param("offset") long offset);
    /** 精确查询仍必须限定租户，外租户与不存在相同。 */
    List<AdminReturnView> find(@Param("tenant") long tenant,@Param("number") String number);
    /** 以退货申请为根，同租户关联唯一验收事实，保留尚未验收的申请。 */
    DetailRow detail(@Param("tenant") long tenant, @Param("number") String number);

    /** 详情投影区分申请与验收两个编号，避免复用列名覆盖主记录。 */
    record DetailRow(AdminReturnView summary, AdminInspectionView inspection) {}
}
