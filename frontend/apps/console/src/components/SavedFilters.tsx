import { useRef, useState } from 'react'
import { Bookmark, Check, Trash2 } from 'lucide-react'
import { useLocation } from 'react-router-dom'
import { useAuth } from '../shared/auth/useAuth'
import { Button } from './ui'
import { FloatingPanel } from './FloatingPanel'

type Values = Record<string, string>
type Labels = Record<string, Record<string, string>>
type Props = {
  labels: Labels
  fields: string
  onApply: (values: Values) => void
}

const limit = 8

// 仅保存枚举白名单内的已生效条件，读取本地数据时也重新校验。
function pick(input: unknown, labels: Labels) {
  const values: Values = {}
  if (!input || typeof input !== 'object') return values
  for (const [key, options] of Object.entries(labels)) {
    const value = (input as Values)[key]
    if (typeof value === 'string' && (key === 'currency' ? /^[A-Z]{3}$/.test(value) : Object.hasOwn(options, value))) values[key] = value
  }
  return values
}

function read(key: string, labels: Labels) {
  try {
    const data: unknown = JSON.parse(localStorage.getItem(key) || '[]')
    if (!Array.isArray(data)) return []
    return data.slice(0, limit).map(item => pick(item, labels))
      .filter(item => Object.keys(item).length && !(item.disposition === 'NORMAL' && item.abnormalOnly))
  } catch {
    return []
  }
}

export function SavedFilters(props: Props) {
  const { tenantId, subject } = useAuth()
  const { pathname } = useLocation()
  const storage = 'trade.console.saved:' + JSON.stringify([tenantId, subject, pathname])
  return <FilterMenu key={storage} storage={storage} {...props} />
}

function FilterMenu({ storage, labels, fields, onApply }: Props & { storage: string }) {
  const { search } = useLocation()
  const anchor = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState(false)
  const [items, setItems] = useState(() => read(storage, labels))
  const [warning, setWarning] = useState('')
  const current = pick(Object.fromEntries(new URLSearchParams(search)), labels)
  const caption = (values: Values) => Object.entries(values).map(([key, value]) => labels[key][value] ?? value).join(' · ')
  const saved = items.some(item => JSON.stringify(item) === JSON.stringify(current))
  const full = items.length >= limit
  function update(next: Values[]) {
    setItems(next)
    try {
      localStorage.setItem(storage, JSON.stringify(next))
      setWarning('')
    } catch {
      setWarning('浏览器未保存改动，仅在当前页面有效。')
    }
  }
  function close() {
    setOpen(false)
    anchor.current?.focus()
  }
  return <>
    <button type="button" ref={anchor} className="button secondary saved-trigger" aria-expanded={open}
      onClick={() => setOpen(!open)}><Bookmark size={15} aria-hidden="true" />常用筛选</button>
    {open && <FloatingPanel anchor={anchor} width={340} role="group" label="管理常用筛选" className="saved-panel" onClose={() => setOpen(false)}>
      <div tabIndex={-1} data-popup-focus onKeyDown={event => { if (event.key === 'Escape') { event.preventDefault(); close() } }}>
        <strong>常用筛选 · {items.length}/{limit}</strong>
        <p>仅保存已生效的{fields}。应用时保留其他已生效条件，并回到第一页。</p>
        <Button tone="primary" disabled={!caption(current) || saved || full}
          onClick={() => update([current, ...items])}>
          {saved ? '当前组合已保存' : full ? '已满，请先移除一项' : caption(current) ? '保存当前组合' : '请先查询再保存'}
        </Button>
        {!saved && caption(current) && <p>{caption(current)}</p>}
        <div role="status">{warning}</div>
        {items.map((item, index) => <div className="saved-row" key={JSON.stringify(item)}>
          <Button tone="ghost" onClick={() => { onApply(item); close() }}>
            {JSON.stringify(item) === JSON.stringify(current) && <Check size={15} aria-hidden="true" />}{caption(item)}
          </Button>
          <button type="button" className="icon-button" aria-label={'移除筛选 ' + caption(item)}
            onClick={() => update(items.filter((_, i) => i !== index))}><Trash2 size={15} aria-hidden="true" /></button>
        </div>)}
      </div>
    </FloatingPanel>}
  </>
}
