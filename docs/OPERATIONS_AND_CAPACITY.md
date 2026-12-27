# 部署运维与容量验证

更新日期：2026-09-09。运行说明依据代码基线3187c57。前后端本机部署与演示库V033迁移已完成；验证范围见 [当前交付状态](PROJECT_STATUS.md)。本次仅同步文档，未重新部署、迁移或执行压测。返回 [文档导航](README.md)。

## 1. 本地运行拓扑与前置条件

使用 Docker Compose、Bash 和 Python 3；选择本机构建时另需 Java 21、Maven、Node.js和pnpm。公共中间件复用 dev_infra：MySQL 8.4（容器 infra-mysql84:3306，宿主 43306）、Redis 7（infra-redis7:6379，宿主 46379）、Kafka 3.8（infra-kafka38:9092，宿主 49092）。实际地址以目标环境配置为准。

项目 [Compose](../deploy/compose.yaml) 不启动这些公共组件。运行账号与迁移账号仅访问交易专用库，凭据放在 Git 忽略的配置或外部 Secret 中；不要打印展开后的含密码 Compose 配置。

| 角色 | 启动方式 | 运行责任 |
| --- | --- | --- |
| API | 默认 trade-api | HTTP 服务；固定关闭后台领取、Outbox 发布/维护 |
| Worker | 显式 worker profile | 八类恢复/发布通道；无宿主端口映射 |
| 运营台 | 默认trade-console，源码frontend/apps/console | Nginx静态页面与/api/代理，宿主4180；Casdoor登录和交易运营 |
| 演示种子 | dev-seed profile | 仅 transaction_center_dev 专用库，正常业务服务写种子 |

当前本机部署的演示 API 使用 `deploy/.env.demo` 与 `transaction_center_dev`。重新运行前核对配置文件及目标库，不能根据默认值误切回其他库。账号位置和开通步骤见 [Casdoor 接入](CASDOOR_LOCAL_SETUP.md)；这里不复制任何凭据。

## 2. 运行入口与检查

仓库根 [README](../README.md) 提供首次配置步骤。[docker-start.sh](../scripts/docker-start.sh) 从源码构建镜像并等待健康；本机Java/Maven和Node.js/pnpm可用时使用 `--local-build`，需要 Worker 时加 `--worker`。以下为已使用的启动入口；本次文档同步未重复执行：

```bash
# 本机已有演示配置时，用明确的配置文件构建并启动前后端。
TRADE_ENV_FILE=deploy/.env.demo ./scripts/docker-start.sh --local-build

# 基础存活/数据库健康检查。
curl -fsS http://127.0.0.1:8400/actuator/health
```

首次镜像/依赖下载可能需要网络。`--local-build` 的 Maven 打包跳过测试，只用于构建；健康为 UP 也不证明 JWT、渠道资金或业务闭环验收通过。探针冷启动宽限 300 秒，脚本最多等待 600 秒，提前就绪会提前返回。

后台开关不能因任务积压就未经配置直接全部打开。启用前核对对应迁移、密文密钥、渠道适配和来源授权。省略 `--worker` 不会停止此前已运行的 Worker。停机与日志命令见根 README，使用自定义配置时需保持相同 env-file。

当前本机只部署trade-api与trade-console，未启用trade-worker。后台默认关闭时 READY 任务不会自行消失；运行通道关闭与任务为空是不同状态。Worker 默认收尾预算 30 秒，Compose stop_grace_period 为 60 秒；失联工作由租约到期后接管，不靠人工重置 RUNNING。

## 3. 配置与资源预算

