import { createContext, useContext, useLayoutEffect, useState } from 'react'
import { ConfirmDialog } from '../../components/ui'

export const DraftRegistry = createContext<Set<string> | null>(null)

// 只登记表单名称，凭证、价格等输入始终由原表单持有。
export function useDraftGuard(label: string, dirty: boolean) {
  const registry = useContext(DraftRegistry)
  const [exit, setExit] = useState<{ action: () => void; detail: string }>()
  useLayoutEffect(() => {
    if (!dirty) return
    registry?.add(label)
    function warn(event: BeforeUnloadEvent) {
      event.preventDefault()
      event.returnValue = true
    }
    window.addEventListener('beforeunload', warn)
    return () => {
      registry?.delete(label)
      window.removeEventListener('beforeunload', warn)
    }
  }, [dirty, label, registry])

  function request(action: () => void, detail = '关闭后，本次填写的内容将被清空。') {
    if (dirty) setExit({ action, detail })
    else action()
  }

  const dialog = exit && <ConfirmDialog title={`放弃${label}？`} description={exit.detail}
    cancelLabel="继续编辑" confirmLabel="放弃修改" onClose={() => setExit(undefined)}
    onConfirm={() => { setExit(undefined); exit.action() }} />
  return { request, dialog }
}
