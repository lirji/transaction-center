package com.lrj.trade.server;

import com.lrj.trade.catalog.CatalogService;
import com.lrj.trade.catalog.QuoteService;
import com.lrj.trade.catalog.SkuService;
import com.lrj.trade.catalog.model.AdminProduct;
import com.lrj.trade.catalog.model.Product;
import com.lrj.trade.catalog.model.Quote;
import com.lrj.trade.catalog.model.QuoteSelection;
import com.lrj.trade.catalog.model.Sku;
import com.lrj.trade.core.*;
import com.lrj.trade.server.TradeHttp.Resource;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotNull;
import java.util.List;
import java.util.Map;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.util.MultiValueMap;
import org.springframework.web.bind.annotation.*;
import static com.lrj.trade.server.TradeHttp.actor;

/** 商品、规格与报价的 HTTP 入口。 */
@RestController
@RequestMapping("/api/v1/trade")
public class CatalogController {
    private final CatalogService catalog;
    private final com.lrj.trade.catalog.CatalogQueryService catalogQueries;
    private final SkuService skus;
    private final QuoteService quotes;

    /** 仅注入本组路由使用的应用服务。 */
    public CatalogController(CatalogService catalog,
            com.lrj.trade.catalog.CatalogQueryService catalogQueries,
            SkuService skus,
            QuoteService quotes) {
        this.catalog = catalog;
        this.catalogQueries = catalogQueries;
        this.skus = skus;
        this.quotes = quotes;
    }

    /** 创建单SKU商品草稿，后续扩展多规格时保持已有合同兼容。 */
    @PostMapping("/admin/products")
    public Resource create(@AuthenticationPrincipal Jwt jwt,@RequestHeader("Idempotency-Key") String key,@Valid @RequestBody ProductInput body) {
        return new Resource(catalog.create(actor(jwt),key,body.productNo(),body.name(),body.skuNo(),body.unitPrice(),body.currency()));
    }

    /** 修改草稿须提供上次读取的版本，避免后台编辑相互覆盖。 */
    @PatchMapping("/admin/products/{id}")
    public Resource edit(@AuthenticationPrincipal Jwt jwt,@RequestHeader("Idempotency-Key") String key,
                         @PathVariable long id,@RequestHeader(value="If-Match",required=false) String match,@Valid @RequestBody ProductEdit body) {
        return new Resource(AdminVersion.execute(match,body.expectedVersion(),()->catalog.edit(actor(jwt),key,id,body.expectedVersion(),body.name(),body.unitPrice(),body.currency())));
    }

    /** 发布命令创建不可变SKU快照。 */
    @PostMapping("/admin/products/{id}:publish")
    public Resource publish(@AuthenticationPrincipal Jwt jwt,@RequestHeader("Idempotency-Key") String key,
                            @PathVariable long id,@RequestHeader(value="If-Match",required=false) String match,@Valid @RequestBody VersionInput body) {
        return new Resource(AdminVersion.execute(match,body.expectedVersion(),()->catalog.publish(actor(jwt),key,id,body.expectedVersion())));
    }

    /** 下架不清理库存或历史发布快照。 */
    @PostMapping("/admin/products/{id}:unpublish")
    public Resource unpublish(@AuthenticationPrincipal Jwt jwt,@RequestHeader("Idempotency-Key") String key,
                              @PathVariable long id,@RequestHeader(value="If-Match",required=false) String match,@Valid @RequestBody VersionInput body) {
        return new Resource(AdminVersion.execute(match,body.expectedVersion(),()->catalog.unpublish(actor(jwt),key,id,body.expectedVersion())));
    }

    /** 会员侧列表仅显示已发布商品，采用有界游标。 */
    @GetMapping("/products")
    public List<Product> products(@AuthenticationPrincipal Jwt jwt,
            @RequestParam(defaultValue="0") long after,@RequestParam(defaultValue="20") int limit) {
        return catalogQueries.products(actor(jwt).tenantId(),after,limit);
    }

    /** 会员详情隐藏下架商品，不允许通过精确ID绕过列表可售过滤。 */
    @GetMapping("/products/{id}")
    public Product product(@AuthenticationPrincipal Jwt jwt,@PathVariable long id) {
        return catalogQueries.product(actor(jwt).tenantId(),id);
    }

    /** 管理商品详情包含草稿，仍限制为当前租户。 */
    @GetMapping("/admin/products/{id}")
    public org.springframework.http.ResponseEntity<Product> adminProduct(@AuthenticationPrincipal Jwt jwt,@PathVariable long id) {
        var value=catalog.detail(actor(jwt).tenantId(),id,true);
        return org.springframework.http.ResponseEntity.ok().eTag("\""+value.version()+"\"").body(value);
    }