| 配置 | 代码/配置初值 | 含义与范围 |
| --- | --- | --- |
| Hikari maximum-pool-size | 10 | 每个应用进程的数据库连接上限 |
| Hikari connection-timeout | 3000ms | 获取连接等待预算 |
| MyBatis default-statement-timeout | 10s | 单语句超时；不是所有 HTTP 的端到端超时 |
| TRADE_ORDER_TTL_SECONDS | 900 | 支付截止检查；不代表到点可无条件释放 |
| TRADE_CATALOG_CACHE_ENABLED | false | 展示 Redis 缓存 |
| TRADE_CATALOG_QUERY_DB_CONCURRENCY / RATE | 2 / 64 | 每实例回源并发/每秒令牌补充速率 |
| TRADE_CATALOG_QUERY_MAX_KEYS / WAIT_MS | 1024 / 150 | 在途查询键上限/单飞等待预算 |
| TRADE_HOT_SKU_PERMITS / MAX_KEYS | 32 / 4096 | 每实例热点预占与跟踪键预算 |
| TRADE_WORKER_ENABLED | false | 常驻后台运行；Compose Worker 显式 true |
| 回调线程/其他业务通道 | 支付回调 2，其余各 1 | 实际发布/对账查询关闭时对应通道 0；总上限 16 |
| TRADE_OUTBOX_ENABLED | false | 是否向 Kafka 发送；关闭仍保留事件任务 |
| TRADE_OUTBOX_MAINTENANCE_ENABLED | false | 周期历史发布补漏 |
| TRADE_FULFILLMENT_ENABLED | false | 履约写入与会员确认，另需来源权限 |
| TRADE_AUTOMATIC_ADMISSION_ENABLED | false | 积压与实际数据库磁盘自动保护 |

值来自 [application.yml](../transaction-server/src/main/resources/application.yml)、[Compose](../deploy/compose.yaml)、各配置类。Compose已补齐自动准入系列、订单归因开关与信任配置、管理证据及管理查询限额透传；默认值、Worker入口隔离和校验方式见[配置与隔离联调](CONSOLE_INTEGRATION.md)。自动准入仍须核对真实数据库存储映射后才可启用。

连接预算需要累加：若 API 数量为 A、Worker 数量为 W，各池仍为 10，则应用连接上限约为 `10 × (A + W)`，另留迁移、观测、运维及其他服务连接余量。此式不是吞吐公式。Worker 线程数也不等于数据库连接数，但增加线程会提高竞争，必须联动观察。

## 4. 身份、密钥与观测

访问令牌需合法签名、iss/aud/有效期、非空 sub、规范正整数字符串 tenant_id；管理员 scope 含 trade.admin。证据、对账、履约和审批各有独立开关/权限。监控 `/actuator/prometheus` 需要 `trade.metrics.read`，普通管理员不自动拥有抓取权限。

地址与回调加密配置为空时相关能力拒绝执行，不生成默认密钥。历史密文需要保留原密钥版本；外部 KMS 和密钥轮换流程需有明确验收。新环境不能把本地专用 Casdoor 数据库保护配置推断为已具备生产统一身份治理。

| 观测范围 | 代码已有观测点 | 运维解释 |
| --- | --- | --- |
| Worker | polls、handled、errors、elapsed、active、running | handled 不等于资金成功数 |
| 商品保护 | 缓存命中、负命中、回源、单飞、拒绝、热点跟踪 | 关注故障时回源是否仍有界 |
| Outbox | READY/RUNNING/REVIEW 数量下界、最老年龄、采样时间/失败 | 每状态截断到 10001，不能当精确总量 |
| 财务 | 支付/退款/对账积压与样本新鲜度 | 某域失败不应被其他域成功掩盖 |
| 自动准入 | trade_automatic_admission_blocked | 自动暂停不代表人工策略已恢复 |
| 基础设施 | 需接入 DB 连接/锁/IO/复制、Kafka、主机指标 | 仅有应用指标不足以判断生产健康 |

指标抓取读取缓存采样结果，不为每次 Prometheus 请求扫业务表。同一数据库多个 Worker 看到同一全局队列，应按数据库部署维度聚合并取适当 max，不能 sum 重复计算；同时检查每实例样本新鲜度和缺失。

[monitoring](../deploy/monitoring/) 中已有规则文件，文件存在不等于已加载到 Prometheus/Alertmanager，也不等于已经通知人员。追踪通过 traceId/traceparent 关联请求、任务与事件；日志避免原始主体、回调正文、密钥和任意异常正文。

## 5. 常见故障处理路径

