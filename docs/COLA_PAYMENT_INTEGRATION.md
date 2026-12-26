# COLA 状态机与支付宝、微信支付、随行付接入方案

2026-12-23 · 方案草案 · 代码基线 `5baf3f7` · 适用于交易中心 Java 21 模块化单体

**建议先在支付尝试上验证 COLA，再按商户逐一开放渠道。** 首个交付目标是测试买家能扫码、查单、看到订单确认，再完成部分退款和账单核对。本文未修改接口、依赖或数据库，未开通商户、发送资金请求或批准生产切流。

[现状](#1-现状与边界) · [交互](#2-一笔交易如何完成) · [迁移规则](#3-cola-如何参与决策) · [渠道](#4-渠道合同) · [接口](#5-接口与收银台) · [数据](#6-数据与兼容) · [实施](#7-实施顺序) · [验收](#8-验证与放量)

## 1. 现状与边界

首期按境内人民币、单笔订单单收款主体、商户展示二维码、用户扫码规划。支付宝直连、微信支付直连、随行付聚合接入分别登记。签约产品、主体模式或终端不同须新增能力配置。暂不承诺服务商代收、二清、分账、跨境、代扣、红包或统一多店结算。前端、商城、营销系统只消费交易事实。商城报价试点遵循[原合同](CHECKOUT_PILOT.md)，不在两个系统同时发起扣款。

| 现有代码或契约 | 保留 | 本次拟改造 |
| --- | --- | --- |
| [PaymentController](../transaction-server/src/main/java/com/lrj/trade/server/PaymentController.java)、[OpenAPI](openapi.json) | 本人创建支付、查询支付、申请及查询退款，写入使用幂等键 | 新增本人收银台读接口及隔离的渠道通知入口 |
| [PaymentService](../transaction-payment/src/main/java/com/lrj/trade/payment/PaymentService.java)、[PaymentMapper](../transaction-payment/src/main/resources/mapper/payment/PaymentMapper.xml) | 意图、尝试、原请求号、原子入队和 SQL 前置条件 | 新增渠道单号映射，迁移前调用支付尝试决策器 |
| [支付恢复](PAYMENT_RECOVERY_WORKER.md)、[风险门禁](PAYMENT_RISK_GATE_PLAN.md) | 短事务许可、租约令牌、事务外网络、默认 WAIT | 实现渠道适配器，持久化扫码参数，增加每渠道并发与超时预算 |
| [支付回调](PAYMENT_CALLBACK_INBOX.md)、[PaymentObservationService](../transaction-payment/src/main/java/com/lrj/trade/payment/PaymentObservationService.java) | 密文 Inbox、收款唯一性、账本、订单库存及首单确认、异常补偿 | 从渠道原文验签并映射内部证据，保留迟到收款 |
| [原渠道绑定](PAYMENT_CHANNEL_BINDING.md)、[退款恢复](REFUND_RECOVERY_WORKER.md)、[退款回调](REFUND_CALLBACK_INBOX.md) | 审批、额度、原商户、原扣款号、原渠道退款与查询 | 对接真实退款 API，补退款通知及账单差异回查 |

基线已具备适配接口和持久任务。适配器缺失返回不可用，风控没有有效 ALLOW 时不能首次下单或补建。启动测试需要显式注册隔离测试商户和测试风控提供方，生产配置禁止加载测试实现。复用现有 MySQL、Mapper XML、Outbox、数据库任务和应用装配。首期不增加独立支付微服务、分布式锁或新消息中间件。

## 2. 一笔交易如何完成

下单请求、渠道通知和定时恢复都是事件来源。COLA 在服务处理事件时同步执行规则，既不轮询也不持有每笔订单的运行实例。

~~~mermaid
sequenceDiagram
    participant B as 买家
    participant T as 交易 API
    participant D as MySQL
    participant W as 恢复与回调 Worker
    participant P as 渠道
    participant I as 通知入口
    participant C as COLA
    B->>T: 创建支付 + Idempotency-Key
    T->>D: 锁单并写意图、尝试、渠道映射、恢复任务
    T-->>B: 202 + paymentNo
    W->>D: 领取任务并重查订单、风险和租约
    W->>C: PREPARED + SUBMIT
    W->>D: 提交 UNKNOWN 与 submitted_at
    W->>P: 事务外按冻结单号下单
    P-->>W: 扫码参数或未知
    W->>D: 条件保存短期扫码参数
    B->>T: 查询本人收银台
    T-->>B: 返回有效二维码或处理中
    B->>P: 扫码付款
    P->>I: 异步通知
    I->>D: 验签和归属核对后提交密文 Inbox 与任务
    I-->>P: 提交成功后按渠道协议应答
    W->>D: 锁定原订单、意图与尝试，去重并分类
    W->>C: 输入当前状态与可信收款事实
    W->>D: 同事务写收款、账本、业务结果、Outbox 与任务完成
    B->>T: 查询支付及订单
    T-->>B: 返回已提交的本地结果
~~~

- 通知先于下单响应时，已落库的映射用于定位原尝试。扫码参数晚到只能被丢弃，不能覆盖终态。客户端回跳只刷新查询。
- 回调丢失或创建超时，由 PAYMENT_RECOVER 按原号 QUERY。认证查询与回调进入相同可信证据入口。网络超时、普通查无此单和二维码过期均不能释放库存或换渠道再扣。
- 用户取消或订单到期触发关闭屏障。只有本地可证明从未提交且未来已禁止提交，或渠道确认永不可支付，才能按原规则释放。关闭中若先确认正常收款，按实收处理；已关闭后仍收到资金，保留异常收款并走补偿。
- 退款独立于收款。申请时冻结额度和商品分摊，按政策审批；REFUND_RECOVER 用原绑定发起或查询，RefundInboxService 持久接收，REFUND_CALLBACK 原子更新资金、组件、订单财务状态和事件。多笔部分退款共享原收款上限，未知期间保持占用。

## 3. COLA 如何参与决策

在父 POM 的 dependencyManagement 锁定 `com.alibaba.cola:cola-component-statemachine`，仅试点模块直接引用。先以 [4.3.1 发布源码](https://repo.maven.apache.org/maven2/com/alibaba/cola/cola-component-statemachine/4.3.1/cola-component-statemachine-4.3.1-sources.jar) 做行为基线，实施时核对维护、安全公告、许可证、依赖收敛和 Java 21 测试后锁版。仅使用独立组件。不同领域独立建模，禁止公共模块暴露厂商类型。

### 第一个改造单元

在 transaction-payment 增加 PaymentAttemptPolicy、LegacyAttemptPolicy 和 ColaAttemptPolicy。启动时按规则版本构建一次，机器 ID 如 trade.payment.attempt.v1，检查重复注册和多 Spring 测试上下文。使用稳定状态码和事件码。每次创建独立输入快照，包含租户、尝试号、旧状态、版本、风险许可、提交屏障、证据分类及关闭标记。日志只写脱敏标识。

| 对象 | 当前状态 + 事件 | 前提与结果 |
| --- | --- | --- |
| 支付尝试 | PREPARED + SUBMIT | 风险 ALLOW 有效、未关单、当前活动尝试且提交许可有效，转 UNKNOWN。保留先提交再调用的顺序 |
| 支付尝试 | PREPARED / UNKNOWN + RECEIVED | 可信新收款，按既有规则记 SUCCEEDED。是否允许确认订单由收款分类单独决定 |
| 支付尝试 | PREPARED + LOCAL_CLOSE | 未提交且关闭屏障成立，转 CLOSED |
| 支付尝试 | PREPARED / UNKNOWN + VERIFIED_CLOSE | 原尝试具备可靠关闭证据，转 CLOSED。已成功不能回退 |
| 支付尝试 | UNKNOWN + 查询未定 | 保持 UNKNOWN，返回等待并继续原任务；不当作非法迁移 |
| 支付尝试 | CLOSED + 迟到收款 | 保持 CLOSED，记录 AFTER_TERMINAL 资金和补偿任务，不丢弃证据 |
| 支付意图 | READY + 建立活动尝试 | 转 PENDING。可靠关单后按订单关闭屏障进入 CLOSED 或回 READY |
| 支付意图 | PENDING / REVIEW + 正常收款 | 保证唯一成功收款指针，转 SUCCEEDED。异常按现有条件从 READY / PENDING 转 REVIEW |
| 订单 | PENDING_PAYMENT / CLOSING + 正常收款 | 仅未付且金额、币种、归属匹配时转 PAID；履约仍归订单域 |
| 退款 | PENDING_APPROVAL + 同意 / 拒绝 / 过期 | 分别到 READY / REJECTED / EXPIRED。免审按原策略进入 READY |
| 退款 | READY + 提交；SUBMITTED + 可信结果 | 先到 SUBMITTED。成功到 SUCCEEDED，只有永久失败证据 FAILED_FINAL 可到 FAILED，未知保持占用 |

表中大写事件为规则提案或内部证据类型，未新增外部事件。第一期仅接管支付尝试，意图、订单和退款只做特征测试。订单财务维度仍独立表示部分退款、全部退款。完整行为以现有 Mapper、服务及回归测试为准。

### 决策与数据库写入

1. PaymentDispatchService、OrderResolutionService 和 PaymentObservationService 在各自原事务、锁顺序内取得最新快照。先识别重复事实和异常实收，再调用决策器。禁止从回调报文直接指定目标状态。
2. `builder.externalTransition().from(...).to(...).on(...).when(...).perform(...)` 注册规则。Guard 只读快照，Action 只生成当前调用的局部执行计划。禁止数据库写入、渠道访问、发消息或修改共享对象。
3. `fireEvent(current,event,context)` 无匹配可能返回原状态。显式区分 APPLY、DUPLICATE、WAIT、REJECT、REVIEW。未命中不能推断重复成功。成功后的第二笔不同渠道流水仍要记 EXCESS，金额币种不符记 AMOUNT_MISMATCH，关闭后收款按 AFTER_CLOSE / AFTER_TERMINAL 处理。保留 REFUND_COMPENSATE 和人工审批。
4. 应用服务沿用原 SQL 条件，增加或核对租户、旧状态、预期版本、活动尝试与屏障条件。预期单行写入须检查影响行数，零行回滚后重读，识别重放或冲突。异常实收的终态保持走显式分支。资金、事件和租约完成仍在原事务边界。过期工作节点不能完成新租约，收到的可信渠道证据仍可独立持久接收。
5. 模式 LEGACY → SHADOW → ENFORCE 按租户和规则版本开关。影子只比对同一输入上的结果、目标、原因和计划，旧实现唯一写入。差异留脱敏样本并阻断扩大。强制模式故障回滚本次事务，禁止在同一次调用中切换实现重做副作用。

## 4. 渠道合同

首期建议按支付宝、微信支付、随行付顺序验证。若签约先后变化，可独立调整。渠道代码是内部提案，SDK 只在适配器内使用，生产凭据不进入仓库。其他渠道复用同一套接入清单。

| 能力 | ALIPAY_QR · 支付宝 | WECHAT_NATIVE · 微信支付 | SXF_QR · 随行付 |
| --- | --- | --- | --- |
| 支付产品 | 当面付预创建，AlipayTradeApi.precreate，取 qr_code | 直连商户 NativePayService.prepay，取 code_url | 候选聚合主扫，须确认签约产品、机构与子商户层级、码类型 |
| 支付定位 | out_trade_no ↔ trade_no | out_trade_no ↔ transaction_id | 固化机构订单号、商户订单号与平台流水映射，字段名待签收 |
| 查单 / 关闭 | AlipayTradeApi.query / close | queryOrderByOutTradeNo / closeOrder | 要求原号查单及可靠关闭证明；无此能力时禁用自动释放 |
| 退款 / 查询 | AlipayTradeApi.refund，固定 out_request_no；AlipayTradeFastpayRefundApi.query | RefundService.create / queryByOutRefundNo，固定 out_refund_no | 核实原流水、部分退款上限、异步终态、原号查询 |
| 通知 | 按签约通知格式验签，核 app_id、seller_id、交易号与总金额。退款优先查单确认 | 校验微信支付签名头与原始请求体，按 APIv3 解密资源，核 appid、mchid、订单号、金额及币种 | 获取正式签名串样例、字符集、密钥轮换、通知重试、成功应答原文后联调 |
| 终态映射 | TRADE_SUCCESS / TRADE_FINISHED 核对后可确认收款。TRADE_CLOSED 还要排除已付后全退 | SUCCESS 核对后确认收款。NOTPAY、USERPAYING 等继续核实；已退款不能视作从未支付 | 建立经渠道签收的码表；未映射值只记录并查单，不自行推定终态 |
| 金额 | 内部整数分与十进制元字符串精确互转，拒绝隐式舍入 | 按整数分，核对订单总额和币种，区分付款人实付与订单总额 | 金额单位、优惠口径、精度、手续费与结算日待确认 |

**渠道准入材料。** 每家登记产品版本、应用与商户归属、测试环境、正式域名、签名和密钥引用、回调地址、证书轮换、请求号长度与字符集、时区、限流、查单窗口、幂等有效期、关单后能否复活、退款失败终局证明、对账文件与支持联系人。记录协议版本和脱敏联调凭据。默认 `supportsSafeCreateReplay() = false`。普通不存在、超时、HTTP 成功和渠道受理均不足以开启重放。支付与退款能力分开认证。

**随行付交付边界。** 当前未取得本商户可核验的产品协议。先交付禁用的渠道配置、契约夹具与模拟服务；拿到正式文档和测试商户后填齐上表，至少跑通支付、重复通知、超时查单、关单竞争、部分退款、退款查询和账单核对。未通过的能力不对外展示。聚合渠道背后即使使用微信或支付宝，仍走随行付原路查询和退款，不能直接切换成直连商户。

资料依据与实施复核入口（2026-12-23）：

- 支付宝官方 Java SDK 的[交易 API](https://github.com/alipay/alipay-sdk-java-all/blob/master/v3/docs/AlipayTradeApi.md)和[退款查询](https://github.com/alipay/alipay-sdk-java-all/blob/master/v3/docs/AlipayTradeFastpayRefundApi.md)。
- 微信支付官方 Java SDK 的[接入与回调](https://github.com/wechatpay-apiv3/wechatpay-java)、[Native 支付](https://github.com/wechatpay-apiv3/wechatpay-java/blob/main/service/src/main/java/com/wechat/pay/java/service/payments/nativepay/NativePayService.java)和[退款](https://github.com/wechatpay-apiv3/wechatpay-java/blob/main/service/src/main/java/com/wechat/pay/java/service/refund/RefundService.java)。
- [随行付官网](https://www.suixingpay.com/)仅作机构入口。接口地址、字段和验签方式以签约分配文档为准。以上链接不代表已获得任何商户权限，实施时固定实际 SDK 版本和协议快照。

## 5. 接口与收银台

### 买家接口

沿用 `/api/v1/trade`、现有 JWT 主体与租户隔离。支付和退款创建请求均需 Idempotency-Key，同键同参返回原受理结果，异参冲突。客户端只选择获准渠道及预登记的回跳标识，金额取订单快照。

| 方法与相对路径 | 变化 | 契约 |
| --- | --- | --- |
| POST /orders/{orderNo}/payments | 保留 | 传 channelCode、returnUrlId，202 表示受理，返回 PaymentView |
| GET /payments/{paymentNo} | 保留 | 本人查看本地支付结果，不触发渠道下单 |
| GET /payments/{paymentNo}/checkout | 新增 | 200 返回当前有效展示动作，202 等待生成，409 已关闭、已支付或当前不可展示；无权访问按既有资源隐藏规则处理 |
| POST /orders/{orderNo}/refunds | 保留 | amount、items、reason 按原合同校验，202 仅表示申请已受理 |
| GET /refunds/{refundNo} | 保留 | 查看审批与退款结果 |

新增接口的 200 示例，value 为占位值，禁止将真实码写入文档、截图或日志。

~~~json
{
  "paymentNo": "EXAMPLE",
  "action": "DISPLAY_QR",
  "value": "<short-lived-qr-payload>",
  "expiresAt": "2027-01-01T00:05:00Z"
}
~~~

仅本人且租户、渠道、活动尝试、版本、订单可支付与过期时间均满足才解密返回。Cache-Control 设置 no-store。前端在本地绘码，不调用外部制码服务，不直接执行返回内容。202 遵循 Retry-After 退避；二维码到期或页面刷新后查询原支付进度，不自动创建另一笔。新接口同步 OpenAPI、鉴权路径、客户端 SDK 和浏览器测试。

[现有 Reply](../transaction-payment/src/main/java/com/lrj/trade/payment/PaymentChannelAdapter.java) 只能表示渠道结果与资金证据，[PaymentView](../transaction-payment/src/main/java/com/lrj/trade/payment/model/PaymentView.java) 也没有展示材料。建议给 Reply 增加可选 CheckoutAction，保留二参构造，限定 CREATE + PENDING 才可携带。PaymentChannelService 在返回 PENDING 前经独立短事务保存动作。若写失败或进程在网络返回后崩溃，按原号查单；不能恢复二维码时等待原单可靠关闭，再允许新尝试。不能把二维码塞入交易号或成功证据。

### 对外通知

拟新增 `POST /callbacks/v1/{provider}/{bindingRef}/{kind}`，provider 仅 alipay、wechat、sxf，kind 仅 payment、refund。只开放已验证组合。bindingRef 是不含凭据的不可猜测路由标识，只定位候选配置。SecurityConfiguration 单列精确 POST 匹配和渠道认证链，禁止放开整个业务路径。同步网关转发、请求大小、限流、超时和日志脱敏。

1. 保留原始字节与必要签名头，限制体积、字段数和重复参数。支付证据现有限制 65536 字节，按各接收端更严约束执行。根据固定配置选择 SDK，验签、按需解密、防重放，禁止信任外部传入 tenant、success 或公钥地址。
2. 反查冻结映射，核对渠道、应用、商户、原单和金额。验签失败拒绝；身份或单号归属不清则隔离告警。已验证且归属明确的金额冲突保留原始事实走异常处理，不能改写成预期金额。
3. 转成 VerifiedPaymentCallback（RECEIVED / CLOSED）或 VerifiedRefundEvidence（SUCCEEDED / FAILED_FINAL），交给 PaymentCallbackService.accept 或 RefundInboxService。缺少必填证据时先认证查单，禁止伪造时间、交易号或失败证明。待定通知仅持久唤醒查询。
4. 同一渠道事件号同摘要重放幂等成功；同号异文按原 Inbox 规则隔离并查单。对每次主动查询分配稳定的本次观测 ID，与回调 ID 分命名空间。不同通知号或查单命中同一流水，由收款或退款唯一约束再次去重。
5. 仅持久接收提交后返回渠道约定成功应答。支付宝支付异步通知按签约协议回纯文本 success，微信支付按协议回 200 或 204，随行付应答待确认。持久化失败返回可重试结果并告警。浏览器回跳、通知接收和业务入账三个时点分别记录。

## 6. 数据与兼容

采用增量 Flyway，当前基线最高 V054，实施时取最新空闲版本。以下是拟新增结构，优先复用已有等价列。每表每列中文注释，手写 SQL 放所属模块 Mapper XML。

| 归属与建议表 | 关键字段及约束 |
| --- | --- |
| 支付 / tc_channel_request_map | tenant_id、channel_id、channel_code、channel_merchant_no、operation、internal_no、external_no、binding_version、created_at。租户内操作与内部号唯一；渠道环境、渠道、外部商户、操作与外部号唯一，支持回调反查。环境共库时显式增加 environment |
| 支付 / tc_payment_checkout_action | tenant_id、attempt_id、version、action_type、ciphertext、key_version、expires_at、created_at。租户与尝试唯一，过期索引供清理。按当前活动尝试条件写，终态禁读 |
| 各域迁移审计 | 优先复用操作审计，缺口再加决策记录。保存租户、对象号、旧版本、事件、原因、规则版本、来源证据引用、决策结果和追踪号。不得依赖审计表防重复扣款 |

内部 requestNo 当前形如 REQ- 加 UUID，不能假设符合所有渠道限制。新尝试在首次派发前同事务生成受渠道长度约束的外部单号，冲突重试只允许发生在首次对外提交之前。退款以独立操作类型和原退款号映射。支付与退款适配器从内部计划定位不可变映射；计划缺租户或绑定标识时由调用层扩展类型并保留既有构造契约。回调与查询证据先还原内部编号再交给现有校验。既有在途请求仅允许从可核实原记录回填，禁止重新编号。

渠道配置与凭据版本分离。保留原 channel_id、商户、应用、产品、密钥版本和币种绑定；历史退款必须走 PaymentChannelBindingPort。密钥通过受控引用加载，支付签名、平台验签、回调密文保护分开轮换，旧版本保留至历史查询、退款和积压证据处理完成。缺配置时停止新单并告警，禁止换商户续跑。对外网络使用固定域名、证书验证和受限出口。原始通知、二维码、密钥、完整付款人信息不得进入指标和普通日志。

## 7. 实施顺序

每行作为独立可回退的变更。先合并默认关闭的能力，启用渠道与接管状态机分开发布，便于区分协议故障和规则差异。

| 批次与负责人 | 改造清单 | 完成条件 |
| --- | --- | --- |
| P0 交易后端、测试、渠道运营 | 从 PaymentMapper、PaymentObservationService、OrderResolutionService 和退款 SQL 提取状态矩阵；收集三方签约资料；建立模拟渠道和脱敏回放夹具 | 原实现基准通过；每个未确认能力明确禁用；拿到首家测试商户前可做本地验证 |
| P1 支付域 | 增加 COLA 依赖、决策器、特征测试和 SHADOW 开关；覆盖全部尝试写入口 | 合法、非法、重复、竞争、未知结果全覆盖，影子不产生第二次写入，差异为零 |
| P2 支付域、服务端、客户端 | 新增映射及展示动作迁移；扩展 Reply；落地 checkout、渠道通知认证、测试风控与本地收银页 | 模拟下单、扫码、通知、查单、关单可复现；验证迁移前旧数据及旧版客户端兼容 |
| P3 支付宝接入组 | 新增 AlipayPaymentAdapter、AlipayRefundAdapter、通知转换器；完成预创建、查关单、退款及退款查询 | 授权测试环境跑通正常、断连、双通知、部分退款和首份账单核对，缺外部环境只标模拟通过 |
| P4 微信支付接入组 | 新增 WechatNativePaymentAdapter、WechatRefundAdapter；配置商户签名、平台验签、证书轮换、APIv3 解密 | 同 P3，另测验签材料轮换、重放、金额单位和退款通知乱序 |
| P5 随行付接入组 | 依据签收协议实现 SxfPaymentAdapter、SxfRefundAdapter 与报文转换器 | 通过同一参数化渠道测试集并完成聚合渠道原路退款、子商户隔离、对账验证 |
| P6 测试、运维、财务 | 对接渠道账单、灰度、告警与回退演练。分批评估订单、意图、退款是否也迁移 COLA | 每个渠道单独签收，留存差异清单和回退证据；禁止把测试通过当作生产授权 |

P1 与 P2 均依赖 P0，可独立验证。P3 至 P5 共用 P2 合同，各自准入；首家渠道可先完成 P6，无须等待另外两家。新增渠道只需实现适配器、证据转换、能力配置和契约测试。若出现新的资金语义，先评审领域合同，不在公共服务增加渠道名称分支。

## 8. 验证与放量

### 必测场景

| 输入或故障 | 验收断言 |
| --- | --- |
| 同键并发创建、异参重试、跨租户读码 | 同一业务只建一次尝试，冲突拒绝，外租户无法读取或覆盖 |
| 风险 WAIT、DENY、许可过期、重复渠道代码 | 未获许可绝不 CREATE；重复实现阻止启动，缺实现不换路 |
| 同通知重复 20 次，查单与通知竞争，两个 Worker 同时处理 | 一笔真实流水仅一份收款、一次账本效果和一次订单确认。Outbox 重投后下游业务效果仍一次 |
| 支付与关单并发、取消后迟到、第二笔交易号、金额不符 | 正常收款不被关闭覆盖；异常资金保留并生成唯一补偿任务，无重复发货 |
| 伪签名、被改金额、错误应用与商户、错密钥、超大包 | 拒绝或隔离，不产生虚假支付；摘要冲突可追溯 |
| 提交 UNKNOWN 后宕机、渠道受理后断连、二维码保存失败 | 恢复使用原号；无安全重放合同不补建，未知期间不释放库存 |
| Inbox 提交后应答丢失、租约接管、旧节点晚到、历史密钥轮换 | 重试可重读，旧节点无权提交业务变更，可信证据不丢失 |
| 部分退款并发、拒审、审批过期、重复退款成功、先通知后查询 | 退款成功加未决占用不超过可退上限，终局失败才释放已提交占用，不改原收款事实 |
| 回退旧规则、冻结渠道、历史部分退款 | 停止新单后原单仍能验签、查询、收款、原路退款和对账 |

### 仓库验证与证据

每批补充领域单测、适配器契约测试、真实隔离 MySQL 并发测试。重点复用 PaymentChannelContractTest、PaymentChannelBindingTest、PaymentRiskProviderContractTest、RefundChannelContractTest、CallbackProtectionTest、FoundationTest、OpenApiTest、MapperContractTest。新增决策矩阵、通知验签、跨租户收银台和回退用例。按仓库要求运行：

~~~bash
python3 scripts/verify-compose-config.py
bash scripts/verify.sh
bash scripts/verify-multi-instance.sh
~~~

全量入口需要 Docker。浏览器验证扫码参数展示、刷新、过期及回跳；外部测试环境另留脱敏请求编号、应答、回调时间、库存变化、账本与退款结果。分别记录本地模拟、签约测试环境、生产验证，三者不可互相代替。

### 放量与故障处置

- 建议门槛：覆盖一轮完整日切和账单核对，影子未解释差异、重复记账、跨租户暴露、超额退款均为零。逐渠道按测试租户 → 获批单商户限额 → 分批扩围。每次扩大前核对可用额度、延迟、错误率、积压和人工处理能力。生产商户、金额上限、告警阈值及切流时间须另行批准。
- 按渠道、动作和结果分类采集决策差异、验签失败率、未知尝试最老年龄、入账延迟、回调积压、退款在途金额、租约丢失和账单差异。单号仅用于受控追踪，禁止高基数指标。每日按渠道商户、币种、账期分别勾对交易号、退款号、金额、手续费；缺单先查证，差异进入复核，禁止自动改账抹平。
- 规则偏差立即将该范围切回 LEGACY。渠道异常先停止该渠道新尝试与新 CREATE，保留历史通知、QUERY、可靠关闭、原路退款和对账。凭据疑似泄露则先禁用受影响凭据和不可信通知，隔离待核实事件，恢复认证后补查。不能通过切换支付路由处理原未知交易。
- 回退前核对未决尝试、退款占用和积压。保留新增表、映射、历史配置及解密能力。旧版本不能读取新证据时保留兼容消费者处理完积压再降级。执行恢复后重新核对账本、库存和对账差异，留存审批与审计记录。
