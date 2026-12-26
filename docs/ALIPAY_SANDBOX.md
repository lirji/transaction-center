# P5 第一批 · 支付宝当面付隔离验证

本批只支持单应用直连卖家、人民币、扫码产品 `ALIPAY_QR`。默认关闭。未取得签约样本，未连接支付宝，禁止据此开通真实收款。微信、随行付和生产端点均不在本批。沿用 [V056 绑定](PAYMENT_DATA_AND_API_DESIGN.md) 与 [出站许可](PAYMENT_RISK_WORKER.md)，无 DDL 或新运行时依赖。

## 合同与调用

参考支付宝官方 [交易接口](https://github.com/alipay/alipay-sdk-java-all/blob/master/v3/docs/AlipayTradeApi.md)、[退款查询](https://github.com/alipay/alipay-sdk-java-all/blob/master/v3/docs/AlipayTradeFastpayRefundApi.md) 和 [Java V3 3.1.89.ALL 源码](https://repo.maven.apache.org/maven2/com/alipay/sdk/alipay-sdk-java-v3/3.1.89.ALL/alipay-sdk-java-v3-3.1.89.ALL-sources.jar) 中 AlipayConfigUtil 的报文规则。[服务装配层](../transaction-server/src/main/java/com/lrj/trade/server/alipay/) 使用现有 Jackson 与 JDK HttpClient、JCA，避免再引入一套 HTTP 和 JSON 依赖。仅使用普通公钥模式，不支持服务商代调用、证书自动发现或动态网关。

```mermaid
sequenceDiagram
    participant A as API
    participant D as 交易库
    participant W as Worker
    participant G as 隔离渠道
    A->>D: 受理前核对产品，冻结绑定与外部原号
    W->>D: 风控放行后复核版本，提交 UNKNOWN 和出站许可
    W->>G: 事务外按原号 precreate
    G-->>W: 签名响应
    W->>D: 加密保存二维码或登记未决
    par 异步通知
        G->>A: RSA2 表单
        A->>D: 核实历史绑定，提交加密收件箱与任务
        A-->>G: success
    and 主动查证
        W->>G: query 或专用 close
        W->>D: 已认证证据独立入箱
    end
    W->>D: PaymentCallbackWorker 按流水去重，交原状态机和资金分类
```

|操作|识别依据|证据不足时|
|---|---|---|
|预创建|原外部号、卖家、FACE_TO_FACE_PAYMENT、订单截止北京时间。只展示允许域的 HTTPS 二维码，最晚两小时过期|不换号、不补建，原号查询|
|查单|原外部号、TRADE_SUCCESS 或 TRADE_FINISHED、trade_no、total_amount、send_pay_date。元转分禁止舍入，异常实收交原分类处理|WAIT_BUYER_PAY 与可能代表全额退款的 TRADE_CLOSED 保持待查|
|关单|仅专用 close 已验签成功响应，核原单号和流水，拒绝夹带支付状态或付款时间|不使用 cancel，不自动重关。缺证明不释放库存|
|支付通知|POST /callbacks/v1/ALIPAY_QR/{bindingRef}/payment，UTF-8 表单，原版本平台公钥、应用、卖家、原单号、流水、总额与 gmt_payment。签名按解码后非空参数名排序，排除 sign 和 sign_type|拒绝重复字段、歧义编码、退款和未识别的状态。仅收件箱提交成功后返回 200 纯文本 success。其他渠道保留 204|
|退款|按原流水、固定 out_request_no 和精确金额提交。查询显式请求 gmt_refund_pay，核对原单、流水、退款号及 REFUND_SUCCESS|受理不核销额度，未查到不视为终态失败，不补发。原流水与退款号组合仅为本地去重键，未认证为清算号|

所有出站固定在 https://openapi-sandbox.dl.alipaydev.com 的 V3 路径，禁止重定向。连接上限两秒，单次总预算取调用方剩余预算和十秒的较小值，每进程每商户并发上限四。响应体最多 46080 字节，验签时间偏差最多五分钟。证据封装顺序为时间戳、随机串、签名和原文字节的 Base64。外部通知保留原始表单。不得将凭据、二维码或原文复制到日志或工单。

## 配置、轮换与停用

1. 仅在获准的隔离环境中使用 `trade.alipay.sandbox.enabled` 和 `trade.alipay.sandbox.file`。默认 false 和空路径。可选 [Compose 覆盖文件](../deploy/compose.alipay-sandbox.yaml) 只用于独立沙箱项目，与基础文件组合，启用 worker profile。TRADE_ALIPAY_API_FILE 和 TRADE_ALIPAY_WORKER_FILE 分别指向两份不同的只读文件。禁止和生产或共享业务库混用。
2. 文件为 UTF-8 JSON 数组，1 至 32 个对象，总计最多 256 KiB。tenantId、channelId、version 为正整数。bindingRef 为全局唯一不透明通知引用。appRef、credentialRef 与 tc_channel_profile_version 的 app_ref、credential_version_ref 精确一致，后者采用 vault: 引用。environment 必须为 SANDBOX，product_code 和 channel_code 均为 ALIPAY_QR。appId、sellerId 是 16 位数字字符串，卖家须与渠道记录一致。notifyOrigin 仅填 HTTPS 源站，不含路径。
3. platformPublicKey 为平台 X.509 公钥的 Base64。仅 Worker 文件含 appPrivateKey，应用 PKCS#8 私钥的 Base64。至少 RSA 2048 位。角色不符拒绝启动。两端核对清单、应用归属和指纹后才可显式设置布尔值 createEnabled。版本引用不得原地改指其他应用。
4. 轮换时先在两端保留旧版本并加入新版本，滚动重启后才追加数据库绑定。先冻结渠道阻断新单，再将 createEnabled 设为 false，保留历史通知、查单、关单和退款。已提交的请求继续原路查证。全部在途、退单和账期结束后才可撤下目录与开关。凭据泄露时隔离并人工复核，禁止静默替换。
5. 观察 trade.alipay.requests 的 operation 和 result 以及 trade.alipay.duration。verified 仅说明协议验签通过。busy 检查并发，timeout、interrupted 和 unverified 核对时钟、公钥及原号查证积压。结合收件箱、任务 REVIEW、异常收款及退款待核排查。渠道成功必须以已提交业务记录确认。

## 复验与签收缺口

```sh
python3 scripts/verify-compose-config.py
mvn -B -Dtrade.test.mysql-image=mysql:8.4.11 -Dtest='AlipaySandboxTest,FoundationTest#alipay*+checkout*' -Dsurefire.failIfNoSpecifiedTests=false test
```

测试仅使用临时密钥和回环 HTTP。签约沙箱应另行采集经脱敏的原始响应与异步重发样本，验证金额单位、时间格式、二维码域、关单不可复活、退款查询标识和证书轮换。对账至少按商户、应用、交易号、外部订单号、退款号、币种、总额、手续费与日切时区核对支付、部分退款、全退和跨日样本。账单缺失时不得推断交易失败。P6 审批、P8 实账对账和真实回调入口联调仍是上线门禁。
