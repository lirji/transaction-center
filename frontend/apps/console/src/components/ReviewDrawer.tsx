import type { ReactNode } from 'react'
import { ReviewNavigation } from './ReviewNavigation'
import { Modal } from './ui'

export function ReviewDrawer({ title, description, index, count, select, close, children, footer }: {
  title: string; description: string; index: number; count: number
  select: (index: number) => void; close: () => void; children: ReactNode; footer: ReactNode
}) {
  return <Modal variant="drawer" title={title} description={description} onClose={close}>
    <div className="drawer-body order-preview">
      <ReviewNavigation index={index} count={count} select={select} />
      <dl key={index}>{children}</dl>
    </div>
    <footer className="modal-actions drawer-footer">{footer}</footer>
  </Modal>
}
