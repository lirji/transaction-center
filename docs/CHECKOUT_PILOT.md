# 店铺试点结算报价

商城先从持久化的 WEB 报价核验商户、门店和商品版本。交易中心随后为同一商城报价保存一份来源证据，使用 V034 的唯一约束保留首次引用。来源证据能够复查，后续冻结交易报价与原生订单时继续使用该引用。

## 准备入口

`POST /internal/v1/checkout-pilot/quote-references` 使用 `trade.checkout-pilot.prepare` 作用域。请求为 `commerceQuoteId` 和 `ownerRef`。调用方须是结算服务在已认证买家上下文中选定的主体和原报价。

交易验证 JWT 和固定机器身份，向配对的商城请求 `GET /internal/v1/checkout-pilot/quotes/{quoteId}`，核对范围版本、两侧租户、商城商户和门店、参与 SKU、报价与主体、有效期及 CNY 购物篮。当前最多接受 50 种商品。首次返回 `tradeQuoteRef`、`commerceQuoteId`、`scopeVersion`、`storeId`、`sourceDigest` 和 `expiresAt`。其中 `sourceDigest` 是交易序列化的商城快照 SHA-256 小写十六进制值，由调用方原样交给营销签名。有效期内使用同一商城报价与主体重试可读取原回执。

主体或租户不符返回 403，来源不符或过期返回 409，商城不可用返回可重试的 503。同一报价并发提交只写一条记录。

## 冻结入口

`POST /internal/v1/checkout-pilot/quote-references/{reference}:freeze` 使用 `trade.checkout-pilot.freeze` 作用域和同一授权机器。请求仅包含 `checkoutQuoteToken`，取自营销试点求值。交易验签并比对两侧租户、范围版本、营销组织与店铺、活动、出资方、报价主体和有效期。首次冻结前重新向商城核验报价，逐项比对来源摘要、购物篮、SKU、原价、数量与应付。未参与的 SKU 保持原价，原价减优惠必须等于应付。

签名用途为 `marketing.checkout-price/v1`。各段采用无填充的 Base64 URL 编码。头为公钥编号，负载为按字段名升序排列、以字节数标注字段名及值长度的 ASCII 记录，签名为头与负载之间以点号连接后的 Ed25519 签名。购物篮行以 SKU 作为行键，每行使用 `行键~SKU~数量~单价分~应付分`，按行键升序以逗号分隔。签价保存营销原报价、活动代次、发布组合与权益版本用于追溯。

回执包含 `tradeQuoteRef`、`currency`、`grossMinor`、`discountMinor`、`payableMinor` 和 `expiresAt`，金额以字符串返回整数分。V035 允许旧引用保留未冻结状态，并约束新冻结记录金额和过期时间。首次凭证通过原子条件更新保存，仍有效的相同签名重放返回同一笔金额。异签、失效、金额冲突或商城来源变更返回 409，引用缺失返回 404。

## 配置

- `TRADE_CHECKOUT_PILOT_ENABLED` 默认关闭。启用时设置 `TENANT_ID`、`CALLER_KEY` 和 `SCOPE_VERSION` 对应的同名前缀配置。调用方键使用现有 `Actor.key()` 约定。
- `COMMERCE_BASE_URL` 和 `COMMERCE_TOKEN` 使用同一前缀。商城凭据从受控配置读取。对端使用 HTTPS，回环隔离可以使用 HTTP。
- `COMMERCE_TENANT`、`MERCHANT_ID`、`STORE_ID` 和 `SKU_ID` 采用已签收配对。配置缺失或格式无效会在启用时启动失败。
- `TRADE_CHECKOUT_PILOT_FREEZE_ENABLED` 默认关闭。启用时配置同一前缀的 `MARKETING_KEY_ID`、`MARKETING_PUBLIC_KEY`、`MARKETING_TENANT`、`MARKETING_ORGANIZATION`、`MARKETING_SHOP`、`MARKETING_CAMPAIGN` 和 `MARKETING_FUNDER`。公钥使用标准 Base64 编码的 X.509 Ed25519 公钥。私钥只由营销签价服务持有。

## 原生下单

