# 交易状态机设计

支付尝试已进入 [P1 实施](COLA_STATE_MACHINE_IMPLEMENTATION.md)，实际状态事件见[生成矩阵](COLA_STATE_MACHINE_FLOW.md)。下文保留设计评审记录。

[原方案](COLA_PAYMENT_INTEGRATION.md) · [问题清单与实施阶段](PAYMENT_IMPLEMENTATION_PLAN.md) · 基线 a4381c7 · 待实施

先在支付尝试上验证 COLA。以下矩阵按现有持久化状态整理，事件名是内部决策语义。除已发布的 trade.* 事件外，不据此扩展公共协议。每行未列出的组合默认拒绝，跨域事实由所属模块裁决。

## 1. 状态归属与迁移

| 对象 | 来源状态 | 事件与必要条件 | 目标及本地动作 |
| --- | --- | --- | --- |
| 订单 | 新建 | 报价、主体、预占通过 | 正应付进入 PENDING_PAYMENT。零应付沿用原免支付路径，不建渠道尝试 |
| 订单 | PENDING_PAYMENT | 发起支付，已通过订单授权和试点资金检查 | 保持原状态，登记 paymentStartedAt。支付中由意图和尝试表达 |
| 订单 | PENDING_PAYMENT | 到期或取消 | 无支付风险按原逻辑取消并释放，否则进入 CLOSING 并阻止新支付 |
| 订单 | CLOSING | 已证明无可支付尝试 | CANCELLED，释放仍处于预占的库存 |
| 订单 | PENDING_PAYMENT、CLOSING | 匹配本单的首笔足额正常收款，财务仍 UNPAID | PAID，确认预占、会员消费事实、首单及 Outbox |
| 支付意图 | 新建、READY | 建立唯一活动尝试，无成功指针和关闭屏障 | 初始 READY，登记活动尝试后 PENDING |
| 支付意图 | READY | 无活动尝试且满足本地关闭条件 | CLOSED |
| 支付意图 | PENDING、REVIEW | 正常收款且成功指针为空 | SUCCEEDED，原子绑定唯一收款 |
| 支付意图 | READY、PENDING | 新异常实收 | REVIEW。已有成功指针不可改写 |
| 支付意图 | 有活动尝试且无成功指针 | 当前尝试可靠关闭 | 清活动指针。订单关闭中转 CLOSED，否则回 READY |
| 支付尝试 | 新建 | 原号、渠道和金额冻结 | PREPARED，登记 PAYMENT_RECOVER |
| 支付尝试 | PREPARED | SUBMIT，当前许可有效且未过期 | UNKNOWN，先提交 submitted_at 再发网络 |
| 支付尝试 | PREPARED | LOCAL_CLOSE，从未提交且不会再派发 | CLOSED，写关闭依据 |
| 支付尝试 | PREPARED、UNKNOWN | VERIFIED_CLOSE，原号可靠关闭 | CLOSED，写渠道证据，重算意图 |
| 支付尝试 | PREPARED、UNKNOWN | RECEIVED，原号收到可信新资金 | SUCCEEDED，按下文分类。收款成功不自动代表订单已付 |
| 支付尝试 | UNKNOWN | 查单未定、超时或收到二维码 | 保持，按原号恢复，不开放第二次扣款 |
| 支付尝试 | CLOSED、SUCCEEDED | 新资金或矛盾证据 | 保持终态，另记异常或复核，已收款禁止关闭 |
| 退款 | 新申请 | 锁原收款，累计成功与未决占用均计入额度 | PENDING_APPROVAL 或 READY，固化分摊与策略版本 |
| 退款 | PENDING_APPROVAL | 同意、拒绝、到期三者按版本竞争 | READY、REJECTED 或 EXPIRED。拒绝和过期释放未提交额度 |
| 退款 | READY | 原绑定可用且通过派发许可 | SUBMITTED，事务外提交 |
| 退款 | SUBMITTED | 成功、永久失败或未定 | SUCCEEDED 更新累计退款；FAILED 仅凭永久失败证明释放；未知保持占用 |
| 履约 | PAID | 按原合同确认整单实际交付 | FULFILLING，保留交付证据，拣货和发车不能替代交付 |
| 履约 | FULFILLING | 买家确认或获授权的完成事实 | COMPLETED，校验旧版本与完成时间 |
| 退货 | 新建、OPEN | 创建申请后按整批验收，校验权限、版本和数量 | 创建 OPEN 不变库存，验收为 INSPECTED，按验收结果处理回库，退款另走资金流程 |
| 库存 | RESERVED | 正常收款确认或可靠取消 | CONFIRMED 或 RELEASED，互斥。退货单独累计回库数量，不反向重置预占 |

