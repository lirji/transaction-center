import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'
import { renderWithApp } from '../../test/render'
import { TRADE_ADMIN, TRADE_ADMIN_JOBS_READ } from '../../shared/auth/auth-context'
import { JobsPage } from './JobsPage'

afterEach(() => { vi.unstubAllGlobals() })

it('切换任务保留租约和状态条件，只读查看最近错误', async () => {
  const time = '2026-12-01T10:00:00Z'
  const urls: string[] = []
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    expect(init?.method ?? 'GET').toBe('GET')
    if (url.includes('/numbered-pages/')) return new Response(null, { status: 404 })
    urls.push(url)
    return Response.json({ observedAt: time, nextAfter: null, hasMore: false, items: ['1', '2'].map(jobId => ({
      jobId, jobType: 'OUTBOX_PUBLISH', status: 'REVIEW', attempts: 2, leaseExpired: false,
      updatedAt: time, createdAt: time, nextRunAt: time, leaseUntil: null, lastError: '故障' + jobId, version: 2,
    })) })
  }))
  renderWithApp(<JobsPage />, { route: '/jobs?size=10&leaseExpired=false', scopes: [TRADE_ADMIN, TRADE_ADMIN_JOBS_READ] })
  const user = userEvent.setup()
  await user.click(within(screen.getByRole('group', { name: '任务状态' })).getByRole('button', { name: '待复核' }))
  const buttons = await screen.findAllByRole('button', { name: '任务速览' })
  expect(urls.at(-1)).toContain('status=REVIEW')
  expect(urls.at(-1)).toContain('leaseExpired=false')
  await user.click(buttons[0])
  const drawer = within(screen.getByRole('dialog'))
  await user.click(drawer.getByRole('button', { name: '下一笔' }))
  expect(drawer.getByText('故障2')).toBeInTheDocument()
  expect(drawer.getByRole('link', { name: '查看任务详情' })).toHaveAttribute('href', '/jobs/2')
})
