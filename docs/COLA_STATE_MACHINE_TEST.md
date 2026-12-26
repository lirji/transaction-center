# PaymentAttempt 验证记录

2026-12-26 · [实现与运行手册](COLA_STATE_MACHINE_IMPLEMENTATION.md) · [由测试生成的逐格对照报告](COLA_STATE_MACHINE_FLOW.md)

## 复现

项目根目录使用 JDK 21、Maven、Docker。前端使用 pnpm 9。以下数据库由 Testcontainers 按测试创建，禁止把故障用例指向共享库。为避免同一 target 混用旧类与新 XML，串行运行 Maven 命令。

```bash
export MAVEN_ARGS="-Dtrade.test.mysql-image=mysql:8.4.11"
python3 scripts/verify-compose-config.py
bash scripts/verify.sh
(cd frontend/apps/console && pnpm install --frozen-lockfile && pnpm lint && pnpm test && pnpm build && pnpm exec playwright test --workers=2)
bash scripts/verify-console-integration.sh
bash scripts/verify-multi-instance.sh
```

只在审查规则变更时使用下列命令重新生成矩阵，随后核对 Git 差异。正常测试逐字检查已提交版本。

```bash
mvn -Dtest=PaymentAttemptPolicyTest -Dsurefire.failIfNoSpecifiedTests=false -Dtrade.generate.attempt=true test
```

