import { animate } from 'motion/mini'
import { toast } from 'sonner'
import { RecordNavigation } from './RecordNavigation'
import { alignRow, firstVisibleRow } from './rowViewport'
import { ColumnNavigation } from './ColumnNavigation'
import type { ComponentPropsWithoutRef } from 'react'
import { lazy, Suspense, cloneElement, isValidElement, useContext, useEffect, useId, useLayoutEffect, useRef, useState, type ButtonHTMLAttributes, type FormEvent, type ReactElement, type ReactNode, type TableHTMLAttributes } from 'react'
import { createPortal } from 'react-dom'
import { RotateCcw, Rows3, PanelsTopLeft, Archive, ChevronLeft, ChevronRight, CircleAlert, CircleCheck, Columns3, Copy, Expand, Info, LoaderCircle, RefreshCw, X } from 'lucide-react'
import { useLocation } from 'react-router-dom'
import { useListReturn } from '../shared/ui/useListReturn'
import { TableQueryContext } from '../shared/ui/tableQuery'
import { Select } from './Select'
import { pageSizes } from '../shared/ui/usePageSize'
import { FloatingPanel } from './FloatingPanel'
import { applyColumns, orderedColumns, canReadRecords, renderRecords, tableColumns } from './tableColumns'
import { useAuth } from '../shared/auth/useAuth'
import { nextCursor } from '../shared/api/keys'
import { formatBeijingTime } from '../shared/ui/display'
import { useCursorTrail, type CursorScope } from '../shared/ui/useCursorTrail'

export function PageHeader({ title, description, actions }: { title: string; description: string; actions?: ReactNode }) {
  return <section className="page-heading"><div><h1>{title}</h1><p>{description}</p></div>{actions && <div className="heading-actions">{actions}</div>}</section>
}

