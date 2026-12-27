import { test, expect, type Locator } from '@playwright/test'

test.beforeEach(async ({ page }) => {
  // 其余契约用例继续覆盖旧服务、旧链接和已知游标。
  await page.route('**/api/v1/trade/admin/order-pages?**', (route) => route.fulfill({ status: 404 }))
  await page.route('**/api/v1/trade/admin/numbered-*/**', (route) => route.fulfill({ status: 404 }))
  await page.route('**/api/v1/trade/admin/operations/financial-fact-pages?**', (route) => route.fulfill({ status: 404 }))
})

async function choose(control: Locator, label: string) {
  await control.click()
  await control.page().getByRole('option', { name: label, exact: true }).click()
}

const order = {
  orderId: '1',
  orderNo: 'ORD-1',
  memberId: '11',
  quoteId: 'Q-1',
  merchantNo: 'M-1',
  warehouseId: null,
  status: 'PAID',
  financialStatus: 'PAID',
  payableAmount: 199,
  currency: 'CNY',
  expiresAt: '2026-09-09T00:00:00Z',
  paidAt: '2026-09-08T01:00:00Z',
  completedAt: null,
  createdAt: '2026-09-08T00:00:00Z',
  version: 1,
  paymentStartedAt: '2026-09-08T00:30:00Z',
  cancelledAt: null,
  updatedAt: '2026-09-08T01:00:00Z',
}

