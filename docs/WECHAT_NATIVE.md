# P5 第二批 · 微信 Native 本地隔离接入

直连单商户产品 `WECHAT_NATIVE`，仅人民币。默认不装配，服务只连接 127.0.0.1 上的合同模拟器。回调地址使用保留域 wechat.invalid，测试进程直接向隔离 API 发送通知。没有微信生产或官方沙箱入口，不得配置真实密钥。复用 V056、P3 出站代次、加密收件箱和原有 COLA 决策，无新表或运行时依赖。

协议依据为微信支付官方 [Native 下单](https://pay.wechatpay.cn/doc/v3/merchant/4012791877)、[退款申请](https://pay.wechatpay.cn/doc/v3/merchant/4013070371) 及 [官方 Java SDK](https://github.com/wechatpay-apiv3/wechatpay-java)。对照 [0.2.17 源码](https://repo.maven.apache.org/maven2/com/github/wechatpay-apiv3/wechatpay-java/0.2.17/wechatpay-java-0.2.17-sources.jar) 的 NativePayService、RefundService 和金额模型。实现位于 [server/wechat](../transaction-server/src/main/java/com/lrj/trade/server/wechat/)，采用 JDK HttpClient、JCA 与项目 Jackson。

## 交易链路

```mermaid
sequenceDiagram
    participant API as 支付 API
    participant DB as MySQL
    participant W as 交易 Worker
    participant M as 回环模拟器
    API->>DB: 检查产品和金额，冻结绑定、外部号及任务
    W->>DB: 风控放行，核对活动版本，提交 UNKNOWN 和出站许可
    W->>M: POST Native 下单
    M-->>W: 已签名 code_url
    W->>DB: 加密保存展示动作
    par 回调
        M->>API: 签名的加密通知
        API->>DB: 验签解密，按原号映射写入收件箱和任务
        API-->>M: 提交后 204
    and 主动查证
        W->>M: GET 原号查单
        W->>DB: 校验商户、应用与原号，独立收证
    end
    W->>DB: 回调任务按流水去重，资金分类与账本同事务
    W->>M: 按原收款总额与申请额退款
    W->>M: 以原退款号查证
    W->>DB: 成功证据入箱，退款任务核销占用
```

| 操作 | 处理约束 |
|---|---|
| CREATE | PaymentProductGate 在受理和许可时校验产品、原配置、币种和正整数分上限。仅有出站代次且未过期时下单。只展示指定微信扫码 URI，截止时间取原单和两小时中较早值 |
| QUERY | 按原 out_trade_no 和 mchid 请求，验签串包含查询参数。SUCCESS 核对 appid、mchid、NATIVE、流水与时间，按 amount.total 记录，优惠后的 payer_total 不替代总额。差额交原资金分类 |
| CLOSE | 专用关单的 204 空响应无法核原单号，保留待查。仅接受原号查询为 CLOSED 且不夹带付款时间或交易流水的证据。NOTPAY、USERPAYING、REFUND 均不释放库存。拒绝同号自动补建和自动重关 |
| 通知 | POST /callbacks/v1/WECHAT_NATIVE/{bindingRef}/payment。按原配置和 Wechatpay-Serial 选择平台公钥，校验时间、随机串及原始字节签名。仅对 TRANSACTION.SUCCESS 使用绑定 APIv3 密钥和附加数据做 AES-256-GCM 解密，核业务归属后反查原请求。重复原文按通知号幂等，异文冲突不应答成功 |
| 退款 | RefundService 从锁定的真实收款传递 receiptAmount。提交固定 transaction_id 和 out_refund_no，amount.total 与 amount.refund 分列。受理保留占用，原号查询核对退款号、支付流水、外部号、退款流水、金额、币种与时间。仅 SUCCESS 收证。查询未定继续恢复，不自动声明永久失败 |

## 装配与回退

- `trade.wechat.simulator.enabled` 默认为 false。仅独立测试进程可显式设置 TRADE_WECHAT_SIMULATOR_ENABLED、TRADE_WECHAT_SIMULATOR_FILE 和 Worker 的 TRADE_WECHAT_SIMULATOR_PORT。端口范围 1 至 65535。未增加共享 Compose 的网关或密钥透传。
- 两端各读一份只读 UTF-8 JSON 数组，最多 32 条、256 KiB。tenantId、channelId、version 为正整数，bindingRef、appRef、credentialRef 分别对应原版本通知引用、应用引用与 vault: 凭据引用。数据库环境 TEST，渠道与产品均为 WECHAT_NATIVE。merchant 为商户号，appId 为 wx 开头的应用标识，serial 为商户证书序列号。
- platforms 是平台公钥 ID 到 Base64 X.509 公钥的映射，允许一至两把 RSA 2048 公钥轮换。apiV3Key 为 32 位字母数字测试密钥。仅 Worker 提供 merchantPrivateKey，使用 Base64 PKCS#8 RSA 2048 私钥。API 进程发现签名私钥拒绝启动。仅使用临时生成的模拟材料。
- 轮换先双端加载新旧平台公钥，再切换签名。更换 APIv3 密钥或应用时追加新绑定并保留原版本。先冻结新支付，再将 createEnabled 设置为 false 并重启，保留旧配置直至查证和退单完成。配置或签名异常时隔离原单，禁止切换商户重扣。
- 微信响应和通知时间容差 300 秒。每进程每商户最多四个并发请求，连接上限两秒，总预算不超过调用方时限与十秒，响应原文上限 46080 字节。trade.wechat.requests 按 operation 和 result 统计，trade.wechat.duration 记录耗时。verified 只代表协议验证通过，入账需核对已提交收款、账本与任务。禁止输出支付密文、签名、密钥或二维码。

## 复验与上线缺口

```sh
mvn -B -Dtrade.test.mysql-image=mysql:8.4.11 -Dtest='WechatSimulatorTest,FoundationTest#wechat*+alipay*' -Dsurefire.failIfNoSpecifiedTests=false test
```

WechatSimulatorTest 覆盖平台公钥交替、伪签、重复头、时间偏差、解密失败、错主体、产品、金额、超时原号查证与关单证据。FoundationTest.wechatEncryptedNotificationAndQueryConvergeBeforeFrozenPartialRefund 用独立 MySQL、临时密钥和 HTTP 校验两次相同通知加一次查询、冻结后部分退款与账本。

真实商户授权、公钥及 APIv3 密钥撤销演练、正式回调重试和关单样本、退款异步通知、跨日账单与手续费、P6 审批联调均待验证。当前退款仅主动查证。对账按商户、应用、外部号、交易流水、退款号分别比对订单总额、优惠、实付、退款与手续费。单边账和时间差只进入核查，不自动改账。
