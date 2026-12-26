# 交易侧对账接口与操作

交易中心提供原始资金事实、可信差异受理和独立只查单。账单下载格式、匹配算法及最终封账仍由真实渠道合同和 recon-platform 负责。本阶段不自动改写资金、不自动结案、不直接退款。

| 入口 | 权限与开关 | 结果 |
| --- | --- | --- |
| GET /internal/v1/reconciliation/money-facts | trade.reconciliation.read；reconciliation.enabled；读取服务白名单 | 有界候选扫描后的渠道资金事实，200 |
| POST /internal/v1/reconciliation/reports | trade.reconciliation.report；report-enabled；独立报告白名单 | 永久来源事件受理，首次 OPEN，201 |
| GET /internal/v1/reconciliation/cases/{caseNo} | 财务读取 scope、开关、白名单 | 本租户单个差异详情及证据引用，200 |
| GET /api/v1/trade/admin/reconciliation-cases | trade.admin | 脱敏差异摘要，200 |
| POST /api/v1/trade/admin/reconciliation-cases/{caseNo}:query | trade.admin 与 trade.reconciliation.query；query-enabled | 永久首次排队结果，202 |
| GET /api/v1/trade/admin/reconciliation-operations | trade.admin | 当前持久执行状态，200 |

所有租户来自验签 JWT。报告 sourceId 为服务端固定配置，不能由正文覆盖。永久回执独立于可淘汰的 Commands；同键异内容冲突，不同来源事件的相同业务差异可以归并。新修订必须关联同来源、渠道、账单日期和行键的较早版本；旧证据不覆盖。

资金事实包含异常实收及成功退款，在途预占不作为资金发生。先扫描至多100个租户流水候选再过滤渠道，因此空页可能 hasMore=true；应按 nextCursor 继续。固定上界不是提交水位，各页不是同一个冻结快照。迟提交低 ID 需在新轮次从0补读，并按永久 ledgerNo 去重。

查询操作只接受 QUERY_PAYMENT 或 QUERY_REFUND，原引用从case取得。退款必须已有 submitted_at，且申请、资金、原渠道币种一致；不支持则拒绝受理并保持原状态。query-enabled 默认关闭；Worker开启后使用独立 RECON_QUERY 通道，线程计入全局16上限。默认该通道不发现租户、不领取任务。

操作状态：QUEUED → RUNNING → RESULT_ACCEPTED 或 REVIEW；不确定结果回QUEUED，最多五次转REVIEW。REPLAYABLE_ABSENCE直接待核对，不进入CREATE/补建/关单。RESULT_ACCEPTED只说明渠道证据已进入耐久接收路径，不能当作资金已处理、差异已解决。case保持PROCESSING；旧操作达到终态后，可携最新case版本提交新查询，保留全部旧操作。

永久POST重放始终返回首次QUEUED及原case版本。要查看当前进度，应读操作队列。工单引用并不表示系统已经创建或投递外部工单。真实生产渠道、证据签名、时区/账期/手续费、更正账单及外部确认仍需后续验证。

## P8 账单核对与封账前检查

[离线核对工具](../scripts/reconciliation/check.py) 供交易、对账和财务系统联验。它读取受控导出的 JSON，生成差异请求草稿和阻断项。它不下载渠道文件，不向其他系统发送数据，也不签发财务审批、核销或封账凭证。银行明细留在 ERP，交易库只新增 V065 差异修订串行化键。原有对账入口的默认开关和授权保持不变。

### 用合成数据复验

在仓库根目录执行以下命令。Python 3.11 及以上环境需有对应的 IANA 时区数据。归档目录应为当前用户独占，文件系统需支持同目录硬链接。

```sh
sample=docs/contracts/reconciliation-v1
archive=$(mktemp -d)
python3 scripts/reconciliation/check.py "$sample/control.json" "$sample/statement.json" "$sample/scans.json" "$archive" --settlement "$sample/settlement.json"
python3 -m unittest discover -s scripts/reconciliation
```

