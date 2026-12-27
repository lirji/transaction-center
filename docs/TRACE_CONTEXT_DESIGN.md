# 跨服务追踪上下文接入

原合同02第12行要求traceparent跨服务透传，敏感字段不进日志。当前事件traceId是持久UUID；审批拒绝Failure.traceId是ARJ审计编号，必须保留定位能力。规范依据为[W3C Trace Context](https://www.w3.org/TR/trace-context/)，不是自行扩展身份认证协议。

- core提供有界不可变TraceContext及显式可关闭线程作用域；非InheritableThreadLocal，嵌套作用域恢复旧值，线程复用不能遗留前请求。trace-id为32位小写十六进制、span-id为16位，均非全零。新的本地ID使用随机值。UUID事件traceId保留原字段和格式，用同128位转换关联，不改历史载荷或schemaVersion。
- HTTP最外层过滤器校验单个traceparent：00版恰好55字符；ff/坏字段/全零/多值忽略并创建新根；较新版本在有界长度内按已知前缀兼容解析。进入服务生成新span，保持有效trace-id。响应返回当前traceparent。它仅为观测关联，不能影响认证、租户或业务授权。不透传任意tracestate/baggage，不记录原始头，不增加逐请求日志。
- 错误响应的普通UUID关联取当前trace；ARJ审批审计编号保持不变，独立响应traceparent连接该请求，不能覆盖审计回执或把trace-id当审计主键。
- V031在tc_job_lease增加可空trace_parent（55字符、中文注释及规范格式约束）。新insert/schedule在原事务捕获当前上下文，ON DUPLICATE不改原值。已有任务NULL保留，领取/续租返回该上下文；恢复和重试不改它。wake/人工重放沿原因果根，不更改永久业务/事件身份。
- 八个Worker的processLease使用显式作用域包住原实现；按持久父上下文创建当前span，无上下文的历史任务新建本地根，finally恢复线程上下文。通过真实持久任务与复用线程测试，不能只验证静态解析器。
- V1事件工厂优先使用当前trace对应UUID，无上下文仍生成本地UUID。OutboxEventCatalog验证后向Message携带原traceId；Kafka附加符合W3C的traceparent，保持原eventId头和payload逐字不变。当前Worker trace与事件相同时新建发送子span；历史补漏根不同时使用事件trace-id生成独立发送span，不伪造未知父span。历史全零UUID无法作为W3C trace-id时新建安全本地根，不改原载荷。
- 支付宝沙箱、微信模拟器、支付风控与试点报价来源核验的 HTTP 出站请求发送独立子 span。每次重新请求生成新 span-id，保留调用链的 trace-id 及 sampled 位。缺少调用上下文时使用独立未采样根。请求签名、原业务关联头和验签依据不变，不传播 baggage、身份材料或原始入站头。验证范围为本地模拟器，未验证外部服务是否接续。

验证集中覆盖：无头/合法/坏值/多值/新版本前缀、跨租户线程复用隔离、HTTP到V1及耐久job一致、重试/接管与历史NULL、Kafka原载荷与新增头、ARJ审计号保留。资金状态、永久重放、原锁序和外部网络事务边界均不得变化。

独立设计复核补充：兼容解析较新版本后，输出与持久化统一为本服务支持的00版55字符；仅继承sampled位，新根默认00，HTTP 可配置新根采样比例。上下文仅包processLease，不包claim/维护轮询。人工重放不能替换持久事件trace。Kafka新增traceparent头须同步生成器与AsyncAPI，不增加或修改原payload字段。

## P13 采样和故障定位

`TRADE_TRACING_ROOT_SAMPLING_PER_TEN_THOUSAND` 控制 HTTP 缺少合法父头时新建根的 sampled 位，范围 0 至 10000，默认为 0。例如 100 表示约 1%。无效配置启动失败。已有合法父头继承上游决定，外部可设置该位，不能用它作为访问许可或无限制采集的依据。默认只传播采样决定。启用下文的 OTLP 开关后才会导出。采集平台仍需独立限流和脱敏。

1. 从响应 traceparent 取 32 位 trace-id。普通错误的 UUID 去掉连字符后可对照。审批拒绝的 ARJ 编号单独按租户查审计，不做 UUID 转换。
2. 在已有应用日志搜索 `traceId=<32位小写十六进制>`，用 spanId 区分 HTTP、任务和投递尝试。未进入作用域的后台日志对应字段为空。相同 trace-id 可能由不同调用者提供，必须再核对授权租户和业务事实。自定义日志模板需保留 MDC 的 traceId、spanId。
3. 退款审批按已授权的租户和退款号定位 tc_refund_workflow，核对 trace_parent、attempts、status 和投递位置。V068 只为首次入队保存父头。历史 NULL 每次发送生成独立未采样根，不回填，也不借用轮询线程上下文。审批回执是独立入口，仍按原审批关联号核对。普通 Outbox 的 traceId 继续来自持久事件。
4. 渠道侧按相同 trace-id 和不同客户端 span 排查请求。外部平台未接续时回到原渠道查询和审计流程，禁止以链路缺失判定资金失败或直接重新发起退款。避免在排查记录中复制令牌、签名、凭证和请求原文。

## P13 OTLP 采集、查询与隔离演练

API 和 Worker 分别配置。默认不创建导出器，不使用全局 OpenTelemetry SDK。使用 Spring Boot BOM 管理的 SDK，HTTP 父头、日志 MDC、任务持久化及 OTLP 使用同一组标识。

| 环境变量 | 含义 |
| --- | --- |
| TRADE_TRACING_OTLP_ENABLED | 默认 false。启用后仅导出已采样的操作 |
| TRADE_TRACING_OTLP_ENDPOINT | 采集器源地址，无路径、查询串、凭据或末尾斜杠。远端使用 HTTPS，本机可用 http://127.0.0.1:4318 |
| TRADE_TRACING_MAX_SPANS_PER_SECOND | 默认每进程每秒 100，允许 1 至 10000。入站 sampled 也占预算 |
| TRADE_TRACING_ROOT_SAMPLING_PER_TEN_THOUSAND | 缺少合法父头时新根的采样万分比，默认 0 |

OTLP/HTTP 使用 protobuf 向 /v1/traces 和 /v1/logs 发送。两条独立队列各最多 1024 项，每批最多 128 项，调度间隔一秒，单次导出超时两秒。超预算回退为原有上下文传播，观察 trade_tracing_limited_total。链路可能因限流、丢包、队列满、历史无头或未采样而不完整。采集不参与业务重试。此适配器不接受 URL 内凭据，需要专用认证时由受控本机采集器对接上游。

固定操作覆盖 HTTP、八类任务、审批发送、同根 Kafka 发布、微信、支付宝、风控和试点报价查询。只发送固定服务名 transaction-center、操作枚举、技术结果、时间与链路标识。Loki 接收的是完成摘要，未转发全量控制台日志。HTTP 的 5xx 和未正常返回标错，后台 RETRY、REVIEW、LEASE_LOST 标错，渠道调用关注技术结果。completed 不能证明资金成功。没有验签依据、请求参数、原始 URL、响应正文或异常文本。不得用 traceId 作为授权、审计主键或 Loki 索引标签。

### 本机验证

执行 `bash scripts/verify-tracing.sh`。脚本使用 Docker Compose、JDK 21、Maven 和 Python 3，创建随机项目、临时密码和回环端口，结束后清理该项目。默认 Docker 地址池不足时可设置 TRADE_DRILL_SUBNET 为已核对空闲的独立子网。使用真实 HTTP 过滤器和合成风控、任务及渠道作用域，模拟一次失败。验证 Grafana 代理查得四个 Tempo 跨度的父子结构以及四条 Loki 日志逐条对应，不调用外部支付平台。

如需交互检查，在独立环境为 TRADE_DRILL_PASSWORD 设置临时随机密码，使用 `docker compose -p trade-inspect -f deploy/monitoring/tracing/compose.yml up -d`，对同一项目执行 `port collector 4318` 和 `port grafana 3000` 查看回环地址。运行 `mvn -B -Dtest=OtlpDrillIT -Dtrade.drill.port=采集器端口 -Dsurefire.failIfNoSpecifiedTests=false test`。从 transaction-server/target/otlp-drill-id 读取本次标识。结束后对该演练项目执行 down -v。该配置使用临时存储和内部明文链路，禁止用于生产。

1. 在 Grafana Explore 选择 Trade Loki，查询 `{service_name="transaction-center"} |= "traceId=替换为32位标识"`。展开对应日志行，点击“查看链路”打开 Trade Tempo。
2. 在 Tempo 核对 HTTP_SERVER、RISK、REFUND_RECOVER、WECHAT 的父子关系和失败标记。点击跨度右侧日志链接，按同一服务和 traceId 回查。双向查询默认使用跨度前后各一分钟，长期任务请扩大时间范围。
3. 窄屏可手动复制 traceId，在单个 Explore 窗口切换至 Trade Tempo 的 TraceQL 查询，直接粘贴标识，避免双栏挤压。生产接入前单独核实数据源权限、网络隔离、留存、容量及真实下游接续。