test.describe('transaction console', () => {
  test.beforeEach(async ({ page }) => {
    await page.route('**/api/v1/trade/**', async (route) => {
      const url = route.request().url()
      if (url.includes('/admin/merchant') && route.request().method() === 'GET') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ merchantId: '1', merchantNo: 'M-1', name: '演示商户', status: 'ACTIVE', version: 1 }),
        })
        return
      }
      if (url.includes('/admin/members')) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify([{
            memberId: '11',
            displayName: '林若',
            status: 'ACTIVE',
            registeredAt: '2026-01-01T00:00:00Z',
            everPaid: false,
            version: 2,
          }]),
        })
        return
      }
      if (url.includes('/admin/refunds')) {
        await route.fulfill({ status: 200, contentType: 'application/json', body: '[]' })
        return
      }
      if (url.includes('/admin/refund-policy')) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ currency: 'CNY', autoApproveLimit: 0, version: 0 }),
        })
        return
      }
      if (url.match(/\/admin\/orders(\?|$)/) || url.includes('/admin/payments') || url.includes('/admin/payment-receipts') || url.includes('/admin/quotes') || url.match(/\/admin\/returns(\?|$)/) || url.includes('/admin/jobs')) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            items: url.match(/\/admin\/orders(\?|$)/) ? [order] : [],
            nextAfter: null,
            hasMore: false,
            observedAt: '2026-09-08T12:00:00Z',
          }),
        })
        return
      }
      await route.fulfill({ status: 404, contentType: 'application/json', body: JSON.stringify({ code: 'NOT_FOUND', message: 'not mocked', traceId: 't', retryable: false }) })
    })
  })

  test('全局搜索支持操作别名和明确单号，不请求输入中的编号', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    const lookups: string[] = []
    page.on('request', req => { if (req.url().includes('/admin/orders/ORD-DIRECT')) lookups.push(req.url()) })
    await page.goto('/members')
    await expect(page.getByText('林若')).toBeVisible()
    await page.keyboard.press('Control+k')
    const dialog = page.getByRole('dialog')
    const input = dialog.getByRole('textbox')
    await input.fill('盘点')
    await expect(dialog.getByRole('button', { name: /仓库与库存/ })).toBeVisible()
    await input.fill('订单 ../admin')
    await expect(dialog.getByText(/未找到匹配项/)).toBeVisible()
    await input.fill('订单 ORD-DIRECT')
    await expect(dialog.getByRole('button', { name: /打开详情/ })).toBeVisible()
    expect(lookups).toEqual([])
    await dialog.screenshot({ path: test.info().outputPath('search.png') })
    await input.press('Enter')
    await expect(page).toHaveURL(/orders\/ORD-DIRECT$/)
    await expect.poll(() => lookups.length).toBeGreaterThan(0)
  })

  test('商户与准入变更日志各自返回原配置，直接访问不显示来源', async ({ page }) => {
    await page.route('**/admin/operation-audits**', route => route.fulfill({ json: { items: [], nextCursor: null } }))
    await page.route('**/admin/admission-policy', route => route.fulfill({ json: { orderEnabled: true, paymentEnabled: true, version: 1 } }))
    for (const [url, name] of [['/merchant', '逻辑商户'], ['/admission', '准入策略']]) {
      await page.goto(url)
      await page.getByRole('link', { name: '查看变更日志' }).click()
      await page.getByRole('link', { name: '返回' + name }).click()
      await expect(page.getByRole('heading', { level: 1, name })).toBeVisible()
    }
    await page.goto('/operation-logs?resourceType=MERCHANT&resourceRef=1')
    await expect(page.getByRole('heading', { name: '操作日志', level: 1 })).toBeVisible()
    await expect(page.getByRole('link', { name: '返回逻辑商户' })).toHaveCount(0)
  })

  test('渠道按对象查日志，修改条件后可回原页', async ({ page }) => {
    await page.route('**/admin/payment-channels?**', route => route.fulfill({ json: [{
      channelId: '8', merchantNo: 'M-1', channelCode: 'TEST_A', channelMerchantNo: 'shop-18',
      currency: 'CNY', returnUrlId: 'return', status: 'ACTIVE', version: 3,
    }] }))
    await page.route('**/admin/operation-audits**', route => route.fulfill({ json: { items: [], nextCursor: null } }))
    await page.goto('/payment-channels?size=10')
    await expect(page.getByRole('link', { name: '查日志' })).toBeVisible()
    await page.locator('#channel-list').screenshot({ path: test.info().outputPath('channels.png') })
    await page.getByRole('link', { name: '查日志' }).click()
    await expect(page.getByLabel('对象编号', { exact: true })).toHaveValue('8')
    expect(new URL(page.url()).searchParams.get('resourceType')).toBe('PAYMENT_CHANNEL')
    await page.getByRole('button', { name: '清空筛选' }).click()
    await page.getByRole('link', { name: '返回支付渠道' }).click()
    await expect(page).toHaveURL(/payment-channels\?size=10$/)
    await expect(page.getByRole('link', { name: '查日志' })).toBeFocused()
  })

  test('日志跨订单详情返回原差异，保留双表查询且不串行', async ({ page }) => {
    const requests: string[] = []
    const operations: string[] = []
    let orderIds = ['11', '12']
    await page.route('**/admin/reconciliation-cases?**', route => {
      requests.push(route.request().url())
      return route.fulfill({ json: orderIds.map(id => ({
        id, caseNo: 'CASE-' + id, channelId: '8', statementDate: '2026-01-01',
        differenceType: 'AMOUNT', status: 'PROCESSING', version: 1,
      })) })
    })
    await page.route('**/admin/reconciliation-operations?**', route => {
      operations.push(route.request().url())
      return route.fulfill({ json: [] })
    })
    await page.route('**/admin/operation-audits**', route => route.fulfill({ json: { items: [{
      id: 'E12', occurredAt: order.updatedAt, resourceType: 'ORDER', resourceId: 'ORD-1',
      action: 'order.create', actorId: 'a'.repeat(64), result: 'RECORDED', traceId: 'b'.repeat(32), errorCode: null,
    }], nextCursor: null } }))
    await page.route('**/admin/orders/ORD-1', route => route.fulfill({
      json: { ...order, observedAt: order.updatedAt, items: [], fulfillment: null },
    }))
    const url = '/reconciliation?state=PROCESSING&after=9007199254740993&size=10&opState=RUNNING&opAfter=77&opSize=20&opNumber=ROP-2'
    await page.goto(url)
    await expect.poll(() => operations.length).toBeGreaterThan(0)
    await page.getByLabel('差异编号', { exact: true }).fill('UNAPPLIED')
    const source = page.locator('#source-CASE-12').getByRole('link', { name: '查日志' })
    await source.click()
    await expect(page.getByLabel('对象编号', { exact: true })).toHaveValue('CASE-12')
    await page.getByRole('button', { name: '清空筛选' }).click()
    await page.getByRole('link', { name: 'ORD-1' }).click()
    await page.getByRole('link', { name: '返回操作日志' }).click()
    await page.reload()
    orderIds = ['12', '11']
    await page.getByRole('link', { name: '返回对账差异' }).click()
    await expect(page).toHaveURL(url)
    await expect(page.getByLabel('差异编号', { exact: true })).toHaveValue('')
    await expect(page.getByLabel('操作编号', { exact: true })).toHaveValue('ROP-2')
    await expect.poll(() => operations.length).toBeGreaterThan(1)
    await expect(page.locator('#reconciliation-queue tbody tr').first()).toContainText('CASE-12')
    await expect(source).toBeFocused()
    await expect(source).toBeInViewport()
    expect(new URL(requests.at(-1)!).searchParams.get('after')).toBe('9007199254740993')
    expect(new URL(operations.at(-1)!).searchParams.get('after')).toBe('77')
    await page.locator('#reconciliation-queue').screenshot({ animations: 'disabled', path: test.info().outputPath('case-return.png') })
    await source.click()
    orderIds = ['11']
    await page.getByRole('link', { name: '返回对账差异' }).click()
    await expect(page.getByText(/原记录已不在当前页/)).toBeVisible()
    await expect(source).toHaveCount(0)
    await expect(page.getByRole('region', { name: '对账差异列表' })).toBeFocused()
    await page.getByRole('link', { name: '查日志' }).click()
    orderIds = []
    await page.getByRole('link', { name: '返回对账差异' }).click()
    await expect(page.getByText(/原记录已不在当前页/)).toBeFocused()
  })

  test('差异队列切换页码和筛选时只重置本表，后退回到日志入口', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await page.route('**/admin/numbered-operations/reconciliation-cases?**', route => {
      const params = new URL(route.request().url()).searchParams
      const current = Number(params.get('page'))
      return route.fulfill({ json: { page: current, pageSize: 10, totalCount: 11, totalPages: 2, observedAt: order.updatedAt,
        items: [{ id: String(current), caseNo: 'CASE-' + current, channelId: '8', statementDate: '2026-01-01',
          differenceType: 'AMOUNT', status: 'OPEN', version: 1 }] } })
    })
    await page.route('**/admin/reconciliation-operations?**', route => route.fulfill({ json: [] }))
    await page.goto('/reconciliation?size=10&opState=QUEUED&opPage=3')
    const list = page.locator('#reconciliation-queue')
    await list.getByRole('button', { name: '下一页' }).click()
    const source = page.locator('#source-CASE-2').getByRole('link', { name: '查日志' })
    await source.click()
    await expect(page.getByRole('link', { name: '返回对账差异' })).toBeVisible()
    await page.goBack()
    await expect(source).toBeFocused()
    await expect(page.locator('#source-CASE-2 .audit-action-ref')).toBeInViewport()
    await page.screenshot({ animations: 'disabled', path: test.info().outputPath('case-back.png') })
    await list.getByLabel('差异编号', { exact: true }).fill('CASE-1')
    await list.getByRole('button', { name: '精确查询' }).click()
    await expect(list.getByText('当前差异编号', { exact: false })).toBeVisible()
    const params = new URL(page.url()).searchParams
    expect(params.has('page')).toBe(false)
    expect(params.get('opPage')).toBe('3')
    expect(params.get('opState')).toBe('QUEUED')
    await page.reload()
    await expect(list.getByLabel('差异编号', { exact: true })).toHaveValue('CASE-1')
    await expect(page.locator('#source-CASE-1')).toBeVisible()
    await page.screenshot({ animations: 'disabled', path: test.info().outputPath('case-mobile.png') })
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0)
  })

  test('复核前重读申请，替换申请与版本冲突均阻止继续确认', async ({ page }) => {
    const ids = ['461081f3-7472-493a-97ec-0436a2ae33dc', '461081f3-7472-493a-97ec-0436a2ae33dd']
    let replaced = false
    let writes = 0
    await page.setViewportSize({ width: 390, height: 844 })
    await page.route('**/admin/payment-channels?**', route => route.fulfill({ json: [{
      channelId: '8', merchantNo: 'M-1', channelCode: 'TEST_A', channelMerchantNo: 'shop-18',
      currency: 'CNY', returnUrlId: 'return', status: writes ? 'FROZEN' : 'ACTIVE', version: writes ? 4 : 3,
    }] }))
    await page.route('**/admin/operations-reviews/CHANNEL/8**', route => {
      const request = route.request()
      if (request.method() === 'POST') {
        writes++
        expect(request.postDataJSON()).toEqual({ reviewNo: ids[1], action: 'APPROVED', expectedVersion: 3 })
        expect(request.headers()['if-match']).toBe('"3"')
        return route.fulfill({ status: 412, json: { code: 'VERSION_CONFLICT', message: '版本变更', retryable: false } })
      }
      const i = replaced ? 1 : 0
      return route.fulfill({ json: { canRequest: false, canReview: true, reviewNo: ids[i],
        ticket: 'OPS-' + (i + 1), action: 'FREEZE', status: 'PENDING' } })
    })
    await page.goto('/payment-channels')
    await page.getByRole('button', { name: '启停复核' }).click()
    const dialog = page.getByRole('dialog')
    await expect(dialog.getByText('OPS-1')).toBeVisible()
    replaced = true
    await dialog.getByRole('button', { name: '通过申请' }).click()
    await expect(dialog.getByText(/申请已变化/)).toBeVisible()
    await expect(dialog.getByRole('button', { name: '确认通过' })).toHaveCount(0)
    await dialog.getByRole('button', { name: '驳回申请' }).click()
    await expect(dialog.getByRole('button', { name: '取消决定' })).toBeFocused()
    await dialog.getByRole('button', { name: '取消决定' }).click()
    expect(writes).toBe(0)
    await dialog.getByRole('button', { name: '通过申请' }).click()
    const confirm = dialog.getByRole('button', { name: '确认通过' })
    await expect(confirm).toBeVisible()
    await dialog.screenshot({ path: test.info().outputPath('review.png') })
    await confirm.click()
    await expect(dialog.getByText(/对象状态或版本已变化/)).toBeVisible()
    await expect(confirm).toHaveCount(0)
    expect(writes).toBe(1)
  })

  test('复核工单变更取消旧决定，超时保留原申请并按渠道查日志', async ({ page }) => {
    const reviewNo = '461081f3-7472-493a-97ec-0436a2ae33dc'
    let ticket = 'OPS-42'
    let writes = 0
    await page.route('**/admin/payment-channels?**', route => route.fulfill({ json: [{
      channelId: '8', merchantNo: 'M-1', channelCode: 'TEST_A', channelMerchantNo: 'shop-18',
      currency: 'CNY', returnUrlId: 'return', status: 'ACTIVE', version: 3,
    }] }))
    await page.route('**/admin/operations-reviews/CHANNEL/8**', route => {
      const req = route.request()
      if (req.method() === 'POST') {
        writes++
        expect(req.postDataJSON()).toEqual({ action: 'REJECTED', reviewNo, expectedVersion: 3 })
        return route.fulfill({ status: 504, json: { code: 'TIMEOUT', message: '待核对', retryable: false, traceId: 'check-42' } })
      }
      return route.fulfill({ json: { canRequest: false, canReview: true, reviewNo, ticket, action: 'FREEZE', status: 'PENDING' } })
    })
    await page.goto('/payment-channels?size=10')
    await page.getByRole('button', { name: '启停复核' }).click()
    const modal = page.getByRole('dialog')
    await expect(modal.getByText(ticket)).toBeVisible()
    ticket = 'OPS-43'
    await modal.getByRole('button', { name: '通过申请' }).click()
    await expect(modal).toContainText('申请已变化')
    await expect(modal.getByRole('button', { name: '确认通过' })).toHaveCount(0)
    await modal.getByRole('button', { name: '驳回申请' }).click()
    await modal.getByRole('button', { name: '确认驳回' }).click()
    await expect(modal).toContainText('提交结果待核对')
    await expect(modal).toContainText('驳回 · 冻结')
    await expect(modal.getByRole('button', { name: '复制原申请号' })).toBeVisible()
    ticket = 'OPS-44'
    await modal.getByRole('button', { name: '重新核对申请' }).click()
    await expect(modal.locator('dl').filter({ hasText: '处置工单' })).toContainText('OPS-44')
    await expect(modal.locator('dl').filter({ hasText: '原工单' })).toContainText('OPS-43')
    await expect(modal.getByRole('button', { name: /驳回申请|通过申请/ })).toHaveCount(0)
    await modal.screenshot({ animations: 'disabled', path: test.info().outputPath('review-timeout.png') })
    await modal.getByRole('link', { name: '查看操作日志' }).click()
    await expect(page.getByLabel('对象编号', { exact: true })).toHaveValue('8')
    await expect(page).toHaveURL(/resourceType=PAYMENT_CHANNEL/)
    expect(writes).toBe(1)
  })

  test('差异复核保护意见与工单，冲突后核对原提交不重复写入', async ({ page }) => {
    const caseNo = '461081f3-7472-493a-97ec-0436a2ae33dc'
    let writes = 0
    await page.setViewportSize({ width: 390, height: 844 })
    await page.route('**/admin/reconciliation-cases?**', route => route.fulfill({ json: [{
      id: '1', caseNo, channelId: '8', statementDate: '2026-01-01', differenceType: 'AMOUNT', status: 'OPEN', version: 1,
    }] }))
    await page.route('**/admin/operations-reviews/CASE/**', route => {
      const req = route.request()
      if (req.method() === 'POST') {
        writes++
        expect(req.postDataJSON()).toEqual({ action: 'VERIFIED', ticket: 'OPS-87', expectedVersion: 1 })
        return route.fulfill({ status: 409, json: { code: 'STATE_CONFLICT', message: '已变化', retryable: false, traceId: 'test' } })
      }
      return route.fulfill({ json: { canRequest: true, canReview: false } })
    })
    await page.goto('/reconciliation')
    await page.getByRole('button', { name: '差异复核' }).click()
    const modal = page.getByRole('dialog', { name: '差异复核' })
    await choose(modal.getByRole('combobox', { name: '复核意见' }), '已核对证据')
    const input = modal.getByLabel('处置工单号')
    const submit = modal.getByRole('button', { name: '提交意见' })
    await input.fill('ops')
    await submit.click()
    await expect(input).toBeFocused()
    await expect(input).toHaveAttribute('aria-invalid', 'true')
    await input.fill('OPS-87')
    await page.keyboard.press('Escape')
    const discard = page.getByRole('dialog', { name: '放弃差异复核意见？' })
    await expect(discard).not.toContainText('OPS-87')
    await discard.getByRole('button', { name: '继续编辑' }).click()
    await expect(input).toHaveValue('OPS-87')
    await modal.screenshot({ animations: 'disabled', path: test.info().outputPath('case-request.png') })
    await submit.click()
    await expect(modal).toContainText('复核记录已变化')
    await expect(modal).toContainText('OPS-87')
    await expect(submit).toHaveCount(0)
    await expect(modal.getByRole('link', { name: '查看操作日志' })).toHaveAttribute('href', '/operation-logs?resourceType=RECONCILIATION_CASE&resourceRef=' + caseNo)
    expect(writes).toBe(1)
  })

  test('会员详情按当前会员查订单和支付', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 840 })
    await page.route('**/admin/members?**', route => route.fulfill({ json: ['11', '12'].map(memberId => ({
      memberId, displayName: '会员' + memberId, status: 'ACTIVE', registeredAt: order.updatedAt, everPaid: memberId === '12', version: 2,
    })) }))
    await page.goto('/members?status=ACTIVE')
    await page.getByRole('button', { name: '会员详情' }).first().click()
    const dialog = page.getByRole('dialog')
    await dialog.getByRole('button', { name: '下一笔' }).click()
    await expect(dialog.getByRole('link', { name: '查看支付' })).toHaveAttribute('href', '/payments?memberId=12')
    await dialog.screenshot({ path: test.info().outputPath('member.png') })
    await dialog.getByRole('link', { name: '查看订单' }).click()
    await expect(page).toHaveURL(/orders\?memberId=12/)
    await page.goBack()
    await expect(page).toHaveURL(/members\?status=ACTIVE/)
  })

  test('商品速览进入实物库存，盘点切换仓库不会沿用上笔数量', async ({ page }) => {
    const product = { productId: '9', productNo: 'P-9', name: '青色保温杯', skuId: '1',
      unitPrice: 1999, currency: 'CNY', status: 'PUBLISHED', version: 2, publishedRevision: 1 }
    const writes: string[] = []
    page.on('request', req => { if (req.method() === 'POST') writes.push(req.url()) })
    await page.route('**/admin/products**', route => {
      const path = new URL(route.request().url()).pathname
      const skus = ['PHYSICAL', 'SERVICE'].map((stockType, i) => ({
        skuId: String(i + 1), skuNo: 'SKU-' + i, productId: '9', title: '规格 ' + i, unitPrice: 1999,
        currency: 'CNY', stockType, specification: {}, revision: 1,
      }))
      return route.fulfill({ json: path.endsWith('/search') ? [product] : path.endsWith('/skus') ? skus : product })
    })
    await page.route('**/admin/inventories?**', route => {
      expect(new URL(route.request().url()).searchParams.get('skuId')).toBe('1')
      return route.fulfill({ json: ['1', '2'].map(id => ({ id, warehouseId: id, skuId: '1',
        available: 12, reserved: 3, sold: 5, stockTotal: 20, version: 2 })) })
    })
    await page.route('**/admin/warehouses?**', route => route.fulfill({ json: [] }))
    await page.goto('/products')
    await page.getByRole('button', { name: '商品速览' }).click()
    const dialog = page.getByRole('dialog')
    await dialog.screenshot({ path: test.info().outputPath('product.png') })
    await dialog.getByRole('link', { name: '查看商品与 SKU' }).click()
    const link = page.getByRole('link', { name: '查看库存' })
    await expect(link).toHaveCount(1)
    await link.click()
    await expect(page).toHaveURL(/inventory\?skuId=1/)
    const buttons = page.getByRole('button', { name: '盘点调整', exact: true })
    await buttons.first().click()
    const section = page.locator('#inventory-adjustment')
    const delta = section.getByLabel(/调整数量/)
    const reason = section.getByLabel('原因')
    await delta.fill('-4')
    await reason.fill('样品盘亏')
    await expect(section).toContainText('12 → 8')
    await buttons.nth(1).click()
    await dialog.getByRole('button', { name: '继续编辑' }).click()
    await expect(delta).toHaveValue('-4')
    await expect(reason).toHaveValue('样品盘亏')
    await buttons.nth(1).click()
    await dialog.getByRole('button', { name: '放弃修改' }).click()
    await expect(delta).toHaveValue('')
    await expect(reason).toHaveValue('')
    await page.setViewportSize({ width: 390, height: 840 })
    await delta.fill('0')
    await reason.fill('清点入库')
    await section.getByRole('button', { name: '提交' }).click()
    await expect(section).toContainText('调整数量不能为零')
    await delta.fill('6')
    await section.getByRole('button', { name: '提交' }).click()
    await expect(dialog).toContainText('20 → 26')
    await expect(dialog).toContainText('清点入库')
    await dialog.screenshot({ path: test.info().outputPath('stock.png') })
    await page.keyboard.press('Escape')
    expect(writes).toEqual([])
  })

  test('对账区分差异号和操作号，单独清除不影响另一张表', async ({ page }) => {
    const cases: string[] = []
    const jobs: string[] = []
    await page.route('**/admin/reconciliation-*?**', route => {
      const url = new URL(route.request().url())
      const target = url.pathname.endsWith('cases') ? cases : jobs
      target.push(url.searchParams.get('number') ?? '')
      return route.fulfill({ json: [] })
    })
    await page.goto('/reconciliation')
    await expect.poll(() => jobs.length).toBeGreaterThan(0)
    await page.getByLabel('差异编号', { exact: true }).fill('REC-11')
    await page.getByRole('button', { name: '精确查询' }).click()
    await expect.poll(() => cases.at(-1)).toBe('REC-11')
    await page.getByLabel('操作编号', { exact: true }).fill('ROP-12')
    await page.getByRole('button', { name: '查询作业' }).click()
    await expect.poll(() => jobs.at(-1)).toBe('ROP-12')
    expect(jobs).not.toContain('REC-11')
    expect(cases).not.toContain('ROP-12')
    await page.setViewportSize({ width: 390, height: 840 })
    await page.locator('#reconciliation-history').screenshot({ path: test.info().outputPath('reconciliation.png') })
    await page.getByRole('button', { name: '清除差异编号' }).click()
    await expect(page.getByRole('button', { name: '清除操作编号' })).toBeVisible()
    await expect(page.getByLabel('差异编号', { exact: true })).toHaveValue('')
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0)
  })

  test('恢复受理也要核对差异，撤销修改不提交', async ({ page }) => {
    let writes = 0
    await page.route('**/admin/admission-policy', route => {
      if (route.request().method() === 'PATCH') writes++
      return route.fulfill({ json: { orderEnabled: false, paymentEnabled: true, version: 7 } })
    })
    await page.setViewportSize({ width: 320, height: 820 })
    await page.goto('/admission')
    await choose(page.getByRole('combobox', { name: '新订单受理' }), '允许新订单')
    await page.getByLabel('原因').fill('完成检查')
    const save = page.getByRole('button', { name: '保存', exact: true })
    await save.click()
    const dialog = page.getByRole('dialog')
    await expect(dialog).toContainText('版本 7')
    await expect(dialog.getByRole('group', { name: '变更对照' })).toContainText('不变')
    await dialog.screenshot({ path: test.info().outputPath('admission.png') })
    await dialog.getByRole('button', { name: '取消' }).click()
    await page.getByRole('button', { name: '撤销修改' }).click()
    await dialog.getByRole('button', { name: '放弃修改' }).click()
    await expect(save).toBeDisabled()
    await expect(page.getByLabel('原因')).toHaveValue('')
    expect(writes).toBe(0)
  })

  for (const failureStatus of [412, 504]) {
    test(`重放返回 ${failureStatus} 后不继续写入，按原事件查看日志`, async ({ page }) => {
      const eventId = '461081f3-7472-493a-97ec-0436a2ae33dd'
      const versions: string[] = []
      await page.route('**/admin/outbox-publications**', route => {
        const req = route.request()
        if (req.method() === 'POST') {
          versions.push(req.headers()['if-match'])
          return route.fulfill({ status: failureStatus, json: { code: 'TEST', message: '请核对', retryable: false, traceId: 'test' } })
        }
        if (req.url().includes('/tasks')) return route.fulfill({ json: [] })
        return route.fulfill({ json: [{
          id: '8', eventId, aggregateId: '7', eventType: 'order.paid.v1', status: 'REVIEW', lastError: '发布超时',
          lastFailureAt: order.updatedAt, firstFailureAt: null, publishedAt: null, publishedTopic: null,
          version: failureStatus === 412 ? 3 + versions.length : 3, failureCount: 4, replayCount: 1, attemptBase: 0, publishedPartition: null, publishedOffset: null,
        }] })
      })
      await page.goto('/outbox')
      await page.getByRole('button', { name: '重放', exact: true }).click()
      const dialog = page.getByRole('dialog')
      await dialog.getByLabel('原因').fill('核对后重放')
      await page.keyboard.press('Escape')
      await page.getByRole('button', { name: '继续编辑' }).click()
      await expect(dialog.getByLabel('原因')).toHaveValue('核对后重放')
      await dialog.getByLabel('工单引用').fill('OPS-42')
      await dialog.getByRole('button', { name: '确认重放' }).click()
      await expect(dialog.getByText(failureStatus === 412 ? '请重新核对发布记录' : '重放结果待核对')).toBeVisible()
      await expect(dialog.getByRole('button', { name: '确认重放' })).toHaveCount(0)
      await expect(dialog.getByLabel('原因')).toHaveValue('核对后重放')
      await page.setViewportSize({ width: 390, height: 844 })
      await dialog.screenshot({ path: test.info().outputPath('replay-' + failureStatus + '.png') })
      await dialog.getByRole('link', { name: '查看重放日志' }).click()
      await expect(page.getByLabel('对象编号', { exact: true })).toHaveValue(eventId)
      await page.getByRole('link', { name: '返回发布隔离' }).click()
      await expect(page.getByRole('link', { name: '查日志' })).toBeFocused()
      await expect(page.getByRole('dialog')).toHaveCount(0)
      expect(versions).toEqual(['"3"'])
    })
  }

  test('限流遵守 Retry-After，倒计时结束不自动发起查询', async ({ page }) => {
    let allowed = false
    let reads = 0
    await page.route('**/admin/operation-audits**', route => {
      reads++
      return allowed ? route.fulfill({ json: { items: [], nextCursor: null } })
        : route.fulfill({ status: 429, headers: { 'Retry-After': '2' },
          json: { code: 'RATE_LIMITED', message: '请求过多', traceId: 'TRACE-42', retryable: true } })
    })
    await page.goto('/operation-logs')
    await expect(page.getByRole('button', { name: /秒后重试/ })).toBeDisabled()
    const count = reads
    allowed = true
    const retry = page.getByRole('button', { name: '重试', exact: true })
    await expect(retry).toBeEnabled()
    expect(reads).toBe(count)
    await retry.click()
    await expect(page.getByText('暂无操作日志')).toBeVisible()
    expect(reads).toBe(count + 1)
  })

  test('冻结遇到并发变更时关闭旧确认，保留原因且不自动恢复接单', async ({ page }) => {
    const writes: string[] = []
    await page.route('**/admin/merchant**', route => {
      if (route.request().method() === 'POST') {
        writes.push(route.request().postDataJSON().targetStatus)
        return route.fulfill({ status: 412, json: { code: 'STALE', message: '版本过期', traceId: 'test', retryable: false } })
      }
      return route.fulfill({ json: { merchantId: '1', merchantNo: 'M-1', name: '演示商户',
        status: writes.length ? 'FROZEN' : 'ACTIVE', version: writes.length + 1 } })
    })
    await page.goto('/merchant')
    await page.getByLabel('原因').fill('核对暂停原因')
    await page.getByRole('button', { name: '冻结新订单' }).click()
    await expect(page.getByRole('dialog').getByRole('group', { name: '变更对照' })).toContainText('冻结')
    await page.getByRole('dialog').screenshot({ path: test.info().outputPath('merchant.png') })
    await page.getByRole('button', { name: '确认冻结' }).click()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(page.getByRole('button', { name: '恢复接单' })).toBeVisible()
    await expect(page.getByLabel('原因')).toHaveValue('核对暂停原因')
    expect(writes).toEqual(['FROZEN'])
  })

  test('准入冲突刷新后重新核对版本，超时保留待核对提示', async ({ page }) => {
    const versions: string[] = []
    await page.route('**/admin/admission-policy', route => {
      if (route.request().method() === 'PATCH') {
        versions.push(route.request().headers()['if-match'])
        return route.fulfill({ status: versions.length === 1 ? 412 : 504,
          json: { code: 'TEST', message: '请核对', traceId: 'test', retryable: false } })
      }
      return route.fulfill({ json: { orderEnabled: true, paymentEnabled: !versions.length, version: versions.length + 1 } })
    })
    await page.goto('/admission')
    await choose(page.getByRole('combobox', { name: '新订单受理' }), '关闭新订单')
    const payment = page.getByRole('combobox', { name: '新支付受理' })
    await choose(payment, '关闭新支付')
    await choose(payment, '允许新支付')
    await page.getByLabel('原因').fill('暂停')
    const save = page.getByRole('button', { name: '保存', exact: true })
    await save.click()
    await page.getByRole('button', { name: '确认关闭' }).click()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(page.getByLabel('原因')).toHaveValue('暂停')
    await expect(payment).toContainText('关闭新支付')
    await save.click()
    await expect(page.getByRole('dialog')).toContainText('版本 2')
    await page.getByRole('button', { name: '确认关闭' }).click()
    await expect(page.getByRole('dialog')).toContainText('提交结果待核对')
    await page.getByRole('dialog').getByRole('button', { name: '重新读取策略' }).click()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    expect(versions).toEqual(['"1"', '"2"'])
  })

  test('常用筛选只保存枚举与币种，应用时保留当前编号并重置页码', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto('/orders?orderNo=PRIVATE-A&status=PAID&financialStatus=PAID&currency=CNY')
    const toggle = page.getByRole('button', { name: '常用筛选', exact: true })
    await toggle.click()
    await page.getByRole('button', { name: '保存当前组合' }).click()
    await expect(page.getByText('当前组合已保存')).toBeVisible()
    const values = await page.evaluate(() => Object.keys(localStorage)
      .filter(key => key.startsWith('trade.console.saved:')).map(key => localStorage.getItem(key)))
    expect(values).toEqual([JSON.stringify([{ status: 'PAID', financialStatus: 'PAID', currency: 'CNY' }])])
    await page.goto('/orders?orderNo=ORD-1&after=10&size=10')
    await toggle.click()
    await page.screenshot({ path: test.info().outputPath('saved.png') })
    await page.getByRole('button', { name: '待履约 · 已付款 · CNY', exact: true }).click()
    await expect(page).toHaveURL(/currency=CNY/)
    const params = new URL(page.url()).searchParams
    expect(params.get('orderNo')).toBe('ORD-1')
    expect(params.get('status')).toBe('PAID')
    expect(params.get('size')).toBe('10')
    expect(params.has('after')).toBe(false)
    await toggle.click()
    await page.getByRole('button', { name: /移除筛选/ }).click()
    await expect(page.getByRole('button', { name: '保存当前组合' })).toBeEnabled()
  })

  test('最小列宽与固定选项刷新后仍生效', async ({ page }) => {
    await page.goto('/orders')
    const table = page.getByRole('table').first()
    await page.getByRole('button', { name: '显示设置' }).click()
    await page.getByRole('checkbox', { name: '固定首列' }).uncheck()
    await page.getByText('调整最小列宽').click()
    await page.getByRole('slider', { name: '应付金额最小列宽' }).press('End')
    await page.reload()
    await expect(table.getByRole('columnheader', { name: '应付金额' })).toHaveCSS('min-width', '420px')
    await expect(table).not.toHaveClass(/pin-key/)
    await page.getByRole('button', { name: '显示设置' }).click()
    await page.getByText('调整最小列宽').click()
    await page.getByRole('button', { name: '恢复自动列宽' }).click()
    await expect(table.getByRole('columnheader', { name: '应付金额' })).not.toHaveCSS('min-width', '420px')
  })

  test('支付速览同页切换时金额与详情指向同一单', async ({ page }) => {
    await page.route('**/admin/payments?**', route => route.fulfill({ json: {
      items: [1, 2].map(i => ({
        paymentNo: 'PAY-' + i, orderNo: 'ORD-' + i, orderId: String(i), memberId: '11',
        status: 'PENDING', currency: 'CNY', expectedAmount: i * 1234, activeAttemptNo: null,
        succeededReceiptNo: null, createdAt: order.createdAt, updatedAt: order.updatedAt, version: 1, closeFenceAt: null,
      })), nextAfter: null, hasMore: false, observedAt: order.updatedAt,
    } }))
    await page.goto('/payments?status=PENDING')
    const trigger = page.getByRole('button', { name: '支付速览' }).first()
    await trigger.click()
    const drawer = page.getByRole('dialog')
    await expect(drawer).toContainText('CNY 12.34')
    await drawer.getByRole('button', { name: '下一笔' }).click()
    await expect(drawer).toContainText('CNY 24.68')
    await expect(drawer.getByRole('link', { name: '查看完整支付详情' })).toHaveAttribute('href', '/payments/PAY-2')
    await page.screenshot({ path: test.info().outputPath('payments.png') })
    await page.keyboard.press('Escape')
    await expect(trigger).toBeFocused()
    await expect(page).toHaveURL(/status=PENDING/)
  })

  test('昨日同期只读取等长时间，失败可重试并精确展示差额', async ({ page }) => {
    let start = 0
    let attempts = 0
    const hour = 3600000
    await page.route('**/admin/operations/summary?**', route => {
      const p = new URL(route.request().url()).searchParams
      const from = p.get('createdFrom')!
      const to = p.get('createdTo')!
      start ||= Date.parse(from)
      const prior = Date.parse(from) < start
      if (prior) {
        expect(Date.parse(from)).toBe(start - 24 * hour)
        expect(Date.parse(to)).toBe(start - 14 * hour)
        if (++attempts === 1) return route.fulfill({ status: 503 })
      }
      return route.fulfill({ json: {
        from, to, currency: 'CNY', observedAt: new Date(start + 10 * hour).toISOString(),
        orderCount: prior ? 0 : 8, paidOrderCount: 0, orderPayable: prior ? '9007199254740992' : '9007199254740993',
        normalReceipt: '0', abnormalReceipt: '0', normalRefund: prior ? '250' : '320', abnormalRefund: '0', netReceipt: prior ? '-250' : '-320',
      } })
    })
    await page.goto('/')
    const panel = page.locator('.today-summary')
    await expect(panel.getByText('90,071,992,547,409.93', { exact: false })).toBeVisible()
    expect(attempts).toBe(0)
    await panel.getByRole('button', { name: '昨日同期' }).click()
    await panel.getByRole('button', { name: '重试同期' }).click()
    for (const name of ['持平', '增加 8 单', '增加 0.01 元', '减少 0.70 元']) await expect(panel.getByText(name)).toBeVisible()
    for (const width of [1440, 390, 320]) {
      await page.setViewportSize({ width, height: 850 })
      await panel.screenshot({ path: test.info().outputPath('compare-' + width + '.png') })
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0)
    }
    await panel.getByRole('link', { name: '查看昨日同期明细' }).click()
    expect(Date.parse(new URL(page.url()).searchParams.get('createdTo')!)).toBe(start - 14 * hour)
  })

  test('售后速览切换不改验收草稿，关闭后恢复焦点', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 820 })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    const items = [1, 2].map(i => ({
      orderNo: 'ORD-' + i, version: 1, returnNo: 'RET-' + i, returnId: String(i), memberId: '1',
      orderItemId: '12', warehouseId: String(i), quantity: i, status: 'OPEN', receiptNo: null,
      createdAt: order.updatedAt, updatedAt: order.updatedAt,
    }))
    await page.route('**/admin/returns?**', route => route.fulfill({ json: { items, hasMore: false, nextAfter: null, observedAt: order.updatedAt } }))
    await page.route('**/admin/refunds?**', route => route.fulfill({ json: items.map((row, i) => ({
      ...row, cursor: String(i + 1), refundNo: 'RF-' + i, amount: 101 + i, currency: 'CNY',
      status: 'PENDING_APPROVAL', approvalRef: 'AP-' + i, approvalDeadline: order.updatedAt,
    })) }))
    for (const [path, label, id] of [['refunds', '退款速览', 'RF-1'], ['returns', '退货速览', 'RET-2']]) {
      await page.goto('/' + path)
      const input = page.locator('#return-lookup input').first()
      if (path === 'returns') await input.fill('RET-DRAFT')
      const open = page.getByRole('button', { name: label }).first()
      await open.click()
      const dialog = page.getByRole('dialog')
      await expect(dialog.getByRole('button', { name: '上一笔' })).toBeDisabled()
      await dialog.getByRole('button', { name: '下一笔' }).click()
      await expect(dialog).toContainText(id)
      await expect(dialog.getByRole('button', { name: '下一笔' })).toBeDisabled()
      expect(await dialog.evaluate(node => node.getAnimations({ subtree: true }).length)).toBe(0)
      await dialog.screenshot({ path: test.info().outputPath(path + '.png') })
      await page.keyboard.press('Escape')
      await expect(open).toBeFocused()
      if (path === 'returns') {
        await expect(input).toHaveValue('RET-DRAFT')
        await open.click()
        await dialog.getByRole('button', { name: '下一笔' }).click()
        await dialog.getByRole('button', { name: '查看验收' }).click()
        await expect(input).toHaveValue('RET-2')
        await expect(page.locator('#return-lookup')).toBeFocused()
      }
    }
  })

  test('工作台趋势按需加载，区分缺数和零笔，日链接带北京时区', async ({ page }) => {
    let reads = 0
    await page.route('**/admin/operations/analysis?**', route => {
      reads++
      const params = new URL(route.request().url()).searchParams
      const from = params.get('createdFrom')!
      const to = params.get('createdTo')!
      const daily = [0, 1, 3, 4, 5, 6].map(i => ({
        day: new Date(Date.parse(from) + i * 86400000 + 28800000).toISOString().slice(0, 10),
        orderCount: i * 8, paidOrderCount: i, normalReceipt: '0', normalRefund: '0', netReceipt: '0',
      }))
      return route.fulfill({ json: { from, to, currency: 'CNY', observedAt: to, daily,
        orderStates: [], payableCount: 0, convertedCount: 0 } })
    })
    await page.goto('/')
    const open = page.getByRole('button', { name: '近 7 天趋势' })
    await expect(open).toBeVisible()
    expect(reads).toBe(0)
    await open.click()
    const trend = page.getByRole('region', { name: '近七个完整日订单趋势' })
    await expect(trend.getByText('缺数')).toHaveCount(1)
    await expect(trend.getByRole('link', { name: /^0\s+\d{2}\/\d{2}$/ })).toBeVisible()
    await trend.screenshot({ path: test.info().outputPath('trend.png') })
    await trend.getByRole('link', { name: /^8\s+\d{2}\/\d{2}$/ }).click()
    await expect(page).toHaveURL(/orders\?/)
    const range = new URL(page.url()).searchParams
    expect(range.get('createdFrom')).toMatch(/T16:00:00\.000Z$/)
    expect(Date.parse(range.get('createdTo')!) - Date.parse(range.get('createdFrom')!)).toBe(86400000)
  })

  test('空结果按已生效条件提供重置，保留每页条数', async ({ page }) => {
    await page.route('**/admin/orders?**', route => route.fulfill({ json: {
      items: [], nextAfter: null, hasMore: false, observedAt: order.updatedAt,
    } }))
    await page.goto('/orders?status=PAID&size=50')
    const reset = page.getByRole('button', { name: '重置条件' })
    await expect(reset).toBeVisible()
    await page.screenshot({ path: test.info().outputPath('order-empty.png'), fullPage: true })
    await reset.click()
    await expect(page).toHaveURL(/orders[?]size=50$/)
    await expect(page.getByRole('button', { name: '重新查询' })).toBeVisible()
    await expect(reset).toHaveCount(0)
  })

  test('窄屏恢复表格布局和焦点，放大后仅数据区滚动', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 680 })
    await page.route('**/admin/orders?**', route => route.fulfill({ json: {
      items: Array.from({ length: 20 }, (_, i) => ({ ...order, orderId: String(i + 1), orderNo: 'ORD-' + (i + 1) })),
      nextAfter: null, hasMore: false, observedAt: order.updatedAt,
    } }))
    await page.goto('/orders?status=PAID')
    const settings = page.getByRole('button', { name: '显示设置' })
    await settings.click()
    const search = page.getByLabel('查找列名')
    await search.fill('不存在')
    await page.getByRole('button', { name: '清除搜索' }).click()
    await expect(search).toBeFocused()
    await page.getByLabel('紧凑行高').check()
    await page.getByRole('checkbox', { name: '会员 ID' }).uncheck()
    await page.screenshot({ path: test.info().outputPath('layout-options.png') })
    await page.getByRole('button', { name: '恢复默认布局' }).press('Enter')
    await expect(settings).toBeFocused()
    await page.reload()
    await expect(page.getByRole('columnheader', { name: '会员 ID' })).toBeVisible()
    await expect(page.getByRole('table')).not.toHaveClass(/data-table-compact/)
    await expect(page).toHaveURL(/status=PAID$/)
    const expand = page.getByRole('button', { name: '放大表格' })
    await expand.click()
    const dialog = page.getByRole('dialog', { name: '订单列表' })
    const region = dialog.getByRole('region')
    await region.evaluate(el => { el.scrollTop = el.scrollHeight })
    await dialog.getByRole('button', { name: /右侧列/ }).click()
    await expect.poll(() => region.evaluate(el => el.scrollTop > 0 && el.scrollLeft > 0)).toBe(true)
    expect(await dialog.evaluate(el => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(1)
    await page.screenshot({ path: test.info().outputPath('expanded-mobile.png') })
    await page.keyboard.press('Escape')
    await expect(expand).toBeFocused()
  })

  test('逐条核对返回定位原订单，浏览器后退定位最近点击的另一单', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 740 })
    const rows = Array.from({ length: 20 }, (_, i) => ({ ...order, orderId: String(i + 1), orderNo: 'ORD-' + (i + 1) }))
    await page.route('**/admin/orders?**', route => route.fulfill({ json: {
      items: rows, nextAfter: null, hasMore: false, observedAt: order.updatedAt,
    } }))
    await page.route('**/admin/orders/ORD-*', route => route.fulfill({ json: {
      ...rows.find(row => route.request().url().endsWith('/' + row.orderNo)),
      observedAt: order.updatedAt, items: [], fulfillment: null,
    } }))
    await page.goto('/orders?status=PAID')
    await page.getByRole('button', { name: '逐条核对' }).click()
    const link = (name: string) => page.getByRole('link', { name, exact: true })
    await link('ORD-15').click()
    await link('返回订单列表').click()
    await expect(link('ORD-15')).toBeFocused()
    await expect(link('ORD-15')).toBeInViewport({ ratio: 1 })
    await expect(page.locator('#order-row-ORD-15')).toBeInViewport({ ratio: 1 })
    await page.screenshot({ path: test.info().outputPath('return-record.png') })
    await link('ORD-9').click()
    await expect(page.getByRole('heading', { name: 'ORD-9' })).toBeVisible()
    await page.goBack()
    await expect(link('ORD-9')).toBeFocused()
    await expect(link('ORD-9')).toBeInViewport({ ratio: 1 })
    await page.getByRole('button', { name: '速览订单 ORD-12', exact: true }).click()
    await link('打开完整详情').click()
    await link('返回订单列表').click()
    await expect(page.getByRole('dialog', { name: '订单速览' })).toContainText('ORD-12')
    await page.keyboard.press('Escape')
    await expect(link('ORD-12')).toBeFocused()
    await expect(link('ORD-12')).toBeInViewport({ ratio: 1 })
    await expect(page).toHaveURL(/status=PAID$/)
  })

  test('面包屑返回表格时按订单识别，刷新详情后列表可重排', async ({ page }) => {
    const rows = Array.from({ length: 20 }, (_, i) => ({ ...order, orderNo: 'ORD-' + (i + 1), orderId: String(i + 1) }))
    let reverse = false
    await page.route('**/admin/orders?**', route => route.fulfill({ json: {
      items: reverse ? [...rows].reverse() : rows, nextAfter: null, hasMore: false, observedAt: order.updatedAt,
    } }))
    await page.route('**/admin/orders/ORD-3', route => route.fulfill({ json: {
      ...rows[2], observedAt: order.updatedAt, items: [], fulfillment: null,
    } }))
    await page.goto('/orders?status=PAID')
    const target = page.getByRole('link', { name: 'ORD-3', exact: true })
    await target.click()
    await expect(page.getByRole('heading', { name: 'ORD-3' })).toBeVisible()
    reverse = true
    await page.reload()
    await page.getByRole('navigation', { name: '当前位置' }).getByRole('link', { name: '订单' }).click()
    await expect(target).toBeFocused()
    await expect(target).toBeInViewport({ ratio: 1 })
    await expect(page).toHaveURL(/status=PAID$/)
    await page.screenshot({ path: test.info().outputPath('return-table.png') })
  })

  test('订单详情失败仍能返回，原记录已移出结果时不选中其他订单', async ({ page }) => {
    let removed = false
    await page.route('**/admin/orders?**', route => route.fulfill({ json: {
      items: [removed ? { ...order, orderNo: 'ORD-2', orderId: '2' } : order],
      nextAfter: null, hasMore: false, observedAt: order.updatedAt,
    } }))
    await page.route('**/admin/orders/ORD-1', route => {
      removed = true
      return route.fulfill({ status: 404, json: { code: 'NOT_FOUND', message: '订单不存在', retryable: false } })
    })
    await page.goto('/orders?status=PAID')
    await page.getByRole('link', { name: 'ORD-1' }).click()
    await expect(page.getByRole('alert')).toBeVisible()
    await page.reload()
    await expect(page.getByRole('alert')).toBeVisible()
    await page.getByRole('link', { name: '返回订单列表' }).click()
    await expect(page).toHaveURL(/status=PAID$/)
    await expect(page.getByRole('link', { name: 'ORD-2' })).toBeVisible()
    await expect(page.getByRole('region', { name: '订单列表' })).toBeFocused()
    await expect(page.getByRole('link', { name: 'ORD-2' })).not.toBeFocused()
  })

  test('逐条核对在本页翻屏，表格和放大视图保留当前记录', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 740 })
    let reads = 0
    await page.route('**/admin/orders?**', route => {
      reads++
      return route.fulfill({ json: {
        items: Array.from({ length: 20 }, (_, i) => ({ ...order, orderId: String(i + 1), orderNo: 'ORD-' + (i + 1) })),
        nextAfter: null, hasMore: false, observedAt: order.updatedAt,
      } })
    })
    await page.goto('/orders?status=PAID')
    const region = page.getByRole('region', { name: '订单列表' })
    const nav = page.getByRole('group', { name: '订单列表本页浏览' })
    const next = nav.getByRole('button', { name: '下一屏' })
    const prev = nav.getByRole('button', { name: '上一屏' })
    await page.getByRole('button', { name: '逐条核对' }).click()
    await expect(prev).toBeDisabled()
    await expect(nav).toContainText('/ 20 条')
    await next.press('Enter')
    await expect(prev).toBeEnabled()
    await expect(nav.getByRole('status')).toContainText('本页 2')
    await nav.scrollIntoViewIfNeeded()
    await page.screenshot({ path: test.info().outputPath('record-navigation.png') })
    await page.getByRole('button', { name: '表格视图' }).click()
    await expect(nav).toHaveCount(0)
    const aligned = () => region.evaluate(el => {
      const row = el.querySelector('#order-row-ORD-2')!
      return Math.abs(row.getBoundingClientRect().top - el.querySelector('thead th')!.getBoundingClientRect().bottom)
    })
    await expect.poll(aligned).toBeLessThan(2)
    await page.getByRole('button', { name: '放大表格' }).click()
    await expect.poll(aligned).toBeLessThan(2)
    await page.keyboard.press('Escape')
    await page.getByRole('button', { name: '逐条核对' }).click()
    await expect(nav.getByRole('status')).toContainText('本页 2')
    await prev.click()
    await expect(prev).toBeDisabled()
    await region.evaluate(el => { el.scrollTop = el.scrollHeight })
    await expect(next).toBeDisabled()
    await expect(nav.getByRole('status')).toContainText('20 / 20 条')
    await page.getByRole('button', { name: '放大表格' }).click()
    await expect(page.getByRole('dialog')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(nav.getByRole('status')).toContainText('19–20 / 20 条')
    expect(reads).toBe(1)
    await expect(page).toHaveURL(/status=PAID$/)
  })

  test('逐条核对保留链接、速览和视图偏好', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto('/orders?status=PAID')
    const list = page.getByRole('region', { name: '订单列表' })
    await page.getByRole('button', { name: '逐条核对' }).click()
    await expect(list.getByRole('listitem')).toContainText('1.99')
    await expect(page.getByRole('group', { name: '订单列表本页浏览' })).toHaveCount(0)
    await expect(list.getByRole('link', { name: 'ORD-1' })).toBeVisible()
    expect(await list.evaluate(el => el.scrollWidth - el.clientWidth)).toBe(0)
    await page.screenshot({ path: test.info().outputPath('mobile-record.png'), fullPage: true })
    await expect(page.getByRole('combobox', { name: '订单状态' })).toBeHidden()
    await page.getByRole('button', { name: '高级筛选' }).click()
    await expect(page.getByRole('combobox', { name: '订单状态' })).toBeVisible()
    await page.reload()
    await list.getByRole('button', { name: '速览订单 ORD-1' }).click()
    await expect(page.getByRole('dialog')).toBeVisible()
    await page.keyboard.press('Escape')
    await page.getByRole('button', { name: '表格视图' }).click()
    await expect(list.getByRole('table')).toBeVisible()
    await expect(page).toHaveURL(/status=PAID/)
  })

  test('调列后保持字段对应，速览在本页连续切换', async ({ page }) => {
    await page.route('**/admin/orders?**', route => route.fulfill({ json: {
      items: [order, { ...order, orderId: '2', orderNo: 'ORD-2', payableAmount: 6321 }],
      nextAfter: null, hasMore: false, observedAt: order.updatedAt,
    } }))
    await page.goto('/orders')
    const settings = page.getByRole('button', { name: '显示设置' })
    await settings.click()
    const move = page.getByRole('button', { name: '上移应付金额' })
    await move.press('Enter')
    await page.keyboard.press('Escape')
    await page.reload()
    const table = page.getByRole('region', { name: '订单列表' })
    await expect(table.getByRole('columnheader').nth(3)).toHaveText('应付金额')
    await expect(table.getByRole('row').nth(2).getByRole('cell').nth(3)).toHaveText('63.21')
    await settings.click()
    await page.getByRole('button', { name: '恢复列顺序' }).click()
    await page.keyboard.press('Escape')
    await expect(table.getByRole('columnheader').nth(3)).toHaveText('资金状态')
    await page.getByRole('button', { name: '速览订单 ORD-1' }).click()
    const drawer = page.getByRole('dialog')
    await expect(drawer.getByRole('button', { name: '上一笔' })).toBeDisabled()
    await drawer.getByRole('button', { name: '下一笔' }).click()
    await expect(drawer).toContainText('63.21')
    await expect(drawer.getByRole('link')).toHaveAttribute('href', '/orders/ORD-2')
    await expect(drawer.getByRole('button', { name: '下一笔' })).toBeDisabled()
    await page.screenshot({ path: test.info().outputPath('review.png') })
    await drawer.getByRole('button', { name: '上一笔' }).click()
    await expect(drawer).toContainText('ORD-1')
  })

  test('履约核对始终对应当前订单号', async ({ page }) => {
    await page.route('**/api/v1/trade/admin/orders/ORD-1', route => route.fulfill({
      json: { ...order, observedAt: order.updatedAt, items: [], fulfillment: null },
    }))
    await page.goto('/fulfillment?orderNo=ORD-1')
    await page.getByRole('button', { name: '核对订单', exact: true }).click()
    await expect(page.getByText('CNY 1.99')).toBeVisible()
    await page.getByRole('textbox', { name: '订单号' }).fill('ORD-2')
    await expect(page.getByText('CNY 1.99')).toHaveCount(0)
  })

  test('退款政策按原版本保存，冲突后重新读取再编辑', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    const writes: string[] = []
    await page.route('**/admin/refund-policy', route => {
      const req = route.request()
      if (req.method() === 'PATCH') {
        writes.push(req.headers()['if-match'])
        if (writes.length === 1) return route.fulfill({ status: 412, json: { code: 'STALE', message: '版本过期', retryable: false } })
      }
      return route.fulfill({ json: { currency: writes.length ? 'USD' : 'CNY', version: 7 + writes.length,
        autoApproveLimit: [10000, 300, 0][writes.length] } })
    })
    await page.goto('/refunds')
    await page.getByRole('button', { name: '退款政策' }).click()
    const modal = page.getByRole('dialog', { name: '退款政策' })
    const amount = modal.getByLabel('免审额度（最小单位）')
    const save = modal.getByRole('button', { name: '保存政策' })
    await expect(amount).toHaveValue('10000')
    await expect(save).toBeDisabled()
    await amount.fill('12.5')
    await expect(save).toBeDisabled()
    await expect(modal).toContainText('必须是整数')
    await amount.fill('12550')
    await expect(modal).toContainText('CNY 125.50')
    const discard = page.getByRole('dialog', { name: '放弃退款政策修改？' })
    for (let attempt = 0; attempt < 4; attempt++) {
      await page.keyboard.press('Escape')
      await expect(discard.getByRole('button', { name: '继续编辑' })).toBeFocused()
      await page.keyboard.press('Escape')
      await expect(discard).toBeHidden()
      await expect(amount).toBeFocused()
      await expect(amount).toHaveValue('12550')
    }
    await modal.screenshot({ animations: 'disabled', path: test.info().outputPath('policy-mobile.png') })
    await save.click()
    await expect(modal).toContainText('当前版本 8')
    await expect(modal).toContainText('USD 3.00')
    await expect(modal).toContainText('CNY 125.50')
    await expect(amount).toHaveValue('12550')
    await expect(save).toHaveCount(0)
    await page.setViewportSize({ width: 1440, height: 900 })
    await modal.screenshot({ animations: 'disabled', path: test.info().outputPath('policy-conflict.png') })
    await modal.getByRole('button', { name: '重新读取政策' }).click()
    await discard.getByRole('button', { name: '放弃修改' }).click()
    await expect(amount).toHaveValue('300')
    await expect(modal.getByLabel('币种')).toBeFocused()
    await amount.fill('0')
    await expect(modal).toContainText('所有退款都需审批')
    await save.click()
    await expect(modal).toContainText('政策已更新，版本 9')
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog')).toHaveCount(0)
    expect(writes).toEqual(['"7"', '"8"'])
  })

  test('退款政策超时后只允许核对，读取失败保留原输入', async ({ page }) => {
    let writes = 0
    await page.route('**/admin/refund-policy', route => {
      if (route.request().method() === 'PATCH') writes++
      if (writes) return route.fulfill({ status: 504, json: { code: 'TIMEOUT', message: '请核对', traceId: 'pending', retryable: false } })
      return route.fulfill({ json: { currency: 'CNY', autoApproveLimit: 100, version: 1 } })
    })
    await page.goto('/refunds')
    await page.getByRole('button', { name: '退款政策' }).click()
    const modal = page.getByRole('dialog', { name: '退款政策' })
    const amount = modal.getByLabel('免审额度（最小单位）')
    await amount.fill('888')
    await modal.getByRole('button', { name: '保存政策' }).click()
    await expect(modal).toContainText('提交结果待核对')
    await modal.getByRole('button', { name: '重新读取政策' }).click()
    await page.getByRole('button', { name: '放弃修改' }).click()
    await expect(modal).toContainText('上次读取版本 1')
    await expect(amount).toHaveValue('888')
    await expect(amount).not.toBeEditable()
    await expect(modal.getByRole('button', { name: '保存政策' })).toHaveCount(0)
    expect(writes).toBe(1)
  })

  test('会员冻结撤销后不残留原因，超时后不能重复提交', async ({ page }) => {
    let writes = 0
    await page.route('**/admin/members/**', route => {
      writes++
      return route.fulfill({ status: 504, json: { code: 'TIMEOUT', message: '请核对', retryable: false } })
    })
    await page.goto('/members')
    const freeze = page.getByRole('button', { name: '冻结', exact: true })
    await freeze.click()
    const modal = page.getByRole('dialog', { name: '冻结会员' })
    await modal.getByLabel('原因').fill('待核对')
    await modal.getByRole('button', { name: '取消' }).click()
    await page.getByRole('button', { name: '放弃修改' }).click()
    await freeze.click()
    await expect(modal.getByLabel('原因')).toHaveValue('')
    await modal.getByLabel('原因').fill('新原因')
    const submit = modal.getByRole('button', { name: '提交' })
    await submit.click()
    await expect(modal).toContainText('提交结果待核对')
    await expect(submit).toBeDisabled()
    expect(writes).toBe(1)
  })

  test('只查单保护未提交工单，空白和旧版本不再排队', async ({ page }) => {
    let writes = 0
    await page.route('**/admin/reconciliation-cases**', route => {
      if (route.request().method() === 'POST') {
        writes++
        return route.fulfill({ status: 412, json: { code: 'STALE', message: '版本过期', retryable: false } })
      }
      return route.fulfill({ json: [{ id: '1', caseNo: 'CASE-1', channelId: '1', statementDate: '2026-01-01',
        differenceType: 'AMOUNT', status: 'OPEN', version: 1 + writes }] })
    })
    await page.goto('/reconciliation')
    await page.getByRole('button', { name: '只查单', exact: true }).click()
    const modal = page.getByRole('dialog', { name: '原渠道只查单' })
    const submit = modal.getByRole('button', { name: '排队查单' })
    await modal.getByLabel('工单引用').fill('OPS-1')
    await modal.getByLabel('原因').fill('  ')
    await expect(submit).toBeDisabled()
    await page.keyboard.press('Escape')
    await page.getByRole('button', { name: '继续编辑' }).click()
    await expect(modal.getByLabel('工单引用')).toHaveValue('OPS-1')
    await modal.getByLabel('原因').fill('复核')
    await submit.click()
    await expect(modal).toContainText('请重新核对差异单')
    await expect(submit).toBeDisabled()
    expect(writes).toBe(1)
  })

  test('渠道草稿离开提醒隐藏凭据，登记成功清空表单', async ({ page }) => {
    let writes = 0
    await page.route('**/admin/payment-channels', route => {
      writes++
      return route.fulfill({ json: { resourceId: 'PAY-1' } })
    })
    await page.goto('/payment-channels')
    const form = page.locator('#channel-form')
    const secret = form.getByLabel('凭据引用')
    await secret.fill('private-ref')
    await page.getByRole('link', { name: '会员', exact: true }).click()
    const dialog = page.getByRole('dialog')
    await expect(dialog).toContainText('渠道登记')
    await expect(dialog).not.toContainText('private-ref')
    await expect(dialog.getByRole('button', { name: '继续编辑' })).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(dialog).toBeHidden()
    await expect(secret).toHaveValue('private-ref')
    await form.getByLabel('币种').fill('USD')
    await form.getByLabel('渠道编码').fill('TEST')
    await form.getByLabel('渠道商户号').fill('merchant')
    await form.getByLabel('回跳配置编号').fill('ret')
    await form.getByLabel('回跳 HTTPS 地址').fill('https://example.com/pay')
    await expect(form.getByLabel('渠道编码')).toHaveValue('TEST')
    await form.screenshot({ path: test.info().outputPath('channel-draft.png') })
    await form.getByRole('button', { name: '登记', exact: true }).click()
    await expect(form).toContainText('PAY-1')
    await expect(form.getByLabel('币种')).toHaveValue('CNY')
    await expect(secret).toHaveValue('')
    await expect(form.getByLabel('渠道编码')).toHaveValue('')
    await page.getByRole('link', { name: '会员', exact: true }).click()
    await expect(page).toHaveURL(/members/)
    expect(writes).toBe(1)
  })

  test('手机撤销商户创建可取消，确认后焦点回到商户号', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await page.route('**/admin/merchant', route => route.fulfill({ status: 404,
      json: { code: 'MISSING', message: '尚未创建', traceId: 'test', retryable: false } }))
    await page.goto('/merchant')
    const number = page.getByLabel('商户号')
    await number.fill('M-1')
    const reset = page.getByRole('button', { name: '撤销修改' })
    await reset.click()
    await page.getByRole('button', { name: '继续编辑' }).click()
    await expect(number).toHaveValue('M-1')
    await expect(reset).toBeFocused()
    await reset.click()
    await page.screenshot({ animations: 'disabled', path: test.info().outputPath('merchant-reset.png') })
    await page.getByRole('button', { name: '放弃修改' }).click()
    await expect(number).toHaveValue('')
    await expect(number).toBeFocused()
  })

  test('条款分区跳转保留查询，取消发布不发请求', async ({ page }) => {
    const writes: string[] = []
    page.on('request', req => { if (req.method() === 'POST') writes.push(req.url()) })
    await page.goto('/consents?size=20')
    await page.getByRole('link', { name: '发布新版本' }).click()
    await expect(page).toHaveURL(/size=20#consent-form/)
    for (const [name, value] of [['用途', '注册'], ['版本', 'v1'], ['标题', '注册须知'],
      ['正文 HTTPS 地址', 'https://example.com/doc'], ['正文 SHA-256 摘要', 'a'.repeat(64)]]) {
      await page.getByRole('textbox', { name }).fill(value)
    }
    await page.getByRole('button', { name: '发布', exact: true }).click()
    await expect(page.getByRole('dialog')).toContainText('注册须知')
    await page.keyboard.press('Escape')
    await expect(page.getByRole('textbox', { name: '标题' })).toHaveValue('注册须知')
    expect(writes).toEqual([])
    await page.route('**/admin/consent-documents', route => route.fulfill({ json: { resourceId: 'DOC-1' } }))
    await page.getByRole('button', { name: '发布', exact: true }).click()
    await page.getByRole('button', { name: '确认发布' }).click()
    await expect(page.getByRole('textbox', { name: '标题' })).toHaveValue('')
    await expect(page.getByText('未保存', { exact: true })).toHaveCount(0)
    expect(writes).toHaveLength(1)
  })

  test('shows the admin shell and members from the API', async ({ page }) => {
    await page.goto('/')
    await expect(page.getByRole('heading', { name: '交易运营工作台' })).toBeVisible()
    await expect(page.getByRole('heading', { name: '当前待处理', exact: true })).toBeVisible()
    await expect(page.getByRole('heading', { name: '今日经营', exact: true })).toBeVisible()
    await expect(page.getByRole('heading', { name: '期间经营汇总' })).toHaveCount(0)
    await page.getByRole('link', { name: '会员' }).click()
    await expect(page.getByRole('heading', { name: '会员', level: 1 })).toBeVisible()
    await expect(page.getByText('林若')).toBeVisible()
  })

  test('工作台金额按元显示，点击指标沿用北京时间和币种', async ({ page }, info) => {
    let period: URLSearchParams
    await page.route('**/admin/operations/summary?**', route => {
      period = new URL(route.request().url()).searchParams
      return route.fulfill({ json: {
        from: period.get('createdFrom'), to: period.get('createdTo'), currency: 'CNY',
        observedAt: order.updatedAt, orderCount: 8, orderPayable: '24000', paidOrderCount: 6,
        normalReceipt: '20800', abnormalReceipt: '620', normalRefund: '1800', abnormalRefund: '55', netReceipt: '19000',
      } })
    })
    await page.route('**/admin/admission-policy', route => route.fulfill({ json: { orderEnabled: true, paymentEnabled: false, version: 1 } }))
    await page.goto('/')
    const net = page.getByRole('link', { name: /净收款/ })
    await expect(net).toContainText('190.00 元')
    await expect(net).toHaveAttribute('href', /view=explore/)
    await page.screenshot({ path: info.outputPath('today.png') })
    await page.getByRole('link', { name: /创建应付额/ }).click()
    await expect(page).toHaveURL(/orders\?/)
    const applied = new URL(page.url()).searchParams
    for (const key of ['createdFrom', 'createdTo', 'currency']) {
      expect(applied.get(key)).toBeTruthy()
      expect(applied.get(key)).toBe(period!.get(key))
    }
  })

  test('工作台快速查单保留编号，桌面侧栏偏好不影响手机菜单', async ({ page }) => {
    await page.goto('/')
    await page.getByRole('button', { name: '收起侧栏' }).click()
    await page.reload()
    await expect(page.getByRole('button', { name: '展开侧栏' })).toBeVisible()
    await expect(page.getByRole('navigation', { name: '主导航' })).toBeHidden()
    const input = page.getByRole('search', { name: '快速查单' }).getByLabel('订单号')
    await input.fill(' ORD-1 ')
    await input.press('Enter')
    await expect(page).toHaveURL(/orders\?orderNo=ORD-1$/)
    await expect(page.getByLabel('订单号', { exact: true })).toHaveValue('ORD-1')
    await expect(page.getByRole('link', { name: 'ORD-1' })).toBeVisible()
    await page.setViewportSize({ width: 390, height: 760 })
    const columns = page.getByRole('group', { name: '订单列表横向浏览' })
    await columns.getByRole('button', { name: /右侧列/ }).click()
    await expect(columns.getByRole('button', { name: /左侧列/ })).toBeEnabled()
    await columns.getByRole('button', { name: /左侧列/ }).click()
    await expect(columns.getByRole('button', { name: /左侧列/ })).toBeDisabled()
    await page.getByRole('button', { name: '打开菜单' }).click()
    await page.getByRole('link', { name: '会员', exact: true }).click()
    await expect(page.getByText('林若')).toBeVisible()
    await expect(page.getByRole('button', { name: '打开菜单' })).toBeFocused()
  })

  test('模块搜索支持方向键选择同组结果和返回输入框', async ({ page }) => {
    await page.goto('/')
    await page.getByRole('button', { name: '资金导航分组' }).click()
    await expect(page.getByRole('link', { name: '支付渠道' })).toBeHidden()
    await page.getByRole('button', { name: '搜索模块' }).click()
    const dialog = page.getByRole('dialog', { name: '搜索模块' })
    const input = dialog.getByRole('textbox')
    await input.fill('交易运营')
    await input.press('ArrowUp')
    await expect(dialog.getByRole('button', { name: /经营分析/ })).toBeFocused()
    await page.keyboard.press('ArrowDown')
    await expect(input).toBeFocused()
    await input.press('ArrowDown')
    await page.keyboard.press('ArrowDown')
    await expect(dialog.getByRole('button', { name: /订单/ })).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(page).toHaveTitle('订单 · 交易中枢')
    await expect(dialog).toBeHidden()
  })

  test('payment presets preserve applied identifiers and clear pagination', async ({ page }) => {
    await page.goto('/payments?orderNo=ORD-1&after=PAY-10&size=10')
    const queue = page.getByRole('group', { name: '支付队列' })
    const request = page.waitForRequest((entry) => {
      const url = new URL(entry.url())
      return url.pathname.endsWith('/admin/payments') && url.searchParams.get('status') === 'REVIEW'
    })
    await queue.getByRole('button', { name: '待复核' }).click()
    const url = new URL((await request).url())
    expect(url.searchParams.get('orderNo')).toBe('ORD-1')
    expect(url.searchParams.get('limit')).toBe('10')
    expect(url.searchParams.get('after')).toBe('0')
    await expect(page).not.toHaveURL(/after=/)
    await expect(queue.getByRole('button', { name: '待复核' })).toHaveAttribute('aria-pressed', 'true')
  })

  test('refund queue has no approve button', async ({ page }) => {
    await page.goto('/refunds')
    await expect(page.getByText('不能在此批准退款')).toBeVisible()
    await expect(page.getByRole('button', { name: '批准' })).toHaveCount(0)
  })

  test('order list is reachable from the shell', async ({ page }) => {
    await page.goto('/')
    await page.getByRole('link', { name: '订单', exact: true }).click()
    await expect(page.getByRole('heading', { name: '订单', level: 1 })).toBeVisible()
    const orderLink = page.getByRole('link', { name: 'ORD-1', exact: true })
    await expect(orderLink).toBeVisible()
    const openPreview = page.getByRole('button', { name: '速览订单 ORD-1' })
    await openPreview.click()
    const preview = page.getByRole('dialog', { name: '订单速览' })
    await expect(preview.getByText('ORD-1', { exact: true })).toBeVisible()
    await expect(preview.getByRole('link', { name: '打开完整详情' })).toHaveAttribute('href', '/orders/ORD-1')
    await preview.getByRole('button', { name: '关闭订单速览' }).click()
    await expect(openPreview).toBeFocused()
    await openPreview.click()
    await page.keyboard.press('Escape')
    await expect(preview).toHaveCount(0)
    await expect(openPreview).toBeFocused()
  })

  test('同一订单有多条日志时返回原日志入口', async ({ page }) => {
    const items = ['E12', 'E11'].map(id => ({
      id, occurredAt: '2026-09-08T00:00:00Z', resourceType: 'ORDER', resourceId: 'ORD-1',
      action: 'order.create', actorId: 'a'.repeat(64), result: 'RECORDED', traceId: 'b'.repeat(32), errorCode: null,
    }))
    await page.route('**/admin/operation-audits**', route => route.fulfill({ json: { items, nextCursor: null } }))
    await page.route('**/admin/orders/ORD-1', route => route.fulfill({ json: {
      ...order, observedAt: order.updatedAt, items: [], fulfillment: null,
    } }))
    await page.goto('/operation-logs')
    const links = page.getByRole('link', { name: 'ORD-1' })
    await links.nth(1).click()
    await page.getByRole('link', { name: '返回操作日志' }).click()
    await expect(links.nth(1)).toBeFocused()
  })

  for (const width of [1440, 390]) {
    test(`opens and filters the operation log at ${width}px`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 900 })
      const cursor = '2026-09-08T00:00:00Z,E12'
      const orderLog = {
        id: 'E12', occurredAt: '2026-09-08T00:00:00Z', resourceType: 'ORDER',
        resourceId: 'ORD-AUDIT', action: 'order.create', actorId: 'a'.repeat(64),
        result: 'RECORDED', traceId: 'b'.repeat(32), errorCode: null,
      }
      const refundLog = {
        ...orderLog, id: 'R11', resourceType: 'REFUND', resourceId: null,
        action: 'refund.request', result: 'REJECTED', errorCode: 'REFUND_INVALID',
      }
      await page.route('**/admin/operation-audits**', async (route) => {
        const params = new URL(route.request().url()).searchParams
        const second = params.get('cursor') === cursor
        const filtered = params.get('resourceType') === 'ORDER' && params.get('resourceRef') === 'ORD-AUDIT'
        await route.fulfill({ json: {
          items: second ? [refundLog] : [orderLog],
          nextCursor: second || filtered ? null : cursor,
        } })
      })
      await page.goto('/orders')
      if (width === 390) await page.getByRole('button', { name: '打开菜单' }).click()
      await page.getByRole('navigation', { name: '主导航' }).getByRole('link', { name: '操作日志' }).click()
      await expect(page.getByRole('link', { name: /^返回/ })).toHaveCount(0)
      await expect(page.getByRole('heading', { name: '操作日志', level: 1 })).toBeVisible()
      await expect(page.getByText('2026/09/08 08:00:00')).toBeVisible()
      await expect(page.getByRole('link', { name: 'ORD-AUDIT' })).toHaveAttribute('href', '/orders/ORD-AUDIT')

      const list = page.getByRole('region', { name: '操作日志列表' })
      const pageFits = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)
      expect(pageFits).toBe(true)
      if (width === 390) expect(await list.evaluate((element) => element.scrollWidth > element.clientWidth)).toBe(true)
      await testInfo.attach('operation-logs', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })

      await page.getByRole('button', { name: '下一页' }).click()
      await expect(page.getByText('REFUND_INVALID')).toBeVisible()
      await page.getByRole('button', { name: '上一页' }).click()
      await expect(page.getByRole('link', { name: 'ORD-AUDIT' })).toBeVisible()
      await choose(page.getByRole('combobox', { name: '跳转页码' }), '第 2 页')
      await expect(page.getByText('REFUND_INVALID')).toBeVisible()
      await choose(page.getByRole('combobox', { name: '对象类型' }), '订单')
      await page.getByLabel('对象编号', { exact: true }).fill('ORD-AUDIT')
      const request = page.waitForRequest((pending) => pending.url().includes('/admin/operation-audits?resourceType=ORDER&resourceRef=ORD-AUDIT'))
      await page.getByRole('button', { name: '查询' }).click()
      expect(new URL((await request).url()).searchParams.has('cursor')).toBe(false)
      await expect(page.getByRole('link', { name: 'ORD-AUDIT' })).toBeVisible()
      await expect(page.getByRole('button', { name: '下一页' })).toBeDisabled()
      const filteredUrl = page.url()
      await page.route('**/admin/orders/ORD-AUDIT', route => route.fulfill({
        json: { ...order, orderNo: 'ORD-AUDIT', observedAt: order.updatedAt, items: [], fulfillment: null },
      }))
      await page.getByRole('button', { name: '日志速览' }).click()
      const logDialog = page.getByRole('dialog')
      await expect(logDialog.getByRole('button', { name: '复制追踪编号' })).toBeVisible()
      await logDialog.screenshot({ path: test.info().outputPath('audit-' + width + '.png') })
      await logDialog.getByRole('link', { name: '查看对象详情' }).click()
      await page.getByRole('link', { name: '返回操作日志' }).click()
      await expect(logDialog).toContainText('ORD-AUDIT')
      await logDialog.getByRole('button', { name: '关闭速览' }).click()
      await page.getByRole('link', { name: 'ORD-AUDIT' }).click()
      await page.getByRole('link', { name: '返回操作日志' }).click()
      await expect(page).toHaveURL(filteredUrl)
      await expect(page.getByLabel('对象编号', { exact: true })).toHaveValue('ORD-AUDIT')
      await page.getByRole('button', { name: '清空筛选' }).click()
      await expect(page).toHaveURL(/\/operation-logs$/)
      await expect(page.getByLabel('对象编号', { exact: true })).toHaveValue('')
    })
  }

  test('loads only the active order section and keeps the list query after a retry', async ({ page }, testInfo) => {
    const requests: string[] = []
    page.on('request', (request) => {
      const url = new URL(request.url())
      if (url.pathname.includes('/admin/')) requests.push(url.pathname.split('/admin/')[1])
    })
    await page.route('**/api/v1/trade/admin/orders/ORD-1', (route) => route.fulfill({
      json: { ...order, observedAt: order.updatedAt, items: [], fulfillment: null },
    }))
    let refuseRefundRead = true
    await page.route('**/api/v1/trade/admin/refunds?*', async (route) => {
      await route.fulfill(refuseRefundRead ? {
        status: 429,
        headers: { 'Retry-After': '3' },
        json: { code: 'ADMIN_QUERY_BUSY', message: '管理查询繁忙', traceId: 't', retryable: true },
      } : { json: [] })
    })
    await page.goto('/orders?status=PAID&after=10')
    await page.getByRole('link', { name: 'ORD-1', exact: true }).click()
    await expect(page.getByRole('heading', { name: '冻结商品' })).toBeVisible()
    const timeline = page.getByRole('region', { name: '订单进程' })
    await expect(timeline).toContainText('确认支付')
    await expect(timeline).not.toContainText('交付商品')
    expect(requests).toEqual(['orders', 'orders/ORD-1'])
    await page.screenshot({ path: testInfo.outputPath('order-detail.png') })
    await page.getByRole('button', { name: '履约与售后', exact: true }).click()
    await page.getByRole('button', { name: '退款', exact: true }).click()
    await expect(page.getByText(/3 秒后重试/)).toBeVisible()
    await expect(page.getByRole('heading', { name: 'ORD-1', exact: true })).toBeVisible()
    refuseRefundRead = false
    await page.getByRole('button', { name: '重试', exact: true }).click()
    await expect(page.getByRole('heading', { name: '本单无退款' })).toBeVisible()
    expect([...new Set(requests)]).toEqual(['orders', 'orders/ORD-1', 'numbered-pages/refunds', 'refunds'])
    await page.getByRole('link', { name: '返回订单列表' }).click()
    await expect(page).toHaveURL(/\/orders\?status=PAID&after=10$/)
    await expect(page.getByRole('dialog', { name: '订单速览' })).toHaveCount(0)
  })

})

