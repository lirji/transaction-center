# 支付尝试状态机接入与运维

[规则矩阵与图](COLA_STATE_MACHINE_FLOW.md) · [验证与边界](COLA_STATE_MACHINE_TEST.md) · [实施计划](PAYMENT_IMPLEMENTATION_PLAN.md)

## P0 冻结范围

基线 `4e9f22c`。本仓库只处理经订单授权的支付。租户、订单商户、渠道商户与币种必须匹配，渠道绑定沿用原 channel_id，历史退款由 PaymentChannelBindingService 解析。真实商户映射、产品授权、凭据与预算合同待对端签收。买家不能提交金额或支付成功声明。零元单在 OrderService 内确认预占，不建支付尝试或付费首单事实。

|入口|原有事实与执行权|P1 改动|
|---|---|---|
|PaymentService.create|Commands 请求去重，订单授权、报价资金门禁与活动渠道校验；同渠道复用，未决换渠道拒绝|新尝试按租户固定版本，插入、活动指针、内部事件和 PAYMENT_RECOVER 同事务|
|PaymentDispatchService.preparePlan|锁订单、意图、尝试，PaymentRiskService 更新评估指针也递增尝试版本|风控后重读，决定首次提交、查原号、认证补建或请求关闭。等待租约锁后在同一事务重验 CREATE|
|OrderResolutionService.prepare|到期或取消使新支付失去许可，无尝试时沿用原订单关闭协议|持锁且确认未派发才本地关闭，其他在途等待可靠证明|
|PaymentChannelService.invoke|事务外按唯一适配器调用，查单、关单与创建共用证据入口|未定响应走只读观察。可信终态继续交 Inbox|
|PaymentCallbackService.accept / process|原绑定校验、密文与事件去重后耐久受理，Worker 校验完整性|仅 process 下游调用决策。相同事件已处理直接返回，跨事件仍按真实流水去重|
|PaymentObservationService.received / closed|锁序同派发，真实收款先由唯一键裁决归属|新资金、同笔、冲突、可靠关闭分别决策。替换原先不检查行数的 markAttemptSucceeded|
|PaymentRecoveryBackfillService / PaymentRecoveryWorker|按租户及主键补登记任务，按租约恢复|不直接写尝试，重读当前状态再决定。任务 REVIEW 不写资金 REVIEW|

### 创建、异步派发与渠道提交

```mermaid
sequenceDiagram
    actor U as 买家
    participant P as PaymentService
    participant D as MySQL
    participant W as PaymentRecoveryWorker
    participant R as PaymentAttemptPolicyRouter
    participant C as 渠道适配器
    U->>P: 发起支付
    P->>D: 订单许可、意图、PREPARED、规则版本、任务
    D-->>P: 提交
    P-->>U: 原支付号和受理状态
    W->>D: 领取任务，短事务锁订单、意图、尝试
    W->>R: 用当前风险许可和屏障判断 SUBMIT
    alt 风险未定
        W->>D: 提交风险评估轮次及租约
        W->>W: 事务外评估，再按令牌保存并重排
    else 风险拒绝
        W->>D: 任务复核，无创建许可
    else 首次许可
        W->>D: 条件写 UNKNOWN 和 submitted_at，续租并重验
        D-->>W: 提交成功
        W->>C: CREATE 原号
    end
```

### 定时恢复、主动查单与回调

```mermaid
sequenceDiagram
    participant W as 恢复任务
    participant D as MySQL
    participant C as 原渠道
    participant I as PaymentCallbackService
    participant B as PaymentCallbackWorker
    W->>D: 到期领取、核对原号和租约
    D-->>W: 已提交，返回 QUERY
    W->>C: 事务外查询
    alt 超时或未定
        W->>D: 只读 PENDING 或 TIMEOUT，原号退避
    else 认证查无且支持原号幂等
        W->>D: 重检屏障、ALLOW、租约和 REPLAY
        W->>C: 仅在许可提交后同号补建一次
    else 已有可信证明
        C-->>I: 认证响应或验签通知
        I->>D: 事件去重、密文与 PAYMENT_CALLBACK 同事务
        B->>I: 领取后验证完整性并处理
        I->>D: 资金或关闭事务，随完成令牌共同提交
    end
```

