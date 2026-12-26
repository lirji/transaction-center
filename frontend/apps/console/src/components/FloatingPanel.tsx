import { autoUpdate, computePosition, flip, offset, shift, size } from '@floating-ui/dom'
import { useLayoutEffect, useRef, type ReactNode, type RefObject } from 'react'

export function FloatingPanel({ anchor, children, onClose, width, className = '', id, role, label }: {
  anchor: RefObject<HTMLElement | null>
  children: ReactNode
  onClose: () => void
  width?: number
  className?: string
  id?: string
  role?: string
  label?: string
}) {
  const panel = useRef<HTMLDivElement>(null)
  const supportsPopover = typeof HTMLElement !== 'undefined' && typeof HTMLElement.prototype.showPopover === 'function'
  const close = useRef(onClose)
  useLayoutEffect(() => { close.current = onClose }, [onClose])

  useLayoutEffect(() => {
    const element = panel.current
    const trigger = anchor.current
    if (!element || !trigger) return
    element.showPopover?.()
    let revision = 0
    const position = async () => {
      const request = ++revision
      const { x, y } = await computePosition(trigger, element, {
        strategy: 'fixed',
        placement: 'bottom-start',
        middleware: [
          offset(6), flip({ padding: 8 }), shift({ padding: 8 }),
          size({ padding: 8, apply({ availableHeight, availableWidth, rects }) {
            if (revision !== request) return
            element.style.width = Math.min(width ?? Math.max(rects.reference.width, 156), Math.max(0, availableWidth)) + 'px'
            element.style.maxHeight = Math.max(0, Math.min(360, availableHeight)) + 'px'
          } }),
        ],
      })
      if (request === revision) Object.assign(element.style, { left: x + 'px', top: y + 'px' })
    }
    const stop = autoUpdate(trigger, element, position)
    element.querySelector<HTMLElement>('[data-popup-focus]')?.focus({ preventScroll: true })
    const dismiss = (event: PointerEvent) => {
      const target = event.target
      if (target instanceof Node && !element.contains(target) && !trigger.contains(target)) close.current()
    }
    document.addEventListener('pointerdown', dismiss)
    return () => {
      revision++
      stop()
      document.removeEventListener('pointerdown', dismiss)
      element.hidePopover?.()
    }
  }, [anchor, width])

  return (
    <div ref={panel} id={id} className={`floating-panel ${className}`} popover={supportsPopover ? 'manual' : undefined} role={role} aria-label={label}>
      {children}
    </div>
  )
}