test('创建商品关闭前可继续编辑，明确放弃后不带入下一份草稿', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 670 })
  const writes: string[] = []
  await page.route('**/admin/products**', route => {
    if (route.request().method() !== 'GET') writes.push(route.request().method())
    return route.fulfill({ json: [] })
  })
  await page.goto('/products')
  const open = page.getByRole('button', { name: '创建草稿' })
  await open.click()
  const name = page.getByLabel('商品名称', { exact: true })
  await name.fill('测试草稿')
  await page.keyboard.press('Escape')
  const confirm = page.getByRole('dialog', { name: '放弃商品草稿？' })
  await expect(confirm.getByRole('button', { name: '继续编辑' })).toBeFocused()
  await page.screenshot({ path: test.info().outputPath('draft-cancel.png') })
  await page.keyboard.press('Escape')
  await expect(name).toBeFocused()
  await expect(name).toHaveValue('测试草稿')
  await page.getByRole('dialog').getByLabel('币种').fill('USD')
  await page.getByRole('dialog').getByRole('button', { name: '取消' }).click()
  await confirm.getByRole('button', { name: '放弃修改' }).click()
  await expect(open).toBeFocused()
  await open.click()
  await expect(name).toHaveValue('')
  await expect(page.getByRole('dialog').getByLabel('币种')).toHaveValue('CNY')
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  expect(writes).toEqual([])
})