买家以交易 JWT 调用 `POST /api/v1/trade/checkout-pilot/orders`，提交 `Idempotency-Key` 和 `tradeQuoteRef`。实物订单同时使用已有 `warehouseId` 字符串和 `address` 对象。原价、优惠和商品一律由服务端确定。交易以配置的商城会员映射重建报价主体摘要，并重新核对商城的门店与已发布商品。商城 SKU 按明确的一对一映射查找交易当前已发布规格，单价和币种须一致。本交易租户的有效收款商户也必须命中配对。

V036 在一个本地事务内保留原生报价、逐行原价与折扣、原生订单、库存预占及唯一报价关联。同一买家、报价及履约参数可重试，返回同一订单。报价变更、过期、使用旧入口消费试点报价或请求参数冲突时拒绝。库存失败回滚全部写入。买家仍通过标准订单接口读单和取消。

`GET /internal/v1/checkout-pilot/quote-references/{reference}/order-evidence` 要求 `trade.checkout-pilot.order-evidence` 作用域与已配对机器。返回交易租户、试点引用、订单及原生报价编号、范围和商城门店、签名摘要、币种与三个整数分值、订单状态及到期时间。未绑定订单返回 404，响应禁止缓存，会员和地址留在交易。

新入口使用 `TRADE_CHECKOUT_PILOT_ORDER_ENABLED`，默认关闭。启用时同时配置同一前缀的 `NATIVE_MERCHANT_NO`、`MEMBER_LINKS`（交易会员主键到商城会员标识的 JSON 对象）和 `SKU_LINKS`（商城 SKU 到 `commerceRevision`、`tradeSkuId`、`tradeRevision` 的 JSON 对象）。买家及规格一对一，分别至多 1000 位与 50 个。两侧规格版本均须匹配，同价重发也需要更新配对。映射由实际责任方确认后通过受控部署配置注入。

## 预算回执与支付门禁

资金服务读取原生订单证据中的 `financialStatus` 和 `paidAt`，只按可信已付事实核销预算，或在交易订单可靠取消后释放预算。`PENDING_PAYMENT` 和 `CLOSING` 期间均保留预留。

结算机器使用 `trade.checkout-pilot.funding` 调用 `POST /internal/v1/checkout-pilot/quote-references/{reference}:funding`，请求仅含 `fundingReceipt`。V037 验证独立资金 Ed25519 签名及用途 `marketing.checkout-funding/v1`，比对两侧租户、门店、范围版本、原生订单、原签价摘要、币种、优惠分值、应付分值和订单有效期。首次回执与支付和取消共用订单行锁。重复提交同一份回执返回原确认，其他回执返回 409。预算回执未安装时，正常支付入口返回 409 和 `CHECKOUT_PILOT_FUNDING_PENDING`，不会生成支付意图。

`TRADE_CHECKOUT_PILOT_FUNDING_ENABLED` 默认关闭。启用时配置 `TRADE_CHECKOUT_PILOT_FUNDING_KEY_ID` 和标准 Base64 X.509 公钥 `TRADE_CHECKOUT_PILOT_FUNDING_PUBLIC_KEY`，两者均与签价密钥独立。暂停时先关闭新下单，保留证据查询和对账。变更用于收款的服务版本前，先确认全部活跃实例已支持回执门禁。回退至缺少门禁的版本前，应先清理待付款及在途试点订单并核对预算。

## P4 支付归属与退款冲正

2026-12-26 增补，以下规定适用于 V061、V062 新试点订单。旧报价、会员订单和历史支付仍由原路径读取。交易中心不拥有商城旧单的支付入口，也不直接修改营销预算。

### 开启条件和归属登记

