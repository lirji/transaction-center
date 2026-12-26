import userEvent from '@testing-library/user-event'
import { fireEvent, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ReturnsPage } from './ReturnsPage'
import { renderWithApp } from '../../test/render'
import { TRADE_ADMIN } from '../../shared/auth/auth-context'
import { adminPage, json } from '../../test/admin-fixtures'

describe('ReturnsPage', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn(async (input) => /\/admin\/numbered-(pages|operations)\//.test(String(input))
      ? json({}, 404) : json(adminPage([]))))
  })
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('disables return writes without trade.return.write', async () => {
    renderWithApp(<ReturnsPage />, { scopes: [TRADE_ADMIN] })
    expect(await screen.findByText('当前令牌不能申请或验收退货')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '申请' })).toBeDisabled()
  })

  it('keeps inspection evidence and quantity attached to the selected return', async () => {
    const user = userEvent.setup()
    const now = '2026-09-08T00:00:00Z'
    vi.mocked(fetch).mockImplementation(async input => {
      const url = String(input)
      const id = url.match(/admin\/returns\/(RT-[AB])$/)?.[1]
      if (!id) return url.includes('numbered-') ? json({}, 404) : json(adminPage([]))
      return json({ returnId: id, returnNo: id, orderNo: 'ORDER-' + id, memberId: '11', orderItemId: '2',
        warehouseId: '7', quantity: 3, status: 'OPEN', receiptNo: null, version: 1, inspection: null,
        createdAt: now, updatedAt: now, observedAt: now })
    })
    renderWithApp(<ReturnsPage />)
    const input = screen.getAllByLabelText('退货单号').at(-1)!
    for (const id of ['RT-A', 'RT-B']) {
      fireEvent.change(input, { target: { value: id } })
      await user.click(screen.getByRole('button', { name: '读取' }))
      if (id === 'RT-B') {
        await user.click(screen.getByRole('button', { name: '继续编辑' }))
        expect(screen.getByLabelText('验收凭证')).toHaveValue('proof-RT-A')
        expect(screen.getByLabelText('回库数量')).toHaveValue('2')
        await user.click(screen.getByRole('button', { name: '读取' }))
        await user.click(screen.getByRole('button', { name: '放弃修改' }))
      }
      await screen.findByText('ORDER-' + id)
      expect(screen.getByLabelText('验收凭证')).toHaveValue('')
      expect(screen.getByLabelText('回库数量')).toHaveValue('0')
      if (id === 'RT-A') {
        fireEvent.change(screen.getByLabelText('验收凭证'), { target: { value: 'proof-' + id } })
        fireEvent.change(screen.getByLabelText('回库数量'), { target: { value: '2' } })
      }
    }
  })
})
