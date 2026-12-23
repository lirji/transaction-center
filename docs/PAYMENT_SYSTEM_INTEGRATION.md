# 交易支付跨系统对接合同

[原方案](COLA_PAYMENT_INTEGRATION.md) · [问题清单](PAYMENT_IMPLEMENTATION_PLAN.md) · [接口与数据](PAYMENT_DATA_AND_API_DESIGN.md) · 基线 a4381c7

“已有”仅指静态代码或合同存在。“待接”需要新增适配、配置或生产验收。本文不声明任何外部系统已在线联调。

## 1. 哪个系统可以改变事实

| 参与方 | 现有依据 | 拟对接方向与边界 | 失败后的责任方 |
| --- | --- | --- | --- |
| commerce-platform | [结算试点](CHECKOUT_PILOT.md)已有报价核验和原生下单 | 商城管理商品展示与购物车。试点订单由交易中心唯一收款和退款，商城显示其结果 | 商城按引用查原订单，禁止回落到本地沙箱收款 |
| marketing-lowcode-platform | 已有资金回执入口和营销侧交易事件解码 | 营销计算优惠、预留预算、核销及冲正；交易冻结金额、验签和提供订单证据 | 营销按引用补查，不凭支付页返回值释放 |
| risk-platform | 已有 [PaymentRiskProvider](../transaction-payment/src/main/java/com/lrj/trade/payment/PaymentRiskProvider.java)，正式实现待接 | 交易调用同步决策，风控给受时效约束的结论 | 交易保留 WAIT 和任务，超期走关单流程 |
| workflow-platform | 已有[审批回执接收](REFUND_APPROVAL_HTTP.md)，发起与流程侧回传待接 | 交易持有额度和退款状态，Flowable 处理人工审批 | 工作流重投原回执，交易按版本裁决 |
| wms-platform | 已有[履约及退货入口](FULFILLMENT_OPERATIONS.md)，自动接线待接 | 交易库存管可售承诺，WMS 管实物作业。实际交付与验收证据回传 | 履约适配器去重、补查、隔离超量 |
| recon-platform | 已有[资金事实和差异接口](RECONCILIATION_OPERATIONS.md)，渠道文件导入与双端验收待接 | 对账侧采集账单和匹配，交易侧只提供事实、受理差异、发起只查单 | 财务复核、记录证据，不自动改账 |
| benefit-center、erp-platform | 本阶段仅设计订阅，按需求启用 | 权益中心按合格订单发放或追回，ERP 记账与核销 | 消费侧独立重试与冲销，不修改交易收款结论 |

## 2. 商城到收银台的必经路径

~~~mermaid
sequenceDiagram
    participant C as 商城与结算服务
    participant T as 交易中心
    participant M as 营销资金
    participant R as 风控
    participant P as 支付渠道
    C->>T: 准备报价引用
    T->>C: 服务端核验原报价
    C->>M: 获取签价
    C->>T: 冻结签价并以买家身份下单
    M->>T: 读取订单证据
    M-->>C: 预留预算并签发 fundingReceipt
    C->>T: 安装资金回执
    C->>T: 创建支付
    T-->>C: 202 本地受理
    T->>R: Worker 事务外评估
    alt ALLOW 且许可有效
        T->>P: 按原号下单
        P-->>T: 扫码材料
        C->>T: 获取买家展示动作
        P-->>T: 可信通知或查询结果
        T-->>M: 已确认收款事件与订单证据
    else WAIT 或 DENY
        T-->>C: 等待或复核，未发出扣款
    end
~~~

1. **路由与身份。** 试点按租户、商户、店铺、范围版本选择订单归属，创建后冻结。映射 commerceQuoteId → tradeQuoteRef → orderId / orderNo；若商城需要展示单，另存本地展示号。机器身份只执行报价、证据、资金回执操作。买家下单及读码使用交易 JWT，按 issuer、subject、tenant 映射交易会员，禁止客户端传会员号代授权。
2. **准备与冻结。** 结算服务调用 POST /internal/v1/checkout-pilot/quote-references，交易反查商城报价。营销签价后调用同路径下的 /{reference}:freeze；买家 POST /api/v1/trade/checkout-pilot/orders，交易同事务冻结商品分摊、下单、预占。超时重试使用原键和原参数。
3. **预算。** 营销读取 /{reference}/order-evidence，预留并签发 fundingReceipt。结算服务 POST /internal/v1/checkout-pilot/quote-references/{reference}:funding。缺回执时[授权检查](../transaction-order/src/main/java/com/lrj/trade/order/OrderService.java)返回 409 CHECKOUT_PILOT_FUNDING_PENDING，不建意图。重复原回执幂等，冲突隔离。试点入口停用后仍要处理存量回执。
4. **支付与反向同步。** 使用交易订单号创建支付、查询收银台及申请退款。商城旧订单继续由原路处理。支付未决、CLOSING 期间营销保留预留。只有已付事实核销、可靠取消释放；退款按累计成功金额与原分摊冲正，不能将申请或占用当作成功。
5. **切换检查。** 新旧系统按引用对比订单数、原价、优惠、应付、实收、已退、预算余额。停止新增试点时保留历史路由。禁止同一引用同时生成可支付的商城单和交易单。

## 3. 风控、审批与运行时