test('浏览器后退可以取消，刷新提示只在表单有修改时生效', async ({ page }) => {
  await page.route('**/admin/products**', route => route.fulfill({ json: [] }))
  await page.goto('/products')
  await page.getByRole('navigation', { name: '主导航' }).getByRole('link', { name: '履约', exact: true }).click()
  const proof = page.getByLabel('交付凭证引用')
  await proof.fill('proof-back')
  await page.goBack()
  const dialog = page.getByRole('dialog', { name: '放弃修改并离开？' })
  await expect(dialog).toBeVisible()
  await dialog.screenshot({ path: test.info().outputPath('draft-leave.png') })
  await dialog.getByRole('button', { name: '继续编辑' }).click()
  await expect(dialog).toBeHidden()
  await expect(page).toHaveURL(/fulfillment$/)
  await expect(proof).toHaveValue('proof-back')
  const prevented = () => page.evaluate(() => !window.dispatchEvent(new Event('beforeunload', { cancelable: true })))
  expect(await prevented()).toBe(true)
  await proof.fill('')
  expect(await prevented()).toBe(false)
  await proof.fill('proof-back')
  await page.goBack()
  await dialog.getByRole('button', { name: '放弃并离开' }).click()
  await expect(page).toHaveURL(/products$/)
  await expect(page.getByRole('heading', { level: 1, name: '商品' })).toBeVisible()
})