    /** 管理列表允许查看本租户草稿，不改变会员侧过滤规则。 */
    @GetMapping("/admin/products")
    public List<Product> adminProducts(@AuthenticationPrincipal Jwt jwt,
            @RequestParam(defaultValue="0") long after,@RequestParam(defaultValue="20") int limit) {
        return catalog.list(actor(jwt).tenantId(),after,limit,true);
    }

    /** 管理搜索增加商品编号投影，保留原商品列表的严格响应协议。 */
    @AdminRead
    @GetMapping("/admin/products/search")
    public List<AdminProduct> searchAdminProducts(@AuthenticationPrincipal Jwt jwt,@RequestParam MultiValueMap<String,String> params) {
        return catalog.adminList(actor(jwt).tenantId(),AdminQueryParameters.parse("product",params));
    }

    /** 指定商品版本添加规格，不能编辑线上商品，也不能改变其他规格。 */
    @PostMapping("/admin/products/{id}/skus")
    public Resource addSku(@AuthenticationPrincipal Jwt jwt,@RequestHeader("Idempotency-Key") String key,
            @PathVariable long id,@RequestHeader(value="If-Match",required=false) String match,@Valid @RequestBody SkuInput body) {
        return new Resource(AdminVersion.execute(match,body.expectedVersion(),()->skus.add(actor(jwt),key,id,body.expectedVersion(),body.skuNo(),body.unitPrice(),
            body.currency(),body.stockType(),body.specification())));
    }

    /** 编辑明确的规格编号，防止一份价格请求覆盖同商品的全部规格。 */
    @PatchMapping("/admin/products/{id}/skus/{skuId}")
    public Resource editSku(@AuthenticationPrincipal Jwt jwt,@RequestHeader("Idempotency-Key") String key,
            @PathVariable long id,@PathVariable long skuId,@RequestHeader(value="If-Match",required=false) String match,@Valid @RequestBody SkuEdit body) {
        return new Resource(AdminVersion.execute(match,body.expectedVersion(),()->skus.edit(actor(jwt),key,id,skuId,body.expectedVersion(),body.unitPrice(),
            body.currency(),body.stockType(),body.specification())));
    }

    /** 后台读取本租户草稿规格，revision为整体商品版本。 */
    @GetMapping("/admin/products/{id}/skus")
    public List<Sku> adminSkus(@AuthenticationPrincipal Jwt jwt,@PathVariable long id,
            @RequestParam(defaultValue="0") long after,@RequestParam(defaultValue="20") int limit) {
        return skus.list(actor(jwt).tenantId(),id,after,limit,true);
    }

    /** 会员规格列表只读取已发布快照，未发布或下架返回空列表。 */
    @GetMapping("/products/{id}/skus")
    public List<Sku> skus(@AuthenticationPrincipal Jwt jwt,@PathVariable long id,
            @RequestParam(defaultValue="0") long after,@RequestParam(defaultValue="20") int limit) {
        return catalogQueries.skus(actor(jwt).tenantId(),id,after,limit);
    }

    /** 客户端只提交规格及数量，金额由服务端固定价策略计算并持久化。 */
    @PostMapping("/quotes")
    public Quote quote(@AuthenticationPrincipal Jwt jwt,@RequestHeader("Idempotency-Key") String key,
            @RequestBody QuoteInput body) {
        return quotes.create(actor(jwt),key,body.items());
    }

    /** 读取本人原报价，过期或冻结不改写历史，重新报价必须使用新的业务动作键。 */
    @GetMapping("/quotes/{id}")
    public Quote quote(@AuthenticationPrincipal Jwt jwt,@PathVariable long id) {
        return quotes.read(actor(jwt),id);
    }

    /** 首期单SKU草稿输入，金额由服务端做整数边界检查。 */
    public record ProductInput(String productNo,String name,String skuNo,@NotNull Long unitPrice,String currency) {}

    /** 变更草稿的乐观版本与价格信息。 */
    public record ProductEdit(@NotNull Long expectedVersion,String name,@NotNull Long unitPrice,String currency) {}

    /** 状态命令版本条件，旧版本不能覆盖新发布。 */
    public record VersionInput(@NotNull Long expectedVersion) {}

    /** 新规格必须指定库存类型与规格对象，空规格使用空对象而非省略字段。 */
    public record SkuInput(@NotNull Long expectedVersion,String skuNo,@NotNull Long unitPrice,String currency,
                           String stockType,Map<String,String> specification) {}

    /** 修改不能改变规格业务编号；版本为所属商品的当前版本。 */
    public record SkuEdit(@NotNull Long expectedVersion,@NotNull Long unitPrice,String currency,
                          String stockType,Map<String,String> specification) {}

    /** 不接受客户端价格、币种、租户或会员字段，明细校验在领域入口统一执行。 */
    public record QuoteInput(List<QuoteSelection> items) {}
}
