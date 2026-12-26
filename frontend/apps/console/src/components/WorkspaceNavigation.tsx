import { ArrowLeft, ArrowUpRight, ListTree } from 'lucide-react'
import { Link, useLocation } from 'react-router-dom'
import { useEffect, type ReactNode } from 'react'
import { PageHeader, CopyValue } from './ui'

export function AuditReturn() {
  const { state, pathname } = useLocation()
  if (typeof state?.fromAudit !== 'string') return null
  return <Link className="button secondary" to={{ pathname: '/operation-logs', search: state.fromAudit }}
    state={{ restoreListScroll: true, returnPath: pathname, auditRow: state.auditRow, auditPreview: state.auditPreview, channelSearch: state.channelSearch }}><ArrowLeft size={15} aria-hidden="true" />返回操作日志</Link>
}

export function RecordHeader({ title, description, listPath, listLabel, actions, reference }: {
  title: string
  description: string
  listPath: string
  reference?: { name: string; value: string }
  listLabel: string
  actions?: ReactNode
}) {
  const { state, pathname } = useLocation()
  const search = typeof state?.listSearch === 'string' ? state.listSearch : undefined
  return <PageHeader title={title} description={description} actions={<>
    <AuditReturn />
    {reference && <CopyValue name={reference.name} value={reference.value}><span>{reference.name}</span></CopyValue>}
    <Link className="button secondary" to={{ pathname: listPath, search }}
      state={search !== undefined ? { restoreListScroll: true, returnPath: pathname } : undefined}>
      <ArrowLeft size={15} aria-hidden="true" />{listLabel}
    </Link>
    {actions}
  </>} />
}

export function WorkSections({ sections }: { sections: ReadonlyArray<{ id: string; label: string }> }) {
  const { pathname, search, hash, state } = useLocation()
  const activeId = sections.find(section => '#' + section.id === hash)?.id
  useEffect(() => {
    if (!activeId) return
    const target = document.getElementById(activeId)
    target?.focus({ preventScroll: true })
    target?.scrollIntoView?.({ block: 'start' })
  }, [activeId])
  return <nav className="work-sections" aria-label="本页分区">
    <ListTree size={17} aria-hidden="true" />
    {sections.map(({ id, label }) => <Link key={id} to={{ pathname, search, hash: '#' + id }} state={state} preventScrollReset aria-current={activeId === id ? 'location' : undefined}
      onClick={() => { if (id === activeId) document.getElementById(id)?.focus() }}>
      {label}<ArrowUpRight size={13} aria-hidden="true" />
    </Link>)}
  </nav>
}