test('履约换单与站内离开分别确认，凭证不会被提交或持久化', async ({ page }) => {
  const writes: string[] = []
  await page.route('**/api/v1/trade/admin/**', route => {
    if (route.request().method() !== 'GET') writes.push(route.request().method())
    return route.fulfill({ status: 404 })
  })
  await page.goto('/fulfillment?orderNo=ORD-A')
  const proof = page.getByLabel('交付凭证引用')
  await proof.fill('proof-private-10')
  const number = page.getByLabel('订单号', { exact: true })
  await number.fill('ORD-B')
  await page.getByRole('button', { name: '继续编辑' }).click()
  await expect(number).toHaveValue('ORD-A')
  await expect(proof).toHaveValue('proof-private-10')
  await number.fill('ORD-B')
  await page.getByRole('button', { name: '放弃修改' }).click()
  await expect(number).toHaveValue('ORD-B')
  await expect(proof).toHaveValue('')
  await proof.fill('proof-private-10')
  const orders = page.getByRole('navigation', { name: '主导航' }).getByRole('link', { name: '订单', exact: true })
  await orders.click()
  await page.getByRole('button', { name: '继续编辑' }).click()
  await expect(proof).toHaveValue('proof-private-10')
  expect(await page.evaluate(() => JSON.stringify([localStorage, sessionStorage]))).not.toContain('proof-private-10')
  await orders.click()
  await page.getByRole('button', { name: '放弃并离开' }).click()
  await expect(page).toHaveURL(/orders$/)
  expect(writes).toEqual([])
})

