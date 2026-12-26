# 履约和退货操作合同

P7 新增分批出库与交付。验证进度见[支付实施计划](PAYMENT_IMPLEMENTATION_PLAN.md)。真实 WMS、仓储角色及生产身份尚需联调。

| 操作 | 路径 | 权限与前置 |
| --- | --- | --- |
| 分批出库和交付 | POST /api/v1/trade/admin/orders/{orderNo}/shipment-facts | trade.admin + trade.fulfillment.write，交付主体白名单，订单已取得分批资格 |
| 整单实际交付 | POST /api/v1/trade/admin/orders/{orderNo}/fulfillments | trade.admin + trade.fulfillment.write，交付主体白名单 |
| 会员确认收货 | POST /api/v1/trade/orders/{orderNo}:confirm-receipt | 本人订单、全实物、已有真实交付；不接收自报证据和时间 |
| 服务完成 | POST /internal/v1/orders/{orderId}:complete | trade.fulfillment.complete，服务主体白名单及JWT租户 |
| 创建退货申请 | POST /api/v1/trade/admin/returns | trade.admin + trade.return.write，仓储主体白名单；申请不改库存 |
| 整批验收 | POST /api/v1/trade/admin/returns/{returnNo}:inspect | 相同仓储权限、强If-Match；实际收到后再调用 |
| 退货详情 | GET /api/v1/trade/admin/returns/{returnNo} | 本租户trade.admin，返回ETag和当前申请状态 |

所有写请求使用Idempotency-Key。旧整单交付与服务完成另带永久sourceRequestId，同来源事件不同HTTP键也返回首次结果；变更来源内容拒绝。首次服务器时间与来源回执同事务保存，缓存淘汰后不重新计时。会员确认固定绑定本人订单，已完成不会覆盖原完成来源和时间。交付只到FULFILLING，独立确认才到COMPLETED。

## 分批实物履约

V064 为新取得资格的订单冻结每行原始数量，按租户、订单和行唯一。资格事件 `trade.order-ready-for-fulfillment.v1` 只含订单 ID、范围 PHYSICAL、原因、时间和版本。零元单创建时与库存确认同事务登记，原因 NO_PAYMENT_REQUIRED、版本 0。正额单仅在正常实收确认时登记，原因 PAID，版本取确认后的订单版本。两者均不重复扣减交易库存。

仓储系统为每次实际出库的每个订单行分配租户内永久唯一的 batchNo。同一包裹有多行时各自分配编号。一个批次行不可拆分交付，分次交付要在出库前拆成独立批次行。先提交出库事实，再以新 Idempotency-Key 提交相同批次行的交付事实。两次请求示例如下。

```json
{"orderItemId":"801","batchNo":"parcel-27-line-1","stage":"SHIPPED","quantity":1,"evidenceRef":"warehouse:27:1"}
```

```json
{"orderItemId":"801","batchNo":"parcel-27-line-1","stage":"DELIVERED","quantity":1,"evidenceRef":"delivery:27:1"}
```

- 201 返回批次阶段的 resourceNo、status 和 version。回执仅确认该批次阶段，整单进度以订单状态为准。同一批次阶段换 HTTP 键重放返回原凭证。批次换单、换行、换数量或同阶段换来源与证据返回 409。无资格、超量或交付先于出库返回 422。
- 每行约束为已交付量 ≤ 已出库量 ≤ 原购买量。新出库要求财务状态 PAID 或 NO_PAYMENT_REQUIRED。退款处理中或退款后的新增出库转人工核查，已出库的真实交付仍可记录。未交齐时不得调用旧整单入口代替交付。最后一行交齐后同事务写入唯一整单履约事实。整单交付前不开放退货或确认收货。
- 核对时按租户、订单、行查看 tc_shipment_line，按批次和阶段追踪 tc_shipment_fact。操作审计中的回执号关联原始证据引用。退货验收不倒减历史交付量，独立核对原行累计已退数量和库存回库流水。

### 启用和回退

默认 TRADE_FULFILLMENT_BATCH_TENANT=0。先执行 V064，升级全部写入与发布实例。在 WMS 侧先做影子消费，核对授权明细查询、租户隔离和消息去重。切换时停止旧支付事件的出库写入，确认 WMS 按租户、订单和履约范围唯一建单，并在作业前复核订单状态。完成实物联验后，API 和 Worker 配置为同一正租户 ID，并单独启用 API 可信入口及 Worker Outbox。资格写入与消息发送开关独立。不得只打开资格开关就开始真实出库。

回退时将资格租户恢复为 0，停止新增分批资格。保留在途回执入口与新版本代码直到既有批次处理完成。已冻结的行不会因停发或关开关而解除整单交齐校验。历史订单、纯服务及混合订单保持旧流程，不自动补发。

## 退货验收

创建退货申请返回resourceNo=RMA申请号和版本0。验收输入result、restockQuantity、evidenceRef，数量含义如下：ACCEPTED整批全可售；PARTIAL整批已收到、只有部分可售；REJECTED整批已收到且可售0。部分到货应按实际批次数量创建独立申请，不用PARTIAL表达部分收到。所有批次总实收仍受原订单明细预算约束。

验收成功返回returnNo（RMA申请号）、receiptNo（独立RT验收事实号）、status=INSPECTED、version（RMA新版本）。不要把receiptNo作为申请ID。重复原请求不会再次回库；新请求旧版本返回412，缺版本428，已绑定来源内容变化409。申请数量不是库存预留保证，多申请最终仍不能超原实收预算。

默认TRADE_FULFILLMENT_ENABLED=false。启用需配置三个独立的主体摘要白名单：TRADE_FULFILLMENT_ALLOWED_DELIVERY_ACTOR_KEYS、TRADE_FULFILLMENT_ALLOWED_COMPLETION_ACTOR_KEYS、TRADE_FULFILLMENT_ALLOWED_RETURN_ACTOR_KEYS。摘要基于Actor.key的签发方与主体组合；认证、audience和tenant均来自JWT，不能使用客户端tenantId/memberId替代。scope与白名单必须同时满足；不要授权普通会员为交付或仓储来源。

新增交易准入暂停不影响既有订单交付、完成或退货；退款结果不会自动增加实物库存。来源回执、RMA、原订单/实收预算、库存和审计同事务，审计失败整体回滚。履约阶段375项全量通过；V029已在共享库迁移并校验成功，47业务表658字段注释完整。
