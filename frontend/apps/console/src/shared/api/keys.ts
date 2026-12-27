export function strongEtag(version: number): string {
  return `"${version}"`
}

const MAX_CURSOR = '9223372036854775807'

export function validCursor(id: string): boolean {
  return /^[1-9][0-9]{0,18}$/.test(id) && (id.length < MAX_CURSOR.length || id <= MAX_CURSOR)
}

export function cursorQuery(after: string, limit = 20): string {
  return pageQuery({ after: validCursor(after) ? after : '0', limit })
}

export type QueryScalar = string | number | boolean | undefined

function boundedLimit(limit?: number) {
  return String(Math.min(Math.max(limit ?? 20, 1), 100))
}

function appendKnown(search: URLSearchParams, params: Record<string, QueryScalar>) {
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === '') continue
    if (typeof value === 'boolean') search.set(key, value ? 'true' : 'false')
    else search.set(key, String(value))
  }
}

export function pageQuery(params: Record<string, QueryScalar> = {}): string {
  const { after, limit, ...rest } = params
  const search = new URLSearchParams()
  search.set('after', after === undefined || after === '' ? '0' : String(after))
  search.set('limit', boundedLimit(typeof limit === 'number' ? limit : undefined))
  appendKnown(search, rest)
  return `?${search.toString()}`
}

export function numberedPageQuery(page: number, limit: number, filters: Record<string, QueryScalar>) {
  const search = new URLSearchParams({ page: String(page), limit: boundedLimit(limit) })
  appendKnown(search, filters)
  return `?${search.toString()}`
}

export type RefundQueueQuery = {
  status?: string
  after?: string | number
  limit?: number
  approvalNo?: string
  refundNo?: string
  orderNo?: string
  memberId?: string
  createdFrom?: string
  createdTo?: string
  approvalDeadlineFrom?: string
  approvalDeadlineTo?: string
}

export type OrderRecordResource = 'admin-payments' | 'admin-receipts' | 'admin-returns'

// 列表与订单分区使用相同的分页投影。页码由 useNumberedList 追加，概览的原始数组独立缓存。
export function orderRecordListKey(resource: OrderRecordResource, after: string, limit: number, filters: Record<string, QueryScalar>) {
  return [resource, after, limit, filters] as const
}

// 编号分页由 useNumberedList 追加页码。概览使用原始数组，单独保留缓存。
export function refundListKey(filters: Omit<RefundQueueQuery, 'after' | 'limit'>, after: string, limit: number) {
  return ['refunds', after, limit, { ...filters, status: filters.status ?? 'PENDING_APPROVAL' }] as const
}

export function refundQueueQuery(query: RefundQueueQuery = {}): string {
  const search = new URLSearchParams()
  search.set('after', query.after === undefined || query.after === '' ? '0' : String(query.after))
  search.set('limit', boundedLimit(query.limit))
  search.set('status', query.status ?? 'PENDING_APPROVAL')
  appendKnown(search, {
    approvalNo: query.approvalNo,
    refundNo: query.refundNo,
    orderNo: query.orderNo,
    memberId: query.memberId,
    createdFrom: query.createdFrom,
    createdTo: query.createdTo,
    approvalDeadlineFrom: query.approvalDeadlineFrom,
    approvalDeadlineTo: query.approvalDeadlineTo,
  })
  return `?${search.toString()}`
}

export function nextCursor(id: string | undefined, pageLength: number, limit: number): string | undefined {
  return id && pageLength >= limit && validCursor(id) ? id : undefined
}

const KEY_PREFIX = 'tc.idem.'

export function rememberIdempotencyKey(action: string, bodyHash: string): string {
  const storeKey = `${KEY_PREFIX}${action}`
  try {
    const raw = sessionStorage.getItem(storeKey)
    if (raw) {
      const parsed = JSON.parse(raw) as { key?: string; bodyHash?: string }
      if (parsed.key && parsed.bodyHash === bodyHash) return parsed.key
    }
    const key = crypto.randomUUID()
    sessionStorage.setItem(storeKey, JSON.stringify({ key, bodyHash }))
    return key
  } catch {
    return crypto.randomUUID()
  }
}

export function forgetIdempotencyKey(action: string, expectedKey: string) {
  try {
    const name = `${KEY_PREFIX}${action}`
    const raw = sessionStorage.getItem(name)
    if (raw && JSON.parse(raw).key === expectedKey) sessionStorage.removeItem(name)
  } catch {
    /* ignore quota / private mode */
  }
}

export function bodyHash(value: unknown): string {
  return JSON.stringify(value)
}
