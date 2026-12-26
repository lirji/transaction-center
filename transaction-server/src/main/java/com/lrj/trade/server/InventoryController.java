package com.lrj.trade.server;

import com.lrj.trade.core.*;
import com.lrj.trade.inventory.InventoryService;
import com.lrj.trade.inventory.model.Balance;
import com.lrj.trade.inventory.model.LedgerEntry;
import com.lrj.trade.inventory.model.Warehouse;
import com.lrj.trade.server.TradeHttp.Resource;
import java.util.List;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.util.MultiValueMap;
import org.springframework.web.bind.annotation.*;
import static com.lrj.trade.server.TradeHttp.actor;

/** 仓库与库存的 HTTP 入口。 */
@RestController
@RequestMapping("/api/v1/trade")
public class InventoryController {
    private final InventoryService inventory;

    /** 仅注入本组路由使用的应用服务。 */
    public InventoryController(InventoryService inventory) {
        this.inventory = inventory;
    }

    /** 仓库独立于库存余额创建，避免把库存初始化误当仓库存在。 */
    @PostMapping("/admin/warehouses")
    public Resource warehouse(@AuthenticationPrincipal Jwt jwt,@RequestHeader("Idempotency-Key") String key,@RequestBody WarehouseInput body) {
        return new Resource(inventory.warehouse(actor(jwt),key,body.warehouseNo(),body.name()));
    }

    /** 返回数据库中的仓库列表，供库存页面选择且不暴露跨租户资源。 */
    @GetMapping("/admin/warehouses")
    public List<Warehouse> warehouses(@AuthenticationPrincipal Jwt jwt,
            @RequestParam(defaultValue="0") long after,@RequestParam(defaultValue="20") int limit) {
        return inventory.warehouses(actor(jwt).tenantId(),after,limit);
    }

    /** 按仓库与SKU查看库存流水，不提供无过滤的大表导出入口。 */
    @GetMapping("/admin/inventory-ledgers")
    public List<LedgerEntry> ledgers(@AuthenticationPrincipal Jwt jwt,@RequestParam long warehouseId,
            @RequestParam long skuId,@RequestParam(defaultValue="0") long after,@RequestParam(defaultValue="20") int limit) {
        return inventory.ledgers(actor(jwt).tenantId(),warehouseId,skuId,after,limit);
    }

    /** 盘点必须附原因并持久化操作流水；不开放前端库存预占接口。 */
    @PostMapping("/admin/inventory-adjustments")
    public Resource adjust(@AuthenticationPrincipal Jwt jwt,@RequestHeader("Idempotency-Key") String key,@RequestBody Adjustment body) {
        return new Resource(inventory.adjust(actor(jwt),key,body.warehouseId(),body.skuId(),body.delta(),body.reason()));
    }

    /** 查询只能展示余额，不能通过GET隐式修复或释放库存。 */
    @GetMapping("/admin/inventories")
    public List<Balance> balances(@AuthenticationPrincipal Jwt jwt,@RequestParam MultiValueMap<String,String> params) {
        return inventory.adminList(actor(jwt).tenantId(),AdminQueryParameters.parse("inventory",params));
    }

    /** 仓库业务编号和可读名称。 */
    public record WarehouseInput(String warehouseNo,String name) {}

    /** 数量调整输入必须保留人工业务原因。 */
    public record Adjustment(long warehouseId,long skuId,long delta,String reason) {}
}