| 现象 | 先核对 | 允许的恢复方向 |
| --- | --- | --- |
| 商品请求 429 增多 | 热键比例、单飞/回源拒绝、Redis 延迟、池等待 | 调整经压测的预算/缓存配置；调用方退避 |
| 新订单/支付 503 | 人工策略、自动样本是否过期、积压/磁盘映射 | 原因恢复后按有效策略恢复；已有业务继续 |
| 支付 UNKNOWN / CLOSING 长时间不动 | 原渠道号、恢复通道、租约、可信关闭证据 | 查原号并保留资金/库存，不按本地超时强改失败 |
| 退款 SUBMITTED 长期未知 | 原退款号、回调密钥版本、恢复通道、渠道结果 | 查询与耐久消费，保持预占；禁止重复新号退款 |
| Worker RUNNING 残留 | owner/token/lease_until、进程存活、DB 时间 | 让到期接管协议恢复，不手改 token/attempts |
| Outbox REVIEW | 合同、发送错误分类、Kafka ACK、事件版本 | 修复原因后走受控重放接口，保留 eventId/payload |
| Outbox 采样缺失/过期 | Worker 生命周期、数据库、抓取 JWT | 修复采样/认证；缺数据不能解释为空队列 |
| 对账 RESULT_ACCEPTED | Inbox 后续结果、差异案例当前状态 | 完成外部核对；不能视为自动结案 |

受控 Outbox 重放需要 trade.admin 与 trade.events.replay、版本、幂等键、原因和工单引用；工单引用只是审计字段，不表示系统已创建外部工单。维护扫描只为 PENDING 白名单 V1 补任务，不重启 DONE/REVIEW，也不删除历史事实。

滚动升级后补漏要考虑旧写入进程及在途事务。固定 ID 上界不是提交水位，周期扫描需从零开展新轮次以覆盖迟提交低 ID，不能只维护一个无限递增游标。

## 6. 测试分层与现有入口

| 层级 | 入口/资产 | 可以说明 | 不能说明 |
| --- | --- | --- | --- |
| 编译打包 | Maven package，部署脚本跳过测试路径 | 当前依赖及代码能构建 | 正确性/容量通过 |
| 后端回归 | `mvn verify` | 默认测试集与隔离 MySQL 功能验证 | 真实渠道、Redis/Kafka 显式 IT、容量 |
| 统一验收 | [scripts/verify.sh](../scripts/verify.sh) | Docker 前置、Maven 回归及 Python 合同检查 | 生产发布已完成 |
| Redis/Kafka 专项 | RedisCatalogCacheIT、KafkaPublisherIT | 指定中间件的显式集成 | 大规模故障/消费者业务签收 |
| 身份本地验收 | [verify-casdoor.py](../scripts/verify-casdoor.py) | 专用演示环境协议与权限 | 生产 IAM 或所有页面验收 |
| 容量/故障 | 下述矩阵，待执行 | 指定负载和环境的容量与恢复证据 | 对任意硬件/数据规模的通用承诺 |

统一验收需要 Docker，数据库测试使用临时隔离 MySQL 8.4；没有 Docker 应失败，不静默跳过。Redis/Kafka IT 需显式执行并隔离测试键/主题，详细命令见相应专题。本次文档整理没有运行这些集成或回归命令。

## 7. 容量验证方案（待执行）

### 7.1 固定实验条件

先记录代码提交及工作区差异、Java/容器资源、A/W 副本数、每通道线程、连接池、MySQL/Redis/Kafka 配置、网络拓扑、磁盘和测试工具版本。容量数据至少包含租户/会员/商品/SKU/仓库/订单/流水/任务数量及索引分布；通过种子脚本或业务 API 写入隔离库。

区分“并发用户数”“施加 RPS”“成功业务 RPS”“包含限流的响应 RPS”。负载必须同时覆盖同 SKU/同会员/同商户与分散场景；每笔新订单使用独立报价和合法请求，同键重放作为单独场景，否则会把重复缓存结果误当订单创建吞吐。

本地单机 dev_infra 结果只代表开发环境。真实渠道先用明确合同的隔离模拟/沙箱验证延迟和不确定结果，生产渠道及共享实例故障注入需单独授权。

### 7.2 压测矩阵

