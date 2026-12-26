# P5 第三批 · 随行付聚合主扫准入与合同测试

**正式渠道禁用。** 依据[历史方案的交付边界](COLA_PAYMENT_INTEGRATION.md)，尚无本商户可核验的产品协议和测试商户。当前交付覆盖交易中心内部约束。未定义随行付网关、签名串、通知应答、状态码或金额单位。不能以模拟结果申请开通。

## 生产代码与发布边界

此前 PaymentProductGate 只识别 ALIPAY_QR 和 WECHAT_NATIVE，手工登记的 SXF_QR 会按历史渠道放行，即使没有绑定也可能创建尝试并进入恢复队列。SxfAdmissionTest 在修复前复现了该错误。未发现既有随行付出站实现，不能据此推断已经发生扣款。

- [PaymentProductGate](../transaction-payment/src/main/java/com/lrj/trade/payment/PaymentProductGate.java) 在 PaymentService 受理及 PaymentDispatchService 提交许可时要求渠道、产品均为 SXF_QR，环境 TEST，人民币正金额，恰好一个本地注册匹配完整版本。其他渠道不能借用该产品标识。
- 发布包没有随行付注册、验签器、支付客户端或退款客户端。数据库渠道记录、环境变量和商户启用状态均无法单独开放产品。未授权创建返回 CHANNEL_UNAVAILABLE，事务回滚。旧支付的查询、退款不能改走直连渠道。
- [PaymentCheckoutService](../transaction-payment/src/main/java/com/lrj/trade/payment/PaymentCheckoutService.java) 在解密历史聚合码前复核当前准入。未通过返回 UNAVAILABLE，不据此关闭订单、释放库存或更改资金事实。
- 复用 V056 原号映射、P3 许可、回调收件箱、COLA 与已有对账导出端口。无 DDL、无生产凭据和新增依赖。升级前排查存量 SXF_QR 或同产品异渠道配置。先冻结异常配置并核对在途原号，再切换实例。回退到旧二进制会失去本批准入检查，须保留冻结并禁止手工重派。

## 隔离夹具

[SxfSimulator](../transaction-server/src/test/java/com/lrj/trade/server/sxf/SxfSimulator.java) 只存在于测试源码。在 FoundationTest 的 Spring 上下文直接注册，使用真实 Worker、事务、Mapper 和 MySQL。模拟服务在进程内按账户同步裁决，通知经本机 HTTP 入口进入现有回调链路。随机测试密钥、HMAC、JSON、测试二维码、204 和内部状态均为夹具约定。所有金额均以交易中心整数分表达。

```mermaid
sequenceDiagram
    participant B as 测试买家
    participant T as 交易中心
    participant D as MySQL
    participant S as 聚合模拟服务
    B->>T: 请求 SXF_QR
    T->>D: 受理并固定版本与外部号
    T->>D: 风控复核、提交 UNKNOWN 与出站代次
    T->>S: 原绑定创建
    S-->>T: 展示码或丢响应
    alt 付款通知
        S->>T: 签名通知、机构订单、子商户、平台流水
        T->>D: 验真后入箱，按原流水去重
    else 关单未定
        T->>S: 仅按原号查询
        S-->>T: 付款事实或可靠关闭证明
        T->>D: 状态机与资金分类
    end
    B->>T: 申请部分退款
    T->>S: 按原渠道、原流水与固定退款号提交和查询
    T->>D: 成功证据处理后核销额度
    T->>D: 按原渠道导出并逐笔核对
```

| 验证点 | 断言 |
|---|---|
| 归属隔离 | 原绑定固定租户、机构引用、渠道商户、子商户、外部号和机构订单。错子商户、篡改原文拒绝，另一租户无收件记录 |
| 钱包变化 | 同事件同原文幂等，同事件异文冲突。不同事件即使钱包提示从微信变为支付宝，同一平台流水只入账一次 |
| 关单竞争 | 并发付款与关闭只有一方胜出。创建丢响应与关单未知时保留库存，随后原号查到足额实收按现有 CLOSING 规则确认支付 |
| 终态保护 | 已关单禁止新支付。故障注入两次披露同一笔早前实收，保持 CLOSED 和 CANCELLED，按 AFTER_TERMINAL 只登记一次补偿，不确认库存 |
| 冻结与查退 | 停止新增后隐藏旧码。冻结后两笔部分退款各 30、20 分按聚合原路查询，不允许直连渠道或错版本接管 |
| 账本核对 | 通过 ReconciliationFactsPort 按租户、原渠道扫描，逐笔匹配平台交易号、退款号、金额和发生时间，核对一收两退且无剩余模拟账单行 |

## 复验

```sh
mvn -B -Dtrade.test.mysql-image=mysql:8.4.11 -Dtest='Sxf*Test,FoundationTest#sxf*+wechat*+alipay*+checkout*' -Dsurefire.failIfNoSpecifiedTests=false package
```

## 正式实现前的签收清单

1. 确定签约产品版本、环境、机构与子商户关系、终端和二维码类型。提供脱敏文档、测试商户授权及密钥托管引用，不在仓库保存密钥。
2. 核实原号格式、机构订单映射、平台资金流水唯一域、钱包标识、金额与优惠口径、时区、手续费及结算日期。
3. 核实签名样本、字符集、签名覆盖范围、轮换与撤销、重放窗口、通知重试和应答原文。用官方反例复验错商户与字段篡改。
4. 分别签收支付、关闭、退款的幂等期限、重试窗口、查询能力和终局证明。未知结果保留原号与资金占用，不能根据未查到自动补发。
5. 使用正式测试环境复验跨子商户串单、掉线、异步退款乱序、部分退款上限、日切、手续费、重复文件及单边账。P6 审批与 P8 财务签收仍独立执行。
