import { useState, type ReactNode } from 'react'
import { useBlocker } from 'react-router-dom'
import { DraftRegistry } from '../shared/ui/useDraftGuard'
import { ConfirmDialog } from './ui'

export function DraftBoundary({ children }: { children: ReactNode }) {
  const [drafts] = useState(() => new Set<string>())
  const blocker = useBlocker(({ currentLocation, nextLocation }) => {
    // 分区锚点与列表筛选不会卸载编辑器。认证失效必须允许跳转登录。
    if (!drafts.size || ['/login', '/auth/callback'].includes(nextLocation.pathname)) return false
    if (currentLocation.pathname !== nextLocation.pathname) return true
    return currentLocation.pathname === '/fulfillment' &&
      new URLSearchParams(currentLocation.search).get('orderNo') !== new URLSearchParams(nextLocation.search).get('orderNo')
  })
  return <DraftRegistry.Provider value={drafts}>
    {children}
    {blocker.state === 'blocked' && <ConfirmDialog title="放弃修改并离开？"
      description={`${Array.from(drafts).join('、')}尚未保存。离开后将清空本次输入。`}
      cancelLabel="继续编辑" confirmLabel="放弃并离开" onClose={blocker.reset} onConfirm={blocker.proceed} />}
  </DraftRegistry.Provider>
}
