# 交易支付跨系统对接合同

P4 更新。第 2 节试点下单新增支付权威登记与规则签收，第 5 节逐行分摊已落地[交易侧查询和同事务凭据](CHECKOUT_PILOT.md#p4-支付归属与退款冲正)。原 V1 事件继续复用，商城封锁旧支付和营销账本尚待联合验证。

[原方案](COLA_PAYMENT_INTEGRATION.md) · [问题清单](PAYMENT_IMPLEMENTATION_PLAN.md) · [接口与数据](PAYMENT_DATA_AND_API_DESIGN.md) · 基线 a4381c7

“已有”仅指静态代码或合同存在。“待接”需要新增适配、配置或生产验收。本文不声明任何外部系统已在线联调。

## 1. 哪个系统可以改变事实

| 参与方 | 现有依据 | 拟对接方向与边界 | 失败后的责任方 |
| --- | --- | --- | --- |
| commerce-platform | [结算试点](CHECKOUT_PILOT.md)已有报价核验和原生下单 | 商城管理商品展示与购物车。试点订单由交易中心唯一收款和退款，商城显示其结果 | 商城按引用查原订单，禁止回落到本地沙箱收款 |
| marketing-lowcode-platform | 已有资金回执入口和营销侧交易事件解码 | 营销计算优惠、预留预算、核销及冲正；交易冻结金额、验签和提供订单证据 | 营销按引用补查，不凭支付页返回值释放 |
| risk-platform | 已有 [PaymentRiskProvider](../transaction-payment/src/main/java/com/lrj/trade/payment/PaymentRiskProvider.java)，[P3 适配器](PAYMENT_RISK_WORKER.md) 默认关闭，正式授权待签收 | 交易调用同步决策，风控给受时效约束的结论 | 交易保留 WAIT 和任务，超期走关单流程 |
| workflow-platform | 已有[审批回执接收](REFUND_APPROVAL_HTTP.md)，交易侧已接发起，流程定义与签名回传待联验 | 交易持有额度和退款状态，Flowable 处理人工审批 | 工作流重投原回执，交易按版本裁决 |
| wms-platform | 已有[履约及退货入口](FULFILLMENT_OPERATIONS.md)，自动接线待接 | 交易库存管可售承诺，WMS 管实物作业。实际交付与验收证据回传 | 履约适配器去重、补查、隔离超量 |
| recon-platform | 已有[资金事实和差异接口](RECONCILIATION_OPERATIONS.md)，渠道文件导入与双端验收待接 | 对账侧采集账单和匹配，交易侧只提供事实、受理差异、发起只查单 | 财务复核、记录证据，不自动改账 |
| benefit-center、erp-platform | 交易侧可核对外部完成凭据，真实订阅待联验 | 权益中心按合格订单发放或追回，ERP 记账与核销 | 消费侧独立重试与冲销，不修改交易收款结论 |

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

**风控。** P3 已在 Worker 端按配置装配 RiskPlatformPaymentRiskProvider，启动断言仅一个提供方。按 [RiskEvaluation](../transaction-payment/src/main/java/com/lrj/trade/payment/model/RiskEvaluation.java) 固化 evaluationNo、tenantId、requestNo、inputHash、订单、会员、商户、金额和币种。与风控方签收实际 URL、认证和字段白名单后才开启。使用现有 3 秒预算，响应绑定原四元组，保存 decisionId、ruleVersion、modelVersion、validUntil。按 [PaymentRiskPort](../transaction-payment/src/main/java/com/lrj/trade/payment/PaymentRiskPort.java) 只接受 ALLOW、DENY、WAIT。外部 REVIEW 暂映射 WAIT 并关联人工案件，不能新增同名内部动作。首次与安全补建均须重查有效期；风控中断不阻断历史查单、收证和退款。

**审批。** 以 tenantId + refundNo + approvalRef 为关联键，事务内登记发起命令，事务外向流程平台投递，重复提交须由平台返回原实例。冻结审批策略、金额、币种、申请人和到期时间。审批方用专用机器身份 POST /api/v1/trade/integrations/refund-approvals，提交独立签名回执。验签、事件去重、申请人与审批人分离、版本检查通过后才唤醒退款。逾期回执不得复活额度；撤回应先确认未提交并终止流程，未提供撤回契约前不开放按钮。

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
| trade.order-paid.v1 | 营销核销；履约切换后仅消费第 5 节资格事件；可选权益和 ERP 独立订阅。事件本身不携带完整仓储指令 |
| trade.order-cancelled.v1 | 仅可靠取消后通知。营销端以权威订单证据复核后释放预留；订阅未接通时按引用补查 |
| trade.order-evidence-changed.v1 | 营销和财务读取退款占用、释放与成功原因，按版本核对净额 |
| trade.refund-succeeded.v1 | 以退款号和原分摊冲正。与证据变更代表同笔退款时只记一次 |
| WMS 分批交付 | [分批回执](FULFILLMENT_OPERATIONS.md) 按租户、批次行和阶段去重，先出库再交付，全部交齐后自动登记整单交付。真实 WMS 待联验 |
| 退货 | POST /api/v1/trade/admin/returns，整批收货后 POST /api/v1/trade/admin/returns/{returnNo}:inspect，带 If-Match。按原行确认可回库数量，退款成功不自动代表实物入库 |
| 账单 | recon 按渠道、商户、币种、账期下载并核验文件，保存批次、摘要、游标和时区。GET /internal/v1/reconciliation/money-facts 拉取本地收款与退款，匹配原交易和退款流水。手续费取自独立渠道费用明细 |

文件缺失不出平账结论；单边账、重复、金额差和跨日差分开处理。以来源事件号 POST /internal/v1/reconciliation/reports，GET /internal/v1/reconciliation/cases/{caseNo} 追踪。补查可信事实后按权限复核，重跑保留历史批次和处理记录。

联调交付物必须包含同一脱敏订单的商城引用、签价摘要、回执、风控决策、支付与退款原号、事件版本、履约单和对账批次。未验证的线上连接不得标为已打通。

## 5. 履约资格与营销冲正（88831fc 复审增补）

### 履约独立触发

第 4 节的支付事件是正额资金事实。P7 已为指定租户全实物订单增加 trade.order-ready-for-fulfillment.v1 作为履约触发，不能伪造零元收款。正额单在正常支付确认事务、零元单在创建与库存确认事务分别校验商品可履约、未取消及库存条件，再同事务登记 Outbox。订单未满足其他履约条件时，由最后一个条件完成者在锁内重查后登记。

- 事件沿用 V1 信封，载荷含 orderId、履约范围、资格版本、发生时间和原因 PAID 或 NO_PAYMENT_REQUIRED。仓库和地址通过授权明细接口取得，不广播个人资料。异常实收不能产生资格。
- 先注册事件目录、编解码与回放测试，再部署影子消费者。启用新事件后停用旧支付驱动的出库写入。按租户、订单和履约范围唯一建单，消费前重查取消、退货和已履约数量。历史补发先比对 WMS 原单。零元订单不得计为有偿首单或调用退款渠道。
- 资格只说明可履约。分批交付、整单验收与退货回库仍按第 4 节执行。服务类订单路由到服务履约方。未接通的零元实物场景不开放。

### 部分退款与营销事实

[RefundService.refreshOrder](../transaction-refund/src/main/java/com/lrj/trade/refund/RefundService.java) 为同笔正常成功退款发送两种事件，金额是订单级累计快照。[退款事件](../transaction-core/src/main/java/com/lrj/trade/core/RefundEvidenceEvent.java) 没有完整商品分摊。拟按退款号提供[受控分摊明细](PAYMENT_DATA_AND_API_DESIGN.md)，保留 V1 信封。营销以原活动、优惠行、资金承担方及退款业务号去重，不能按两个不同 eventId 累加两次。

| 商品 | 原价（分） | 冻结优惠（分） | 已付（分） | 仅退 A 时退款 / 冲正（分） |
| --- | ---: | ---: | ---: | ---: |
| A | 6000 | 720 | 5280 | 5280 / 720 |
| B | 4000 | 480 | 3520 | 0 / 0 |
| 合计 | 10000 | 1200 | 8800 | 5280 / 720 |

1. 优先使用签价时按行、优惠来源及出资方冻结的分摊。若仅有行总额，先与营销签收补充分摊规则。按合格金额权重分配整数分，向下取整后按余数降序、稳定行号升序分配剩余分，禁止超过行上限。无法还原历史分摊时转人工，不按当前活动重算。
2. 同价同优惠的可分单位按原数量 Q、冻结金额 A、累计已退数量 q 计算累计目标 floor(A × q / Q)，当次差额为新旧累计目标之差，最后一次清尾差。使用精确整数运算。不同优惠单位按原单位明细逐件冲回。纯金额退款另用已签收的金额比例规则，禁止同时套用数量和金额规则。
3. 申请锁定组件及在途额度；成功才冲正，永久失败释放相应占用。并发部分退款按组件串行核算，乱序按累计证据和权威明细恢复。退款本金不得超过原实付，补贴、积分和券分别守恒。异常收款补偿不生成正常营销冲正。
4. 首期建议沿用原优惠，不追溯重算满减门槛。是否退券、积分过期或负债、商户与平台各自承担额、运费和税费可退性须按签约策略冻结；未签收的组合禁用自动冲正。手续费按[财务设计](PAYMENT_RECONCILIATION_DESIGN.md)独立处理。核验全退后各承担方累计冲正等于可冲正额。

## P10 交易侧完成凭据

V067 增加独立凭据表。交易中心只确认外部成功处理的凭据，不能据此推断银行到账、发放资格或下游会计分录正确。未配置主体时全部拒绝，启用某一方须在 API 配置该方 JWT 签发方和主体的 `Checks.hash(issuer, subject)`，并签发 `trade.settlement.confirm`。三方身份不能相同。租户来自已验签令牌。

| 消费方 | 配置 | 收款动作 | 成功退款动作 |
| --- | --- | --- | --- |
| 权益中心 | TRADE_SETTLEMENT_BENEFIT_KEY | GRANT 或 NO_CHANGE | RECLAIM 或 NO_CHANGE |
| 营销 | TRADE_SETTLEMENT_MARKETING_KEY | REDEEM | REVERSE |
| ERP | TRADE_SETTLEMENT_ERP_KEY | POST | REVERSE |

### 确认顺序

1. 按来源、租户、eventId 记录可靠收件，同事件异正文应隔离。只对正常支付和正常成功退款调用 `GET /internal/v1/settlement-receipts/{eventId}`。交易侧从本地 Outbox 严格解码，退款预占和释放不产生凭据。成功退款的变更通知与成功通知返回相同业务依据。
2. 核对原业务号 reference、订单版本、币种、当次本金 amountMinor 和累计成功退款本金 cumulativeRefundedMinor。金额为最小单位十进制字符串。只要已有 voucherNo，核对本方原凭据后结束。无凭据只表示尚未收到确认，不证明外部尚未执行。权益方先核实当前资格与已追回数量，过期资格不能因回放补发。未产生权益变动时也记录 NO_CHANGE 决策凭据。
3. 营销仅接受原试点签价机器主体和 QUANTITY_V1 订单。subsidyMinor 取冻结优惠或原成功退款逐行冲正合计，零额也需确认。分摊缺失停止确认，按原退款号查 [退款分摊接口](openapi.json)。禁止按当前余额重算。
4. 消费方按租户、业务域、reference 唯一约束保护本地业务效果，将执行结果和待回传记录一起提交。使用同一路径 POST 回传 basisHash、effect、voucherNo。凭据行号在本租户本消费方内永久唯一，不传买家信息、签名、凭证正文。ERP 合并记账须按业务事实分配独立凭据行号。交易侧追加凭据和操作审计在同一事务内完成。
5. 成功后再提交消费位点，或由已经可靠落库的待回传任务接续。响应丢失时按原事件号读取，必要时重发相同正文。409 STATE_CONFLICT 时先补齐收款和较早的成功退款，按累计本金连续性判断缺口，非资金变更可以跳过订单版本。摘要冲突、凭据复用必须隔离复核，禁止换号重做。原事件不可用时停止自动处理，核查来源及保留期。

三方按各自进度确认，任何一方故障都不回写订单、收款、退款或其他消费方进度。真实消费者的本地幂等、积压回放、权益追回策略、营销账本及 ERP 凭据核验仍须独立签收。