原号查单还可来自对账 PaymentQueryPlanService。读取接口不创建尝试。没有适配器、普通查无和未收到回执不授权补建。提交许可后进程暂停或丢回执只能按原号查证。最终防重仍依赖供应商的原号幂等和关闭后不可复活合同。跨两个 Worker 的渠道操作协调属于 R18，不能据此宣称网络调用恰好一次。

### 成功、关闭、迟到资金和补偿

```mermaid
flowchart TD
    A[取消或超时] --> B{持锁且未派发}
    B -->|是| C[本地关闭 CLOSED]
    B -->|否| D[屏障及请求关闭证明]
    D -->|可靠且未成功| C
    D -->|未定| E[保留预占并恢复]
    C --> F[清活动指针并按订单关闭条件释放]
    G[可信收款] --> H{渠道商户和流水去重}
    H -->|相同| I[返回原事实]
    H -->|冲突| J[回滚并保留 Inbox 复核]
    H -->|新资金| K[未决转 SUCCEEDED 或保持原终态]
    K --> L[记收款与账本]
    L -->|NORMAL| M[订单确认、库存、会员、首单和 Outbox]
    L -->|迟到或其他异常| N[唯一 REFUND_COMPENSATE 与异常事件]
    N --> O[补偿 Worker 建待审批退款]
```

同笔比较尝试、金额、币种和渠道时间。新流水先看 CLOSED 对应 AFTER_TERMINAL，再看订单取消对应 AFTER_CLOSE、已成功指针对应 EXCESS、金额币种对应 AMOUNT_MISMATCH，其他不具资格的为 EXCESS，剩余为 NORMAL。保留旧语义，例如首次错额会使尝试已收款但意图待核对，后续足额仍按上述资格裁定。正常和异常均保留账本，异常不会重复确认库存。补偿登记不表示退款已执行。拒绝对 SUCCEEDED 关闭，可靠关闭先于用户取消时可清指针回 READY，后续取消只用已有证明。

## 注册和规则

