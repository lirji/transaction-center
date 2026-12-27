package com.lrj.trade.catalog.mapper;

import java.util.List;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import com.lrj.trade.catalog.model.*;

/** SkuService的持久化边界；SQL仅位于同名XML，事务由业务层统一编排。 */
@Mapper
public interface SkuMapper {
    /** 在持有商品锁时统计规格数量，防止并发突破上限。 */
    Long countSkus(@Param("tenant") long tenant, @Param("productId") long productId);

    /** 新增独立规格草稿，规格JSON通过绑定参数传入。 */
    int insertSku(@Param("tenant") long tenant, @Param("productId") long productId, @Param("skuNo") String skuNo, @Param("price") long price, @Param("currency") String currency, @Param("stockType") String stockType, @Param("specification") String specification);

    /** 读取租户内规格编号，禁止跨租户定位。 */
    String findSkuId(@Param("tenant") long tenant, @Param("skuNo") String skuNo);

    /** 只更新指定商品下的目标规格，不影响其他规格。 */
    int updateSku(@Param("price") long price, @Param("currency") String currency, @Param("stockType") String stockType, @Param("specification") String specification, @Param("tenant") long tenant, @Param("productId") long productId, @Param("skuId") long skuId);

    /** 后台有界读取规格草稿，版本为整体商品版本。 */
    List<Sku> listDraftSkus(@Param("tenant") long tenant, @Param("productId") long productId, @Param("after") long after, @Param("limit") int limit);
    /** 与旧列表共享查询范围，计算指定条件下的全量条数。 */
    long listDraftSkusCount(@Param("tenant") long tenant, @Param("productId") long productId);
    /** 按稳定顺序取指定偏移的页内记录，首页从零开始。 */
    List<Sku> listDraftSkusAtOffset(@Param("tenant") long tenant, @Param("productId") long productId, @Param("limit") int limit, @Param("offset") long offset);

    /** 会员只读取已发布版本快照，不暴露未发布草稿。 */
    List<Sku> listPublishedSkus(@Param("tenant") long tenant, @Param("productId") long productId, @Param("after") long after, @Param("limit") int limit);

    /** 规格所属关系不可变，返回每个规格的商品编号，保留同商品的重复值以校验完整性。 */
    List<Long> findProductIds(@Param("tenant") long tenant, @Param("skus") List<Long> skus);

    /** 按商品主键升序共享锁定当前发布状态，防止读取快照期间上下架。 */
    List<Long> lockPublishedProducts(@Param("tenant") long tenant, @Param("products") List<Long> products);

    /** 批量当前读各自的发布版本，不能用同一版本号套用全部商品。 */
    List<Sku> lockPublishedSkus(@Param("tenant") long tenant, @Param("skus") List<Long> skus);

    /** 通过商品版本条件更新串行化规格编辑与发布。 */
    int advanceDraftVersion(@Param("tenant") long tenant, @Param("productId") long productId, @Param("expectedVersion") long expectedVersion);
    /** 仅CAS失败后当前锁读，区分不存在、过期版本与状态冲突。 */
    List<Long> lockMutationVersion(@Param("tenant") long tenant,@Param("productId") long productId);
}
