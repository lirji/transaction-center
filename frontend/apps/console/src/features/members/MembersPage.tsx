import { useDraftGuard } from '../../shared/ui/useDraftGuard'
import { Link } from 'react-router-dom'
import { ReviewDrawer } from '../../components/ReviewDrawer'
import { NumberedPagePager } from '../../components/NumberedPager'
import { useNumberedList, pageItems } from '../../shared/ui/useNumberedList'
import { memberSchema } from '../../shared/api/schemas'
import { appliedFilters } from '../../shared/ui/appliedFilters'
import { DateTimePicker } from '../../components/DateTimePicker'
import { Select } from '../../components/Select'
import { useState, type FormEvent } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Badge, Button, Field, Modal, PageHeader, Panel, StackForm, StateBanner, DataTable } from '../../components/ui'
import { api, isVersionConflict, isUncertainWrite, type Member } from '../../shared/api/client'
import { MutationBanner, QueryGate } from '../../shared/ui/QueryGate'
import { useAuth } from '../../shared/auth/useAuth'
import { TRADE_ADMIN_EVIDENCE_READ } from '../../shared/auth/auth-context'
import { parseBeijingInput } from '../../shared/api/businessTime'
import { FormValidationError, parseMemberId, parseTimeWindow } from '../../shared/api/validate'
import { dash, formatBeijingTime } from '../../shared/ui/display'

import { EmptySelect, FilterBar, TimeRangeFields } from '../../shared/ui/FilterBar'
import { isoFromSearch, useAdminListSearch } from '../../shared/ui/useAdminListSearch'

const MEMBER_FROZEN = 'FROZEN'
const MEMBER_ACTIVE = 'ACTIVE'
const MEMBER_STATUS_LABELS: Record<string, string> = { [MEMBER_ACTIVE]: '正常', [MEMBER_FROZEN]: '冻结' }

