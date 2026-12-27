/* global process, console, URL, window, PerformanceObserver */
// 对比同机两个构建。所有响应由 Playwright 提供，不连接后端，也不更改 dist/config.js。
import { chromium } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { gzipSync } from 'node:zlib'
import { join } from 'node:path'
import assert from 'node:assert/strict'

const builds = process.argv.slice(2)
if (!builds.length) builds.push('dist')
const browser = await chromium.launch()
try {
  for (let round = 1; round <= 5; round++) {
    for (const build of round % 2 ? builds : builds.toReversed()) {
      const page = await browser.newPage()
      try {
        console.log(JSON.stringify({ build, round, ...await measure(page, build) }))
      } finally {
        await page.close()
      }
    }
  }
} finally {
  await browser.close()
}

async function measure(page, build) {
  const requests = []
  let cancelled = 0
  const scripts = []
  const styles = []
  const orderRequests = []
  let login = true
  page.setDefaultTimeout(8000)
  page.on('requestfailed', request => {
    if (request.url().includes('/api/')) cancelled++
  })
  await page.route('**/*', async route => {
    const url = new URL(route.request().url())
    if (url.origin !== 'https://console.test') return route.abort()
    const path = url.pathname
    if (path === '/trade.svg') return route.fulfill({ path: join(build, 'trade.svg') })
    if (path === '/config.js') return route.fulfill({
      contentType: 'application/javascript',
      body: login
        ? 'window.__TRADE_CONFIG__ = { AUTH_MODE: "OIDC", OIDC_AUTHORITY: "https://id.test", OIDC_CLIENT_ID: "test" }'
        : 'window.__TRADE_CONFIG__ = { AUTH_MODE: "TEST", ALLOW_TEST_AUTH: true }',
    })
    if (path === '/api/v1/trade/admin/numbered-pages/payment-channels') {
      const number = Number(url.searchParams.get('page'))
      requests.push(number)
      const items = Array.from({ length: number === 1 ? 20 : 1 }, (_, index) => {
        const id = 20 * (number - 1) + index + 1
        return { channelId: String(id), merchantNo: 'M', channelCode: 'CHANNEL_' + id,
          channelMerchantNo: 'merchant', currency: 'CNY', returnUrlId: 'return', status: 'ACTIVE', version: 1 }
      })
      return route.fulfill({ json: { page: number, pageSize: 20, totalCount: 21, totalPages: 2,
        observedAt: '2026-12-26T00:00:00Z', items } })
    }
    if (path.startsWith('/api/')) orderRequests.push(path)
    if (path === '/api/v1/trade/admin/orders/ORD-1') {
      const at = '2026-12-26T00:00:00Z'
      return route.fulfill({ json: {
        orderId: '1', orderNo: 'ORD-1', memberId: '11', quoteId: 'Q-1', merchantNo: 'M', warehouseId: null,
        status: 'PAID', financialStatus: 'PAID', payableAmount: 199, currency: 'CNY', expiresAt: at, paidAt: at,
        completedAt: null, createdAt: at, version: 1, paymentStartedAt: at, cancelledAt: null, updatedAt: at,
        observedAt: at, items: [], fulfillment: null,
      } })
    }
    if (path === '/api/v1/trade/admin/numbered-pages/payments') {
      assert.equal(url.searchParams.get('orderNo'), 'ORD-1')
      return route.fulfill({ json: { page: 1, pageSize: 20, totalCount: 0, totalPages: 0,
        observedAt: '2026-12-26T00:00:00Z', items: [] } })
    }
    if (path === '/payment-channels' || path === '/login' || path === '/orders/ORD-1') return route.fulfill({ path: join(build, 'index.html') })
    if (!/^\/assets\/[\w.-]+\.(js|css|woff2)$/.test(path)) return route.fulfill({ status: 404 })
    const file = join(build, path)
    if (path.endsWith('.css')) styles.push(file)
    if (path.endsWith('.js')) scripts.push(file)
    return route.fulfill({ path: file })
  })
  await page.addInitScript(() => {
    window.sample = { lcp: null, interaction: null }
    new PerformanceObserver(list => {
      window.sample.lcp = list.getEntries().at(-1).startTime
    }).observe({ type: 'largest-contentful-paint', buffered: true })
    new PerformanceObserver(list => {
      for (const entry of list.getEntries()) {
        if (entry.interactionId) window.sample.interaction = Math.max(window.sample.interaction, entry.duration)
      }
    }).observe({ type: 'event', durationThreshold: 16, buffered: true })
  })
  await page.goto('https://console.test/login')
  await page.getByRole('heading', { name: '登录交易中枢' }).waitFor()
  login = false
  const loginScripts = scripts.splice(0)
  const loginStyles = styles.splice(0)
  await page.goto('https://console.test/payment-channels')
  await page.getByText('CHANNEL_20', { exact: true }).waitFor()
  await page.waitForFunction(() => window.sample.lcp !== null)
  const initial = scripts.slice()
  await page.getByRole('button', { name: '下一页' }).click()
  await page.getByText('CHANNEL_21', { exact: true }).waitFor()
  // 等待浏览器交付 Event Timing 条目，低于阈值时保留 null。
  await page.waitForTimeout(250)
  assert.deepEqual(requests, [1, 2])
  async function gzipBytes(files) {
    const sizes = await Promise.all(files.map(async file => gzipSync(await readFile(file)).length))
    return sizes.reduce((a, b) => a + b, 0)
  }
  const channel = await page.evaluate(() => window.sample)
  scripts.length = 0
  await page.goto('https://console.test/orders/ORD-1')
  await page.getByRole('heading', { name: '冻结商品', exact: true }).waitFor()
  const detail = scripts.slice()
  assert.deepEqual(orderRequests, ['/api/v1/trade/admin/orders/ORD-1'])
  await page.getByRole('navigation', { name: '订单业务分组' }).getByRole('button', { name: '资金' }).click()
  await page.getByText('本单无支付意图', { exact: true }).waitFor()
  assert.deepEqual(orderRequests, ['/api/v1/trade/admin/orders/ORD-1', '/api/v1/trade/admin/numbered-pages/payments'])
  return { ...channel, loginGzip: await gzipBytes(loginScripts), loginCssGzip: await gzipBytes(loginStyles),
    jsGzip: await gzipBytes(initial), detailGzip: await gzipBytes(detail), detailFiles: detail.length,
    withPaymentsGzip: await gzipBytes(scripts), requests, orderRequests, cancelled }

}