test('product dialogs keep draft input on failure and return to the original list', async ({ page }, testInfo) => {
  const draft = {
    productId: '9', productNo: 'P-1', name: '企业采购测试商品', skuId: '1',
    unitPrice: 199, currency: 'CNY', status: 'DRAFT', version: 1, publishedRevision: null,
  }
  let createAttempts = 0
  let draftIdempotencyKey: string | undefined
  let created = false
  await page.route('**/api/v1/trade/admin/products**', async (route) => {
    const request = route.request()
    const path = new URL(request.url()).pathname
    if (request.method() === 'POST') {
      expect(request.postDataJSON()).toMatchObject({ productNo: 'P-1', skuNo: 'SKU-1', unitPrice: 199, currency: 'CNY' })
      createAttempts += 1
      if (createAttempts === 1) {
        draftIdempotencyKey = request.headers()['idempotency-key']
        expect(draftIdempotencyKey).toBeTruthy()
        await route.fulfill({ status: 503, json: { code: 'TEST_TEMPORARY', message: '暂时无法创建商品', retryable: true } })
        return
      }
      expect(request.headers()['idempotency-key']).toBe(draftIdempotencyKey)
      created = true
      await route.fulfill({ json: { resourceId: '9' } })
      return
    }
    if (path.endsWith('/search')) {
      await route.fulfill({ json: created ? [draft] : [] })
    } else if (path.endsWith('/skus')) {
      await route.fulfill({ json: [{
        skuId: '1', skuNo: 'SKU-1', productId: '9', title: draft.name, unitPrice: 199,
        currency: 'CNY', stockType: 'PHYSICAL', specification: { color: '蓝' }, revision: 1,
      }] })
    } else {
      const detail = { ...draft, productNo: undefined }
      await route.fulfill({ json: detail })
    }
  })
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/products?status=DRAFT')
  const open = page.getByRole('button', { name: '创建草稿' })
  await open.click()
  const create = page.getByRole('dialog', { name: '创建商品草稿' })
  await expect(create.getByLabel('商品编号')).toBeFocused()
  await create.getByLabel('商品编号').fill('P-1')
  await create.getByLabel('商品名称').fill(draft.name)
  await create.getByLabel('主 SKU 编码').fill('SKU-1')
  await create.getByLabel('单价（最小单位整数）').fill('199')
  await page.screenshot({ path: testInfo.outputPath('product-create-mobile.png') })
  await create.getByRole('button', { name: '创建', exact: true }).click()
  await expect(create.getByRole('alert')).toHaveText(/入口暂不可用/)
  await expect(create.getByLabel('商品名称')).toHaveValue(draft.name)
  await create.getByRole('button', { name: '创建', exact: true }).click()
  await expect(create).toBeHidden()
  await expect(open).toBeFocused()
  const product = page.getByRole('link', { name: draft.name })
  await expect(product).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
  const select = page.getByRole('checkbox', { name: '选择 ' + draft.name })
  await select.check()
  await page.getByRole('button', { name: '查看已选' }).click()
  await page.getByRole('button', { name: '移除 P-1' }).click()
  await expect(select).not.toBeChecked()
  await expect(page.getByRole('group', { name: '批量商品操作' })).toHaveCount(0)
  await page.getByRole('button', { name: '编辑展示图' }).click()
  const imageEditor = page.getByRole('dialog', { name: '编辑商品展示图' })
  await imageEditor.getByLabel('HTTPS 图片地址').fill('https://example.com/cover.png')
  await imageEditor.getByRole('button', { name: '关闭' }).click()
  await page.getByRole('button', { name: '继续编辑' }).click()
  await expect(imageEditor.getByLabel('HTTPS 图片地址')).toHaveValue('https://example.com/cover.png')
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: '放弃修改' }).click()
  await product.click()
  await page.getByRole('button', { name: '编辑', exact: true }).click()
  const edit = page.getByRole('dialog', { name: '编辑 SKU SKU-1' })
  await expect(edit.getByLabel('单价')).toHaveValue('199')
  await expect(edit.getByLabel('单价')).toBeFocused()
  await edit.getByLabel('单价').fill('222')
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: '继续编辑' }).click()
  await expect(edit.getByLabel('单价')).toHaveValue('222')
  await edit.getByLabel('单价').fill('199')
  await page.keyboard.press('Escape')
  await expect(edit).toBeHidden()
  await expect(page.getByRole('button', { name: '编辑', exact: true })).toBeFocused()
  const draftName = page.locator('#product-edit').getByLabel('名称')
  await draftName.fill('改名中')
  await expect(page.getByRole('button', { name: '发布', exact: true })).toBeDisabled()
  await page.getByRole('link', { name: '追加 SKU' }).click()
  await page.locator('#product-add').getByLabel('SKU 编码').fill('SKU-2')
  await page.getByRole('link', { name: '返回列表' }).click()
  await expect(page.getByRole('dialog')).toContainText('商品资料、新增 SKU')
  await page.getByRole('button', { name: '继续编辑' }).click()
  await expect(draftName).toHaveValue('改名中')
  await page.getByRole('button', { name: '撤销商品修改' }).click()
  await page.getByRole('button', { name: '放弃修改' }).click()
  await expect(page.locator('#product-add').getByLabel('SKU 编码')).toHaveValue('SKU-2')
  await page.getByRole('link', { name: '返回列表' }).click()
  await page.getByRole('button', { name: '放弃并离开' }).click()
  await expect(page).toHaveURL(/\/products\?status=DRAFT$/)
  await expect(product).toBeFocused()
})

test('keeps advanced order filters visible in the applied count and clears the cursor', async ({ page }, testInfo) => {
  await page.route('**/api/v1/trade/admin/orders?**', (route) => route.fulfill({
    json: { items: [order], nextAfter: null, hasMore: false, observedAt: order.updatedAt },
  }))
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/orders?currency=CNY&after=10')
  const expand = page.getByRole('button', { name: /高级筛选/ })
  await expect(expand).toHaveAttribute('aria-expanded', 'false')
  await expect(expand.getByLabel('已应用 1 项高级条件')).toBeVisible()
  await expand.click()
  await expect(page.getByLabel('币种', { exact: true })).toHaveValue('CNY')
  await page.screenshot({ path: testInfo.outputPath('order-filters-desktop.png') })
  await page.getByRole('button', { name: '清空筛选' }).click()
  await expect(page).toHaveURL(/\/orders$/)
  await expect(page.getByLabel('币种', { exact: true })).toHaveValue('')
  await expect(page.getByText('本页 1 条')).toBeVisible()

  await page.keyboard.press('Control+k')
  const search = page.getByRole('dialog', { name: '搜索模块' })
  await expect(search.getByRole('textbox')).toBeFocused()
  await search.getByRole('textbox').fill('日志')
  await expect(search.getByRole('button', { name: /操作日志/ })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(search).toBeHidden()
})

const moduleRoutes = [
  ['/', '交易运营工作台'], ['/analytics', '经营分析'], ['/members', '会员'], ['/consents', '条款文档'], ['/merchant', '逻辑商户'],
  ['/products', '商品'], ['/inventory', '仓库与库存'], ['/orders', '订单'], ['/payments', '支付'],
  ['/receipts', '实收'], ['/quotes', '报价'], ['/refunds', '退款'], ['/payment-channels', '支付渠道'],
  ['/returns', '退货'], ['/fulfillment', '履约'], ['/outbox', '发布隔离'],
  ['/reconciliation', '对账差异'], ['/admission', '准入策略'], ['/operation-logs', '操作日志'],
] as const

for (const width of [2560, 1920, 1440, 1024, 390]) {
  test(`all accessible modules fit a ${width}px viewport`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 900 })
    const errors: string[] = []
    page.on('pageerror', (error) => errors.push(error.message))
    await page.route('**/api/v1/trade/**', (route) => route.fulfill({
      status: 404, json: { code: 'NOT_FOUND', message: '无测试记录', retryable: false },
    }))
    for (const [path, title] of moduleRoutes) {
      await page.goto(path)
      await expect(page.getByRole('heading', { level: 1, name: title, exact: true })).toBeVisible()
      expect(await page.evaluate(() => document.documentElement.scrollWidth), path).toBeLessThanOrEqual(width)
      if (path === '/') {
        await expect(page.getByRole('button', { name: '打开菜单' })).toBeVisible({ visible: width <= 800 })
        if (width === 390) {
          const action = page.getByRole('link', { name: '查看队列 · 待审批退款' })
          await expect(action).toBeInViewport({ ratio: 1 })
          const queue = page.getByRole('region', { name: '当前待处理事项' })
          expect(await queue.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true)
        }
        await page.screenshot({ path: testInfo.outputPath(`workbench-${width}.png`) })
      }
    }
    await page.goto('/jobs')
    await expect(page.getByRole('heading', { name: '没有访问该模块的权限' })).toBeVisible()
    await page.goto('/unknown-module')
    await expect(page.getByRole('heading', { name: '页面没有找到' })).toBeVisible()
    expect(errors).toEqual([])
  })
}