核对入口：[订单](../transaction-order/src/main/java/com/lrj/trade/order/OrderService.java) · [履约 SQL](../transaction-order/src/main/resources/mapper/order/FulfillmentMapper.xml) · [退货 SQL](../transaction-order/src/main/resources/mapper/order/FulfillmentIngressMapper.xml) · [支付 SQL](../transaction-payment/src/main/resources/mapper/payment/PaymentMapper.xml) · [退款 SQL](../transaction-refund/src/main/resources/mapper/refund/RefundMapper.xml) · [库存](../transaction-inventory/src/main/java/com/lrj/trade/inventory/InventoryService.java)

## 2. COLA 接入点和事务边界

transaction-payment 内部定义 PaymentAttemptPolicy.decide(snapshot,event)。依赖只进入该模块。规则按版本构建一次，不能让不同租户共用可变上下文。第三方枚举、凭据和 Spring Bean 不进入领域快照。

| 入口 | Guard 读取 | 决策及执行主体 |
| --- | --- | --- |
| PaymentService.create | 订单归属、预算回执、商户、渠道、过期时间、活动尝试 | 保留受理逻辑；创建尝试和任务同事务。已有在途同渠道返回原支付号，切换渠道报 PAYMENT_UNRESOLVED |
| PaymentDispatchService.prepareInTransaction | 最新订单、风险有效期、提交时间与关闭屏障 | 首次 SUBMIT 做条件更新。已提交后走 QUERY，认证补建仍须重新取得许可 |
| OrderResolutionService | 未提交证明、活动指针、关闭屏障 | LOCAL_CLOSE 或等待查关单。不能仅凭用户取消释放库存 |
| PaymentObservationService | 可信收款、已记流水、原订单和意图 | RECEIVED 或 VERIFIED_CLOSE。业务服务负责资金、账本、事件与库存事务 |

COLA Condition 只判断快照，Action 只填写本调用的计划。返回值包含结果、旧状态、目标、预期版本、原因码和计划动作。原状态返回必须明确判定 DUPLICATE、WAIT、REVIEW 或 REJECT。禁止用通用 setStatus 绕过 Mapper。写入按原锁序执行，预期单行更新为零时回滚重读；明确允许的终态保持单独分支。任务完成校验租约令牌。第三方调用严格在事务外。

## 3. 收款竞争与回归判据

先按原渠道商户和交易流水去重。相同事实只认一次，归属或金额等冲突转复核。新流水沿用 [PaymentObservationService](../transaction-payment/src/main/java/com/lrj/trade/payment/PaymentObservationService.java) 的分类优先级：

1. 尝试已关为 AFTER_TERMINAL，订单已取消为 AFTER_CLOSE。
2. 已有正常收款为 EXCESS，金额币种不符为 AMOUNT_MISMATCH，其余不具备正常收款资格的为 EXCESS。
3. NORMAL 同事务完成收款、账本、订单、库存、会员及事件。异常实收保留账本，触发唯一 REFUND_COMPENSATE，不重复履约。退款成功更新财务维度 PARTIALLY_REFUNDED 或 REFUNDED，不重置履约进度。

