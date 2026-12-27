# 跨服务追踪上下文接入

原合同02第12行要求traceparent跨服务透传，敏感字段不进日志。当前事件traceId是持久UUID；审批拒绝Failure.traceId是ARJ审计编号，必须保留定位能力。规范依据为[W3C Trace Context](https://www.w3.org/TR/trace-context/)，不是自行扩展身份认证协议。

- core提供有界不可变TraceContext及显式可关闭线程作用域；非InheritableThreadLocal，嵌套作用域恢复旧值，线程复用不能遗留前请求。trace-id为32位小写十六进制、span-id为16位，均非全零。新的本地ID使用随机值。UUID事件traceId保留原字段和格式，用同128位转换关联，不改历史载荷或schemaVersion。
- HTTP最外层过滤器校验单个traceparent：00版恰好55字符；ff/坏字段/全零/多值忽略并创建新根；较新版本在有界长度内按已知前缀兼容解析。进入服务生成新span，保持有效trace-id。响应返回当前traceparent。它仅为观测关联，不能影响认证、租户或业务授权。不透传任意tracestate/baggage，不记录原始头，不增加逐请求日志。
- 错误响应的普通UUID关联取当前trace；ARJ审批审计编号保持不变，独立响应traceparent连接该请求，不能覆盖审计回执或把trace-id当审计主键。
- V031在tc_job_lease增加可空trace_parent（55字符、中文注释及规范格式约束）。新insert/schedule在原事务捕获当前上下文，ON DUPLICATE不改原值。已有任务NULL保留，领取/续租返回该上下文；恢复和重试不改它。wake/人工重放沿原因果根，不更改永久业务/事件身份。
- 八个Worker的processLease使用显式作用域包住原实现；按持久父上下文创建当前span，无上下文的历史任务新建本地根，finally恢复线程上下文。通过真实持久任务与复用线程测试，不能只验证静态解析器。
- V1事件工厂优先使用当前trace对应UUID，无上下文仍生成本地UUID。OutboxEventCatalog验证后向Message携带原traceId；Kafka附加符合W3C的traceparent，保持原eventId头和payload逐字不变。当前Worker trace与事件相同时沿当前span；历史补漏根不同时使用事件trace-id生成独立发送span，不伪造未知父span。历史全零UUID无法作为W3C trace-id时新建安全本地根，不改原载荷。
- 支付宝沙箱、微信模拟器、支付风控与试点报价来源核验的 HTTP 出站请求发送独立子 span。每次重新请求生成新 span-id，保留调用链的 trace-id 及 sampled 位。缺少调用上下文时使用独立未采样根。请求签名、原业务关联头和验签依据不变，不传播 baggage、身份材料或原始入站头。验证范围为本地模拟器，未验证外部服务是否接续。

验证集中覆盖：无头/合法/坏值/多值/新版本前缀、跨租户线程复用隔离、HTTP到V1及耐久job一致、重试/接管与历史NULL、Kafka原载荷与新增头、ARJ审计号保留。资金状态、永久重放、原锁序和外部网络事务边界均不得变化。

独立设计复核补充：兼容解析较新版本后，输出与持久化统一为本服务支持的00版55字符；仅继承sampled位，新根默认00，HTTP 可配置新根采样比例。上下文仅包processLease，不包claim/维护轮询。人工重放不能替换持久事件trace。Kafka新增traceparent头须同步生成器与AsyncAPI，不增加或修改原payload字段。

## P13 采样和故障定位

`TRADE_TRACING_ROOT_SAMPLING_PER_TEN_THOUSAND` 控制 HTTP 缺少合法父头时新建根的 sampled 位，范围 0 至 10000，默认为 0。例如 100 表示约 1%。无效配置启动失败。已有合法父头继承上游决定，外部可设置该位，不能用它作为访问许可或无限制采集的依据。这里只传播采样决定，未启用 OTLP 导出。采集平台仍需独立限流和脱敏。

1. 从响应 traceparent 取 32 位 trace-id。普通错误的 UUID 去掉连字符后可对照。审批拒绝的 ARJ 编号单独按租户查审计，不做 UUID 转换。
2. 在已有应用日志搜索 `traceId=<32位小写十六进制>`，用 spanId 区分 HTTP、任务和投递尝试。未进入作用域的后台日志对应字段为空。相同 trace-id 可能由不同调用者提供，必须再核对授权租户和业务事实。自定义日志模板需保留 MDC 的 traceId、spanId。
3. 退款审批按已授权的租户和退款号定位 tc_refund_workflow，核对 trace_parent、attempts、status 和投递位置。V068 只为首次入队保存父头。历史 NULL 每次发送生成独立未采样根，不回填，也不借用轮询线程上下文。审批回执是独立入口，仍按原审批关联号核对。普通 Outbox 的 traceId 继续来自持久事件。
4. 渠道侧按相同 trace-id 和不同客户端 span 排查请求。外部平台未接续时回到原渠道查询和审计流程，禁止以链路缺失判定资金失败或直接重新发起退款。避免在排查记录中复制令牌、签名、凭证和请求原文。
