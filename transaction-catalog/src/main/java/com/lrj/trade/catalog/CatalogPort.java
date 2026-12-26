package com.lrj.trade.catalog;

/** 库存跨领域只访问此公开端口，不访问商品表或Mapper。 */
public interface CatalogPort {
    /** 验证租户SKU归属；预占要求已发布，调整库存允许尚未上架。 */
    void requireSku(long tenant, long sku, boolean mustBePublished);

    /** 核对一笔订单内互不重复的实物规格，库存域无需逐个访问商品数据。 */
    default void requirePublishedSkus(long tenant, java.util.List<Long> skus) {
        for (var sku : skus) requireSku(tenant, sku, true);
    }
}