仅 transaction-payment 引入 [Maven Central 5.0.0](https://central.sonatype.com/artifact/com.alibaba.cola/cola-component-statemachine/5.0.0)，独立 JAR 的 class 主版本 61，项目 JDK 21。POM 仅有测试依赖，依赖树无额外 COLA 运行组件，指标使用项目管理的 Micrometer。核对 [官方仓库与 LGPL 2.1](https://github.com/alibaba/COLA/blob/master/LICENSE) 和 [公开版本风险记录](https://mvnrepository.com/artifact/com.alibaba.cola/cola-component-statemachine/5.0.0/changes)，未见该版本已列漏洞。发版前仍需按制品复扫并复核再分发义务。

PaymentAttemptPolicy.Snapshot 只携带内部 ID、状态、版本、来源和判断所需布尔量及许可。Decision 使用单个互斥动作，避免同次同时发起创建与关闭。LegacyPaymentAttemptPolicy 保留命令式分支。ColaPaymentAttemptPolicy.EDGES 每对状态事件至多一条边。Condition 只读，Action 仅填本次 Call，失败回调给出明确原因。机器 ID 为 trade.payment.attempt.COLA_V1。COLA 5 的 StateMachineFactory 是全局表，重复 ID 抛错，注册检查与写入分开。由类初始化一次安全发布，所有合法状态构建时注册完毕，不在运行中修改。多上下文共享机器，不共享快照或租户配置。

|条件|授权与失败语义|
|---|---|
|FIRST / REPLAYABLE|分别要求从未提交或已有提交，活动且无屏障，订单及风险未过期。失配 ILLEGAL，屏障 BLOCKED，待评估 RISK_PENDING，拒绝 DENIED|
|SUBMITTED|只准查原号。未提交的 UNKNOWN 属矛盾数据，拒绝创建|
|LOCAL / FENCED|要求活动且已阻断后续派发。LOCAL 还需无提交事实，否则 NEED_PROOF。REQUEST_PROOF 只请求证明|
|TRUSTED|可信内部观察；缺证据 UNTRUSTED。SAME_RECEIPT 和 FACT_CONFLICT 均不执行资金动作|
|ALWAYS|非终态未定保持，NONE 不产生写入。其他未列组合 ILLEGAL|

## 灰度、回退和排查

```mermaid
flowchart LR
    A[新建时读取租户配置] --> B{分配}
    B -->|LEGACY 或 SHADOW| C[固定 LEGACY]
    B -->|ENFORCE| D[固定 COLA_V1]
    C --> E[旧策略]
    C -.同快照且开启 SHADOW.-> F[有界队列运行候选规则]
    E -.对比.-> F
    F --> G[差异或超时指标]
    D --> H[COLA 执行决策]
    E --> I[业务服务执行唯一计划]
    H --> I
    I --> J[条件更新与事务完成审计]
    K[停止新分配] -->|仅新尝试| C
    K -->|在途保留原版| D
```

默认无配置。下例仅用于隔离验证，租户号替换为获批范围。由现有 Spring 配置加载，修改后滚动重启，未增加在线入口。

```yaml
trade:
  payment:
    attempt:
      tenants:
        "910002":
          mode: SHADOW
          version: COLA_V1
        "910001":
          mode: ENFORCE
          version: COLA_V1
```

1. 先评估表大小、元数据锁等待和索引成本，再按 Flyway 顺序执行 V055。保留原状态、唯一键和版本。历史行及省略新列的写入映射 LEGACY，来源和原因留空。核对迁移前后总行数、按租户状态分布、在途原号与版本；检查新索引 ix_attempt_residence。旧二进制不识别新规则，必须等全部 API、后台、恢复节点升级且兼容后才允许分配。
2. SHADOW 只比较实际 LEGACY 尝试。单线程、队列 128、100ms 预算，超龄任务跳过，慢调用完成后计时，饱和丢弃对照并告警，不等待或中断业务。时间预算不强杀运行中的代码。发布负责人核对同一快照、版本、原因和动作，存在差异、漏比或日切未签收不得放量。
3. ENFORCE 异常回滚，不自动执行旧策略。规则缺失禁止新派发，通知仍先入 Inbox，处理失败进入 REVIEW。核对原始绑定和证据后交兼容节点按受控复核流程处理；当前无运营一键重放。回退删除租户配置或设 LEGACY 并移除候选版本，保留 V055 与 COLA_V1 消费能力，禁止直接降到不识别新版本的包。历史版本不可静默改写。
4. 通过 trace、租户和内部 attemptId 关联 attempt decision、attempt shadow、attempt conflict、attempt completion。只有 COMMITTED 表示已提交迁移，ROLLED_BACK 或 UNKNOWN 要重读数据库。控制台支付详情展示最近一次已提交迁移，历史无诊断时为空。OBSERVATION 统一表示可信观察，通知和查询来源需关联 Inbox 与 Worker 日志。完整历史依赖日志留存。
5. Micrometer 的 payment.attempt.decision 按 mode、event、type、rule 统计次数与耗时，payment.attempt.shadow 按 outcome 区分 match、difference、timeout、error、rejected。观察 payment.attempt.missing、payment.attempt.conflict 及既有 payment_unknown 最老时间。UNKNOWN 按 submitted_at，PREPARED 按创建时间；轮询与风险指针不重置状态时间。任何重复正常资金、未授权扣款或跨租户立即停止新增，积压与 15 分钟未定按[实施计划](PAYMENT_IMPLEMENTATION_PLAN.md)处置，不自动释放。