浏览器联调脚本会启动随机端口 API、OIDC、真实 MySQL 和本地 Vite。开发实例按[根目录说明](../README.md#开发运行与-dev_infra)注入专用隔离库与 JWT 等配置，再运行 `java -jar transaction-server/target/transaction-server-0.1.0-SNAPSHOT.jar`。仓库默认关闭 Worker，验收使用测试显式领取，不能由应用健康推断已有消费。

## 用例与证据

|场景|自动化入口与判据|
|---|---|
|P0 / E02|基线 4e9f22c 加特征测试 4efafb9，在 V054 上 34 项通过。competingDispatchPermitsAndDistinctReceiptsConserveFunds 以屏障同时放行两个许可及两笔流水，断言一次 CREATE、一次 QUERY、两笔账、唯一补偿和一次订单事件|
|R06|PaymentAttemptPolicyTest.matrixAndGuards 枚举 4 × 10 × 48 组合。独立旧实现与 COLA 的完整 Decision 相等，显式检查未定义组合、终态保持、动作授权、覆盖、可达与重复边。对照范围为内存快照，非线上历史回放|
|实例与故障|concurrentCallsDoNotSharePlans 并行调用一万次。contextsShareOneRegisteredMachineAndRejectIdCollision 创建两个 Spring 上下文并触发注册冲突。versionPinningAndFailureIsolation 和 shadowCannotBlockCallerOrAuthorizeWrites 注入抛错、偏差、延时及队列饱和|
|E02 / E12 / E20|FoundationTest.pinnedRulesRaceCallbackAgainstQueryAndRejectStalePlans 在 SHADOW 与 ENFORCE 各跑一次双 Worker；CREATE 后超时，旧计划写入零行。原号查询与通知竞争，两个 Inbox 事件处理完成，仅一个账本、订单事件和库存确认|
|E03|enforcedCloseAndPaymentCommitInBothOrders 先锁订单再放行对手，交换收款和取消、可靠关闭的提交顺序；关闭先赢时保留 CLOSED、AFTER_TERMINAL 和一笔补偿。原有 closeAndRealReceiptCompeteWithoutLosingFundsOrDoubleStockEffects 补充自由竞争|
|E04 / E10|riskMissingProviderNeverMarksSubmittedOrCallsChannel、riskAllowExpiresForReplayButNeverBlocksQueryOrRealFunds、riskExpiryWhileWaitingForFencingLockRollsBackCreatePermission 核对 WAIT、DENY、ALLOW、过期、租约与原号查证。买家拒绝展示和重新授权待 P3/P9|
|回滚、重复及乱序|paymentSettlementRollsBackAllDomainsOnCallerFailure、callbackSettlementFailureRetriesOriginalRecordWithoutLosingMoneyEvidence、callbackWorkerCommitAcknowledgementLossCannotRestartCommittedTask、staleCallbackWorkerRollsBackBusinessButKeepsDurableReception、reliableClosedCallbackReleasesOnlyAfterProcessingAndLateFundsRemainExceptional|
|E17|serviceZeroOrderNeedsNoAddressAndNeverBecomesFirstPaidOrder 覆盖现有免支付语义；实物零元履约指令、新旧消费者去重待 P7|
|E20|oldWriterWithoutRuleColumnUsesLegacyAndCanStillClose 覆盖旧列集写入。missingAttemptVersionKeepsEncryptedCallbackAndBlocksDispatch 注入未来版，保留 Inbox 复核与库存，无账本及新许可。旧包直接处理新规则不受支持，上线前必须先升级全部执行节点|

## 复审结论

- 高风险，旧实现对 markAttemptSucceeded 的零行结果不加区分。现按终态显式保留新资金，只有未决状态执行条件更新；零行回滚，旧计划不得继续。用真实版本变化和关闭后迟到账验证。
- 高风险，风控指针也会增加 version。获取风险许可后重新锁读，租约续期后再核验时限，网络只在事务外。SHADOW 无业务写入能力，ENFORCE 异常无回退重做。
- 中风险，关单请求与可靠终态容易混淆。增加 REQUEST_CLOSE 只请求证据，LOCAL_CLOSE 与 VERIFIED_CLOSE 分别检查依据。风险任务复核不写资金复核。
- 中风险，注册冲突与超时可能影响多上下文。类初始化发布只读机器，调用私有上下文，影子队列有界且不继承调用线程上下文。提交、回滚和未知结果分别记录。
- 未覆盖真实渠道验签、原号幂等及关闭墓碑，真实商户日切、主库切换、生产压测和灰度均未执行。不得据此开放真实扣款。

## 本机执行记录

后端提交 `01731a1`，macOS arm64、JDK 21.0.11、Maven 3.9.12、Testcontainers MySQL 8.4.11。未使用正式库。

- Compose 16 项通过。verify.sh 成功，SDK 5 项通过，server 464 项中 463 项通过、1 项跳过。未配置 TRADE_ARCHIVE_TEST_ENDPOINT，退款历史归档恢复未运行。两套隔离库均迁移至 V055，JAR 内含 V055 及 COLA 5.0.0。错误码和 7 种事件的合同验证通过，Python 9 项通过。
- 研发中一次专项复验与重新编译重叠，旧 JVM 加载了引用新 source 字段的 Mapper XML，两个测试失败。最终同版全量执行涵盖这两个用例，均通过。不得并行改写同一构建目录。
- 控制台 lint、53 项单测、生产构建通过。首次浏览器合同测试的 2560px 用例超出 30 秒，保留原断言和超时，用两个并行 worker 重跑 20 项通过。
- verify-multi-instance.sh 11 项通过，包含两个 API、两个 Worker 的同键竞争、租约独占、陈旧写回滚、进程退出接管、恢复任务消费及 API 重启。它验证同版多进程，不覆盖生产老包执行新规则。
- Flyway 在 MySQL 8.4.11 提示其已验证范围至 8.1。实际隔离迁移和回归已执行，生产数据量下的 DDL 时间及锁等待仍需预演。
- 控制台提交 `0bb47d6`，verify-console-integration.sh 真实 Spring API、OIDC、MySQL 和 Chromium 共 13 项通过。从订单资金明细进入支付，筛选已收款，断言 LEGACY 和已核实新收款，检查北京时间及独立列。

## P0/P1 最终交付与 P2 起点

2026-12-26，任务分支 `feat/cola-payment-attempt-state-machine` 已集成到 [main 的 2313e6a](https://github.com/lirji/transaction-center/commit/2313e6a1238426e516834bb036c69b52822c5c96)。特征测试 4efafb9、支付核心 01731a1、只读控制台 0bb47d6、实施记录 4d87bd1 和 50dbd66，最终合并保留 a4347f2 的共享表格更新。合并后再次通过前端 lint、构建、53 项单测、20 项浏览器合同和 13 项真实联调。[GitHub Actions 51888582110](https://github.com/lirji/transaction-center/actions/runs/51888582110) 对应此提交，verify、frontend、multi-instance 三项均成功。本任务独立工作树已清理。

保留 LEGACY 默认值。没有生产部署、生产迁移或真实扣款授权。R06 仅通过仓内验收，E10、E17、E20 的剩余条件见上表。正式放量前仍需审批、日切、容量、真实渠道幂等与可靠关闭验证，R18 的跨 Worker 协调仍需单独验收。

[P2 数据与接口设计](PAYMENT_DATA_AND_API_DESIGN.md) 沿用当前提交许可、原号恢复与 Inbox 事务。先冻结产品、环境、凭据引用和外部号，再交付买家收银材料、通知、SDK 与模拟闭环。渠道展示材料不构成资金事实，不能借新页面绕过风控或重建支付号。
