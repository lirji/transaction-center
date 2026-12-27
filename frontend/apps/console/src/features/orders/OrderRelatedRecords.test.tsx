import { screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { renderWithApp } from '../../test/render'
import { json } from '../../test/admin-fixtures'
import { PaymentsPage } from '../payments/PaymentsPage'
import { ReceiptsPage } from '../receipts/ReceiptsPage'
import { ReturnsPage } from '../returns/ReturnsPage'
import OrderRelatedRecords from './OrderRelatedRecords'

afterEach(() => vi.unstubAllGlobals())

const cases = [
  ['payments', PaymentsPage, '本单无支付意图', '没有支付意图'],
  ['receipts', ReceiptsPage, '本单无实收', '没有收款'],
  ['returns', ReturnsPage, '本单无退货', '没有退货申请'],
] as const

it.each(cases)('%s shares the same order query but isolates other orders', async (active, List, detailEmpty, listEmpty) => {
  const fetcher = vi.fn(async () => json({
    page: 1, pageSize: 20, totalCount: 0, totalPages: 0, observedAt: '2026-12-27T00:00:00Z', items: [],
  }))
  vi.stubGlobal('fetch', fetcher)
  const view = (orderNo: string) => <>
    <List />
    <OrderRelatedRecords active={active} orderNo={orderNo} />
  </>
  const { rerender } = renderWithApp(view('ORD-1'), { route: '/' + active + '?orderNo=ORD-1' })
  await screen.findByText(detailEmpty)
  await screen.findByText(listEmpty)
  expect(fetcher).toHaveBeenCalledTimes(1)
  rerender(view('ORD-2'))
  await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(2))
  expect(fetcher).toHaveBeenLastCalledWith(expect.stringContaining('orderNo=ORD-2'), expect.anything())
})