export function Button({ tone = 'secondary', className = '', onClick, disabled, loading, children, ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { loading?: boolean; tone?: 'primary' | 'secondary' | 'danger' | 'ghost' }) {
  return <button type={props.type ?? 'button'} className={`button ${tone} ${className}`} disabled={disabled || loading} aria-busy={loading || undefined} {...props}
    onClick={(event) => {
      // 部分浏览器点击按钮时不会聚焦，先标记弹窗关闭后应返回的入口。
      if (props['aria-haspopup'] === 'dialog') event.currentTarget.focus({ preventScroll: true })
      onClick?.(event)
    }}>{loading && <LoaderCircle className="control-spinner" size={14} aria-hidden="true" />}{children}</button>
}

export function Badge({ tone = 'neutral', children }: { tone?: 'good' | 'warn' | 'danger' | 'neutral' | 'info'; children: ReactNode }) {
  return <span className={`status ${tone}`}>{children}</span>
}

export function Panel({ className = '', children, ...props }: ComponentPropsWithoutRef<'section'>) {
  return <section {...props} className={`panel ${className}`}>{children}</section>
}

export function PanelHeader({ eyebrow, title, aside }: { eyebrow?: string; title: string; aside?: ReactNode }) {
  return <div className="panel-head"><div>{eyebrow && <p className="eyebrow">{eyebrow}</p>}<h2>{title}</h2></div>{aside}</div>
}

export function StateBanner({ tone, title, detail }: { tone: 'loading' | 'error' | 'warn' | 'success' | 'info'; title: string; detail: string }) {
  const Icon = tone === 'loading' ? LoaderCircle : tone === 'success' ? CircleCheck : tone === 'info' ? Info : CircleAlert
  return <div className={`state-banner ${tone}`} role={tone === 'error' ? 'alert' : 'status'}><Icon size={16} aria-hidden="true" /><div><strong>{title}</strong><span>{detail}</span></div></div>
}

export function Modal({ title, description, children, onClose, pending, variant = 'form' }: {
  title: string
  description?: string
  children: ReactNode
  onClose: () => void
  pending?: boolean
  variant?: 'form' | 'confirm' | 'search' | 'table' | 'drawer'
}) {
  const card = useRef<HTMLDialogElement>(null)
  const id = useId()

  useLayoutEffect(() => {
    const dialog = card.current
    if (!dialog) return
    const trigger = document.activeElement instanceof HTMLElement ? document.activeElement : null
    if (typeof dialog.showModal === 'function') dialog.showModal()
    else dialog.setAttribute('open', '')
    dialog.querySelector<HTMLElement>('[data-initial-focus]')?.focus()
    const drawer = variant === 'drawer'
    const start = drawer && !window.matchMedia?.('(max-width: 600px)').matches ? 'translateX(32px)' : 'translateY(14px)'
    const entrance = typeof dialog.animate === 'function' && !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
      ? animate(dialog, { opacity: [0, 1], transform: [start, 'none'] }, { duration: drawer ? .21 : .15, ease: 'easeOut' })
      : undefined
    return () => {
      entrance?.cancel()
      if (typeof dialog.close === 'function') dialog.close()
      else dialog.removeAttribute('open')
      if (trigger?.isConnected) trigger.focus({ preventScroll: true })
    }
  }, [variant])

  return createPortal(
    <dialog ref={card} className={`modal-card modal-${variant}`} aria-labelledby={id}
      aria-describedby={description ? `${id}-description` : undefined} aria-busy={pending || undefined}
      onKeyDown={event => {
        // 连续 Esc 时浏览器的原生 cancel 可能无法阻止，提前交给当前弹窗处理。
        if (event.key !== 'Escape' || event.defaultPrevented || event.nativeEvent.isComposing) return
        if (!(event.target instanceof Element) || event.target.closest('dialog') !== event.currentTarget) return
        event.stopPropagation()
        event.preventDefault()
        if (!pending && !event.repeat) onClose()
      }}
      onCancel={(event) => {
        event.stopPropagation()
        event.preventDefault()
        if (!pending) onClose()
      }}
      onClick={(event) => {
        if (variant === 'search' && event.target === event.currentTarget) onClose()
      }}>
      <header>
        <div><h2 id={id}>{title}</h2>{description && <p id={`${id}-description`}>{description}</p>}</div>
        <button type="button" className="icon-button" disabled={pending} onClick={onClose} aria-label="关闭"><X size={18} /></button>
      </header>
      {children}
    </dialog>,
    document.body,
  )
}

const ColumnPicker = lazy(() => import('./ColumnPicker'))

type TablePreferences = {
  pinKey?: boolean
  pinActions?: boolean
  widths?: Record<string, number>
  order?: string[]
  records?: boolean
  hidden: string[]
  compact: boolean
}

function readTablePreference(key: string): TablePreferences {
  try {
    const value = JSON.parse(localStorage.getItem(key) ?? 'null') as TablePreferences | null
    if (value?.widths && Object.values(value.widths).some(width => !Number.isInteger(width) || width < 0 || width > 420)) delete value.widths
    if (value && typeof value.compact === 'boolean' && Array.isArray(value.hidden) && value.hidden.every((item) => typeof item === 'string')) return value
  } catch {
    // 存储不可用时继续使用当前页面的默认展示方式。
  }
  return { hidden: [], compact: false }
}

export function DataTable({ label, className = '', children, tools = true, onRefresh, refreshing, ...props }: TableHTMLAttributes<HTMLTableElement> & {
  label: string
  tools?: boolean
  onRefresh?: () => void
  refreshing?: boolean
}) {
  const context = useContext(TableQueryContext)
  const query = onRefresh ? { refresh: onRefresh, refreshing } : context
  const { pathname, search } = useLocation()
  const { tenantId, subject } = useAuth()
  const preferenceKey = `trade.console.table:${JSON.stringify([tenantId, subject, label])}`
  const scrollKey = `${preferenceKey}:${pathname}${search}`
  const [preferences, setPreferences] = useState(() => readTablePreference(preferenceKey))
  const [columnSearch, setColumnSearch] = useState('')
  const [settings, setSettings] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const options = useRef<HTMLButtonElement>(null)
  const scroller = useRef<HTMLDivElement>(null)
  const scroll = useRef(0)
  const rowAnchor = useRef(0)
  const aligned = useRef({ index: 0, top: 0 })
  function rememberRow() {
    // 末屏剩余行不足以顶齐表头。用户未纵向滚动时，往返视图仍以原记录为准。
    const node = scroller.current
    rowAnchor.current = node && node.scrollTop === aligned.current.top ? aligned.current.index : firstVisibleRow(node)
  }
  function toggleExpanded() {
    rememberRow()
    setSettings(false)
    setExpanded(value => !value)
  }
  const sourceColumns = tools ? tableColumns(children) : []
  const readable = tools && canReadRecords(children, sourceColumns)
  const columns = readable ? orderedColumns(sourceColumns, preferences.order) : sourceColumns
  const available = columns.filter(({ index, label: name }) => index > 0 && name && name !== '操作')
  const hidden = new Set(available.filter(({ key }) => preferences.hidden.includes(key)).map(({ index }) => index))
  const matches = available.filter(column => column.label.toLowerCase().includes(columnSearch.trim().toLowerCase()))
  const records = readable && preferences.records === true && !expanded
  const fixedAction = columns.at(-1)?.label === '操作'
  const classes = className.split(/\s+/)
  const pinKey = preferences.pinKey ?? classes.includes('pin-key')
  const pinActions = preferences.pinActions ?? (fixedAction || classes.includes('pin-actions'))
  const baseClass = classes.filter(name => name !== 'pin-key' && name !== 'pin-actions').join(' ')
  const widths = readable ? preferences.widths : undefined

  useLayoutEffect(() => {
    let left = 0
    try { left = Number(sessionStorage.getItem(scrollKey)) || 0 } catch { /* 允许使用不保存滚动位置的浏览器 */ }
    if (scroller.current) {
      scroller.current.scrollLeft = left
      alignRow(scroller.current, rowAnchor.current)
      aligned.current = { index: rowAnchor.current, top: scroller.current.scrollTop }
      rowAnchor.current = 0
    }
    scroll.current = left
  }, [scrollKey, expanded, records])

  const rememberLink = useListReturn(scroller, scrollKey)

  function save(next: TablePreferences) {
    setPreferences(next)
    try { localStorage.setItem(preferenceKey, JSON.stringify(next)) } catch { /* 当前会话仍可操作 */ }
  }

  const content = (
    <>
    <div ref={scroller} className={`table-scroll ${tools ? 'table-scroll-managed' : ''}`} role="region" aria-label={label} tabIndex={0}
      onClickCapture={rememberLink}
      onScroll={(event) => {
        const left = event.currentTarget.scrollLeft
        if (scroll.current === left) return
        scroll.current = left
        try { sessionStorage.setItem(scrollKey, String(left)) } catch { /* 存储关闭时使用正常滚动 */ }
      }}>
      {records ? renderRecords({ columns, hidden, children }) :
      <table className={`data-table ${baseClass} ${pinKey ? 'pin-key' : ''} ${preferences.compact && tools ? 'data-table-compact' : ''} ${pinActions ? 'pin-actions' : ''}`}
        {...props} style={hidden.size ? { ...props.style, minWidth: Math.max(460, (columns.length - hidden.size) * 105) } : props.style}>
        {applyColumns(children, hidden, columns, widths)}
      </table>}
    </div>
    {records ? <RecordNavigation target={scroller} label={label} /> : <ColumnNavigation target={scroller} label={label} />}
    </>
  )

  return (
    <div className="table-view">
      {tools && (
        <div className="table-tools" role="group" aria-label={`${label}工具`}>
          {readable && <Button tone="ghost" className="view-toggle" onClick={() => { rememberRow(); save({ ...preferences, records: !records }) }}>
            {records ? <><Rows3 size={15} aria-hidden="true" />表格视图</> : <><PanelsTopLeft size={15} aria-hidden="true" />逐条核对</>}
          </Button>}
          {query && <Button tone="ghost" title="刷新" loading={query.refreshing} onClick={query.refresh}><RefreshCw size={14} aria-hidden="true" /><span>刷新</span></Button>}
          <button ref={options} type="button" title="显示设置" className="button ghost" aria-expanded={settings}
            onClick={() => { setColumnSearch(''); setSettings(!settings) }}><Columns3 size={14} aria-hidden="true" /><span>显示设置</span>
            {hidden.size > 0 && <span className="column-count" aria-label={`已隐藏 ${hidden.size} 列`}>{hidden.size}</span>}
          </button>
          <Button tone="ghost" title="放大表格" aria-haspopup="dialog" onClick={toggleExpanded}><Expand size={14} aria-hidden="true" /><span>放大表格</span></Button>
          {settings && <FloatingPanel anchor={options} width={348} role="group" label={label + '显示设置'} className="table-settings" onClose={() => setSettings(false)}>
            <div onKeyDown={(event) => {
              if (event.key === 'Escape') {
                event.preventDefault()
                setSettings(false)
                options.current?.focus()
              }
            }}>
              <div className="settings-heading">
                <strong>{columns.length ? `已显示 ${columns.length - hidden.size} / ${columns.length} 列` : '表格布局'}</strong>
                <Button data-popup-focus={records || undefined} tone="ghost" onClick={() => {
                  setColumnSearch('')
                  if (records) rememberRow()
                  save({ hidden: [], compact: false })
                  setSettings(false)
                  options.current?.focus()
                }}><RotateCcw size={14} aria-hidden="true" />恢复默认布局</Button>
              </div>
              <label><input data-popup-focus={!records || undefined} type="checkbox" disabled={records} checked={preferences.compact}
                onChange={(event) => save({ ...preferences, compact: event.target.checked })} />紧凑行高</label>
              {readable && !records && <div className="pin-options">
                <label><input type="checkbox" checked={pinKey} onChange={event => save({ ...preferences, pinKey: event.target.checked })} />固定首列</label>
                {fixedAction && <label><input type="checkbox" checked={pinActions} onChange={event => save({ ...preferences, pinActions: event.target.checked })} />固定操作列</label>}
                <small>窄屏自动取消固定，避免遮挡。</small>
              </div>}
              {available.length > 0 && <fieldset>
                <legend>显示列</legend>
                {available.length >= 6 && <input className="column-search" type="text" aria-label="查找列名" placeholder="查找列名"
                  value={columnSearch} onChange={event => setColumnSearch(event.target.value)} />}
                {!matches.length && <div className="column-no-match">
                  <span role="status">没有匹配的列</span>
                  <Button tone="ghost" onClick={event => {
                    setColumnSearch('')
                    event.currentTarget.closest('fieldset')?.querySelector('input')?.focus()
                  }}>清除搜索</Button>
                </div>}
                <Suspense fallback={<span role="status">正在加载列设置…</span>}>
                  <ColumnPicker columns={matches} hidden={preferences.hidden}
                    onOrder={readable && !columnSearch.trim() ? order => save({ ...preferences, order }) : undefined}
                    onToggle={key => save({ ...preferences, hidden: preferences.hidden.includes(key)
                      ? preferences.hidden.filter(value => value !== key) : [...preferences.hidden, key] })} />
                </Suspense>
                {readable && !records && <details className="width-editor">
                  <summary>调整最小列宽</summary>
                  {columns.filter(col => !hidden.has(col.index) && col.label !== '操作').map(column => {
                    const width = widths?.[column.key] ?? 0
                    return <label key={column.key}>
                      <span>{column.label}</span><output>{width ? width + ' px' : '自动'}</output>
                      <input type="range" min={0} max={420} step={20} value={width}
                        aria-label={column.label + '最小列宽'} aria-valuetext={width ? width + ' 像素' : '自动'}
                        onChange={event => save({ ...preferences, widths: { ...widths, [column.key]: event.target.valueAsNumber } })} />
                    </label>
                  })}
                  <Button tone="ghost" onClick={() => save({ ...preferences, widths: {} })}>恢复自动列宽</Button>
                </details>}
                <Button tone="ghost" onClick={() => { setColumnSearch(''); save({ ...preferences, hidden: [] }) }}>恢复全部列</Button>
                {preferences.order?.length ? <Button tone="ghost" onClick={() => save({ ...preferences, order: [] })}>恢复列顺序</Button> : null}
              </fieldset>}
            </div>
          </FloatingPanel>}
        </div>
      )}
      {expanded ? <Modal variant="table" title={label} onClose={toggleExpanded}>{content}</Modal> : content}
    </div>
  )
}

export function CopyValue({ value, name, children }: { value: string; name: string; children?: ReactNode }) {
  const [feedback, setFeedback] = useState('')
  useEffect(() => {
    if (!feedback) return
    const timer = window.setTimeout(() => setFeedback(''), 2500)
    return () => window.clearTimeout(timer)
  }, [feedback])
  return <span className="copy-value">
    {children ?? <span className="mono">{value}</span>}
    <button type="button" className="copy-button" aria-label={`复制${name}`} title={feedback || `复制${name}`}
      onClick={async (event) => {
        const inDialog = event.currentTarget.closest('dialog')
        try {
          await navigator.clipboard.writeText(value)
          if (!inDialog) toast.success(name + '已复制', { id: 'clipboard' })
          setFeedback('已复制')
        } catch {
          if (!inDialog) toast.error('复制失败，请选中文本手动复制', { id: 'clipboard' })
          setFeedback('复制失败，可选中文本手动复制')
        }
      }}>{feedback === '已复制' ? <CircleCheck size={14} /> : <Copy size={14} />}</button>
    <span className="sr-only" role="status">{feedback}</span>
  </span>
}

export function EmptyState({ title, detail, action }: { title: string; detail: string; action?: ReactNode }) {
  return <div className="empty-state">
    <span className="empty-icon"><Archive size={20} aria-hidden="true" /></span>
    <div role="status"><h3>{title}</h3><p>{detail}</p></div>
    {action}
  </div>
}

export function Field({ label, hint, error, children, wide }: { label: string; hint?: string; error?: string; wide?: boolean; children: ReactNode }) {
  const id = useId()
  const describedBy = error || hint ? `${id}-desc` : undefined
  const element = isValidElement(children) ? children as ReactElement<Record<string, unknown>> : null
  const control = element
    ? cloneElement(element, {
        id,
        'aria-invalid': error ? true : element.props['aria-invalid'],
        'aria-describedby': describedBy,
      })
    : children
  return (
    <div className={`field${wide ? ' field-wide' : ''}`}>
      <div className="field-label">
        <label htmlFor={id}>{label}</label>
        {element?.props.required ? <span className="required-mark" aria-hidden="true">*</span> : null}
      </div>
      {control}
      {error ? <small id={describedBy}>{error}</small> : hint ? <small id={describedBy} className="field-hint">{hint}</small> : null}
    </div>
  )
}

type PagerNavigation<T> = {
  after: T
  scope: CursorScope
  onPage: (cursor: T) => void
  pageSize?: number
  onPageSize?: (size: number) => void
}

export function CursorPager<Row>({ pageSize, rows, getCursor, ...navigation }: PagerNavigation<string> & {
  pageSize: number
  rows?: readonly Row[]
  getCursor: (row: Row) => string
}) {
  const last = rows?.at(-1)
  const next = nextCursor(last === undefined ? undefined : getCursor(last), rows?.length ?? 0, pageSize)
  return <Pager first="0" count={rows?.length} next={next} pageSize={pageSize} {...navigation} />
}

type CursorResult = { items: readonly unknown[] } & (
  { nextAfter: string | null; hasMore: boolean; observedAt?: string }
  | { nextCursor?: string | null }
)

export function PagePager({ result, ...navigation }: PagerNavigation<string> & { result?: CursorResult }) {
  const next = result && ('hasMore' in result ? (result.hasMore ? result.nextAfter : null) : result.nextCursor)
  const observedAt = result && 'observedAt' in result ? result.observedAt : undefined
  return <Pager first="0" next={next || undefined} count={result?.items.length} observedAt={observedAt} {...navigation} />
}

function Pager<T extends string | number>({ first, after, scope, next, count, observedAt, onPage, pageSize, onPageSize }: PagerNavigation<T> & {
  first: T
  next?: T
  count?: number
  observedAt?: string
}) {
  const { trail, choices, position, pageNumber, forward, remember } = useCursorTrail([...scope, pageSize], first, after, next, count !== undefined)
  const previous = trail[position - 1]
  if (count === undefined && after === first) return null

  function change(cursor: T, path: T[]) {
    if (cursor === after) return
    remember(path)
    onPage(cursor)
  }

  return (
    <nav className="pager" aria-label="结果分页">
      <div className="pager-meta" aria-live="polite">
        {pageNumber !== undefined && <span>第 {pageNumber} 页</span>}
        {count !== undefined && <span>本页 {count} 条</span>}
        {observedAt && <span>读取于 {formatBeijingTime(observedAt)}（北京时间）</span>}
      </div>
      <div className="pager-actions">
        {pageSize !== undefined && onPageSize && <Select className="pager-select" aria-label="每页条数"
          value={String(pageSize)} onChange={(value) => onPageSize(Number(value))}
          options={pageSizes.map((size) => ({ value: String(size), label: `${size} 条 / 页` }))} />}
        <Button disabled={after === first} onClick={() => change(first, trail[0] === first ? trail : [first])}>回到首页</Button>
        <Button disabled={previous === undefined} onClick={() => {
          if (previous !== undefined) change(previous, trail)
        }}><ChevronLeft size={14} aria-hidden="true" />上一页</Button>
        {pageNumber !== undefined && choices.length > 1 && (
          <Select className="pager-select" aria-label="跳转页码" value={String(position)} searchable
            onChange={(value) => {
              const cursor = choices[Number(value)]
              if (cursor !== undefined) change(cursor, choices)
            }}
            options={choices.map((_, index) => ({ value: String(index), label: `第 ${index + 1} 页` }))} />
        )}
        <Button disabled={forward === undefined} onClick={() => {
          if (forward !== undefined) change(forward, choices)
        }}>下一页<ChevronRight size={14} aria-hidden="true" /></Button>
      </div>
    </nav>
  )
}

export function ConfirmDialog({
  title,
  description,
  confirmLabel,
  cancelLabel = '取消',
  tone = 'danger',
  pending,
  onConfirm,
  onClose,
  children,
}: {
  title: string
  description?: string
  confirmLabel: string
  cancelLabel?: string
  tone?: 'primary' | 'danger'
  pending?: boolean
  onConfirm: () => void
  onClose: () => void
  children?: ReactNode
}) {
  return (
    <Modal title={title} description={description} onClose={onClose} variant="confirm" pending={pending}>
      <div className="danger-confirm">
        {children}
        <div className="modal-actions">
          <Button onClick={onClose} disabled={pending} data-initial-focus>{cancelLabel}</Button>
          <Button tone={tone} onClick={onConfirm} loading={pending}>{pending ? '正在提交…' : confirmLabel}</Button>
        </div>
      </div>
    </Modal>
  )
}

export function StackForm({ onSubmit, children, actions }: { onSubmit: (event: FormEvent) => void; children: ReactNode; actions: ReactNode }) {
  return (
    <form className="stack-form" onSubmit={onSubmit}>
      {children}
      <div className="modal-actions">{actions}</div>
    </form>
  )
}