1. 商城先按商户、门店及范围版本确定唯一支付系统。保留商城支付的报价只能走 COMMERCE。切到 TRADE 前，商城须锁定报价并禁止原入口生成新的可支付订单。已有商城订单或未决支付不得迁移。对照 commerce-platform 的 4620744，报价反查仅证明购物篮有效，无法证明商城已放弃收款权。
2. 调用准备接口取得原引用。授权的对接流程将归属证据登记到交易库 tc_checkout_pilot_authority。主键是商城租户和报价，另以交易租户和交易引用唯一约束。记录商城租户、报价、交易租户、交易引用、商户、门店、范围版本、authority、外部审计引用和 UTC 时间。只有逐件分摊已签收的配对才登记 allocation_version 为 QUANTITY_V1。业务不提供写路由接口，登记应由已获授权的独立流程完成。没有可信导入来源时保持试点关闭。
3. 交易反查商城、验签、复核买家与商品映射后，先锁报价，再以共享锁精确核对 TRADE 授权，接着创建原生订单。缺授权、归属为商城、范围不匹配或未签收规则均为 409。参数完全一致的成功命令先按原键恢复，不重新路由。保留主开关时关闭新下单、冻结或资金安装能力，成功命令仍可按原键和原参数取回。
4. 订单、库存、原生报价、原始商城行键、活动、出资方、分摊版本及机器主体摘要一起提交。原报价签名仅留服务端。每租户一个预算申请只能绑定一笔订单。缺回执禁止创建支付意图。V1 资金回执仍按独立公钥验签。

```mermaid
sequenceDiagram
    participant C as 商城结算
    participant T as 交易中心
    participant M as 营销资金
    C->>T: 准备交易引用并提供受审支付归属
    C->>M: 申请原篮签价
    C->>T: 冻结签价，买家身份下单
    T->>T: 复核归属并冻结订单、库存和行映射
    M->>T: 读取原订单证据
    M-->>C: 预算预留和签名回执
    C->>T: 安装回执后按原键发起支付
    alt 正常实收
        T-->>M: 订单已付事件，按引用复核
        M->>M: 以原申请核销一次
    else 可靠取消
        T-->>M: 取消事件，按引用复核
        M->>M: 释放原预留
    else 关闭或收款未决
        M->>M: 保留预留并补查
    end
    T-->>M: 退款成功事件与订单证据变更
    M->>T: 按退款号读取同一版本的逐行分摊
    M->>M: 按退款、原行和出资方去重冲正
```

此图描述双方合同。营销侧 marketing-lowcode-platform 的 b3d74b4 已有 CheckoutFundingService.reserve 和 reconcile。只有 paidAt 非空且财务状态为 PAID、PARTIALLY_REFUNDED、REFUNDED 才核销；仅 CANCELLED、UNPAID 且无支付时间才释放。回执过期、支付超时、CLOSING 或消息中断都不能单独证明可释放。消费者停机后先核对原引用与权威订单证据，保留原申请号及事件位置。实际跨服务预算账尚待联调。

### 退款分摊合同

[GET /internal/v1/refunds/{refundNo}/allocations](openapi.json) 要求 trade.checkout-pilot.refund-allocations。使用 V1 事件里的 RF-UUID，不使用展示号。服务端核对认证租户、当前机器白名单和下单时冻结的主体摘要，返回 no-store。禁止以会员、后台管理员或其他租户身份代查。

| 返回 | 处理 |
| --- | --- |
| 200 | 核对 tradeTenantId、tradeQuoteRef、applicationId、orderId、refundNo、evidenceVersion、allocationVersion、currency、campaignId、funderId。lines 包含组件键、原生明细、原商城行、数量、实退分、冲正分。金额为十进制字符串 |
| 401 / 403 | 核查机器身份和作用域，不扩大权限重试 |
| 404 | 缺少可见的原始配对，含非试点、旧单无原行或原机器不符。不得据此认定零优惠 |
| 409 | 退款未成功、版本不完整或金额规则未签收。先核对退款事实，无法自动还原时转人工，不能以新键重新退款 |

订单域通过 OrderRefundPort 暴露不可变签价行。申请按组件预占本金，失败释放。正常退款确认后、同事务写出两种事件前，RefundAllocations 读取已锁定组件的成功金额与前次已退数量，固化本次证据版本和冲正分。回滚时资金、数量、分摊、会员订单的财务状态及 Outbox 一起回滚。异常收款补偿不执行该步骤。

单出资方、同价同优惠的商品按累计已退数量计算。原数量 Q、单位原价 U、行优惠 D，累计退 q 件的目标冲正为 floor(D × q / Q)，应退本金为 U × q 减去目标冲正。用整数计算，逐次只取累计目标差。三件各 5900 分、优惠合计 100 分，先后退 5867、5867、5866 分，对应冲正 33、33、34 分。非优惠行冲正为零。优惠行的纯金额调整、数量越界、与原实付不相符或此前已待核的组合，保留已退事实，将分摊标为待核，防止后续从零重算。多出资方、赠品、券、积分、运费及税费未签收。

