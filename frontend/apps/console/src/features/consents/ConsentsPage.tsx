import { DraftReset } from '../../shared/ui/DraftReset'
import { parseHttpsUrl } from '../../shared/api/validate'
import { WorkSections } from '../../components/WorkspaceNavigation'
import { NumberedCursorPager } from '../../components/NumberedPager'
import { consentDocumentSchema } from '../../shared/api/schemas'
import { useLocalListPage, useNumberedList, pageItems } from '../../shared/ui/useNumberedList'
import { usePageSize } from '../../shared/ui/usePageSize'
import { useState, type FormEvent } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Button, ConfirmDialog, Field, PageHeader, Panel, StackForm, DataTable } from '../../components/ui'
import { api } from '../../shared/api/client'
import { MutationBanner, QueryGate } from '../../shared/ui/QueryGate'

export function ConsentsPage() {
  const [after, setAfter, page, setPage] = useLocalListPage<string>('0')
  const [pageSize, setPageSize] = usePageSize('consent-documents', 20, () => setAfter('0'))
  const [purpose, setPurpose] = useState('')
  const [documentVersion, setDocumentVersion] = useState('')
  const [title, setTitle] = useState('')
  const [contentUrl, setContentUrl] = useState('')
  const [contentHash, setContentHash] = useState('')
  const [formError, setFormError] = useState<{ field: string; message: string }>()
  const [draft, setDraft] = useState<Parameters<typeof api.publishConsentDocument>[0]>()

  function resetDocument() {
    setPurpose('')
    setDocumentVersion('')
    setTitle('')
    setContentUrl('')
    setContentHash('')
    setFormError(undefined)
  }

  const queryClient = useQueryClient()
  const query = useNumberedList({ queryKey: ['consent-documents', after, pageSize], queryFn: ({ signal }) => api.consentDocuments(after, pageSize, signal) }, { path: 'numbered-pages/consent-documents', schema: consentDocumentSchema, after: after, page: page, pageSize: pageSize }, pageItems)
  const publish = useMutation({
    mutationFn: api.publishConsentDocument,
    onSuccess: async () => {
      setDraft(undefined)
      resetDocument()
      await queryClient.invalidateQueries({ queryKey: ['consent-documents'] })
    },
  })

  function submit(event: FormEvent) {
    event.preventDefault()
    setFormError(undefined)
    publish.reset()
    for (const [field, value] of [['用途', purpose], ['版本', documentVersion], ['标题', title]]) {
      if (!value.trim()) return setFormError({ field, message: field + '不能为空' })
    }
    try {
      parseHttpsUrl(contentUrl, '正文地址')
    } catch {
      return setFormError({ field: '地址', message: '请输入有效的 HTTPS 正文地址' })
    }
    if (!/^[0-9a-f]{64}$/.test(contentHash.trim())) {
      return setFormError({ field: '摘要', message: '请输入 64 位小写十六进制 SHA-256 摘要' })
    }
    setDraft({
      purpose: purpose.trim(),
      documentVersion: documentVersion.trim(),
      title: title.trim(),
      contentUrl: contentUrl.trim(),
      contentHash: contentHash.trim(),
    })
  }

  return (
    <div className="workspace configuration-workspace">
      <PageHeader
        title="条款文档"
        description="发布后的版本不可修改。会员需单独确认条款，注册时不会自动勾选营销条款。"
      />
      <WorkSections sections={[{ id: 'consent-list', label: '条款版本' }, { id: 'consent-form', label: '发布新版本' }]} />
      <div className="registry-layout">
        <Panel id="consent-list" tabIndex={-1} className="table-panel">
          <h2 className="table-title">条款版本</h2>
          <QueryGate query={query} emptyTitle="尚未发布条款" emptyDetail="发布后会出现在本租户列表。">
            {(rows) => (
              <>
                <DataTable label="条款版本列表" className="trade-list-table">
                  <thead><tr><th>用途</th><th>版本</th><th>标题</th><th>正文</th><th>SHA-256 摘要</th></tr></thead>
                  <tbody>
                    {rows.map((row) => (
                      <tr key={row.id}>
                        <td>{row.purpose}</td>
                        <td className="mono">{row.documentVersion}</td>
                        <td>{row.title}</td>
                        <td><a href={row.contentUrl} target="_blank" rel="noreferrer">查看正文</a></td>
                        <td className="mono">{row.contentHash}</td>
                      </tr>
                    ))}
                  </tbody>
                </DataTable>
              </>
            )}
          </QueryGate>
          <NumberedCursorPager numbered={query.numbered} onNumber={setPage} scope={['consent-documents']} after={after} onPage={setAfter} pageSize={pageSize} onPageSize={setPageSize}
            rows={query.isSuccess ? query.data : undefined} getCursor={(row) => row.id} />
        </Panel>
        <Panel id="consent-form" tabIndex={-1} className="settings-form">
          <h2>发布新版本</h2>
          <p>确认正文地址与摘要对应后再发布。</p>
          <MutationBanner error={draft ? undefined : publish.error} success={publish.data ? `已发布 记录编号 ${publish.data.resourceId}` : undefined} />
          <StackForm onSubmit={submit} actions={<>
              <DraftReset label="条款发布" dirty={Boolean(purpose || documentVersion || title || contentUrl || contentHash)} pending={publish.isPending} reset={resetDocument} />
              <Button tone="primary" type="submit" aria-haspopup="dialog" loading={publish.isPending}>发布</Button>
            </>}>
            <Field label="用途" error={formError?.field === '用途' ? formError.message : undefined}><input value={purpose} onChange={(event) => setPurpose(event.target.value)} maxLength={64} /></Field>
            <Field label="版本" error={formError?.field === '版本' ? formError.message : undefined}><input value={documentVersion} onChange={(event) => setDocumentVersion(event.target.value)} maxLength={64} /></Field>
            <Field label="标题" error={formError?.field === '标题' ? formError.message : undefined}><input value={title} onChange={(event) => setTitle(event.target.value)} maxLength={200} /></Field>
            <Field label="正文 HTTPS 地址" error={formError?.field === '地址' ? formError.message : undefined} hint="请核对正文与摘要是否一致。">
              <input value={contentUrl} onChange={(event) => setContentUrl(event.target.value)} maxLength={1000} />
            </Field>
            <Field label="正文 SHA-256 摘要" error={formError?.field === '摘要' ? formError.message : undefined}>
              <input value={contentHash} onChange={(event) => setContentHash(event.target.value)} className="mono" />
            </Field>
          </StackForm>
        </Panel>
      </div>
      {draft && <ConfirmDialog title="确认发布条款" description="发布后无法修改此版本，请核对用途、版本和正文摘要。"
        confirmLabel="确认发布" tone="primary" pending={publish.isPending}
        onClose={() => setDraft(undefined)} onConfirm={() => publish.mutate(draft)}>
        <MutationBanner error={publish.error} />
        <dl className="kv">
          <dt>用途</dt><dd>{draft.purpose}</dd><dt>版本</dt><dd>{draft.documentVersion}</dd>
          <dt>标题</dt><dd>{draft.title}</dd><dt>摘要</dt><dd className="mono">{draft.contentHash}</dd>
        </dl>
      </ConfirmDialog>}
    </div>
  )
}
