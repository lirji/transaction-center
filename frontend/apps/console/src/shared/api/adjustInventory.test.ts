import { afterEach, expect, it, vi } from 'vitest'
import { api } from './client'

const body = { warehouseId: 1, skuId: 2, delta: 5, reason: '补货' }
const actor = { tenantId: '1', subject: 'op' }
const ok = () => Response.json({ resourceId: 'receipt' })
function requests() {
  const fetcher = vi.fn<typeof fetch>()
  vi.stubGlobal('fetch', fetcher)
  const key = (n: number) => new Headers(fetcher.mock.calls[n][1]?.headers).get('Idempotency-Key')
  return { fetcher, key }
}
afterEach(() => {
  sessionStorage.clear()
  vi.unstubAllGlobals()
})

it('keeps an uncertain adjustment for retry and rotates after confirmed success', async () => {
  const { fetcher, key } = requests()
  fetcher.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(ok()).mockResolvedValueOnce(ok())
  await expect(api.adjustInventory(body, actor)).rejects.toThrow()
  await api.adjustInventory(body, actor)
  await api.adjustInventory(body, actor)
  expect(key(0)).toBeTruthy()
  expect(key(1)).toBe(key(0))
  expect(key(2)).not.toBe(key(1))
})

it('isolates uncertain commands by tenant and operator', async () => {
  const { fetcher, key } = requests()
  fetcher.mockRejectedValue(new Error('offline'))
  for (const scope of [actor, { ...actor, tenantId: '2' }, { ...actor, subject: 'other' }, actor]) {
    await expect(api.adjustInventory(body, scope)).rejects.toThrow()
  }
  expect(new Set([key(0), key(1), key(2)]).size).toBe(3)
  expect(key(3)).toBe(key(0))
})

it('does not clear the next command on a delayed duplicate success', async () => {
  const { fetcher, key } = requests()
  let finish!: (response: Response) => void
  fetcher.mockReturnValueOnce(new Promise((resolve) => { finish = resolve }))
    .mockResolvedValueOnce(ok()).mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(ok())
  const late = api.adjustInventory(body, actor)
  await api.adjustInventory(body, actor)
  await expect(api.adjustInventory(body, actor)).rejects.toThrow()
  finish(ok())
  await late
  await api.adjustInventory(body, actor)
  expect(key(0)).toBe(key(1))
  expect(key(2)).not.toBe(key(1))
  expect(key(3)).toBe(key(2))
})
