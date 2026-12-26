# 资金积压观测运行说明

后台worker每15秒依次采样payment、refund、reconciliation三个域。普通API不启动采样，Prometheus抓取不查询数据库。间隔由TRADE_FINANCIAL_OBSERVATION_INTERVAL_MILLIS控制，范围5～60秒。V030为五张既有表增加覆盖索引，不新增业务表或修改资金事实；394项组合全量通过后，已迁移共享V030并核对五个覆盖索引；47业务表658字段注释完整。

| 指标 | 含义 |
| --- | --- |
| trade.financial.backlog.count.lower.bound | 每状态数量，上限10001，达到上限代表至少该数量 |
| trade.financial.backlog.oldest.age.seconds | 当前样本最老事实距今秒数；空队列0，尚无有效样本NaN |
| trade.financial.observed.at.seconds | 各域最近一次成功采样的主库时间；首次失败为0 |
| trade.financial.observation.failures | 各域累计采样失败次数，不输出异常原文 |

固定状态：支付UNKNOWN、退款资金HELD/SUBMITTED、支付/退款回调PENDING/REVIEW，以及差异OPEN/PROCESSING。UNKNOWN年龄从首次派发许可开始，不证明已发到渠道；退款预占年龄包含审批等待，不能解释为渠道耗时。

域失败保留旧样本，故告警必须同时判断新鲜度，不能把长期未更新的旧数量当作当前值。默认15秒采样可用45秒作为示例新鲜度窗口，自定义间隔同步调整。多个worker看到相同全局数据，聚合取新鲜样本的max，不能sum。计数达到10001时只能报告下界，不能报告精确积压；不跨币种合计资金金额。

无租户、订单、会员、渠道主体标签，不提供外部业务明细接口。采样三域各有三秒只读查询预算；失败不自动释放退款资金或改变UNKNOWN状态，也不自动暂停新订单。自动积压/磁盘准入保护与生产告警阈值/容量验收仍待完成。

验证：实际MySQL查询、九个固定状态、覆盖索引EXPLAIN、10002行积压的10001上限、关闭差异排除、域故障保旧样本和单线程生命周期已验证；原始证据位于任务evidence/financial-observation。初轮唯一中文注释门禁遗漏已修并定向复验，不伪称初轮全绿。

## P13 资金告警与离线演练

将 `deploy/monitoring/financial-alerts.yml` 加入 Prometheus 的 `rule_files`。每套规则仅覆盖一个环境、一个共享主库，抓取任务名固定为 `transaction-center-worker`，每个 Worker 有唯一 instance。多库共用 Prometheus 时需先按库隔离选择器、匹配和聚合。仅加载实际规则文件，排除 `*.test.yml`。抓取账户需要 `trade.metrics.read`，采集时保留三个域的时间戳和九组数量、年龄指标。

默认采样、抓取和规则评估间隔均为 15 秒。仅使用抓取成功、主库时间戳为正、样本年龄小于 45 秒且时钟超前不超过 5 秒的观测。自定义间隔时同步校准窗口和测试。以下均为初始演练阈值，生产启用前须根据审批时限、渠道 SLA 和历史流量校准。

| 告警 | 触发条件 | 首次排查 |
| --- | --- | --- |
| TradeFinancialWorkerDegraded | 已发现的实例抓取失败或不足三个新鲜域持续 1 分钟 | 查看 up、授权、单域失败计数和主库时钟 |
| TradeFinancialDomainBlind | 某域全部实例无新鲜观测持续 2 分钟，包括目标全部消失 | 优先恢复服务发现、抓取和只读采样，再判断积压是否清空 |
| TradeFinancialCallbackReview | 支付或退款回调待复核持续 1 分钟 | 按域核查验签结果和审计凭证 |
| TradeFinancialBacklogDelayed | UNKNOWN、已提交退款或待处理回调超过 5 分钟，差异超过 1 小时，退款预占超过 24 小时，任一条件持续 2 分钟 | refund_held、refund_submitted 均在 payment 域，分别查审批与原路退款渠道状态 |
| TradeFinancialBacklogSaturated | 单状态达到 10001 下界持续 1 分钟 | 分域检查消费速率、重试和连接池，避免直接全表计数 |

执行 `bash scripts/verify-monitoring.sh`，使用固定版本 promtool 检查规则并回放故障和恢复样本。CI 同步运行。实际接入后还需验证通知路由、恢复通知和 Prometheus 自身存活。单个目标从服务发现移除后无法仅凭 up 判断预期副本数，需与部署清单核对。时间戳仍刷新时，单独过滤掉某个状态指标也不会触发域失联告警。

观测失联时业务告警可能随旧值退出而消失。恢复判据为三个域重新持续采样，且通过授权后台核对积压和资金事实。记录故障窗口、域、实例和处置凭证。告警不触发自动补偿、重放或解冻。