| 场景 | 负载变化 | 正确性断言 | 主要观测 |
| --- | --- | --- | --- |
| 商品列表/详情 | 热缓存、冷缓存、随机不存在键 | 租户/发布代次隔离，价格最终主库裁决 | P95/P99、命中率、回源与拒绝 |
| 展示缓存故障 | 隔离 Redis 不可用/超时 | DB 回源仍受预算，不无限扩散 | 池等待、超时、429/503、内存 |
| 分散正常下单 | 逐级增 RPS/并发，多 SKU/多租户 | 一报价一单，所有预占/事件共同提交 | 成功创建 RPS、事务时长、死锁 |
| 单热点 SKU | 集中不同请求争抢有限库存 | 无负库存、成功预占总量不超库存 | 热点拒绝、行锁等待、公平性 |
| 重复命令 | 同键同摘要/异摘要竞争 | 同摘要同结果，异摘要冲突 | 重放时延、唯一键等待 |
| 支付与取消 | 成功/关闭/迟到回调交错 | 不丢资金、不重复确认、不提前释放 | UNKNOWN/CLOSING 年龄、恢复延迟 |
| 退款竞争 | 多笔申请累计到额度边界 | 成功+在途不超实收/组件；未知保留额度 | hold 等待、重复源号、恢复积压 |
| 并发退货 | 同原预占/双向跨仓/重复验收 | 累计实收与回库预算、双仓守恒 | 余额锁、重复流水、死锁 |
| Worker 故障 | 领取后退出、租约过期、旧进程返回 | 陈旧提交回滚，新 token 接管 | 接管时间、重复远程观察 |
| Kafka 故障 | 发送失败、ACK 后本地失败 | 事件不丢，重复 eventId 不重复消费 | 积压增长、恢复排空速率 |
| 自动准入 | 高低阈值、过期样本、磁盘信号失效 | 暂停新增，恢复通道仍可推进 | 开关滞回、有效样本年龄 |
| 多副本与租户 | API/Worker 副本变化、冷热租户混合 | 无跨租户干扰/饥饿，预算可控 | DB 连接总数、各租户完成时延 |

### 7.3 阶梯与验收方式

建议先做低流量正确性基线，再阶梯增加负载（例如目标的 25%、50%、75%、100%），每阶梯明确预热与稳态窗口；稳态后做突发、故障和恢复，最后执行较长持续负载观察资源增长。具体持续时间、数据规模和通过阈值需写进实验计划，不能把本段示例当已批准生产 SLO。

吞吐验收同时报告成功业务、预期拒绝和异常失败，P99 明确计算口径；不能大量拒绝后仍声称订单 RPS 达标。零超卖、零重复资金记账、零超额退款和跨租户隔离属于不变量；发现任何违反即停止该轮验收并保留证据。

稳态队列需满足消费速度能覆盖生成速度；若故障积压为 B、恢复消费速率为 μ、新增速率为 λ，则仅当 μ > λ 时，理想排空时间约为 `B / (μ - λ)`。这是容量估算，实际还受重试退避、租户轮转和渠道限额影响。

连接占用可先用 `并发占用 ≈ 成功 TPS × 平均持连接秒数` 估算，再用实测分布检查尾延迟；不要用 HTTP 平均耗时替代事务持连接时间。磁盘预算需包含业务表/索引、Outbox/Inbox、日志及数据库自身开销，不能仅按消息 payload 平均大小估算。

### 7.4 每轮报告必须保留

环境与版本、种子规模/分布、负载脚本及参数、预热/稳态窗口、成功/拒绝/错误数、P50/P95/P99、连接/锁/CPU/IO/内存、任务年龄与排空时间、SQL 执行计划、业务不变量核对、故障注入及恢复时间线。结论只适用于该次配置，不复用历史测试数量冒充当前全量结果。

## 8. 生产完成条件

待验证范围包括真实渠道与来源身份、Kafka 生产安全/复制及消费者合同、数据库存储映射、备份恢复演练、应用与数据库容量、可用区故障、告警通知、业务与前端闭环。当前代码具备多项内部机制，但这些环境结果需单独形成证据后才能宣称生产就绪。

## 9. 历史文档整理验证记录（2026-09-08）

下述数量只代表当时的源码快照；当前OpenAPI为69路径/81操作，迁移文件为33份。最新测试和部署证据见 [当前交付状态](PROJECT_STATUS.md)。

2026-09-08 完成静态校验：六份新文档的 111 个本地链接均存在；10 个模块及其直接内部 Maven 依赖与 POM 一致；32 份迁移中的 48 张业务建表全部纳入数据目录；OpenAPI 文件统计为 55 路径/66 操作。七个 Mermaid 代码块已检查围栏完整性，未执行图形渲染验证。