test('uses known cursors for previous page and jumps, restores them after refresh and detail navigation', async ({ page }, testInfo) => {
  const requested: string[] = []
  await page.route('**/api/v1/trade/admin/orders?**', async (route) => {
    const params = new URL(route.request().url()).searchParams
    const cursor = params.get('after') || '0'
    requested.push(cursor)
    const filtered = params.has('orderNo')
    const next = filtered ? null : { '0': '10', '10': '20', '20': '30' }[cursor] ?? null
    await route.fulfill({
      json: {
        items: cursor === '30' ? [] : [{ ...order, orderNo: 'ORD-' + cursor }],
        nextAfter: next,
        hasMore: next !== null,
        observedAt: order.updatedAt,
      },
    })
  })
  await page.route('**/api/v1/trade/admin/orders/ORD-20', (route) => route.fulfill({
    json: { ...order, orderNo: 'ORD-20', observedAt: order.updatedAt, items: [], fulfillment: null },
  }))

  await page.setViewportSize({ width: 390, height: 900 })
  await page.goto('/orders')
  const pager = page.getByRole('navigation', { name: '结果分页' })
  const jump = pager.getByRole('combobox', { name: '跳转页码' })
  const previous = pager.getByRole('button', { name: '上一页' })
  const next = pager.getByRole('button', { name: '下一页' })
  await expect(previous).toBeDisabled()
  await next.click()
  await expect(page.getByRole('link', { name: 'ORD-10', exact: true })).toBeVisible()
  await next.click()
  await expect(page.getByRole('link', { name: 'ORD-20', exact: true })).toBeVisible()
  await expect(jump).toHaveText('第 3 页')

  await next.click()
  await expect(page.getByRole('heading', { name: '当前筛选无订单' })).toBeVisible()
  await expect(next).toBeDisabled()
  await previous.click()
  await expect(page.getByRole('link', { name: 'ORD-20', exact: true })).toBeVisible()
  await choose(jump, '第 1 页')
  await expect(page.getByRole('link', { name: 'ORD-0', exact: true })).toBeVisible()
  const requestsBeforeJump = requested.length
  await choose(jump, '第 3 页')
  await expect(page.getByRole('link', { name: 'ORD-20', exact: true })).toBeVisible()
  expect(requested.slice(requestsBeforeJump).every((cursor) => cursor === '20')).toBe(true)
  await expect(page).toHaveURL(/after=20/)

  await page.reload()
  await expect(jump).toHaveText('第 3 页')
  await expect(previous).toBeEnabled()
  await page.getByRole('link', { name: 'ORD-20', exact: true }).click()
  await expect(page.getByRole('heading', { name: '订单摘要' })).toBeVisible()
  await page.getByRole('link', { name: '返回订单列表' }).click()
  await expect(jump).toHaveText('第 3 页')
  await expect(previous).toBeEnabled()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
  await pager.screenshot({ path: testInfo.outputPath('cursor-pager-mobile.png') })

  await page.getByLabel('订单号', { exact: true }).fill('ORD-0')
  await page.getByRole('button', { name: '查询' }).click()
  await expect(page).toHaveURL(/orderNo=ORD-0$/)
  await expect(previous).toBeDisabled()
  await expect(jump).toHaveCount(0)
})

test('shows the true order total and jumps to a page that has never been visited', async ({ page }) => {
  const requests: URLSearchParams[] = []
  await page.setViewportSize({ width: 390, height: 844 })
  await page.route('**/api/v1/trade/admin/order-pages?**', (route) => {
    const params = new URL(route.request().url()).searchParams
    requests.push(params)
    const pageNumber = Number(params.get('page'))
    const pageSize = Number(params.get('limit'))
    return route.fulfill({ json: {
      items: [{ ...order, orderId: String(pageNumber), orderNo: `ORD-PAGE-${pageNumber}` }],
      page: pageNumber, pageSize, totalCount: 500, totalPages: 500 / pageSize,
      observedAt: '2026-09-08T12:00:00Z',
    } })
  })

  await page.goto('/orders?status=PAID&size=10&page=9')
  const pager = page.getByRole('navigation', { name: '结果分页' })
  await expect(pager.getByText('共 500 条')).toBeVisible()
  await expect(pager.getByText('第 9 / 50 页')).toBeVisible()
  await pager.getByLabel('指定页码').fill('51')
  await pager.getByRole('button', { name: '跳转', exact: true }).click()
  await expect(pager.getByRole('alert')).toHaveText('请输入 1 至 50 的页码')
  await pager.getByLabel('指定页码').fill('42')
  await pager.getByLabel('指定页码').press('Enter')
  await expect(pager.getByText('第 42 / 50 页')).toBeVisible()
  await expect(page.getByRole('link', { name: 'ORD-PAGE-42' })).toBeVisible()
  await expect(page).toHaveURL(/page=42/)
  expect([...new Set(requests.map((request) => request.get('page')))]).toEqual(['9', '42'])
  const jumpRequest = requests.find((request) => request.get('page') === '42')
  expect(jumpRequest?.get('status')).toBe('PAID')
  expect(jumpRequest?.has('after')).toBe(false)
  await pager.getByRole('button', { name: '上一页' }).click()
  await expect(pager.getByText('第 41 / 50 页')).toBeVisible()
  await pager.getByRole('button', { name: '下一页' }).click()
  await expect(pager.getByText('第 42 / 50 页')).toBeVisible()
  await choose(pager.getByRole('combobox', { name: '选择页码' }), '第 1 页')
  await expect(pager.getByText('第 1 / 50 页')).toBeVisible()
  await choose(pager.getByRole('combobox', { name: '每页条数' }), '20 条 / 页')
  await expect(pager.getByText('第 1 / 25 页')).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
})

test('analytics compares equal periods and opens funding facts from the actual summary', async ({ page }, testInfo) => {
  await page.route('**/api/v1/trade/admin/operations/analysis?**', (route) => route.fulfill({ status: 404 }))
  const windows: Array<{ from: string; to: string }> = []
  await page.route('**/api/v1/trade/admin/operations/summary?**', async (route) => {
    const params = new URL(route.request().url()).searchParams
    const from = params.get('createdFrom')!
    const to = params.get('createdTo')!
    if (!windows.some((window) => window.from === from && window.to === to)) windows.push({ from, to })
    const previous = from !== windows[0].from
    await route.fulfill({ json: {
      from, to, currency: 'CNY', observedAt: order.updatedAt, orderCount: previous ? 4 : 8,
      orderPayable: previous ? '12000' : '24000', paidOrderCount: previous ? 3 : 6,
      normalReceipt: '20800', abnormalReceipt: '620', normalRefund: '1800', abnormalRefund: '55', netReceipt: '19000',
    } })
  })
  await page.route('**/admin/operations/financial-facts?**', async (route) => {
    const params = new URL(route.request().url()).searchParams
    expect(params.get('scope')).toBe('NET')
    expect(params.get('currency')).toBe('CNY')
    expect(params.get('createdFrom')).toBe(windows[0].from)
    await route.fulfill({ json: { items: [], nextAfter: null, hasMore: false, observedAt: order.updatedAt } })
  })
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/analytics')
  const summary = page.getByRole('button', { name: '查看期间净收款明细' })
  await expect(summary).toContainText('190.00 元')
  await page.getByText('查看确认收付款项（CNY）', { exact: true }).click()
  await expect(page.getByRole('button', { name: '查看正常确认收款明细' })).toContainText('20,800')
  await page.getByRole('button', { name: '对比上一期' }).click()
  await expect(page.getByRole('link', { name: '查看创建订单' })).toContainText('较上期 +100.0%')
  expect(windows[1].to).toBe(windows[0].from)
  expect(Date.parse(windows[1].to) - Date.parse(windows[1].from))
    .toBe(Date.parse(windows[0].to) - Date.parse(windows[0].from))
  await page.screenshot({ path: testInfo.outputPath('analytics-financial-summary.png') })
  await summary.click()
  await expect(page.getByRole('heading', { name: '期间净收款明细' })).toBeVisible()
  await expect(page.getByRole('heading', { name: '期间无资金记录' })).toBeVisible()
})

test('analytics switches from the chart to its data table without horizontal page overflow at 390px', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.route('**/api/v1/trade/**', (route) => route.fulfill({
    status: 404, json: { code: 'NOT_FOUND', message: '无测试记录', retryable: false },
  }))
  await page.route('**/api/v1/trade/admin/operations/analysis?**', (route) => route.fulfill({ json: {
    from: '2026-09-08T00:00:00Z', to: '2026-09-09T00:00:00Z',
    observedAt: '2026-09-08T12:00:00Z', currency: 'CNY', payableCount: 4, convertedCount: 1,
    orderStates: [{ status: 'PAID', count: 1, payableCount: 1, convertedCount: 1 }],
    daily: [{ day: '2026-09-08', orderCount: 4, paidOrderCount: 1, normalReceipt: '20000', normalRefund: '1000', netReceipt: '19000' }],
  } }))
  await page.goto('/analytics')
  const chart = page.getByRole('group', { name: '每日订单趋势（北京时间）' })
  await expect(chart.getByRole('button', { name: /2026-09-08/ })).toBeVisible()
  await page.getByRole('button', { name: '查看数据表' }).click()
  const table = page.getByRole('region', { name: '每日订单与资金' })
  await expect(table.getByText('19,000')).toBeVisible()
  await expect(page.getByText('25%')).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
  expect(await table.evaluate((element) => element.scrollWidth)).toBeGreaterThan(await table.evaluate((element) => element.clientWidth))
})

test('table tools, keyboard selection, presets and real page size requests', async ({ page, browserName }, testInfo) => {
  const issued: URLSearchParams[] = []
  await page.route('**/api/v1/trade/admin/orders?**', async (route) => {
    issued.push(new URL(route.request().url()).searchParams)
    await route.fulfill({ json: {
      items: [order], nextAfter: null, hasMore: false, observedAt: order.updatedAt,
    } })
  })
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/orders?after=10&status=PAID')
  const table = page.getByRole('region', { name: '订单列表' })
  await expect(table.getByRole('link', { name: 'ORD-1' })).toBeVisible()
  if (browserName === 'chromium') {
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
    await table.getByRole('button', { name: '复制订单号' }).click()
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe('ORD-1')
    await expect(page.getByText('订单号已复制', { exact: true })).toBeVisible()
  }
  await choose(page.getByRole('combobox', { name: '每页条数' }), '50 条 / 页')
  await expect(page).toHaveURL(/status=PAID&size=50$/)
  await expect.poll(() => issued.at(-1)?.get('limit')).toBe('50')
  expect(issued.at(-1)?.get('after')).toBe('0')
  await page.reload()
  await expect(page.getByRole('combobox', { name: '每页条数' })).toHaveText('50 条 / 页')

  await page.getByRole('button', { name: '显示设置' }).click()
  await page.getByRole('checkbox', { name: '紧凑行高' }).check()
  await page.getByLabel('查找列名').fill('仓库')
  await expect(page.getByRole('checkbox', { name: '会员 ID' })).toHaveCount(0)
  await page.getByRole('checkbox', { name: '仓库 ID', exact: true }).uncheck()
  await expect(table.getByRole('columnheader', { name: '仓库 ID' })).toHaveCount(0)
  await expect(table.getByRole('table')).toHaveClass(/data-table-compact/)
  await page.screenshot({ path: testInfo.outputPath('order-table-tools.png') })
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: '放大表格' }).click()
  const expanded = page.getByRole('dialog', { name: '订单列表' })
  await expect(expanded.getByRole('columnheader', { name: '订单号' })).toBeVisible()
  await expect(expanded.getByRole('columnheader', { name: '仓库 ID' })).toHaveCount(0)
  await expanded.getByRole('button', { name: '关闭', exact: true }).click()
  await expect(table.getByRole('link', { name: 'ORD-1' })).toBeVisible()

  const beforeRefresh = issued.length
  await page.getByRole('group', { name: '订单列表工具' }).getByRole('button', { name: '刷新' }).click()
  await expect.poll(() => issued.length).toBe(beforeRefresh + 1)
  await page.getByRole('button', { name: '取消筛选 订单状态' }).click()
  await expect(page).toHaveURL(/\/orders\?size=50$/)
  await expect.poll(() => issued.at(-1)?.get('status')).toBeNull()

  const choice = page.getByRole('combobox', { name: '订单状态' })
  await choice.focus()
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Enter')
  await expect(choice).not.toHaveText('全部')
  await page.getByRole('button', { name: '高级筛选' }).click()
  await page.getByRole('button', { name: '近 7 天' }).click()
  const from = page.getByLabel('起始时间（北京时间）', { exact: true })
  await expect(from).toHaveValue(/^\d{4}-\d{2}-\d{2} 00:00$/)
  await page.getByRole('button', { name: '打开日历' }).first().click()
  await expect(page.getByRole('group', { name: '选择日期' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('group', { name: '选择日期' })).toHaveCount(0)
  await page.getByRole('button', { name: '查询', exact: true }).click()
  await expect.poll(() => issued.at(-1)?.has('createdFrom')).toBe(true)
  const filter = issued.at(-1)!
  expect(Date.parse(filter.get('createdTo')!) - Date.parse(filter.get('createdFrom')!)).toBe(7 * 86_400_000)
})

test('receipt drawer shows the available amounts without leaving the results', async ({ page }, testInfo) => {
  await page.route('**/admin/payment-receipts?**', async (route) => route.fulfill({ json: {
    items: [{
      receiptNo: 'RCT-1', paymentNo: 'PAY-1', orderNo: 'ORD-1', attemptNo: 'PATT-1',
      channelCode: 'DEMO', amount: 239900, currency: 'CNY', disposition: 'EXCESS',
      providerPaidAt: order.updatedAt, confirmedAt: order.updatedAt, createdAt: order.updatedAt,
      refundedAmount: 1200, refundReservedAmount: 100, unreservedAmount: 238600, version: 1,
    }], nextAfter: null, hasMore: false, observedAt: order.updatedAt,
  } }))
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/receipts')
  const trigger = page.getByRole('button', { name: '查看摘要' })
  await trigger.click()
  const preview = page.getByRole('dialog', { name: 'RCT-1' })
  await expect(preview.getByText('CNY 2,399.00')).toBeVisible()
  await expect(preview.getByText('超额收款')).toBeVisible()
  await expect(preview.getByRole('link', { name: '查看完整实收详情' })).toHaveAttribute('href', '/receipts/RCT-1')
  await page.screenshot({ path: testInfo.outputPath('receipt-drawer-mobile.png') })
  await page.keyboard.press('Escape')
  await expect(trigger).toBeFocused()
  await expect(page).toHaveURL(/\/receipts$/)
})

