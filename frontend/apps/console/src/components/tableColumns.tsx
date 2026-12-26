import { Children, cloneElement, isValidElement, type CSSProperties, type ReactElement, type ReactNode } from 'react'

type Native = ReactElement<{ id?: string; style?: CSSProperties; children?: ReactNode; colSpan?: number; rowSpan?: number; hidden?: boolean }>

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

// 按原始列索引重排，表头和数据共享同一映射。首列与操作列保留原位。
export function orderedColumns(columns: ReturnType<typeof tableColumns>, order?: string[]) {
  if (!Array.isArray(order) || order.length === 0) return columns
  const movable = columns.filter(c => c.index > 0 && c.label && c.label !== '操作')
  const rank = (key: string) => {
    const position = order.indexOf(key)
    return position < 0 ? order.length : position
  }
  movable.sort((a, b) => rank(a.key) - rank(b.key))
  let next = 0
  return columns.map(c => c.index > 0 && c.label && c.label !== '操作' ? movable[next++] : c)
}

export function applyColumns(children: ReactNode, hidden: Set<number>, columns: ReturnType<typeof tableColumns>, widths?: Record<string, number>) {
  if (!widths && !hidden.size && columns.every((column, index) => column.index === index)) return children
  return Children.map(children, (section) => {
    if (!isValidElement<{ children?: ReactNode }>(section) || !['thead', 'tbody', 'tfoot'].includes(String(section.type))) return section
    return cloneElement(section, undefined, Children.map(section.props.children, (row) => {
      if (!isValidElement<{ children?: ReactNode }>(row) || row.type !== 'tr') return row
      const cells = elements(row.props.children)
      if (cells.length !== columns.length) return row
      return cloneElement(row, undefined, columns.map(({ key, index }) => {
        const cell = cells[index]
        if (hidden.has(index)) return cloneElement(cell, { hidden: true })
        const minWidth = widths?.[key]
        return minWidth && cell.type === 'th' ? cloneElement(cell, { style: { ...cell.props.style, minWidth } }) : cell
      }))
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
    {elements(body?.props.children).map(row => {
      const cells = elements(row.props.children)
      return <li key={row.key} id={row.props.id}>
        <dl>{columns.map(({ key, index, label }) => hidden.has(index) ? null : (
          <div key={key} className={label === '操作' || label === '速览' ? 'record-actions' : undefined}>
            <dt>{label}</dt>
            <dd>{cells[index].props.children}</dd>
          </div>
        ))}</dl>
      </li>
    })}
  </ol>
}
