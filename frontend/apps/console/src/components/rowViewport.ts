// 以滚动容器的可读区域为准，表头遮住的行不计入可见范围。
export function viewport(node: HTMLElement) {
  const list = node.querySelector(':scope > .record-list')
  const rows = list?.children ?? node.querySelector(':scope > table > tbody')?.children
  if (!rows?.length) return
  const bounds = node.getBoundingClientRect()
  const inset = list ? parseFloat(getComputedStyle(list).paddingTop) : node.querySelector('thead')?.getBoundingClientRect().height ?? 0
  const top = bounds.top + inset
  const bottom = bounds.top + node.clientHeight
  // 长列表滚动时只读边界附近的行，避免逐行测量。
  const boundary = (before: (rect: DOMRect) => boolean) => {
    let low = 0
    let high = rows.length
    while (low < high) {
      const mid = (low + high) >>> 1
      if (before(rows[mid].getBoundingClientRect())) low = mid + 1
      else high = mid
    }
    return low
  }
  const first = Math.min(rows.length - 1, boundary(rect => rect.bottom <= top + 1))
  const last = Math.max(first, boundary(rect => rect.top < bottom - 1) - 1)
  return { rows, first, last, top, bottom }
}

export function firstVisibleRow(node: HTMLElement | null) {
  return node ? viewport(node)?.first ?? 0 : 0
}

export function alignRow(node: HTMLElement, index: number) {
  if (!index) { node.scrollTop = 0; return }
  const view = viewport(node)
  const row = view?.rows[index]
  if (!view || !row) node.scrollTop = 0
  else node.scrollTop += row.getBoundingClientRect().top - view.top
}
