import { useLayoutEffect, type MouseEvent, type RefObject } from 'react'
import { useLocation, useNavigationType } from 'react-router-dom'
import { rememberListScroll, restoreListScroll } from './listScroll'

type Target = { path: string; row?: string }

// 浏览器后退不会携带详情页的返回参数。只在当前标签页内存中保留近期入口，
// 按历史条目、租户、账号、表格和查询隔离，不将详情链接写入本地存储。
const entries = new Map<string, Target>()

export function useListReturn(scroller: RefObject<HTMLDivElement | null>, scrollKey: string) {
  const { key, state } = useLocation()
  const navigation = useNavigationType()
  const entry = key + ':' + scrollKey
  const windowKey = scrollKey + ':window'

  useLayoutEffect(() => {
    const node = scroller.current
    if (!node) return
    const previous = navigation === 'POP' ? entries.get(entry) : undefined
    if (!previous && !state?.restoreListScroll) return
    if (!previous && state?.returnPanel && node.closest('section[id]')?.id !== state.returnPanel) return
    restoreListScroll(windowKey)
    const path = previous?.path ?? state?.returnPath
    if (typeof path !== 'string') return
    const row = previous ? previous.row : state?.returnRow ?? (state?.auditRow ? 'audit-row-' + state.auditRow : undefined)
    // 同一业务对象可能有多条操作日志。只匹配原行，不能根据旧序号选择替代对象。
    const links = Array.from(node.querySelectorAll<HTMLAnchorElement>('a[href]')).filter(link =>
      link.pathname === path && (!row || link.closest('tr, li')?.id === row) && link.getClientRects().length)
    const target = links.length === 1 ? links[0] : node
    const card = target.closest<HTMLElement>('.record-list > li')
    if (card) {
      const inset = parseFloat(getComputedStyle(card.parentElement!).paddingTop)
      node.scrollTop += card.getBoundingClientRect().top - node.getBoundingClientRect().top - inset
    }
    const reveal = () => {
      if (card && card.offsetHeight <= node.clientHeight) node.scrollIntoView({ block: 'nearest' })
      else target.scrollIntoView({ block: target === node ? 'nearest' : 'center', inline: 'nearest' })
    }
    // 返回时还要重开速览的页面，先让抽屉关闭后的焦点落在可见位置。
    if (state?.orderPreview || state?.auditPreview) reveal()
    target.focus({ preventScroll: true })
    // 路由外壳可能在后退时重置页面滚动。等布局稳定后再确保链接没有被表头遮住。
    const frame = requestAnimationFrame(() => {
      if (document.activeElement === target) reveal()
    })
    return () => cancelAnimationFrame(frame)
  }, [entry, navigation, scroller, state, windowKey])

  return (event: MouseEvent<HTMLDivElement>) => {
    if (event.button !== 0 || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return
    const link = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>('a[href]') : null
    if (!link || link.origin !== window.location.origin || link.target === '_blank' || link.hasAttribute('download')) return
    rememberListScroll(windowKey)
    entries.delete(entry)
    entries.set(entry, { path: link.pathname, row: link.dataset.sourceRow || link.closest('tr, li')?.id || undefined })
    if (entries.size > 32) entries.delete(entries.keys().next().value!)
  }
}
