import { Children, cloneElement, isValidElement, type ReactElement, type ReactNode } from 'react'

type Native = ReactElement<{ id?: string; children?: ReactNode; colSpan?: number; rowSpan?: number; hidden?: boolean }>

function elements(nodes: ReactNode) {
  return Children.toArray(nodes).filter((child): child is Native => isValidElement(child) && typeof child.type === 'string')
}

function caption(children: ReactNode): string {
  if (typeof children === 'string' || typeof children === 'number') return String(children)
  if (Array.isArray(children)) return children.map(caption).join('')
  return isValidElement<{ children?: ReactNode }>(children) ? caption(children.props.children) : ''
}

export function tableColumns(children: ReactNode) {
  const parts = elements(children)
  const header = parts.find((part) => part.type === 'thead')
  const rows = elements(header?.props.children)
  const columns = elements(rows[0]?.props.children).map((cell, index) => ({
    key: `${index}-${caption(cell.props.children)}`,
    label: caption(cell.props.children),
    index,
  }))
  if (rows.length !== 1 || parts.some((part) => part.type === 'colgroup') ||
    parts.flatMap((part) => elements(part.props.children)).some((row) =>
      elements(row.props.children).some((cell) => cell.props.rowSpan || cell.props.colSpan))) return []
  return columns
}

export function applyHiddenColumns(children: ReactNode, hidden: Set<number>) {
  if (!hidden.size) return children
  return Children.map(children, (section) => {
    if (!isValidElement<{ children?: ReactNode }>(section) || !['thead', 'tbody', 'tfoot'].includes(String(section.type))) return section
    return cloneElement(section, undefined, Children.map(section.props.children, (row) => {
      if (!isValidElement<{ children?: ReactNode }>(row) || row.type !== 'tr') return row
      return cloneElement(row, undefined, elements(row.props.children).map((cell, index) =>
        hidden.has(index) ? cloneElement(cell, { hidden: true }) : cell))
    }))
  })
}

// 单条核对只重排当前接口已返回的字段。保留链接、复制和行操作，不重新请求或缓存业务数据。
export function canReadRecords(children: ReactNode, columns: ReturnType<typeof tableColumns>) {
  const parts = elements(children)
  if (columns.length < 3 || columns.some(column => !column.label) || parts.length !== 2) return false
  const body = parts.find(part => part.type === 'tbody')
  const rows = elements(body?.props.children)
  return rows.length > 0 && rows.length === Children.toArray(body?.props.children).length && rows.every(row =>
    row.type === 'tr' && elements(row.props.children).length === columns.length)
}

export function renderRecords({ children, columns, hidden }: {
  children: ReactNode
  columns: ReturnType<typeof tableColumns>
  hidden: Set<number>
}) {
  const body = elements(children).find(part => part.type === 'tbody')
  return <ol className="record-list">
    {elements(body?.props.children).map(row => (
      <li key={row.key} id={row.props.id}>
        <dl>{elements(row.props.children).map((cell, index) => hidden.has(index) ? null : (
          <div key={columns[index].key} className={columns[index].label === '操作' ? 'record-actions' : undefined}>
            <dt>{columns[index].label}</dt>
            <dd>{cell.props.children}</dd>
          </div>
        ))}</dl>
      </li>
    ))}
  </ol>
}
