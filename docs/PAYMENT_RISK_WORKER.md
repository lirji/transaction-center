# P3 支付风控、出站许可与任务健康

本阶段只改交易中心。沿用 [P1 规则版本](COLA_STATE_MACHINE_IMPLEMENTATION.md) 与 [P2 收银合同](PAYMENT_CHECKOUT.md)，默认 LEGACY、无风控许可、无真实渠道。以下配置只供获批的隔离租户联调。

## 从一次支付到一次渠道请求

```mermaid
sequenceDiagram
    participant API as 支付受理
    participant DB as MySQL
    participant W as 支付恢复 Worker
    participant R as 风控网关
    participant C as 渠道
    API->>DB: 新尝试检查心跳和积压，登记恢复任务
    W->>DB: 领取租约，锁订单、意图、尝试，冻结评估后提交
    W->>R: 事务外 POST，稳定 txnId，最多 3 秒
    W->>DB: 核对评估与租约，保存结论
    alt 复核或挑战
        W->>DB: 保留 PENDING 与复核引用，任务 REVIEW
    else 有效允许
        W->>DB: 下一轮重查屏障、有效期，提交 UNKNOWN、操作代次与续租
        W->>DB: 短事务再次校验并原子领取一次出站权
        W->>C: 原号 CREATE
        C-->>W: 证据、二维码或未定
        W->>DB: 证据先入 Inbox，按代次收尾
    else 拒绝或未定
        W->>DB: 拒绝禁止创建，暂时不可用按原评估重试
    end
```

- [PaymentRiskService](../transaction-payment/src/main/java/com/lrj/trade/payment/PaymentRiskService.java) 只接受一个提供方。冻结租户、尝试、订单、会员、金额、币种、渠道绑定和账户代号。缺映射不出网，补录后等待下轮冻结。待定轮次 300 秒，超时未得到结论才允许新轮。DENY 不覆盖。查单、可靠关闭、收证和退款不以新许可为前提。
- [RiskPlatformPaymentRiskProvider](../transaction-server/src/main/java/com/lrj/trade/server/RiskPlatformPaymentRiskProvider.java) 对照 risk-platform 的 aec5a8f 网关及领域代码。只向固定 HTTPS 源的 `POST /api/v1/risk/evaluations` 发送 sourceId、txnId、API、PAYMENT、账户代号、最小货币单位金额、币种、发起时间及 UNKNOWN。txnId 绑定来源、租户、评估号、原请求号、输入摘要、账户代号与发起时间。网关只回显 txnId，身份归属和映射仍需两端签收。禁止在途更改来源或用会员号、卡号、买家令牌代填。
- 连接预算 1 秒，总预算 3 秒，禁重定向，响应最多 16 KiB。错号、缺字段、重复键、降级、超时、401/403 和未知组合均 WAIT。仅 LOW/ALLOW 可放行，REJECT/REJECT 为 DENY。平台未返回许可截止时间，按经批准的本地窗口从本轮发起时间计算，重放不续期。授权方尚未签收前保持关闭。
- HIGH/REVIEW、MEDIUM/CHALLENGE 保留决策号、规则和模型，买家看到 REVIEWING，无有效码。人工引用同号异版本按冲突处理。任务转 REVIEW 与风控证据同事务，不会因 300 秒经过自动重评。订单取消或到期仍由订单解析执行安全关闭。不得直接改状态、复活拒绝结论或以任务重投代替授权。人工案件对接与重新授权待 P9。

## 并发、故障和接管

[PaymentDispatchCoordinator](../transaction-payment/src/main/java/com/lrj/trade/payment/PaymentDispatchCoordinator.java) 在 PAYMENT_RECOVER 与 ORDER_RESOLVE 两种任务间共享尝试行。订单、意图、尝试锁后分配 20 秒代次，再核对任务 fencing。取消与已有出站竞争时提交关闭屏障并退避。CREATE 出站前重新校验许可，按租户、请求号、状态版本、代次、动作、截止时间和未领取条件原子更新一行。调用前归还连接。进程在最终检查后仍可能暂停，本地许可不能替代供应商原号永久幂等。

| 现场 | 恢复操作 |
| --- | --- |
| 未释放代次已过期 | 接管先 QUERY，禁止直接重复写。旧响应不能释放新代次、覆盖二维码，真实资金证据仍交 Inbox |
| CLOSE 返回未定或响应丢失 | 保持 close_uncertain，仅查原号。须经认证适配器声明 supportsSafeCloseReplay 且查询返回 CLOSE_RETRYABLE 才允许后续关单。普通 PENDING 不解除屏障 |
| 查无单 | 安全补建还需 supportsSafeCreateReplay、前序查询代次未变化、无关单未决、原订单和授权仍有效。禁止换新支付号 |
| 关闭后实收 | 沿用原异常分类和 REFUND_COMPENSATE 去重；不得重复确认库存。长期未决须按原号人工核对，不得据超时释放 |

## 配置、观测与回退

| 配置 | 作用 |
| --- | --- |
| TRADE_WORKER_ENABLED、TRADE_OUTBOX_ENABLED | Worker 和发布器分别启用，须配置独立 Kafka 地址、前缀、ACL 和消费者 |
| TRADE_PAYMENT_RISK_ENABLED | 默认 false。仅 Worker 显式启用后装配，配置无效拒绝启动 |
| TRADE_PAYMENT_RISK_ORIGIN、TRADE_PAYMENT_RISK_SOURCE、TRADE_PAYMENT_RISK_TENANT | 无路径的 HTTPS 源、已登记来源、单一正租户号。其他租户无该提供方许可 |
| TRADE_PAYMENT_RISK_TOKEN | 由秘密管理注入 Worker 的机器 Bearer 令牌，限定 risk.evaluate，核对签发者、受众、归属、主体和过期时间，轮换后重启。禁止写入仓库或输出 Compose 展开值 |
| TRADE_PAYMENT_RISK_TTL_SECONDS | 默认 0，开启时必须为 1–60 秒 |
| TRADE_WORKER_GUARDED_TENANT | API 和 Worker 同设为上述试点租户。默认 0 兼容已有受理。单租户试点外不改变准入 |

