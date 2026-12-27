import { afterEach, expect, it, vi } from 'vitest'
import { api, setAccessTokenProvider, setUnauthorizedHandler } from './client'

afterEach(() => {
  vi.unstubAllGlobals()
  setAccessTokenProvider(() => undefined)
  setUnauthorizedHandler(() => undefined)
})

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

it('does not end a new session when an old request returns 401', async () => {
  const unauthorized = vi.fn()
  setUnauthorizedHandler(unauthorized)
  setAccessTokenProvider(() => 'previous')
  vi.stubGlobal('fetch', async () => new Response(null, { status: 401 }))
  const pending = api.paymentChannels()
  setAccessTokenProvider(() => 'current')
  await expect(pending).rejects.toMatchObject({ status: 401 })
  expect(unauthorized).not.toHaveBeenCalled()
  await expect(api.paymentChannels()).rejects.toMatchObject({ status: 401 })
  expect(unauthorized).toHaveBeenCalledOnce()
})

it('cancels legacy cursor queries before sending them', async () => {
  const fetcher = vi.fn()
  vi.stubGlobal('fetch', fetcher)
  const parent = new AbortController()
  const pending = api.productSkus('1', '9007199254740993', 20, parent.signal)
  parent.abort()
  await expect(pending).rejects.toBe(parent.signal.reason)
  expect(fetcher).not.toHaveBeenCalled()
})

it('skips obsolete cursor and detail requests even after a numbered endpoint fallback', async () => {
  const fetcher = vi.fn()
  vi.stubGlobal('fetch', fetcher)
  const parent = new AbortController()
  const { signal } = parent
  const cursor = { after: '9007199254740993' }
  const requests = [
    api.members(cursor, signal), api.searchProducts(cursor, signal), api.inventories(cursor, signal),
    api.orders(cursor, signal), api.quotes(cursor, signal), api.jobs(cursor, signal),
    api.payments(cursor, signal), api.paymentAttempts('PAY-1', cursor, signal),
    api.paymentReceipts(cursor, signal), api.paymentReceipt('R-1', signal),
    api.returns(cursor, signal), api.returnByNo('RET-1', signal),
  ]
  parent.abort()
  const results = await Promise.allSettled(requests)
  for (const result of results) expect(result).toEqual({ status: 'rejected', reason: signal.reason })
  expect(fetcher).not.toHaveBeenCalled()
})
