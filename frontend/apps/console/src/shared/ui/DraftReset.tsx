import { Badge, Button } from '../../components/ui'
import { useDraftGuard } from './useDraftGuard'

export function DraftReset({ label, dirty, pending, reset }: {
  label: string
  dirty: boolean
  pending: boolean
  reset: () => void
}) {
  const guard = useDraftGuard(label, dirty)
  if (!dirty) return null
  return <>
    <span className="draft-indicator" role="status">
      <Badge tone="info">{pending ? '提交中' : '未保存'}</Badge>
    </span>
    <Button aria-haspopup="dialog" disabled={pending} onClick={event => {
      const form = event.currentTarget.form
      guard.request(() => {
        reset()
        // 撤销按钮随草稿消失，焦点回到当前表单。
        requestAnimationFrame(() => form?.querySelector<HTMLElement>('[role="combobox"], input')?.focus())
      }, '将撤销这次输入，已生效的配置保持不变。')
    }}>撤销修改</Button>
    {guard.dialog}
  </>
}