示例收款 10000 分，手续费 60 分，ERP 两笔匹配结果 4000 分和 5940 分。输出 FINANCE_REVIEW_REQUIRED，退出码 0，表示可以送财务复核。重跑相同输入复用原结果。少 1 分或移除结算文件时输出 BLOCKED，退出码 1。文件缺失、摘要不符、重复字段、控制总额不符、分页断裂或修订冲突时退出码 2，不应沿用旧的核对结论。

### 输入与数据归属

每份文件上限 32 MiB，每组最多 10 万条。单次按环境、租户、原渠道绑定、币种、时区、账日和修订处理。大账期、跨账日合并清算和未支持的费种调整留给正式对账系统处理。以下是联验格式，渠道原始文件必须先由受信的对账侧验证来源、签名、完整性和控制总数，再转换为约定输入。摘要只能检验内容一致性。

|输入|约定|
|---|---|
|[control.json](contracts/reconciliation-v1/control.json)|独立控制清单。scope 绑定范围，sha256 绑定规范化账单文件原始字节。complete、count 和 totals 来自完整性证明。expectedFees 按 lineId 给出独立费用依据，禁止从待核账单反推。|
|[statement.json](contracts/reconciliation-v1/statement.json)|每行用稳定 lineId。amount 为正整数最小单位，fee 为有符号整数，正值收费，负值返还。退款必须带渠道退款号和原支付流水。账日按 scope.zone 的本地零时至次日零时左闭右开，occurredAt 必须含时区。|
|[scans.json](contracts/reconciliation-v1/scans.json)|两轮 money-facts 原始响应页数组。每轮从 0 开始，保留首个 upper，用 nextCursor 续扫至 hasMore 为 false，空页仍需续扫。每页 tenantId、channelCode、channelId 和 bindingHash 必须匹配，after 回显输入游标。两轮变化时阻断并暂不产生永久报告。两轮相同仍不能证明不存在迟提交，正式日切需补扫及控制总数。|
|[settlement.json](contracts/reconciliation-v1/settlement.json)|batches 按账单行分配净额，matches 只含 ERP 提供的脱敏唯一匹配引用、记账日、币种、金额及批次分配。一个批次可匹配多笔到账，一笔到账也可拆给多个批次。核对范围内不接受重复匹配号。跨文件、跨周期核销唯一性仍由 ERP 和对账平台保证。|

bindingHash 使用交易侧 Checks.hash，依次输入固定文本 `reconciliation-binding-v1`、租户十进制 ID、渠道绑定十进制 ID、渠道代码、原渠道商户号。每个 UTF-8 值前加字节数十进制文本和冒号，拼接后取 SHA-256 小写十六进制。对账侧从已签收的商户映射计算期望值，不能从任一待核交易页复制后当作独立证据。

### 差异回传与修订

1. 核对账单和两轮事实的方向、原流水、金额、币种、账日和手续费。EXCESS 为渠道有、本地无，SHORT 为本地有、渠道无。AMOUNT 和 FEE 单列。重复、跨日、原支付不符和币种错误映射为 STATUS，在 blockers 保留具体原因。异常实收独立阻断。禁止只按金额认领。
2. 归档目录按账单范围和修订锁定摘要，结果按内容摘要独立保存。输入证据须由来源系统另行留存。reports 内每个对象可由受信 recon 服务核实来源与证据引用后，按原 eventId 提交到 POST /internal/v1/reconciliation/reports。仅命中唯一交易事实时带 RECEIPT 或 REFUND 引用。无本地引用的长款只能先核实归属，不能编造查单目标。
3. 保存受理返回的 caseNo。更正时递增 revision，并在 control.priorCases 中用 `externalLineKey:differenceType` 映射到最新案件 UUID。首次发现差异可以来自任意文件版本。V065 按租户、来源、渠道、账日、稳定行键、差异类型串行受理，拒绝缺少最新关联或从陈旧案件分叉。原始内容在较新修订后仍可重放。错误只有修订证据才能更正，旧案件不自动关闭。
4. 结算缺失、净额或行分配不符、未到应结日的未达项及已到期差额都阻断。金融事实只通过现有受控 QUERY_PAYMENT 或 QUERY_REFUND 补查。差异归零后仍需独立财务复核、跨期说明、银行凭证与受控封账流程。正式封账及封账后重开由对账平台和 ERP 执行。