营销收到 trade.order-evidence-changed.v1 和 trade.refund-succeeded.v1 时先核对成功原因和版本。以租户、原申请、活动、退款号、组件和出资方唯一入账。两条消息有不同 eventId，不能按两次退款记账。同键异内容隔离，版本缺口回读，历史查询使用退款成功当时的证据。退款冲正不等同于实物退库。

### 迁移、暂停与复验

- 上线前按租户和非空 funding_application_id 排查历史复用，发现重复先由资金方核对，禁止直接覆盖。V061 增加唯一约束，V062 增加原行映射、机器摘要、累计分摊数量与退款凭据。不从当前营销配置推算历史值。
- 先暂停试点新增，升级数据库与全部订单、退款写入实例，再验证路由、签名密钥、[风控和 Worker 心跳](PAYMENT_RISK_WORKER.md)、发布权限和消费位置。旧写者可能绕开归属检查或漏记冲正，禁止混写。Compose 把试点变量传给 API，Worker 保持关闭并清空试点凭据。
- 暂停时先关 ORDER_ENABLED，保留主开关、原资金公钥、FUNDING_ENABLED、历史查证、收证与退款工作者。回退须保留新版本资金门禁与分摊写者。不能删除历史映射、复用商城报价或从交易直接改营销账。
- 运行 `mvn -B -Dtest=CheckoutPilotQuoteTest,RefundAllocationsTest,QualityGateTest,MapperContractTest,OpenApiTest -Dsurefire.failIfNoSpecifiedTests=false test`。需要 JDK 21、Docker 和 MySQL 8.4.11。回环 HTTP 使用隔离签名和 JWT 测试身份。完整回归使用 `bash scripts/verify.sh`，部署参数使用 `python3 scripts/verify-compose-config.py`。

### 2026-12-26 验证及评审

| 场景 | 交易中心实测结果 |
| --- | --- |
| 支付权威与重复下单 | 缺路由、商城权威、未签收分摊均 409，零新增订单。并发不同键返回同一订单，库存不足原子回滚，关闭新单后原键可查 |
| E01、R02 | 未装回执不建支付意图，同签并发返回一致，重复使用其他订单的预留被拒。原价 10000、优惠 1200、实收 8800。重复实收只确认一次会员、库存、收款及支付事件，非参与行退 4100 冲正 0，参与行退 4700 冲正 1200 |
| E05 | 另一笔实收 8800，先退 2000 并在途 3000，再退 4000 被拒。累计成功 5000，预占清零，净实收 3800。未签收的金额冲正返回 409 |
| E16、R19 | 可靠失败释放额度。两笔并行成功后第三笔回滚再重放，三次分别冲正 33、33、34。每笔退款的两条事件版本均与凭据一致，反向读取未被后续成功覆盖。跨租户、错主体和普通买家均被拒绝 |

复审重点修复了缺少支付归属证明、同一申请可跨订单复用、停用下单后无法恢复原键和退款明细写入未检查行数的问题。新规则对金额售后保留实退并停止自动推算。交易中心未代替营销记账。

本机 MySQL 8.4.11 两个空库完成 V001–V062。主回归 489 项中 488 通过，TRADE_ARCHIVE_TEST_ENDPOINT 缺失跳过退款归档 1 项。9 项合同测试、Kafka 两租户支付事件回读、13 项多实例及 Worker 检查、42 项 Compose 变量检查、控制台 lint、构建、53 项单元、22 项 Chromium、独立真实接口联测通过。补入 E05 后重跑试点及合同定向 8 项通过。以上命令有重叠。未验证真实商城切流、营销预留账、业务消费者重放、渠道认证和生产放量。

试点下单与普通下单共享可选的[下单并发预算](OPERATIONS_AND_CAPACITY.md)。若收到 HTTP 429 和 `ORDER_CAPACITY_BUSY`，遵循 `Retry-After`，保留原交易报价引用、请求体与幂等键重试。同键回放也可能暂时受限，不能由此推断原交易未提交。
