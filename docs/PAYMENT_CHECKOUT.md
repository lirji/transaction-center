# P2 支付收银台与原号恢复

2026-12-26 · [阶段与问题](PAYMENT_IMPLEMENTATION_PLAN.md) · [状态机](COLA_STATE_MACHINE_IMPLEMENTATION.md) · [HTTP 合同](openapi.json) · [原评审](PAYMENT_DATA_AND_API_DESIGN.md)

## 范围与入口

买家在现有订单上调用 `POST /api/v1/trade/orders/{orderNo}/payments`，携带本人 JWT、原 Idempotency-Key、channelCode 和 returnUrlId。支付意图受理后，将返回的 paymentNo 交给前端路由 `/checkout/{paymentNo}`。这个路由复用 OIDC 和同源 /api 代理，独立于管理菜单，无需 trade.admin。刷新只读取原单。零元订单继续走免支付。真实渠道、生产商户和自动放行风险策略均未启用。

```mermaid
sequenceDiagram
    participant B as 会员
    participant P as 支付服务
    participant W as 恢复任务
    participant C as 渠道适配器
    participant I as 通知收件箱
    B->>P: 受理支付
    P->>P: 同事务锁定活动尝试、产品版本、外部单号和恢复任务
    P-->>B: 202 和原支付号
    W->>P: 风控许可、冻结复核、状态机和租约校验
    P->>P: 提交 UNKNOWN 和 submitted_at
    W->>C: 事务外 CREATE，未定时原号 QUERY
    C-->>P: PENDING 和可选展示动作
    P->>P: 重锁原单，检查版本，首个有效码加密保存
    B->>P: GET 原支付号 checkout
    P-->>B: 200 展示 / 202 等待 / 409 停止
    C->>I: 绑定验签、反查原号、独立提交
    I-->>C: 204 仅确认耐久接收
    I->>P: 回调任务按原资金规则处理
    B->>P: GET 原支付号 checkout
    P-->>B: 正常实收已确认后返回 SUCCEEDED 并清码
```

## 数据和资金边界

- [V056](../transaction-server/src/main/resources/db/migration/V056__payment_checkout.sql) 只增三表。tc_channel_profile_version 由受审流程追加，最大版本供新请求使用。tc_channel_request_map 用内部请求号关联原尝试并引用原配置。原渠道已全局唯一绑定渠道代码和外部商户，因此同租户、渠道、操作、外部号唯一覆盖跨版本冲突。当前隔离扫码合同使用无连字符的随机 UUID，真实厂商单号长度、格式及保留期仍须认证。退款预留操作类型，本期没有创建渠道退款。
- PaymentService 同事务固定原路由。PaymentDispatchService 在原订单、意图、尝试锁内校验风控，使用共享锁复核 ACTIVE 和配置版本，首次提交和原号补建均适用。先冻结则无新许可，先提交则按在途处理。冻结、配置失配或旧单缺映射时禁止新建并交任务 REVIEW。历史查询和关闭不因冻结被改路。任务复核不等于资金异常。原号补建仍要求渠道明确支持安全重放。
- PaymentDispatch 保留旧构造。PaymentRoute 含租户、渠道、原订单及尝试、原外部单号、产品、环境、应用、通知绑定、回跳别名、截止和凭据版本引用。产品必须由适配器 supportsRoute 明确支持。对账 PaymentQueryPlanService 和退款 PaymentChannelBindingService 复用原映射。未知历史绑定不能按最新配置重建。
- PaymentCheckoutService 在网络返回后另开短事务，拒收迟到的非活动、终态或版本错位动作。CREATE 和原号 QUERY 均可带回 PENDING 码，首次有效写入后不可覆盖。tc_payment_checkout_action 复用回调认证加密，独立摘要绑定用途、租户、尝试、版本、外部号、期限。期限取订单与渠道较早值，展示再受当前 ALLOW 有效期约束。过期仅停止展示，不关闭或放弃追款。已付、关闭、冻结、复核、无权限和过期路径不解密。
- PaymentNotificationController 仅开放 `POST /callbacks/v1/{provider}/{bindingRef}/payment`。生产包无默认验签插件。PaymentNotificationVerifier 必须按服务端固定配置唯一解析租户，校验原始字节、签名头、环境和应用。PaymentNotificationService 核对商户并按租户、渠道、版本和外部单号反查，禁止客户端传已验签标志。上限 65536 字节。签名不符或无归属返回 403，超限 413，事件异文冲突 422，接收未提交不得应答成功。现有 PaymentCallbackService 和 Worker 负责幂等及真实收款分类，异常或迟到收款仍按原补偿规则执行。204 是本地模拟协议，P5 逐厂商适配应答与网关限流。

## 客户端合同

`GET /api/v1/trade/payments/{paymentNo}/checkout` 按本人身份查询，返回 Cache-Control no-store。PaymentView 和 RefundView 的 businessNo 已列入 OpenAPI 可选属性，未向旧 DTO 添加扫码内容。SDK CheckoutDecision 只建议展示、等待或停止。

|HTTP|displayStatus|nextAction 与处理|
|---|---|---|
|200|WAITING_PAYMENT|DISPLAY_QR，仅本地渲染 value，到 expiresAt 清除|
|202|RISK_CHECKING、PROCESSING|WAIT，按 Retry-After 与 retryAfterSeconds 较大者查询原单|
|409|SUCCEEDED、CLOSED、PAYMENT_RESTRICTED、REVIEWING、UNAVAILABLE|STOP，立即移除旧码。仅 SUCCEEDED 代表正常实收已确认|
|其他或响应错配|不采信|清空展示，保留原号，禁止自动重付|

