import { screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { renderWithApp } from '../../test/render'
import { json } from '../../test/admin-fixtures'
import { InventoryPage } from './InventoryPage'

afterEach(() => vi.unstubAllGlobals())

it('shows warehouses before a slow legacy balance read and aborts it on navigation', async () => {
  let pending: AbortSignal | null | undefined
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    if (url.includes('/numbered-pages/')) return json({}, 404)
    if (url.includes('/warehouses?')) return json([])
    if (url.includes('/inventories?')) {
      pending = init.signal
      return new Promise((_, reject) => {
        init.signal?.addEventListener('abort', () => reject(init.signal?.reason))
      })
    }
    throw new Error(url)
  })
  const { unmount } = renderWithApp(<InventoryPage />, { route: '/inventory' })
  await screen.findByText('没有仓库')
  expect(pending?.aborted).toBe(false)
  unmount()
  expect(pending?.aborted).toBe(true)
})