测试逐个枚举状态 × 事件，断言目标、原因和动作。对以下竞争分别交换提交顺序：收款与关闭、两笔不同交易号、审批与过期、旧租约与新租约、回库与重复验收。使用隔离 MySQL 断言最终余额、预占、行数、业务事件及审计，不能只断言 fireEvent 返回值。

LEGACY 为初始写路径。SHADOW 中两种策略对同一快照计算，只有旧策略执行；影子超时或异常单独计数。全矩阵及日切回放无未解释差异，才按租户开启 ENFORCE。新策略异常回滚，新尝试可切回 LEGACY，在途按第 4 节处理，绝不在一次调用中重做。其他六个对象继续沿用原服务，逐个通过同样门槛后再评估迁移。

## 4. 规则版本与运行管理（88831fc 复审增补，待实施）

**决策归属。** 每个支付尝试在创建事务中固定 rule_version，影子版本另记，不影响实际执行。策略只从发布包的白名单注册，按对象类型和版本隔离机器 ID。运营台可查规则图、准入条件名、动作名和拒绝原因，不开放在线改写规则。构建时从同一清单生成图和矩阵，校验重复边、不可达状态、终态出边以及允许保持原状态的事件。

| 场景 | 决策与恢复 |
| --- | --- |
| 新旧实例混跑 | 先让所有执行节点支持旧、新两版，再为新尝试选新版本。已有尝试直到结束都按原版本；旧数据明确映射 LEGACY |
| 错版任务或缺少规则 | 暂停该尝试的新增派发并告警。持久接收可信通知，交支持原版本的节点处理，不能把缺版解释为拒付 |
| SHADOW 差异 | 保存输入摘要、两版输出、动作集和原因。影子执行不能写库或调用渠道。对同一快照离线重放，核对决策和实际资金效果 |
| 回退 | 新尝试恢复旧版本；在途继续由兼容原规则的节点处理。必须切换在途规则时，先冻结、对比历史样本并对版本做受审条件更新。未完成兼容验证不得卸载原版 |
| 终态迟到证据 | 按收款分类保留事实，不能为匹配规则重开订单。缺少凭据或规则时持久待核，保留人工追踪号 |

**风控与资金分离。** [现有派发服务](../transaction-payment/src/main/java/com/lrj/trade/payment/PaymentDispatchService.java) 将 DENY 映射为任务 REVIEW，[恢复 Worker](../transaction-jobs/src/main/java/com/lrj/trade/jobs/PaymentRecoveryWorker.java) 处理任务；这条分支不直接改支付意图。新增只读展示投影，不能把任务 REVIEW 视作资金 REVIEW。建议拒绝后隐藏支付动作，允许取消。外部人工复核中保留 WAIT 和案件号；复核截止不晚于订单到期。放行需新一轮绑定输入和有效期的 ALLOW，禁止覆盖旧 DENY。未提供复核能力时明确拒绝本次支付，走现有可靠关闭后才允许新尝试。已提交的尝试即使被限制也继续收证、查单。

**零元订单。** [订单创建](../transaction-order/src/main/java/com/lrj/trade/order/OrderService.java) 的免支付路径为 PAID + NO_PAYMENT_REQUIRED，确认预占但无正常收款和首单事实。[商城试点签价](../transaction-server/src/main/java/com/lrj/trade/server/checkout/CheckoutPilotPriceService.java) 当前要求正应付，不能由零元用例放宽。普通和零元订单分别测试履约资格，详见[跨系统设计](PAYMENT_SYSTEM_INTEGRATION.md)。

**诊断。** 记录租户、对象号、前后版本、来源事件、规则版本、原因、旧新状态、耗时和结果。失败事务的诊断通过独立受控日志保留，不伪装成已提交迁移。以进入状态的时间计算停留时长，轮询和重试不得重置计时。E10、E17、E20 必须覆盖以上分支。