页面使用整数分格式化金额。网络请求超时 10 秒，自动轮询窗口 5 分钟，页面隐藏中断请求并清码，恢复后重新读取。拒绝在浏览器存储、查询缓存或普通日志保存码值。禁止第三方二维码服务。部署网关应关闭敏感路径响应采集和缓存。已存在的 [Checkout Pilot](CHECKOUT_PILOT.md) 报价、冻结、试点建单、订单证据和营销出资回执继续按独立开关及授权执行，未纳入本次买家 SDK。

## 迁移、回退与演示

1. 先在隔离库执行 V056。确认原绑定唯一约束、外键、UTC 毫秒和版本密钥环。业务账号仅需配置表读取、映射和展示表读取及追加权限。版本配置维护由独立受审账号负责。先升级所有 API 和 Worker 再登记任何新产品。旧实例不能消费新增映射。
2. 空配置沿用旧支付合同，旧单无展示动作。登记前按租户、原渠道、原业务请求号核对存量在途单与厂商记录。只允许凭可核实证据回填，无法核实的保持旧单查询并禁止补建。配置或路由缺失、密钥不可用时检查原版本，不得换号。生产存量未核对，禁止据此启用渠道。
3. 回退时停止新增扫码受理，保留新版本查询、关单、通知和退款解析能力。不得删表、移除历史密钥、切到旧 Worker 重发。展示密文清理索引为 expires_at 和 id，正式保留周期和清理任务待上线前确认。清理不得影响资金证据。
4. 使用 JDK 21、Docker、Maven、Node 22 和 pnpm 9。在 frontend/apps/console 执行 `pnpm install --frozen-lockfile` 与 `pnpm exec playwright install chromium`。仓库根执行 `bash scripts/verify-console-integration.sh`，自动启动独立 MySQL、Spring、OIDC、Vite 与 Chromium。首个用例以普通会员读取测试码，再查看已确认支付。模拟密钥、许可和商户仅在测试进程存在。
5. 执行 `mvn -Dtrade.test.mysql-image=mysql:8.4.11 -Dtest='FoundationTest#checkout*,CheckoutDecisionTest' -Dsurefire.failIfNoSpecifiedTests=false test` 验证模拟派发、签名通知、真实落账和故障。浏览器合同用例在前端目录执行 `pnpm exec playwright test -g checkout`。模拟码没有扣款能力。

## 验证与复审

后端、SDK 与合同提交 `4aa6216`，买家页面和浏览器联调提交 `0157650`，独立种子与旧合同验证提交 `bc11b79`。本地执行结果按命令口径分别记录，不将重复运行的同一测试累加。

|验证|结果|
|---|---|
|python3 scripts/verify-compose-config.py|16 组配置与角色隔离通过|
|bash scripts/verify.sh|Maven verify 476 项，475 通过，0 失败，TRADE_ARCHIVE_TEST_ENDPOINT 未配置跳过 1 项退款归档测试。MySQL 8.4.11 空库执行 V001 至 V056。9 项合同反例测试通过，OpenAPI 覆盖 94 条路径、106 个操作|
|前端 pnpm install --frozen-lockfile、lint、test、build、Playwright 双 Worker|依赖锁、静态检查和构建通过，53 项单测、22 项浏览器合同通过|
|bash scripts/verify-console-integration.sh|真实 MySQL、Spring、OIDC、Chromium 共 14 项通过，包含会员无管理权限、本人展示、支付成功清码及支付和退款旧接口 businessNo 序列化|
|bash scripts/verify-multi-instance.sh|多进程故障恢复 1 项、Worker 运行时 10 项均通过，复跑使用原通用种子|

首次本地运行出现 MySQL 建连超时，隔离容器重试及完整回归通过。Flyway 对该 MySQL 版本的兼容提示仍需在生产预演时核对。未操作任何共享库。

|级别|发现与修复|复查入口|
|---|---|---|
|高|仅受理时验证冻结无法阻止排队中的派发。提交与同号补建同事务共享锁复核，已提交事实不清除|FoundationTest.checkoutFreezeCommitsBeforeBlockedWorkerPermission、checkoutFreezeBeforeFirstDispatchAndAfterSubmitNeverRecreates|
|高|历史渠道配置不足以反查轮换前的原产品。固定映射并校验通知租户、商户、版本与外部号。旧适配器默认拒绝新产品|checkoutOriginalRouteSurvivesRotationAndFrozenSignedNotifications、checkoutDeniedAndUnmappedHistoricalAttemptCannotAcquireNewProfile|
|高|迟到的码、旧查询响应与解密失败可能误导重复支付。终态先于展示，原尝试版本与认证密文均需匹配|checkoutLateQrCannotRevivePaidOrderOrEscapeTenant、checkoutExpiryDoesNotCloseOrRegenerateAndTamperFailsClosed|
|中|会员入口复用运营登录文案易诱导申请额外权限。独立收银提示，身份变更销毁展示，错单和隐藏页面清码|console.spec.ts 的 checkout 用例，integration.spec.ts 的 member checkout 用例|

P2 的验证边界为单一隔离扫码产品。真实多产品交叉验签、厂商最长可支付期、生产密钥撤销、跨服务在途清点、对账及正式渠道退款待后续专项签收。P3 优先验证风险许可过期、Worker 停用、冻结后任务复核和恢复，继续以原支付事实为准。
