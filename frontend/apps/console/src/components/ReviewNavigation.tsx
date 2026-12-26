import { ChevronLeft, ChevronRight } from 'lucide-react'
import { Button } from './ui'

export function ReviewNavigation({ index, count, select }: {
  index: number; count: number; select: (index: number) => void
}) {
  return <nav className="preview-pagination" aria-label="本页记录切换">
    <Button tone="ghost" disabled={index <= 0} onClick={() => select(index - 1)}>
      <ChevronLeft size={16} aria-hidden="true" />上一笔
    </Button>
    <span role="status">本页 {index + 1} / {count}</span>
    <Button tone="ghost" disabled={index >= count - 1} onClick={() => select(index + 1)}>
      下一笔<ChevronRight size={16} aria-hidden="true" />
    </Button>
  </nav>
}
