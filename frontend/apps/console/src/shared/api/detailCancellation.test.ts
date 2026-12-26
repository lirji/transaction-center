import { afterEach, expect, it, vi } from 'vitest'
import { api } from './client'

afterEach(() => { vi.unstubAllGlobals() })

it('propagates navigation cancellation without reporting a gateway timeout', async () => {
  const parent = new AbortController()
  vi.stubGlobal('fetch', (_: string, init: RequestInit) => new Promise((_, reject) => {
    init.signal?.addEventListener('abort', () => reject(init.signal?.reason))
  }))
  const pending = api.order('ORD-1', parent.signal)
  await Promise.resolve()
  parent.abort()
  await expect(pending).rejects.toBe(parent.signal.reason)
})

it('skips the network when the observer immediately unsubscribes', async () => {
  const fetcher = vi.fn()
  vi.stubGlobal('fetch', fetcher)
  const parent = new AbortController()
  const pending = api.order('ORD-1', parent.signal)
  parent.abort()
  await expect(pending).rejects.toBe(parent.signal.reason)
  expect(fetcher).not.toHaveBeenCalled()
})
