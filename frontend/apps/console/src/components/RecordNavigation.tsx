import { useLayoutEffect, useState, type RefObject } from 'react'
import { ChevronDown, ChevronUp } from 'lucide-react'

import { alignRow, viewport } from './rowViewport'

export function RecordNavigation({ target, label }: { target: RefObject<HTMLDivElement | null>; label: string }) {
  const [range, setRange] = useState({ first: 0, last: 0, total: 0, start: true, end: true })
  useLayoutEffect(() => {
    const node = target.current
    if (!node) return
    const measure = () => {
      const view = viewport(node)
      if (!view) return
      const { first, last, rows } = view
      const start = node.scrollTop <= 1
      const end = node.scrollTop + node.clientHeight >= node.scrollHeight - 1
      setRange(prev => prev.first === first && prev.last === last && prev.total === rows.length &&
        prev.start === start && prev.end === end ? prev : { first, last, total: rows.length, start, end })
    }
    measure()
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure)
    observer?.observe(node)
    if (node.firstElementChild) observer?.observe(node.firstElementChild)
    node.addEventListener('scroll', measure, { passive: true })
    return () => {
      observer?.disconnect()
      node.removeEventListener('scroll', measure)
    }
  }, [target])

  function move(forward: boolean) {
    const node = target.current
    if (!node) return
    node.scrollIntoView({ block: 'nearest' })
    const view = viewport(node)
    if (!view) return
    const { rows, first, last, top, bottom } = view
    const edge = rows[forward ? last : first].getBoundingClientRect()
    // 优先对齐被截断的记录。单条超过一屏时保留少量上下文，避免跳过长字段。
    const step = (bottom - top) * .9
    if (forward) {
      if (last === rows.length - 1 && edge.bottom <= bottom + 1) node.scrollTop = node.scrollHeight
      else if (edge.bottom <= bottom + 1) alignRow(node, last + 1)
      else node.scrollTop += edge.top > top + 1 ? edge.top - top : step
    } else {
      let previous = first
      while (previous > 0 && top - rows[previous - 1].getBoundingClientRect().top <= bottom - top) previous--
      if (previous === first && top - edge.top > 1) node.scrollTop -= Math.min(step, top - edge.top)
      else if (previous === first && first > 0) node.scrollTop -= step
      else alignRow(node, previous)
    }
  }

  const { first, last, total, start, end } = range
  return <div className="record-navigation" role="group" aria-label={label + '本页浏览'} hidden={start && end}>
    <span role="status" aria-atomic="true">本页 <strong>{first + 1}{first !== last && '–' + (last + 1)}</strong> / {total} 条</span>
    <button type="button" aria-disabled={start} onClick={() => !start && move(false)}><ChevronUp size={15} aria-hidden="true" />上一屏</button>
    <button type="button" aria-disabled={end} onClick={() => !end && move(true)}><ChevronDown size={15} aria-hidden="true" />下一屏</button>
  </div>
}