test('checkout clears expired QR and refreshes only the original payment', async ({ page }, info) => {
  await page.setViewportSize({ width: 375, height: 760 })
  const paymentNo = 'PAY-TEST-001'
  const calls: string[] = []
  await page.route('**/api/v1/trade/**', async route => {
    calls.push(route.request().method() + ' ' + new URL(route.request().url()).pathname)
    const first = calls.length === 1
    await route.fulfill({ status: first ? 200 : 409, json: { paymentNo, expectedAmount: 12899, currency: 'CNY',
      displayStatus: first ? 'WAITING_PAYMENT' : 'SUCCEEDED', nextAction: first ? 'DISPLAY_QR' : 'STOP',
      retryAfterSeconds: first ? 30 : 0, value: first ? 'sandbox:example' : null,
      expiresAt: first ? new Date(Date.now() + 4000).toISOString() : null } })
  })
  await page.goto('/checkout/' + paymentNo)
  await expect(page.getByText('¥ 128.99')).toBeVisible()
  await expect(page.locator('.checkout-qr svg')).toBeVisible()
  await page.screenshot({ path: info.outputPath('checkout-mobile.png') })
  await expect(page.getByText('付款码已过期，请刷新原单')).toBeVisible({ timeout: 9000 })
  await expect(page.locator('.checkout-qr svg')).toHaveCount(0)
  await page.getByRole('button', { name: '刷新原单' }).click()
  await expect(page.getByRole('heading', { name: '支付成功' })).toBeVisible()
  expect(calls).toEqual(Array(2).fill('GET /api/v1/trade/payments/' + paymentNo + '/checkout'))
})

test('checkout hides the code in background and ignores conflicting responses', async ({ page }) => {
  let calls = 0
  await page.route('**/api/v1/trade/payments/*/checkout', async route => {
    calls++
    await route.fulfill({ status: 200, json: { paymentNo: calls === 1 ? 'original' : 'different',
      expectedAmount: 100, currency: 'CNY', displayStatus: 'WAITING_PAYMENT', nextAction: 'DISPLAY_QR',
      retryAfterSeconds: 1, value: 'sandbox:hidden', expiresAt: new Date(Date.now() + 60000).toISOString() } })
  })
  await page.goto('/checkout/original')
  await expect(page.locator('.checkout-qr')).toBeVisible()
  const visibility = (hidden: boolean) => page.evaluate(value => {
    Object.defineProperty(document, 'hidden', { configurable: true, value })
    document.dispatchEvent(new Event('visibilitychange'))
  }, hidden)
  await visibility(true)
  await expect(page.locator('.checkout-qr')).toHaveCount(0)
  await page.waitForTimeout(1200)
  expect(calls).toBe(1)
  await visibility(false)
  await expect(page.getByText('暂时无法获取支付进度')).toBeVisible()
  await expect(page.locator('.checkout-qr')).toHaveCount(0)
})

test('商品批次更改筛选后失效，预览与提交使用同一版本', async ({ page }, testInfo) => {
  const draft = {
    productId: '9', productNo: 'P-1', name: '企业采购测试商品', skuId: '1',
    unitPrice: 199, currency: 'CNY', status: 'DRAFT', version: 3, publishedRevision: null,
  }
  const requests: unknown[] = []
  await page.route('**/api/v1/trade/admin/products**', async (route) => {
    if (route.request().method() === 'POST') {
      requests.push(route.request().postDataJSON())
      await route.fulfill({ json: { items: [{ reference: '9', state: 'COMPLETED' }] } })
    } else await route.fulfill({ json: [draft] })
  })
  await page.goto('/products')
  const select = page.getByLabel('选择 企业采购测试商品')
  await select.check()
  const filters = page.getByRole('group', { name: '商品发布状态' })
  await filters.getByRole('button', { name: '草稿', exact: true }).click()
  await filters.getByRole('button', { name: '全部商品' }).click()
  await expect(select).not.toBeChecked()
  await select.check()
  await page.getByRole('button', { name: '批量上架' }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toContainText(draft.name)
  await expect(dialog).toContainText('草稿 · v3')
  for (const width of [414, 1024, 1440]) {
    await page.setViewportSize({ width, height: 900 })
    await expect(dialog).toBeInViewport()
    await page.screenshot({ path: testInfo.outputPath(`1-${width}.png`) })
  }
  await dialog.getByText('确认批量操作').click()
  await expect(dialog).toHaveCount(0)
  expect(requests).toEqual([{ action: 'PUBLISH', items: [{ productId: '9', version: 3 }] }])
  await page.getByRole('button', { name: '导入草稿' }).click()
  await dialog.locator('input[type=file]').setInputFiles({
    name: 'draft.json', mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify([{ productNo: 'P-2', name: '新品', skuNo: 'SKU-2', unitPrice: 199, currency: 'CNY' }])),
  })
  await expect(dialog.getByLabel('草稿预览')).toContainText('SKU-2')
  await expect(dialog.getByLabel('草稿预览')).toContainText('199 CNY')
  await dialog.getByText('取消').click()
  expect(requests).toHaveLength(1)
})

test('新版经营分析按日联动，金额精确排序且经典版仍可用', async ({ page }, testInfo) => {
  await page.route('**/api/v1/trade/**', route => route.fulfill({
    status: 404, json: { code: 'NOT_FOUND', message: '无测试记录', retryable: false },
  }))
  const daily = [42, 67, 56, 89, 72, 104, 96].map((orderCount, index) => ({
    day: `2026-09-0${index + 1}`, orderCount, paidOrderCount: [26, 51, 38, 63, 58, 80, 67][index],
    normalReceipt: '12500', normalRefund: '200', netReceipt: ['9007199254740992', '9007199254740993', '-99'][index] ?? '12300',
  }))
  await page.route('**/api/v1/trade/admin/operations/analysis?**', route => route.fulfill({ json: {
    from: '2026-09-01T00:00:00Z', to: '2026-09-08T00:00:00Z', observedAt: '2026-09-08T12:00:00Z',
    currency: 'CNY', payableCount: 500, convertedCount: 370, orderStates: [], daily,
  } }))
  await page.goto('/analytics')
  await page.getByRole('button', { name: '体验新版分析' }).click()
  await expect(page).toHaveURL(/view=explore/)
  const card = page.getByRole('complementary', { name: '单日核对' })
  await expect(card).toContainText('2026-09-07')
  await page.getByRole('button', { name: '前一天' }).click()
  await expect(card).toContainText('2026-09-06')
  const explorer = page.locator('.daily-explorer')
  await expect(explorer.locator('.recharts-bar-rectangle').first()).toBeVisible()
  await explorer.screenshot({ path: testInfo.outputPath('daily.png') })
  await explorer.locator('.recharts-bar-rectangle').first().click()
  await expect(card).toContainText('2026-09-01')
  await page.getByRole('tab', { name: '每日明细' }).click()
  const table = page.getByRole('table', { name: '每日订单与资金明细' })
  const sort = table.getByRole('button', { name: '净收款' })
  await sort.click()
  await expect(table.locator('tbody tr').first()).toContainText('90,071,992,547,409.93')
  await page.getByRole('button', { name: '按分查看' }).click()
  await expect(table.locator('tbody tr').first()).toContainText('9,007,199,254,740,993')
  await sort.click()
  await expect(table.locator('tbody tr').first()).toContainText('-99')
  await table.getByRole('button', { name: /2026-09-03/ }).click()
  await expect(card).toContainText('2026-09-03')
  await page.setViewportSize({ width: 390, height: 844 })
  await page.getByRole('tab', { name: '每日明细' }).click()
  await expect(table.locator('tbody tr').first()).toContainText('-99')
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
  await page.getByRole('button', { name: '返回经典版' }).click()
  await expect(page.getByRole('button', { name: '查看数据表' })).toBeVisible()
})

test('新版分析首屏展示趋势与转化，可按北京时间切换期间并追溯订单', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.route('**/api/v1/trade/admin/operations/**', route => {
    const url = new URL(route.request().url())
    const base = {
      from: url.searchParams.get('createdFrom'), to: url.searchParams.get('createdTo'),
      currency: url.searchParams.get('currency'), observedAt: order.updatedAt,
    }
    const amounts = { normalReceipt: '20000', normalRefund: '1000', netReceipt: '19000' }
    const counts = { orderCount: 3, paidOrderCount: 1 }
    if (url.pathname.endsWith('/summary')) return route.fulfill({ json: {
      ...base, ...amounts, ...counts, abnormalReceipt: '0', abnormalRefund: '0', orderPayable: '60000',
    } })
    return route.fulfill({ json: {
      ...base, payableCount: 3, convertedCount: 1,
      orderStates: [{ status: 'PAID', count: 1, payableCount: 1, convertedCount: 1 }],
      daily: [{ day: '2026-09-14', ...counts, ...amounts }],
    } })
  })
  await page.goto('/analytics?view=explore&createdFrom=2026-09-13T16:00:00Z&createdTo=2026-09-14T16:00:00Z&currency=CNY')
  const period = page.getByRole('button', { name: /2026-09-14 至 2026-09-14/ })
  await expect(period).toHaveAttribute('aria-expanded', 'false')
  await expect(page.getByText('33.3%', { exact: true })).toBeInViewport()
  await expect(page.getByRole('complementary', { name: '单日核对' })).toContainText('190.00')
  await expect(page.getByRole('button', { name: '查看期间净收款明细' })).toContainText('190.00 元')
  await expect(page.locator('.conversion-panel a')).toHaveAttribute('href', /status=PAID/)
  await period.click()
  await expect(page.getByLabel('统计币种', { exact: true })).toHaveValue('CNY')
  await page.getByRole('group', { name: '快捷统计期间' }).getByRole('button', { name: '近 30 天' }).click()
  await expect(page.getByRole('form', { name: '查询条件' })).toBeHidden()
  const params = new URL(page.url()).searchParams
  expect(params.get('view')).toBe('explore')
  expect(Date.parse(params.get('createdTo')!) - Date.parse(params.get('createdFrom')!)).toBe(30 * 86400000)
  for (const width of [1024, 390]) {
    await page.setViewportSize({ width, height: 844 })
    await expect(page.getByRole('tab', { name: '订单趋势' })).toBeVisible()
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
  }
})

test('渠道冻结申请保留强版本并按服务端权限隐藏自审', async ({ page }) => {
  let submitted = false
  const reviewNo = '461081f3-7472-493a-97ec-0436a2ae33dc'
  await page.route('**/admin/payment-channels?**', route => route.fulfill({ json: [{
    channelId: '8', merchantNo: 'M-1', channelCode: 'TEST_A', channelMerchantNo: 'demo',
    currency: 'CNY', returnUrlId: 'return', status: 'ACTIVE', version: 3,
  }] }))
  await page.route('**/admin/operations-reviews/CHANNEL/8**', async route => {
    const request = route.request()
    if (request.method() === 'POST') {
      expect(request.headers()['if-match']).toBe('"3"')
      expect(request.headers()['idempotency-key']).toBeTruthy()
      expect(request.postDataJSON()).toEqual({ action: 'FREEZE', ticket: 'OPS-18', expectedVersion: 3 })
      submitted = true
      return route.fulfill({ json: { reviewNo } })
    }
    return route.fulfill({ json: submitted
      ? { canRequest: false, canReview: false, reviewNo, ticket: 'OPS-18', action: 'FREEZE', status: 'PENDING' }
      : { canRequest: true, canReview: false } })
  })
  await page.goto('/payment-channels')
  await page.getByRole('button', { name: '启停复核' }).click()
  await page.getByLabel('处置工单号').fill('OPS-17')
  await page.getByRole('button', { name: '取消', exact: true }).click()
  await page.getByRole('button', { name: '放弃修改' }).click()
  await page.getByRole('button', { name: '启停复核' }).click()
  await expect(page.getByLabel('处置工单号')).toHaveValue('')
  await page.getByLabel('处置工单号').fill('OPS-18')
  await page.getByRole('button', { name: '申请冻结' }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await page.reload()
  await page.getByRole('button', { name: '启停复核' }).click()
  await expect(page.getByText(/等待其他有权限的人员复核/)).toBeVisible()
  await expect(page.getByRole('button', { name: '确认通过' })).toHaveCount(0)
})

test('订单资金汇总失败不显示零，重试可核对异常实收', async ({ page }) => {
  await page.route('**/admin/orders/ORD-1', route => route.fulfill({
    json: { ...order, observedAt: order.updatedAt, items: [], fulfillment: null },
  }))
  let failed = false
  await page.route('**/admin/orders/ORD-1/funds', route => {
    if (failed) return route.fulfill({ json: { currency: 'CNY', normal: '100', abnormal: '80', refunded: '10', reserved: '30', available: '60' } })
    failed = true
    return route.fulfill({ status: 503 })
  })
  await page.goto('/orders/ORD-1')
  const toggle = page.getByText('核对实收与退款余额')
  await toggle.click()
  await expect(page.getByText(/资金汇总暂未获取/)).toBeVisible()
  await toggle.click()
  await toggle.click()
  await expect(page.getByText('CNY 0.60')).toBeVisible()
  await expect(page.getByText(/含异常实收/)).toBeVisible()
})

test('订单关联记录按当前分区查询，使用主单返回的编号并保留返回入口', async ({ page }) => {
  const lookups = new Set<string>()
  await page.route('**/admin/numbered-pages/**', route => {
    const url = new URL(route.request().url())
    lookups.add(url.pathname.split('/').at(-1) + ':' + url.searchParams.get('orderNo'))
    return route.fulfill({ json: { page: 1, pageSize: 20, totalCount: 0, totalPages: 0, items: [], observedAt: order.updatedAt } })
  })
  await page.route('**/admin/orders/lookup', route => route.fulfill({
    json: { ...order, observedAt: order.updatedAt, items: [], fulfillment: null },
  }))
  await page.goto('/orders/lookup?section=payments')
  await expect(page.getByText('本单无支付意图')).toBeVisible()
  expect([...lookups]).toEqual(['payments:ORD-1'])
  const groups = page.getByRole('navigation', { name: '订单业务分组' })
  const tabs = page.getByRole('navigation', { name: '当前业务明细' })
  await tabs.getByRole('button', { name: '实收' }).click()
  await expect(page.getByText('本单无实收')).toBeVisible()
  await groups.getByRole('button', { name: '履约与售后' }).click()
  await expect(page.getByText('尚无履约记录。')).toBeVisible()
  expect([...lookups]).toEqual(['payments:ORD-1', 'payment-receipts:ORD-1'])
  await tabs.getByRole('button', { name: '退货' }).click()
  await expect(page.getByText('本单无退货')).toBeVisible()
  await tabs.getByRole('button', { name: '退款' }).click()
  await expect(page.getByText('本单无退款')).toBeVisible()
  expect([...lookups]).toEqual(['payments:ORD-1', 'payment-receipts:ORD-1', 'returns:ORD-1', 'refunds:ORD-1'])
  await groups.getByRole('button', { name: '订单概况' }).click()
  await expect(page.getByRole('heading', { name: '冻结商品' })).toBeVisible()
  await expect(page.getByRole('link', { name: '返回订单列表' })).toBeVisible()
})

test('主单拒绝访问时不查询关联记录', async ({ page }) => {
  const reads: string[] = []
  page.on('request', req => { if (req.url().includes('/admin/numbered-pages/')) reads.push(req.url()) })
  await page.route('**/admin/orders/blocked', route => route.fulfill({ status: 403 }))
  await page.goto('/orders/blocked?section=refunds')
  await expect(page.getByRole('link', { name: '返回订单列表' })).toBeVisible()
  await expect(page.getByRole('alert')).toBeVisible()
  expect(reads).toEqual([])
})