export function MembersPage() {
  const auth = useAuth()
  const canEvidence = auth.hasScope(TRADE_ADMIN_EVIDENCE_READ)
  const { params, after, page, setPage, apply, remove, setAfter, pageSize, setPageSize } = useAdminListSearch()
  const filters = {
    memberId: params.get('memberId') || undefined,
    status: params.get('status') || undefined,
    registeredFrom: params.get('registeredFrom') || undefined,
    registeredTo: params.get('registeredTo') || undefined,
  }
  const [memberFilter, setMemberFilter] = useState(filters.memberId ?? '')
  const [statusFilter, setStatusFilter] = useState(filters.status ?? '')
  const [registeredFrom, setRegisteredFrom] = useState(() => isoFromSearch(params, 'registeredFrom'))
  const [registeredTo, setRegisteredTo] = useState(() => isoFromSearch(params, 'registeredTo'))
  const [filterError, setFilterError] = useState('')
  const [evidenceMember, setEvidenceMember] = useState('')
  const [selected, setSelected] = useState<Member>()
  const [reason, setReason] = useState('')
  const [formError, setFormError] = useState('')
  const queryClient = useQueryClient()
  const query = useNumberedList({ queryKey: ['members', after, pageSize, filters], queryFn: ({ signal }) => api.members({ after, limit: pageSize, ...filters }, signal) }, { path: 'numbered-pages/members', schema: memberSchema, after: after, page: page, pageSize: pageSize, filters: filters }, pageItems)
  const [preview, setPreview] = useState<string>()
  const rowsOnPage = query.data ?? []
  const index = rowsOnPage.findIndex(row => row.memberId === preview)
  const current = rowsOnPage[index]
  const change = useMutation({
    mutationFn: (payload: { member: Member; targetStatus: 'ACTIVE' | 'FROZEN'; reason: string }) =>
      api.changeMemberStatus(payload.member.memberId, {
        expectedVersion: payload.member.version,
        targetStatus: payload.targetStatus,
        reason: payload.reason,
      }),
    onSuccess: async () => {
      setSelected(undefined)
      setReason('')
      await queryClient.invalidateQueries({ queryKey: ['members'] })
    },
    onError: async error => {
      if (isVersionConflict(error) || isUncertainWrite(error)) {
        await queryClient.invalidateQueries({ queryKey: ['members'] })
      }
    },
  })

  const live = rowsOnPage.find(row => row.memberId === selected?.memberId)
  const stale = !live || live.version !== selected?.version || live.status !== selected?.status
  const checkFirst = stale || isVersionConflict(change.error) || isUncertainWrite(change.error)
  const blocked = checkFirst || query.isError || query.isFetching || change.isPending
  const guard = useDraftGuard('会员状态修改', Boolean(selected && reason))
  function closeAction() {
    if (change.isPending) return
    guard.request(() => {
      setSelected(undefined)
      setReason('')
    })
  }

  function clearFilters() {
    setMemberFilter('')
    setStatusFilter('')
    setRegisteredFrom('')
    setRegisteredTo('')
    setFilterError('')
    apply({})
  }

  const activeFilters = appliedFilters(params, remove, [
    ['会员 ID', 'memberId', () => setMemberFilter('')],
    ['会员状态', 'status', () => setStatusFilter(''), (value) => MEMBER_STATUS_LABELS[value] ?? value],
    ['注册时间', ['registeredFrom', 'registeredTo'], () => { setRegisteredFrom(''); setRegisteredTo('') }],
  ])

  return (
    <div className="workspace queue-workspace">
      <PageHeader
        title="会员"
        description="查询会员注册与支付事实，按需冻结、解冻或评估资格。"
      />
      <MutationBanner error={change.error} success={change.isSuccess ? `已提交状态变更，记录编号 ${change.data?.resourceId}` : undefined} />
      <Panel className="table-panel queue-results">
        <div className="queue-heading"><h2 className="table-title">会员列表</h2><p>按会员状态及注册时间核对账户。</p></div>
        <div className="queue-filter">
          <FilterBar applied={activeFilters}
              onReset={clearFilters} invalid={Boolean(filterError)} activeAdvanced={params.has('registeredFrom') || params.has('registeredTo') ? 1 : 0}
            advanced={<TimeRangeFields labelPrefix="注册" from={registeredFrom} to={registeredTo} onFrom={setRegisteredFrom} onTo={setRegisteredTo} />} onSubmit={() => {
            setFilterError('')
            try {
              const window = parseTimeWindow(registeredFrom, registeredTo)
              apply({
                memberId: memberFilter.trim() ? parseMemberId(memberFilter, '会员 ID') : undefined,
                status: statusFilter, registeredFrom: window?.createdFrom, registeredTo: window?.createdTo,
              })
            } catch (cause) {
              setFilterError(cause instanceof Error ? cause.message : '筛选无效')
            }
          }}>
            <Field label="会员 ID"><input value={memberFilter} onChange={(event) => setMemberFilter(event.target.value)} inputMode="numeric" /></Field>
            <Field label="会员状态">
              <EmptySelect value={statusFilter} onChange={setStatusFilter} options={Object.keys(MEMBER_STATUS_LABELS)}
                optionLabel={(value) => MEMBER_STATUS_LABELS[value]} />
            </Field>
          </FilterBar>
          {filterError ? <StateBanner tone="warn" title="筛选条件无效" detail={filterError} /> : null}
        </div>
        <QueryGate query={query} onResetFilters={activeFilters.length ? clearFilters : undefined} emptyTitle="没有会员" emptyDetail="当前条件没有匹配的会员。">
          {(rows) => (
            <>
              <DataTable label="会员列表" className="trade-list-table pin-key">
                <thead><tr><th>会员名称</th><th>会员 ID</th><th>会员状态</th><th className="time-cell">注册时间（北京时间）</th><th>曾确认支付</th><th>版本</th><th>操作</th></tr></thead>
                <tbody>
                  {rows.map((row) => (
                    <tr key={row.memberId} className={row === current ? 'selected-order' : undefined}>
                      <td>{row.displayName}</td>
                      <td className="mono">{row.memberId}</td>
                      <td><Badge tone={row.status === MEMBER_FROZEN ? 'danger' : 'good'}>{MEMBER_STATUS_LABELS[row.status] ?? row.status}</Badge></td>
                      <td className="time-cell">{formatBeijingTime(row.registeredAt)}</td>
                      <td>{row.everPaid ? '是' : '否'}</td>
                      <td className="mono">{row.version}</td>
                      <td>
                        <Button tone="ghost" aria-haspopup="dialog" onClick={() => setPreview(row.memberId)}>会员详情</Button>
                        <Button tone="ghost" aria-haspopup="dialog" onClick={() => { setSelected(row); setReason(''); setFormError(''); change.reset() }}>
                          {row.status === MEMBER_FROZEN ? '解冻' : '冻结'}
                        </Button>
                        {canEvidence ? <Button tone="ghost" onClick={() => {
                          setEvidenceMember(row.memberId)
                          document.getElementById('member-eligibility')?.scrollIntoView({ block: 'start' })
                        }}>评估资格</Button> : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </DataTable>
              {current && <ReviewDrawer title={current.displayName} description="会员详情"
                index={index} count={rows.length} select={i => setPreview(rows[i].memberId)} close={() => setPreview(undefined)}
                footer={<>
                    <Link className="button secondary" to={`/payments?memberId=${current.memberId}`}>查看支付</Link>
                    <Link className="button primary" to={`/orders?memberId=${current.memberId}`}>查看订单</Link>
                  </>}>
                  <div><dt>会员 ID</dt><dd>{current.memberId}</dd></div>
                  <div><dt>会员状态</dt><dd><Badge tone={current.status === MEMBER_FROZEN ? 'danger' : 'good'}>{MEMBER_STATUS_LABELS[current.status] ?? current.status}</Badge></dd></div>
                  <div><dt>注册时间（北京时间）</dt><dd>{formatBeijingTime(current.registeredAt)}</dd></div>
                  <div><dt>曾确认支付</dt><dd>{current.everPaid ? '是' : '否'}</dd></div>
                  <div><dt>版本</dt><dd>{current.version}</dd></div>
              </ReviewDrawer>}
            </>
          )}
        </QueryGate>
        <NumberedPagePager numbered={query.numbered} onNumber={setPage} scope={['members', filters]} after={after} onPage={setAfter} pageSize={pageSize} onPageSize={setPageSize}
          result={query.isSuccess ? { items: query.data, nextAfter: query.data.at(-1)?.memberId ?? null, hasMore: query.data.length === pageSize } : undefined} />
      </Panel>
      {guard.dialog}
      {selected && (
        <Modal
          title={selected.status === MEMBER_FROZEN ? '解冻会员' : '冻结会员'}
          description={`${selected.displayName || selected.memberId} · 会员 ID ${selected.memberId} · 版本 ${selected.version}。请填写状态变更原因。`}
          pending={change.isPending}
          onClose={closeAction}
        >
          <form onSubmit={(event) => {
            event.preventDefault()
            if (blocked) return
            setFormError('')
            if (!reason.trim()) {
              setFormError('必须填写原因')
              return
            }
            const targetStatus = selected.status === MEMBER_FROZEN ? 'ACTIVE' : 'FROZEN'
            change.mutate({ member: selected, targetStatus, reason: reason.trim() })
          }}>
            {!isUncertainWrite(change.error) && checkFirst ? <StateBanner tone="warn" title="请重新读取" detail="版本已变化。关闭对话框并刷新列表后再提交新动作。" /> : <MutationBanner error={change.error} />}
            <Field label="原因" error={formError}>
              <textarea readOnly={checkFirst || change.isPending} value={reason} onChange={(event) => setReason(event.target.value)} maxLength={255} required />
            </Field>
            <div className="modal-actions">
              <Button onClick={closeAction} disabled={change.isPending}>取消</Button>
              <Button tone="primary" type="submit" disabled={blocked} loading={change.isPending}>提交</Button>
            </div>
          </form>
        </Modal>
      )}
      {canEvidence ? <section id="member-eligibility" className="section-gap"><EligibilityPanel key={evidenceMember} initialMemberId={evidenceMember} /></section> : null}
    </div>
  )
}

function EligibilityPanel({ initialMemberId }: { initialMemberId: string }) {
  const [memberId, setMemberId] = useState(initialMemberId)
  const [policyVersion, setPolicyVersion] = useState<'REGISTERED_DURING_CAMPAIGN_V1' | 'NEVER_CONFIRMED_PAID_V1'>('NEVER_CONFIRMED_PAID_V1')
  const [campaignStartAt, setCampaignStartAt] = useState('')
  const [evaluatedAt, setEvaluatedAt] = useState('')
  const [formError, setFormError] = useState('')
  const query = useMutation({
    mutationFn: (payload: {
      memberId: string
      body: { policyVersion: 'REGISTERED_DURING_CAMPAIGN_V1' | 'NEVER_CONFIRMED_PAID_V1'; campaignStartAt?: string; evaluatedAt?: string }
    }) => api.queryMemberEligibility(payload.memberId, payload.body),
  })

  function submit(event: FormEvent) {
    event.preventDefault()
    setFormError('')
    try {
      const id = parseMemberId(memberId, '待评估会员 ID')
      if (policyVersion === 'REGISTERED_DURING_CAMPAIGN_V1' && !campaignStartAt.trim()) {
        throw new FormValidationError('活动期间注册策略必须填写活动开始时间')
      }
      const campaign = campaignStartAt.trim() ? new Date(parseBeijingInput(campaignStartAt)) : undefined
      const evaluated = evaluatedAt.trim() ? new Date(parseBeijingInput(evaluatedAt)) : undefined
      if (campaign && Number.isNaN(campaign.getTime())) throw new FormValidationError('活动开始时间无效')
      if (evaluated && Number.isNaN(evaluated.getTime())) throw new FormValidationError('评估时间无效')
      query.mutate({
        memberId: id,
        body: {
          policyVersion,
          campaignStartAt: campaign?.toISOString(),
          evaluatedAt: evaluated?.toISOString(),
        },
      })
    } catch (cause) {
      setFormError(cause instanceof Error ? cause.message : '输入无效')
    }
  }

  return (
    <Panel>
      <h2>资格评估</h2>
      <p>查询会员是否符合新客条件。评估不会占用资格。</p>
      <MutationBanner readOnly error={query.error} />
      {formError ? <StateBanner tone="warn" title="未发送请求" detail={formError} /> : null}
      <StackForm
        onSubmit={submit}
        actions={<Button tone="primary" type="submit" loading={query.isPending}>评估</Button>}
      >
        <Field label="待评估会员 ID"><input value={memberId} onChange={(event) => setMemberId(event.target.value)} required /></Field>
        <Field label="评估策略">
          <Select value={policyVersion} onChange={(value) => setPolicyVersion(value as typeof policyVersion)}>
            <option value="NEVER_CONFIRMED_PAID_V1">从未确认支付</option>
            <option value="REGISTERED_DURING_CAMPAIGN_V1">活动期间注册</option>
          </Select>
        </Field>
        <Field label="活动开始时间（北京时间）">
          <DateTimePicker value={campaignStartAt} onChange={setCampaignStartAt} />
        </Field>
        <Field label="评估时间（北京时间）">
          <DateTimePicker value={evaluatedAt} onChange={setEvaluatedAt} />
        </Field>
      </StackForm>
      {query.data ? (
        <dl className="kv">
          <dt>结果</dt><dd><Badge>{query.data.status === 'READY' ? '已评估' : '未找到记录'}</Badge></dd>
          <dt>符合资格</dt><dd>{query.data.evidence ? (query.data.evidence.eligible ? '是' : '否') : '—'}</dd>
          <dt>原因</dt><dd className="mono">{query.data.evidence?.reasonCodes.join(', ') || '—'}</dd>
          <dt>首笔支付单</dt><dd className="mono">{dash(query.data.evidence?.firstPaidOrderNo)}</dd>
          <dt>评估时刻（北京时间）</dt><dd>{formatBeijingTime(query.data.evidence?.evaluatedAt)}</dd>
        </dl>
      ) : null}
    </Panel>
  )
}