已对照 Commands、库存 Mapper、热点准入、商品查询/Redis、租约 Mapper/Service、Worker 装配、履约入口及配置类核对关键描述，并给九份历史专题增加时效说明。`git diff --check` 通过；未运行 Java 回归、数据库/中间件集成、服务部署或压力测试，历史测试结果不计作本次结果。

## P12 热点库存专项

在可用 Docker 的隔离环境运行 `mvn -B -Dtest=HotInventoryIT -Dsurefire.failIfNoSpecifiedTests=false test`。CI 的 inventory-capacity 作业归档 hot-inventory-evidence，原始结果为 `transaction-server/target/capacity/hot.json`。每次对照应保留提交号、运行号和完整矩阵。

- 单实例、MySQL 8.4.11，每组新租户、单商户、单仓、25 个实物 SKU，每个库存 100。100 个会员各持独立双行报价，首行分散在 12 个 SKU，末行按 20%、50%、90% 命中同一热点，其余分散在另外 12 个 SKU。24 个并发线程分别对照 10、16、20 个连接和 2、4、6、32 个单键许可。报价和种子不计入下单耗时。
- acceptedPerSecond 为成功单数除以整组墙钟时长。P95/P99 只计算成功请求，从线程进入下单至服务返回。acceptedSql 和 busySql 是各自请求的 MyBatis prepare 均值，busy 为零时 busySql 记零。busyInserts 统计拒绝前尝试过主单插入的请求。lockWaitMs 是隔离实例 InnoDB 行锁累计等待增量，包含其他行锁和并发重叠时间。
- 每行 connections 记录并发下单窗口内同一 Hikari 池的计时器差值。acquired 和 returned 是借还次数，acquireMicros 和 usageMicros 分别是获取和持有连接的累计微秒数。分别除以借出和归还次数得到每次平均值。窗口涵盖成功与拒绝，排除造数、锁等待查询和库存核对。若借还次数与预期不符，先查额外事务和后台活动。计时器覆盖整个连接池，无法据此计算单请求分位数。
- [原路径基线 29e30ca](https://github.com/lirji/transaction-center/actions/runs/51946032443) 的 3600 次请求中成功 2875 笔，725 笔热点拒绝均已尝试写入主单，拒绝平均 32.69 条语句。若复用同一会员，会员当前读会掩盖 SKU 竞争，不能替代本场景。
- 现有订单幂等回放优先。新增订单在写主单前按报价顺序取得全部实物行许可，独立预占仍在命令内准入。拒绝时保留原键和请求，退避后重试。CI 要求热点拒绝不尝试插入主单，并核对余额、预占、流水、事件与成功订单。出现异常可回退订单提前准入及对应测试，保留库存条件更新和原有命令准入，无需改库。

本测试在获取事务连接后才检查许可。提前获取会延长许可占用，低许可可能降低成功率。默认 32 许可高于 10 个连接，不能保护连接池免于耗尽。保留默认值，调整前需另测多实例、持续混合支付和退款流量下的等连接耗时、成功率及尾延迟。单组短样本不作为生产容量承诺。

[提前准入对照 2ec918c](https://github.com/lirji/transaction-center/actions/runs/51946448138) 使用与 29e30ca 相同的逐行预占路径，成功 2602 笔，热点拒绝 998 笔，拒绝前尝试主单插入 0 笔。拒绝平均 16 条语句，成功仍为 51 条。两次独立运行的拒绝比例从 20.1% 增至 27.7%，不能据此下调默认许可。后续合入批量读取和预占会改变语句数量，应单独比较。

### 下单与资金处理共用连接池

`trade.order.pool-headroom` 控制每实例下单并发。默认 0 关闭限制。启用时填小于 Hikari 最大连接数的正整数，启动时按实际池上限减去该值计算许可数。以 10 个连接和预留 2 为例，普通下单和试点下单合计最多同时执行 8 个请求。两条 POST 路由包括同键回放都先竞争许可，饱和时立即返回 HTTP 429、`ORDER_CAPACITY_BUSY` 和 `Retry-After: 1`。等待后保留原键和原请求体重试，避免在结果未知时换键。支付、退款、关单和订单查询不占这组许可。

该设置只限制同步 HTTP 下单。它不增加数据库总连接数，也不保证其他读请求、后台任务、内部调用或嵌套事务无法用完余量。连接池大小和预留量一起按实例配置并重启生效。启用前对照下单拒绝率、借连接等待、支付入账与退款确认耗时及积压。回退时改回 0 并滚动重启，不修改已提交业务事实。

用 `mvn -B '-Dtest=HotInventoryIT#fundsProgressDuringOrderSaturation' -Dsurefire.failIfNoSpecifiedTests=false test` 复现连接竞争。CI 在 hot-inventory-evidence 中归档 mixed.json。十连接池分别对照预留 0 和 2，每组十轮，每轮十笔独立会员双行订单命中同一末行 SKU。在主单插入前暂停已借连接的事务，向另一租户同时提交一笔模拟已验真收款和一笔已审批、已准备派发的部分退款成功事实。无预留组观测两个资金线程进入等连接队列后再保持 200 毫秒，有预留组要求两笔资金事务均在恢复下单前完成。每轮记录等待线程、恢复前完成数和两笔事务耗时（微秒）。最后原键重试拒绝单，重放资金事件，核对库存、账本笔数和金额。

此实验验证连接占满时能否继续处理资金。人为暂停时间计入耗时，不能据此估算自然流量延迟收益。未经过真实渠道或公网，未模拟同一业务行的锁冲突。

[7909a0d 隔离库对照](https://github.com/lirji/transaction-center/actions/runs/51950118523) 中，未预留组 100 笔下单首次全部受理，暂停期间 20 笔资金事务均等待连接。预留 2 组 80 笔下单首次受理，20 笔在执行 SQL 前被限流并于恢复后原键重试成功，10 笔收款与 10 笔部分退款在恢复下单前全部完成。两组重放核账与库存检查通过。此结果仅覆盖上述受控竞争场景，默认值仍为 0。

## P13 容量预警与下单过载保护

`TRADE_ORDER_POOL_HEADROOM` 默认 0。单独配置正数保留原有下单并发上限。可额外设置 `TRADE_ORDER_POOL_PRESSURE_ENABLED=true`，启用时预留量必须大于零且小于连接池上限。仅使用默认 Hikari 数据源。两个下单入口取得并发许可后检查本机池状态，池尚未初始化、有等待者或活跃连接数达到上限减预留量时，释放许可并返回原有可重试 429。下次请求重新判断。其他业务仍可并发借用连接，瞬时检查无法保证硬隔离。此开关独立于磁盘和积压准入，不改变回调、退款、支付及后台恢复路径。

在 Prometheus 加载 `deploy/monitoring/capacity-alerts.yml`，API 与 Worker 的 job 分别为 `transaction-center-api`、`transaction-center-worker`，建议每 15 秒抓取一次。使用已有 `trade.metrics.read` 授权。API 线程观测需开启 `SERVER_TOMCAT_MBEANREGISTRY_ENABLED=true`，检查受保护端点是否有 tomcat_threads_busy_threads 和 tomcat_threads_config_max_threads。未采集的指标不会触发对应规则。仅将使用有界 Tomcat 工作线程池的实例纳入该线程规则。

| 告警 | 初始演练条件 | 排查与恢复 |
| --- | --- | --- |
| TradeConnectionPoolPressure | 单池活跃占比至少 90% 或有等待者持续 2 分钟 | 检查慢查询、长事务和跨实例总连接预算 |
| TradeHttpThreadPressure | 单连接器忙线程占比至少 90% 持续 2 分钟 | 结合连接等待、下游耗时定位阻塞 |
| TradeOrderCapacityRejected | 单实例单原因 5 分钟估算拒绝至少 10 次 | slots 查并发许可，pool 查共享连接压力。保留原幂等键退避重试 |
| TradeAdmissionCapacityLow | 数据库卷可用字节低于暂停值的 1.5 倍或积压下界达到高水位的 80%，持续 1 分钟 | 核实卷映射、发布消费速率和人工隔离队列 |
| TradeAutomaticAdmissionBlocked | 自动准入持续暂停 1 分钟 | 先确认采样有效，再核对磁盘与积压恢复水位和人工策略 |

后两项仅在启用[磁盘与积压自动准入](AUTOMATIC_ADMISSION_DESIGN.md)后生效。比例以配置的暂停阈值为分母，可超过 1。无有效样本时返回 NaN，自动准入保持关闭。磁盘指标只来自已核对的数据库卷。上线前按真实容量校准阈值，使用 `bash scripts/verify-monitoring.sh` 离线回放，核对预警、暂停与恢复。告警本身不修改开关。

## P13 告警通知与恢复

[Alertmanager 配置](../deploy/monitoring/alertmanager.yml) 适用于交易中心专用实例。共用平台应将路由限定在交易中心子树内，并为抑制规则的来源和目标同时添加服务匹配条件，保留平台原有根路由。不要将此文件作为 Prometheus 规则加载。Prometheus 的 `rule_files` 仅加载 `*-alerts.yml`，用 `alerting.alertmanagers` 指向环境内的 Alertmanager。

每套规则仍只覆盖一个环境的一套共享主库。Prometheus 在 `global.external_labels` 中提供非空 `environment` 和 `cluster`，后者在同一环境内唯一标识该套交易系统。同库高可用副本向 Alertmanager 发送前应统一副本标签，保留业务实例的 instance。分组键包含环境、集群、告警名、job、资金域与状态，同组各实例仍在 Webhook 的 alerts 数组中逐条呈现。

| 等级 | 接收端 | 首次等待 | 同组变化检查 | 持续提醒 |
| --- | --- | --- | --- | --- |
| critical 或未识别等级 | trade-oncall | 10 秒 | 1 分钟 | 30 分钟 |
| warning | trade-operations | 30 秒 | 5 分钟 | 4 小时 |

两路都启用恢复通知。挂载只读 Secret 文件 `/run/secrets/trade-oncall-url` 和 `/run/secrets/trade-operations-url`，各含对应接收端的完整 HTTPS URL。配置禁止跟随重定向。不要把真实 URL、令牌、业务明细或审批凭证写进仓库和告警标签。装载前用 `amtool check-config` 校验，持久化 Alertmanager 数据目录以保留通知记录。接收端按环境、groupKey 和各条 fingerprint 维护状态，区分 firing 和 resolved，重复投递应幂等。网络超时可能发生在接收成功之后。

同一环境、集群、资金域、状态的积压达到计数上限时，抑制对应的回调复核或积压超时提醒。四个标签任一缺失时保留通知。其他域、状态及观测失联告警照常投递。上限告警解除而低等级问题仍存在时，低等级通知重新生效。先核对每条告警的状态和样本新鲜度，再确认业务恢复，不能依据一条恢复消息执行补偿或解冻。

执行 `bash scripts/verify-notifications.sh` 校验原配置并启动一次性无外网容器，仅缩短分组等待与变化检查间隔。两个本地回环路径接收合成通知，验证规则分流、跨环境隔离、重复上报、503 重试、抑制解除和恢复。CI 同步执行。长周期持续提醒、真实接收端、值班确认与高可用切换仍需在获授权环境单独验收。

## P13 Grafana 资金与运行状态

[导入交易中心看板](../deploy/monitoring/grafana/dashboards/trade-finance.json)，UID 为 `trade-finance`。在目标 Grafana 组织中准备 UID 为 `trade-prometheus` 的 Prometheus 数据源。通过 Grafana 代理访问并按运维权限限制查询，凭证由部署环境管理。也可将 dashboards 目录交给已有文件供应器。先确认 UID 未被其他看板使用。每个数据源只对应一个环境、一套共享交易库，避免混合不同库的全局计数。看板不提供租户隔离，不向商户开放。

1. 在 Prometheus 加载 `financial-alerts.yml` 的记录规则，核对 API 和 Worker 抓取 job、三域时间戳和九种状态。默认显示最近一小时，每 30 秒刷新。回看历史时，状态与条形图以所选时间范围的结束时刻为准。
2. 先检查三个域是否完整。每个状态须有有效的计数与年龄，域完整只说明至少有新鲜样本，仍需结合 Worker 单实例告警。短暂采样中断与查询错误应先查数据源和规则评估。
3. 按行对照积压下界和最长等待。退款预占包含审批等待，达到 10001 条后仍可能增长。计数按状态分别展示，不相加为交易数或退款金额。查看支付、退款和对账趋势，再对照 Outbox 及资源占用。曲线缺口不代表积压清零。连接池与线程取同实例同池占比的最大值。
4. 修改看板时运行 `python3 scripts/grafana-dashboard.py`，提交生成器与 JSON。运行 `bash scripts/verify-monitoring.sh` 核对设计令牌、文件一致性、规则和实际 PromQL。看板仅使用 Grafana 内置组件，无需安装额外插件。
