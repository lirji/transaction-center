# 支付与退款渠道适配设计

[P3 出站许可与接管](PAYMENT_RISK_WORKER.md) 已落地 CLOSE_RETRYABLE 双重校验。后续各渠道须分别认证安全补建和安全重关，默认均关闭。

[原方案和官方资料](COLA_PAYMENT_INTEGRATION.md#4-渠道合同) · [数据与接口](PAYMENT_DATA_AND_API_DESIGN.md) · [实施计划](PAYMENT_IMPLEMENTATION_PLAN.md) · 基线 a4381c7 · 待实施

首期人民币、单收款主体、用户扫码。下表是候选产品的接线方案，不代表已有签约、沙箱或生产资格。随行付未取得签约协议，禁用真实出站。

[P5 第一批支付宝隔离实现与开关](ALIPAY_SANDBOX.md) 覆盖直连当面付。签约样本、真实联调和账单核对仍待完成。

[P5 第二批微信 Native](WECHAT_NATIVE.md) 已接入本机回环模拟器。仅主动查退，真实商户、通知样本和财务签收仍待联调。

[P5 第三批随行付准入与模拟合同](SXF_QR.md) 阻断未签收的受理、派发和展示，仅在测试进程注册模拟服务。真实协议与终局映射待签收。

## 1. 通道矩阵

| 能力 | ALIPAY_QR | WECHAT_NATIVE | SXF_QR |
| --- | --- | --- | --- |
| 商户与产品 | 应用、卖家、当面付 | 应用、直连商户、Native | 机构、商户、子商户及码类型待签收 |
| 创建与展示 | AlipayTradeApi.precreate，qr_code | NativePayService.prepay，code_url | 按协议映射到 DISPLAY_QR，不下发任意脚本 |
| 商户号单据映射 | out_trade_no、trade_no | out_trade_no、transaction_id | 本地原号、机构单号、平台资金流水逐项签收 |
| 查单及关闭 | query、close | queryOrderByOutTradeNo、closeOrder | 无可靠关单证明时只查单或人工挂起 |
| 退款及查询 | refund，固定 out_request_no；AlipayTradeFastpayRefundApi.query | RefundService.create，固定 out_refund_no；queryByOutRefundNo | 认证原退款号、部分退款上限、原路与终局定义 |
| 金额 | 整数分精确转两位元字符串，反向不得舍入 | 整数分，核订单金额与币种，区分付款人实付 | 签收优惠、手续费、金额单位和舍入规则 |
| 认证及应答 | 固定应用和卖家，按签约格式验签；支付通知提交后回 success | 以原始字节和签名头验签，解密 APIv3 资源，核 appid、mchid；提交后按协议回 200 或 204 | 以正式报文测试签名、字符集、成功应答和重试，不复制直连配置 |
| 证据判断 | TRADE_SUCCESS、TRADE_FINISHED 经归属核对后收款；TRADE_CLOSED 须排除全退 | SUCCESS 核对后收款；NOTPAY、USERPAYING 不释放，已退款追查原收款 | 未识别状态一律查证，禁止按返回文本推断 |

适配器只输出已认证事实。支付 RECEIVED、CLOSED 和退款 SUCCEEDED、FAILED_FINAL 分开转换。HTTP 成功、退款受理、未查到、过期二维码、网络超时均不构成终局。关单还须满足[恢复合同](PAYMENT_RECOVERY_WORKER.md)的不可再支付要求。支付、退款分别认证同号补建能力，默认关闭。

## 2. 接线与调用

- 在服务装配层按渠道注入 [PaymentChannelAdapter](../transaction-payment/src/main/java/com/lrj/trade/payment/PaymentChannelAdapter.java) 和 [RefundChannelAdapter](../transaction-refund/src/main/java/com/lrj/trade/refund/RefundChannelAdapter.java)。每家各一个支付和退款实现，复用本渠道客户端、配置解析器、签名验证和错误分类。SDK 依赖隔离在适配器，注册重复代码启动失败，缺实现保持不可用。
- 支付 CREATE、QUERY、CLOSE 复用冻结映射。退款 CREATE、QUERY 通过 PaymentChannelBindingPort 解析历史配置，绑定原商户、扣款流水、原退款号及金额。随行付聚合订单必须留在随行付原路处理。
- 短事务准备、提交许可、事务外调用、独立事务收证。沿用 PaymentChannelService 的 10 秒支付调用预算，连接、读取与总时限均不得突破剩余预算；退款遵守外层传入时限。按渠道和商户限制并发，限流拒绝交回任务退避。关闭 SDK 隐式写重试。创建可能已达渠道时转 UNKNOWN，禁止换路。
- 补充 Reply 可选展示动作，CREATE + PENDING 才允许携带。不得混入收款事实。[PaymentChannelService](../transaction-payment/src/main/java/com/lrj/trade/payment/PaymentChannelService.java) 现有 PENDING 提前返回处须先保存动作。写入失败按原号恢复；迟到动作不得复活已关、已收或过期订单。
- 回调先验签再核原绑定；同渠道通知号同摘要可重放，异文隔离。认证查询另用观测编号，最终仍靠真实渠道流水去重。迟到的可信证据独立收存，任务租约过期仅禁止旧节点完成任务。

## 3. 开通、轮换与退出

| 环节 | 渠道负责人提交的证据 | 未通过时 |
| --- | --- | --- |
| 签约 | 产品版本、环境、商户层级、应用、允许终端、限额、结算日、支持联系人 | 渠道不展示 |
| 技术 | 固定域名、签名样例、证书版本、通知重投规则、单号约束、查单保留期、幂等窗口 | 只允许离线夹具 |
| 资金 | 关单后迟到、同号补建、部分退款、手续费、日切账单、差错申诉回执 | 未认证能力保持关闭，无法安全收退款则禁用收款 |
| 轮换 | 新旧验签材料重叠期、历史退款查单、积压密文解密和撤销演练 | 不切新版本，凭据泄露时立即隔离并复核 |
| 退出 | 无新 CREATE，保留旧单查询、回调、退款及账单下载，清点未决余额 | 不删除绑定，不换新商户处理原交易 |

每家用相同样例包验收：正常支付、通知先到、重复通知、错商户、创建超时、关闭竞争、退款多次、退款通知乱序、原凭据冻结、日切差异。保存脱敏原号引用、摘要、SDK 锁定版本、结果和核对人。随行付额外要求子商户串单拒绝及底层钱包切换测试。依据为[支付宝交易](https://github.com/alipay/alipay-sdk-java-all/blob/master/v3/docs/AlipayTradeApi.md)、[支付宝退款查询](https://github.com/alipay/alipay-sdk-java-all/blob/master/v3/docs/AlipayTradeFastpayRefundApi.md)、[微信支付官方 SDK](https://github.com/wechatpay-apiv3/wechatpay-java)和实际签约协议。

## 4. 冻结、历史绑定与渠道竞争（88831fc 复审增补，待实施）

[PaymentService](../transaction-payment/src/main/java/com/lrj/trade/payment/PaymentService.java) 在受理时查活动渠道，[PaymentDispatchService](../transaction-payment/src/main/java/com/lrj/trade/payment/PaymentDispatchService.java) 在派发时按历史 ID 取配置。两次读取间可能发生冻结。需要以**最终许可事务提交**为分界，不能仅在收银页隐藏入口。

| 操作 | 活动 | 运营冻结 | 凭据疑似泄露 |
| --- | --- | --- | --- |
| 新尝试、首次 CREATE | 按订单、风险和额度校验 | 拒绝 | 拒绝 |
| 同号补建 | 仅认证过安全重放且许可仍有效 | 拒绝 | 拒绝 |
| 历史 QUERY、CLOSE、退款 | 按冻结的原绑定 | 保留原路能力 | 暂停使用受影响材料，启用经核验的替代授权后原路恢复 |
| 历史通知 | 验签后持久接收 | 同左 | 隔离无法信任的通知，恢复后认证补查，不自动入账 |

1. 运营冻结递增渠道控制版本并记录原因。派发锁序沿用订单、意图、尝试，再锁定控制行。首次和补建均在同一事务核对活动状态、控制版本、风险有效期、订单到期和任务令牌，失败回滚提交标记。冻结操作不反向锁订单。
2. 冻结先提交则后来的 CREATE 许可失败；许可先提交则计入在途清单，即便尚未观察到网络响应也不能认定未发生。继续查关单，禁止释放库存或直接换渠道。复开需要双人复核，重新校验历史任务，不批量重发。
3. 拟新增 ChannelBindingResolver，按 CREATE、QUERY、CLOSE、REFUND、CALLBACK 用途解析。首次冻结主体、产品、原号、配置版本和凭据版本引用。后续从原尝试加载；历史应用归属不变，当前有权使用的签名材料可经显式授权轮换。验签按通知证书标识匹配获准材料，禁止自行信任报文提供的地址。
4. 改造覆盖正常派发、恢复、[退款绑定](../transaction-payment/src/main/java/com/lrj/trade/payment/PaymentChannelBindingService.java)、补偿、通知及[对账查询 SQL](../transaction-payment/src/main/resources/mapper/payment/PaymentQueryPlanMapper.xml)。查单同时覆盖尝试号、收款号、退款号三种入口，禁止只改创建端。缺版本时隔离并报警。

### 双 Worker 调度

[支付恢复](../transaction-jobs/src/main/java/com/lrj/trade/jobs/PaymentRecoveryWorker.java)和[订单关闭](../transaction-jobs/src/main/java/com/lrj/trade/jobs/OrderResolutionWorker.java) 都可产生 CLOSE。不同任务各自的租约不能保证跨任务互斥。拟由 PaymentDispatchCoordinator 在数据库中按租户和支付尝试统一协调，复用现有任务调度，不新增分布式锁服务。

- 有效执行权只给一个调用者。已有 CREATE 在途时先提交关闭屏障，禁止新建，等原许可结果或过期后查证。相同 CLOSE 合并，重复 QUERY 限频。财务只查单永远不得升级为扣款、关单或退款。
- 网络调用在事务外；过期接管先按原号查询。关单响应丢失后，仅在确认仍可支付且渠道允许安全重复关闭时再关。无法证明关闭时保留未决并转人工。操作令牌只限制本地推进，远端仍可能重复收到请求。
- 旧节点返回有效资金证据必须送 Inbox；旧令牌不得完成新任务、覆盖二维码或状态。验证同一尝试双 Worker 并发、关单与实收竞争、首次响应丢失和租约过期接管，见 E09、E11、E12。

## 5. 产品能力登记

首期仅拟启用通过验收的扫码产品。能力键包含渠道、环境、应用、商户或子商户、产品、终端、币种和配置版本。按能力登记请求号约束、有效期、通知、查单、关单、原路退款、部分退款、补建和账单口径。交易授权、有效签约和客户端支持取交集，未登记一律拒绝。

| 产品 | 所需场景信息 | 范围 |
| --- | --- | --- |
| 支付宝当面付、微信 Native、随行付聚合主扫 | 展示码、截止时间、签约场景与归属 | 首期逐家验收，随行付未签收禁用 |
| H5、JSAPI、小程序 | 终端、授权域、应用内用户身份或跳转约束 | 后续单独验收，禁止用扫码参数冒充 |
| APP、门店被扫 | 应用调起协议、受控设备、敏感付款码处置 | 后续评估 |
| 分账与多主体结算 | 分账指令、接收方、回退与独立对账 | 另立项目，不随本期上线 |