每个启用槽位需在空闲周期加 60 秒内成功轮询，空队列正常，持续异常或阻塞视为故障。检查进程内 Worker HealthIndicator、Actuator 整体健康、trade.worker.enabled、healthy、errors、handled 和 trade.payment.risk.requests、duration。指标按任务类型或固定结果聚合。不要采集令牌、账户、业务号或风控原文。轮询健康不能证明远端已授权，发布确认也不能证明消费完成。

启用风控、发布器且轮询健康的匹配实例每 5 秒以主库 UTC 续期。新增支付尝试检查 20 秒内心跳，六类支付、订单、退款任务和发布任务任一超过可领取时间 60 秒即返回 503 PAYMENT_ADMISSION_PAUSED。原键重试、复用活动尝试与历史回调不经过该新增检查。任务 REVIEW 和不断退避的失败任务需另看隔离队列与错误指标。优先核对两端租户、时钟、通道、任务最早到期时间、权限和 Broker 回执，恢复后以原键重试。

先停新增并排空旧 Worker，再执行 Flyway V057–V060。旧尝试代次为零、无在途许可，旧评估无账户映射，心跳初始为空。V058 账户表只允许专用受审流程登记，业务只读。V059 使用租户主键，积压复用 idx_job_due。部署统一版本后验证探针、心跳、实收、消费者位点再恢复受理。禁止新旧写者混跑。回退先暂停新增、关闭外部评估、保留兼容的查单收证与补偿进程，不删列、不清空复核、不恢复能绕开统一许可的旧 Worker。未修改生产环境。

## 复验与评审记录

在 JDK 21、Docker、MySQL 8.4.11 和项目锁定的前端工具链下运行。默认 CI 不访问本机 Kafka。如需回读，先确认开发 Broker 的回环端口与试验主题权限。用例创建专用主题 transaction-center-verification.trade.order-paid.v1，创建时设一小时保留，不删除现有主题，不提交消费组位点。

```bash
python3 scripts/verify-compose-config.py
MAVEN_ARGS="${MAVEN_ARGS:-} -Dtrade.test.kafka.bootstrap=127.0.0.1:49092" bash scripts/verify.sh
bash scripts/verify-multi-instance.sh
(cd frontend/apps/console && pnpm install --frozen-lockfile && pnpm lint && pnpm test && pnpm build && pnpm e2e)
bash scripts/verify-console-integration.sh
```

| 评审问题 | 修复与复验入口 |
| --- | --- |
| 高风险，两个业务任务可各持租约，未知关单可能被重复调用 | dispatchGuardSerializesWorkersAndRequiresFreshCloseProof 交换两种先后顺序，检查 CLOSE、QUERY、CLOSE 与库存；普通未定只能查证 |
| 高风险，一份许可重入、提交后授权过期、旧节点迟到 | dispatchGuardExpiredOwnerCannotOverwriteQrButLateEvidenceIsDurable 验证一次领取、旧码拒绝和真实资金只入账一次；dispatchGuardExpiredRiskAfterCommitCannotReachChannel 验证出站前重新检查 |
| 高风险，复核超时或改变规则后被自动覆盖 | riskGatewayRealHttpAndMysqlReviewCannotBeOverwrittenOrAutoRenewed 覆盖回环 HTTP、真实 MySQL、复核冲突、取消释放和 ALLOW、拒绝、错绑、无权限 |
| 中风险，Spring 同步上下文在网络期间占用数据库连接 | 独立短事务执行领取和收尾，渠道回调内断言没有绑定数据源 |
| 中风险，进程存活掩盖线程失效或队列过期 | WorkerRuntimeTest 检查启动、阻塞和发布器开关，paymentCapacityOnlyBlocksNewAttemptsForPilot 检查心跳缺失、过期、积压、恢复、原单复用及实收 |
| 验证缺口，发布确认无法证明内容可读 | paidEventKafkaRoundTripAcrossTenants 对两租户分别重复提交同一实收，按真实分区和偏移回读，核对原文、事件、订单、租户和金额 |

风控使用受控 HTTP 服务，未使用实网令牌。Kafka 回读使用测试消费者。正式消费者、生产权限、归档设施、人工接续、真实渠道中断和灰度未签收。P4 商城与营销仍需独立验证签价、预算核销、取消释放与部分退款冲正。

### 2026-12-26 本机结果

- 两套隔离 MySQL 8.4.11 空库均完成 V001 至 V060。verify.sh 通过，SDK 6 项通过，服务端 481 项中 480 通过。未配置 TRADE_ARCHIVE_TEST_ENDPOINT，跳过 1 项退款历史归档恢复。Kafka 两租户真实回读通过。错误码、7 类事件和 9 项 Python 合同测试通过。
- verify-multi-instance.sh 通过，多进程恢复 1 项和 WorkerRuntimeTest 12 项。多进程测试沿用已有接管场景，不能据此宣称真实供应商已收款后的进程终止演练通过。
- Compose 17 项默认值与覆盖、角色隔离通过。控制台 lint、构建、53 项单元测试、22 项 Chromium 用例和独立 MySQL 真实接口联测 1 项通过。各命令存在重叠测试，不合计为独立覆盖数。