**风控。** 建议在服务端装配 RiskPlatformPaymentRiskProvider，启动断言仅一个提供方。按 [RiskEvaluation](../transaction-payment/src/main/java/com/lrj/trade/payment/model/RiskEvaluation.java) 固化 evaluationNo、tenantId、requestNo、inputHash、订单、会员、商户、金额和币种。与风控方签收实际 URL、认证和字段白名单后才开启。使用现有 3 秒预算，响应绑定原四元组，保存 decisionId、ruleVersion、modelVersion、validUntil。按 [PaymentRiskPort](../transaction-payment/src/main/java/com/lrj/trade/payment/PaymentRiskPort.java) 只接受 ALLOW、DENY、WAIT。外部 REVIEW 暂映射 WAIT 并关联人工案件，不能新增同名内部动作。首次与安全补建均须重查有效期；风控中断不阻断历史查单、收证和退款。

**审批。** 提议以 tenantId + refundNo + approvalRef 为关联键，事务内登记发起任务，事务外发起 Flowable，重复提交返回原实例。冻结审批策略、金额、币种、申请人和到期时间。审批方用专用机器身份 POST /api/v1/trade/integrations/refund-approvals，提交独立签名回执。验签、事件去重、申请人与审批人分离、版本检查通过后才唤醒退款。逾期回执不得复活额度；撤回应先确认未提交并终止流程，未提供撤回契约前不开放按钮。

**运行时。** 依据[配置](../transaction-server/src/main/resources/application.yml)和 [WorkerRuntimeConfiguration](../transaction-server/src/main/java/com/lrj/trade/server/WorkerRuntimeConfiguration.java)，逐环境核对下表。仅在授权环境启用，禁止批量打开全部开关。

| 条件 | 启动探针与失败行为 |
| --- | --- |
| TRADE_WORKER_ENABLED | 至少一个实例能领取本租户 PAYMENT_RECOVER、PAYMENT_CALLBACK、ORDER_RESOLVE、REFUND_RECOVER、REFUND_CALLBACK 和 REFUND_COMPENSATE；无心跳或积压超限时停止新受理，保存历史通知 |
| TRADE_OUTBOX_ENABLED | 验证发布器、主题、ACL、消费者和回放位置。只开启 Worker 不代表消息已发布 |
| TRADE_CHECKOUT_PILOT_ENABLED 及 FREEZE、ORDER、FUNDING 子开关 | 逐一校验主体、来源、签价和独立资金公钥。禁止只开启下单却无法安装回执 |
| TRADE_REFUND_APPROVAL_ENABLED、TRADE_FULFILLMENT_ENABLED | 专用身份、回执验签与职责权限验证；能力缺失时阻止依赖它的新业务 |
| TRADE_RECONCILIATION_ENABLED 及 REPORT、QUERY 子开关 | 验证读、报、查权限分离，实际跑通一笔差异上报与只查询恢复 |

## 4. 事件、物流与财务

复用 [OrderPaidEvent](../transaction-core/src/main/java/com/lrj/trade/core/OrderPaidEvent.java) 与 [RefundEvidenceEvent](../transaction-core/src/main/java/com/lrj/trade/core/RefundEvidenceEvent.java)。仅跨系统发布已签收的 V1 契约，内部 v0 不作为集成 API。消费者按来源、租户和 eventId 去重，按订单和证据版本防倒退。版本空洞暂停增量结算，查权威证据或重放后续接；同事件异摘要隔离。Outbox 重发不能重复扣库存或发权益。

| 输入 | 消费与反馈 |
| --- | --- |
| trade.order-paid.v1 | 营销核销、履约按订单另取授权明细；可选权益和 ERP 独立订阅。事件本身不携带完整仓储指令 |
| trade.order-cancelled.v1 | 仅可靠取消后通知。营销端以权威订单证据复核后释放预留；订阅未接通时按引用补查 |
| trade.order-evidence-changed.v1 | 营销和财务读取退款占用、释放与成功原因，按版本核对净额 |
| trade.refund-succeeded.v1 | 以退款号和原分摊冲正。与证据变更代表同笔退款时只记一次 |
| WMS 分批交付 | 提议以租户、订单行、包裹、作业事件号去重；校验数量上限，未齐只记录进度，整单实际交付后调用 POST /api/v1/trade/admin/orders/{orderNo}/fulfillments。首期没有聚合能力则禁止分批订单 |
| 退货 | POST /api/v1/trade/admin/returns，整批收货后 POST /api/v1/trade/admin/returns/{returnNo}:inspect，带 If-Match。按原行确认可回库数量，退款成功不自动代表实物入库 |
| 账单 | recon 按渠道、商户、币种、账期下载并核验文件，保存批次、摘要、游标和时区。GET /internal/v1/reconciliation/money-facts 拉取本地收款与退款，分别匹配原交易流水、退款流水和手续费 |

文件缺失不出平账结论；单边账、重复、金额差和跨日差分开处理。以来源事件号 POST /internal/v1/reconciliation/reports，GET /internal/v1/reconciliation/cases/{caseNo} 追踪。补查可信事实后按权限复核，重跑保留历史批次和处理记录。

联调交付物必须包含同一脱敏订单的商城引用、签价摘要、回执、风控决策、支付与退款原号、事件版本、履约单和对账批次。未验证的线上连接不得标为已打通。
