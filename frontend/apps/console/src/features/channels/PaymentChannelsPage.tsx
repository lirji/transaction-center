import { DraftReset } from '../../shared/ui/DraftReset'
import { validCursor } from '../../shared/api/keys'
import { AuditRowNotice, HistoryLink } from '../../components/AuditNavigation'
import { useAdminListSearch } from '../../shared/ui/useAdminListSearch'
import { OperationsReview } from '../OperationsReview'
import { WorkSections } from '../../components/WorkspaceNavigation'
import { NumberedCursorPager } from '../../components/NumberedPager'
import { channelViewSchema } from '../../shared/api/channelSchemas'
import { useNumberedList, pageItems } from '../../shared/ui/useNumberedList'
import { useState, type FormEvent } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Badge, Button, Field, PageHeader, Panel, StackForm, DataTable } from '../../components/ui'
import { channelApi } from '../../shared/api/channels'
import { MutationBanner, QueryGate } from '../../shared/ui/QueryGate'
import { parseChannelCode, parseCurrencyCode, parseHttpsUrl } from '../../shared/api/validate'

export function PaymentChannelsPage() {
  const { after: cursor, setAfter, page, setPage, pageSize, setPageSize } = useAdminListSearch('payment-channels')
  const after = validCursor(cursor) ? cursor : '0'
  const [channelCode, setChannelCode] = useState('')
  const [channelMerchantNo, setChannelMerchantNo] = useState('')
  const [currency, setCurrency] = useState('CNY')
  const [credentialRef, setCredentialRef] = useState('')
  const [returnUrlId, setReturnUrlId] = useState('')
  const [returnUrl, setReturnUrl] = useState('')
  const [formError, setFormError] = useState<{ field: string; message: string }>()

  function resetChannel() {
    setChannelCode('')
    setChannelMerchantNo('')
    setCurrency('CNY')
    setCredentialRef('')
    setReturnUrlId('')
    setReturnUrl('')
    setFormError(undefined)
  }

  const queryClient = useQueryClient()
  const query = useNumberedList({ refetchOnMount: 'always', queryKey: ['payment-channels', after, pageSize], queryFn: ({ signal }) => channelApi.paymentChannels(after, pageSize, signal) }, { path: 'numbered-pages/payment-channels', schema: channelViewSchema, after: after, page: page, pageSize: pageSize }, pageItems)
  const create = useMutation({
    mutationFn: channelApi.createPaymentChannel,
    onSuccess: async () => {
      resetChannel()
      await queryClient.invalidateQueries({ queryKey: ['payment-channels'] })
    },
  })

  function submit(event: FormEvent) {
    event.preventDefault()
    setFormError(undefined)
    let field = 'code'
    try {
      const code = parseChannelCode(channelCode)
      field = 'currency'
      const currencyCode = parseCurrencyCode(currency)
      field = 'url'
      create.mutate({
        channelCode: code,
        channelMerchantNo: channelMerchantNo.trim(),
        currency: currencyCode,
        credentialRef: credentialRef.trim(),
        returnUrlId: returnUrlId.trim(),
        returnUrl: parseHttpsUrl(returnUrl, '回跳地址'),
      })
    } catch (cause) {
      setFormError({ field, message: cause instanceof Error ? cause.message : '输入无效' })
    }
  }

  return (
    <div className="workspace configuration-workspace">
      <PageHeader
        title="支付渠道"
        description="列表隐藏密钥和完整回跳地址。登记后仍需核实渠道执行结果。"
      />
      <WorkSections sections={[{ id: 'channel-list', label: '渠道绑定' }, { id: 'channel-form', label: '登记渠道' }]} />
      <div className="registry-layout">
        <Panel id="channel-list" tabIndex={-1} className="table-panel">
          <h2 className="table-title">渠道绑定</h2>
          {query.isSuccess && !query.isFetching && <AuditRowNotice ids={query.data.map(row => row.channelId)} />}
          <QueryGate waitForFresh query={query} emptyTitle="没有渠道" emptyDetail="尚未登记支付渠道。">
            {(rows) => (
              <>
                <div className="channel-counts">
                  <span>本页 {rows.length} 条</span>
                  <Badge tone="good">已启用 {rows.filter(row => row.status === 'ACTIVE').length}</Badge>
                  <Badge tone="neutral">已冻结 {rows.filter(row => row.status === 'FROZEN').length}</Badge>
                </div>
                <DataTable label="支付渠道列表" className="trade-list-table pin-key">
                  <thead><tr><th>渠道编码</th><th>渠道 ID</th><th>逻辑商户号</th><th>渠道商户号</th><th>币种</th><th>回跳配置编号</th><th>绑定状态</th><th>版本</th><th>操作</th></tr></thead>
                  <tbody>
                    {rows.map((row) => (
                      <tr key={row.channelId} id={`source-${row.channelId}`}>
                        <td>{row.channelCode}</td>
                        <td className="mono">{row.channelId}</td>
                        <td className="mono">{row.merchantNo}</td>
                        <td className="mono">{row.channelMerchantNo}</td>
                        <td>{row.currency}</td>
                        <td className="mono">{row.returnUrlId}</td>
                        <td><Badge tone={row.status === 'ACTIVE' ? 'good' : 'danger'}>{row.status === 'ACTIVE' ? '已启用' : '已冻结'}</Badge></td>
                        <td>{row.version}</td>
                        <td className="channel-actions">
                          <span className="audit-action-ref" aria-hidden="true">渠道 {row.channelId} · {row.channelCode}</span>
                          <OperationsReview kind="CHANNEL" target={row.channelId} version={row.version} status={row.status}
                            label={row.channelCode + ' · ' + row.channelMerchantNo + ' · ' + row.currency} />
                          <HistoryLink type="PAYMENT_CHANNEL" id={row.channelId} inline />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </DataTable>
              </>
            )}
          </QueryGate>
          <NumberedCursorPager numbered={query.numbered} onNumber={setPage} scope={['payment-channels']} after={after} onPage={setAfter} pageSize={pageSize} onPageSize={setPageSize}
            rows={query.isSuccess ? query.data : undefined} getCursor={(row) => row.channelId} />
        </Panel>
        <Panel id="channel-form" tabIndex={-1} className="settings-form">
          <h2>登记渠道</h2>
          <p>使用现有凭据引用连接渠道商户与回跳配置。</p>
          <MutationBanner error={create.error} success={create.data ? `记录编号 ${create.data.resourceId}` : undefined} />
          <StackForm onSubmit={submit} actions={<>
              <DraftReset label="渠道登记" dirty={Boolean(channelCode || channelMerchantNo || credentialRef || returnUrlId || returnUrl || currency !== 'CNY')} pending={create.isPending} reset={resetChannel} />
              <Button tone="primary" type="submit" loading={create.isPending}>登记</Button>
            </>}>
            <Field label="渠道编码" error={formError?.field === 'code' ? formError.message : undefined} hint="大写字母开头，可含数字和下划线，最多 64 位。">
              <input disabled={create.isPending} value={channelCode} onChange={(event) => setChannelCode(event.target.value)} required />
            </Field>
            <Field label="渠道商户号"><input disabled={create.isPending} value={channelMerchantNo} onChange={(event) => setChannelMerchantNo(event.target.value)} required /></Field>
            <Field label="币种" error={formError?.field === 'currency' ? formError.message : undefined}><input disabled={create.isPending} value={currency} onChange={(event) => setCurrency(event.target.value)} required /></Field>
            <Field label="凭据引用" hint="只提交引用，不会在列表回显。">
              <input disabled={create.isPending} value={credentialRef} onChange={(event) => setCredentialRef(event.target.value)} type="password" required />
            </Field>
            <Field label="回跳配置编号"><input disabled={create.isPending} value={returnUrlId} onChange={(event) => setReturnUrlId(event.target.value)} required /></Field>
            <Field label="回跳 HTTPS 地址" error={formError?.field === 'url' ? formError.message : undefined}><input disabled={create.isPending} value={returnUrl} onChange={(event) => setReturnUrl(event.target.value)} required /></Field>
          </StackForm>
        </Panel>
      </div>
    </div>
  )
}
