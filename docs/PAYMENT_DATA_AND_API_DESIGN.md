# 支付数据模型、API 与运营端改造

P4 更新。第 5 节的 GET /internal/v1/refunds/{refundNo}/allocations 已按[逐行分摊合同](CHECKOUT_PILOT.md#退款分摊合同)落地，见 [OpenAPI](openapi.json)。其他提案继续按各阶段进度判断。

> 2026-12-26 实施增补见 [P2 收银台](PAYMENT_CHECKOUT.md)。V056、扫码展示、支付通知接收与 SDK 已有仓内实现。以下是原评审稿，示例中的 action 以当前 OpenAPI 的 nextAction 为准。

[原方案](COLA_PAYMENT_INTEGRATION.md) · [渠道](PAYMENT_CHANNEL_DESIGN.md) · [实施计划](PAYMENT_IMPLEMENTATION_PLAN.md) · 基线 a4381c7

本文是评审稿，新增表和接口尚未上线。已有 HTTP 以 [OpenAPI](openapi.json) 和 [PaymentController](../transaction-server/src/main/java/com/lrj/trade/server/PaymentController.java) 为核对入口。JSON 使用虚构示例值。

## 1. 复用与增量数据

沿用 [V007](../transaction-server/src/main/resources/db/migration/V007__payment_core.sql) 的 tc_merchant_channel、tc_payment_intent、tc_payment_attempt 和收款账本。按租户、订单唯一约束支付意图，一次只有一个活动尝试。内部 requestNo 保留原格式，绝不按渠道长度截断。回调沿用 tc_payment_callback 和 tc_refund_callback。所有新表采用 InnoDB、二进制区分大小写的编码、UTC 毫秒时间、表列中文注释。主键 id 和 tenant_id 为 BIGINT UNSIGNED，created_at 为 DATETIME(3)，默认非空。以下为建议字段，类型长度在厂商样例验证后冻结。

| 新表 | 字段与含义 | 约束与检索 |
| --- | --- | --- |
| tc_channel_profile_version | channel_id、binding_version 为无符号大整数；binding_ref VARCHAR(64) 不透明通知路由；environment VARCHAR(16)、app_ref 和 credential_version_ref VARCHAR(255)、product_code VARCHAR(64)；配置不可变 | 唯一 (tenant_id,channel_id,binding_version) 和全局唯一 binding_ref；复合外键指向原渠道。活动版本经独立受审配置选择，旧绑定只用于历史请求 |
| tc_channel_request_map | channel_id、binding_version 同上；environment VARCHAR(16)、channel_code VARCHAR(64)、channel_merchant_no VARCHAR(255)、operation VARCHAR(16) 取 PAYMENT 或 REFUND、internal_no VARCHAR(96)、external_no VARCHAR(128) | 唯一 (tenant_id,operation,internal_no)；唯一 (environment,channel_code,channel_merchant_no,operation,external_no)；复合外键绑定配置版本；禁止更新路由 |
| tc_payment_checkout_action | attempt_id、version 无符号大整数；action_type VARCHAR(32)、ciphertext BLOB、key_version VARCHAR(64)、expires_at、updated_at 为 DATETIME(3) | 唯一 (tenant_id,attempt_id)；索引 (expires_at,id)；复合外键绑定本租户尝试。密文封装随机数与认证标签，绑定租户、尝试、动作和有效期 |
| tc_payment_transition_audit（仅已有审计字段不足时） | aggregate_type VARCHAR(32)、aggregate_no VARCHAR(96)、old_version BIGINT UNSIGNED、event_code、reason_code、rule_version、trace_id VARCHAR(64)、decision VARCHAR(16)、evidence_ref VARCHAR(128) 可空 | 查询索引 (tenant_id,aggregate_type,aggregate_no,created_at,id)。不承担资金防重，不存通知原文 |

**配置兼容。** 现有渠道唯一键限定同租户商户、代码、币种只能有一个绑定，渠道代码和外部商户全局唯一。首期环境分库。轮换时追加配置版本，不能重复插入商户绑定。下单时冻结版本和外部单号；提交前若版本已禁用，停止派发。退款按原收款绑定解析，确保 [PaymentChannelBindingService](../transaction-payment/src/main/java/com/lrj/trade/payment/PaymentChannelBindingService.java) 与新映射一致。无法核实旧绑定时隔离，禁止自动选择最新密钥或商户。

**迁移步骤。** Flyway 从合并时最新版本顺延，先验外键类型、索引字节长度、读写权限和执行计划，再增表。上线兼容读写后以租户及主键游标核对存量映射。可证明的记录按原号幂等回填；冲突或不可证明的在途单冻结新增尝试，保留旧查询。比对数量、金额与抽样原号后逐渠道启用。回滚关闭新增入口，保留表、旧版本配置和新证据消费者。过期展示密文按索引小批清除，资金与审计证据按独立保留制度处理。所有业务 SQL 置于所属 Mapper XML。

## 2. 买家接口

基址 /api/v1/trade。沿用会员 JWT；租户与用户从认证上下文推导。两个 POST 均需 Idempotency-Key，同键同参重放原受理，异参冲突。服务端核对应付及可退上限。编号按字符串传输，金额为整数分，禁止前端从浮点数推算。

| 方法与相对路径 | 参数与返回 |
| --- | --- |
| POST /orders/{orderNo}/payments | PaymentInput，仅 channelCode、returnUrlId。202 PaymentView，记录 paymentNo 用于后续查询 |
| GET /payments/{paymentNo} | 200 PaymentView，status 为意图，attemptStatus 为尝试。查询不得触发新支付 |
| GET /payments/{paymentNo}/checkout（拟新增） | 200 有效展示、202 等待、409 不可展示。仅当前可支付订单、本人、活动尝试、有效版本且未过期才解密 |
| POST /orders/{orderNo}/refunds | RefundInput，必填 amount、items 和 reason。1 至 100 个组件，原因 1 至 255 字符。202 RefundView |
| GET /refunds/{refundNo} | 200 RefundView。读取 status、approvalRef、policyVersion、items 和 version，不得以受理结果展示退款成功 |

支付请求与部分退款请求示例，分别提交。退款商品行 ID 必须来自原订单。

~~~json
{"channelCode":"WECHAT_NATIVE","returnUrlId":"MEMBER_WEB"}
~~~

~~~json
{"amount":1200,"items":[{"componentType":"GOODS","orderItemId":"123","quantity":1,"amount":1200}],"reason":"退回一件商品"}
~~~

收银台 200 响应示例：

~~~json
{"paymentNo":"EXAMPLE","action":"DISPLAY_QR","value":"<ephemeral-qr-value>","expiresAt":"2027-01-01T00:05:00Z"}
~~~

202 拟返回以下进度，附 Retry-After。前端遵守退避，页面隐藏暂停，超时只提供刷新原单。所有展示响应带 Cache-Control: no-store。终态或二维码过期时清空码，查原支付号；不能通过刷新页面换号。

~~~json
{"paymentNo":"EXAMPLE","status":"PENDING","action":"WAIT"}
~~~

**合同差异。** 基线 Java 的 [PaymentView](../transaction-payment/src/main/java/com/lrj/trade/payment/model/PaymentView.java) 和 [RefundView](../transaction-refund/src/main/java/com/lrj/trade/refund/model/RefundView.java) 含 businessNo，OpenAPI 同名 schema 尚未列出。实施前用真实序列化样例核实是否输出，补合同和旧 SDK 兼容测试。收银台独立 DTO，禁止直接扩展严格校验的旧响应传二维码。

## 3. 通知与错误处理

新增 POST /callbacks/v1/{provider}/{bindingRef}/{kind}，使用独立渠道认证。只路由已启用的 provider 与 kind，默认拒绝其他路径。保留厂商 Content-Type、原字节、签名头和序列号；基于获准绑定查固定验签配置，不能接受用户提交已验证标志。按协议限制请求大小，支付证据上限 65536 字节。验签后核原商户、原号、流水和归属，交 [支付 Inbox](PAYMENT_CALLBACK_INBOX.md) 或 [退款 Inbox](REFUND_CALLBACK_INBOX.md)。原文只留必要密文。接收失败按渠道协议返回可重试结果，提交成功才应答；异文冲突隔离。

| 现有码或拟新增结果 | 调用方行为 |
| --- | --- |
| CHECKOUT_PILOT_FUNDING_PENDING | 409，等待安装营销回执；无支付意图 |
| PAYMENT_UNRESOLVED | 继续查询原支付，不切换渠道 |
| PAYMENT_ADMISSION_PAUSED、CHANNEL_UNAVAILABLE | 禁止创建，显示渠道暂停，保留旧单查询 |
| ORDER_EXPIRED、PAYMENT_RESOLUTION_PENDING | 停止展示并查询订单关闭进度 |
| REFUND_AMOUNT_EXCEEDED、REFUND_ALLOCATION_INVALID | 刷新可退组件及额度，不自动重交 |
| CHECKOUT_ACTION_UNAVAILABLE（拟新增） | 409，已付、关闭或码过期时仅提示刷新原单 |
| 未认证、无本人权限 | 401 或按既有资源隐藏策略拒绝，不透露订单、渠道和存在性 |

## 4. 运营端与交付要求

- 保留 GET /admin/payment-channels 和 POST /admin/payment-channels。登记沿用 channelCode、channelMerchantNo、currency、credentialRef、returnUrlId、returnUrl。禁止页面回显凭据引用或填写密钥。审核托管版本、域名和商户归属后启用。
- 建议新增 POST /admin/payment-channels/{channelId}:freeze 与 :resume，独立写权限、复核、If-Match、幂等键和变更原因。冻结只停新交易，不阻断可信历史事件。恢复前校验 Worker、风控、凭据、回调和在途差异。
- 控制台按支付号串联意图、尝试、收款、退款、任务、差异案件和脱敏审计。运营可提交只查单申请，财务复核差异，密钥管理员独立操作。禁止手填已付款、已退款和直接重发 CREATE。
- 实施时同步 SecurityConfiguration、网关路由、OpenAPI、transaction-client-sdk 错误码、浏览器及合同测试。核对 [Checkout 试点](CHECKOUT_PILOT.md) 中已存在但未列入当前 OpenAPI 的入口，明确机器合同与公共 SDK 边界。

## 5. 派发快照与扩展 API（88831fc 复审增补，均为提案）

现有 [PaymentDispatch](../transaction-payment/src/main/java/com/lrj/trade/payment/model/PaymentDispatch.java) 只有九个参数。拟在服务端组装不可变的渠道调用快照，沿用原构造与 Mapper 兼容路径；缺少必要值时不允许真实 CREATE。不得将以下对象直接暴露为买家可填写的请求体。

| 内部对象 | 最低字段 | 来源和校验 |
| --- | --- | --- |
| PaymentIdentity | tenantId、orderId、attemptId、requestNo、externalNo、attemptVersion | 当前锁定的订单、尝试和唯一映射；渠道号不截断 |
| PaymentAmount | amountMinor、currency | 原意图冻结的订单应付，核对正整数分及币种 |
| PaymentProduct | productCode、subject、appRef | 签约产品和经脱敏的订单摘要，不发送完整购物明细 |
| PaymentChannelBinding | channelId、merchant、subMerchant、profileVersion、credentialVersionRef | 原始绑定，子商户按签约必填，独立校验环境 |
| PaymentScene | terminal、sceneCode、必要身份引用 | 认证上下文和渠道能力白名单，扫码无需采集的字段不传 |
| PaymentExpiration | orderExpiresAt、providerExpiresAt、displayExpiresAt | 按订单与渠道限制取有效窗口，展示不得晚于其中任一截止；码过期不是关闭证明 |
| PaymentNotificationConfig | bindingRef、notifyRoute、returnUrlId | 服务端固定 HTTPS 路由和登记别名，异步通知与买家跳转分离 |

**增量数据。** 在第 1 节映射上补充不可变产品、规则版本、配置版本、截止时间及请求摘要。tc_payment_dispatch_guard 建议以 (tenant_id,attempt_id) 唯一，保存 operation、owner_token、lease_until、fence_version、control_version、updated_at；按租户和到期时间索引，令牌只保存必要摘要。取得许可和记录可能已发出的标记同事务，过期不得直接视作未执行。产品矩阵另以配置版本、产品、终端唯一登记；原表的单商户渠道唯一约束保留。仅在已有合同无法表达时新增表。

**展示投影。** 新增 checkout 响应字段 displayStatus、nextAction、retryAfterSeconds，和旧 PaymentView 分离。已确认正常收款优先 SUCCEEDED；可靠关闭为 CLOSED；风险拒绝为 PAYMENT_RESTRICTED，人工案件为 REVIEWING，待评估为 RISK_CHECKING；窗口内有效码为 WAITING_PAYMENT，未决资金为 PROCESSING。拒绝或已过期不返回码，资金查询仍开放。只有可轮询的暂态使用 202，明确拒绝或不可展示使用 409。页面不得依据展示状态记账。

**拟新增接口。** 沿用独立机器授权与管理端最小权限。下列操作均须隔离租户，写操作要求幂等键、版本、原因和审计；管理读响应禁止缓存敏感证据。

| 路径 | 输入、输出与边界 |
| --- | --- |
| GET /internal/v1/refunds/{refundNo}/allocations | 营销机器白名单，按原绑定返回 orderId、refundNo、evidenceVersion、分摊版本、币种、组件、原行、退回数量、实退分和出资方冲正分。无权隐藏资源；版本未齐返回 409，禁止据此默认零优惠 |
| GET /api/v1/trade/admin/orders/{orderNo}/timeline | 聚合本租户收款、退款、任务、履约和对账摘要，按时间与稳定编号游标分页；外部不可用单独标记，不把缺数据推断为未付款 |
| GET /api/v1/trade/admin/state-machines/{machineId}/versions/{version} | 返回版本化只读节点、事件、条件名、动作名和图摘要，不含执行脚本 |
| POST /api/v1/trade/admin/payment-channels/{channelId}:freeze 或 :resume | 以 If-Match 校验配置版本，提交 reason、approvalRef 和幂等键，返回新控制版本、生效时间和在途计数。陈旧版本 412，审批冲突 409 |

新增 API 前先检查已有管理查询能否满足需求。错误码建议 CHANNEL_FROZEN、CHANNEL_PROFILE_UNAVAILABLE、DISPATCH_IN_PROGRESS、REFUND_ALLOCATION_PENDING；同时更新 SDK、OpenAPI、权限匹配和错误码兼容测试。收银台不得返回内部风控原因、密钥版本或工作节点标识。
