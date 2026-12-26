import { runtimeConfig } from '../config/runtime'
import { failureSchema, type Failure } from './schemas'
import { bodyHash, rememberIdempotencyKey, strongEtag } from './keys'

let accessTokenProvider: () => string | undefined = () => undefined
let unauthorizedHandler: () => void = () => undefined

export function setAccessTokenProvider(provider: () => string | undefined) {
  accessTokenProvider = provider
}

export function setUnauthorizedHandler(handler: () => void) {
  unauthorizedHandler = handler
}

export class ApiProblem extends Error {
  readonly receivedAt = Date.now()
  readonly status: number
  readonly code?: string
  readonly retryable?: boolean
  readonly traceId?: string

  constructor(readonly failure: Failure, status: number, readonly retryAfterSeconds?: number) {
    super(failure.message)
    this.name = 'ApiProblem'
    this.status = status
    this.code = failure.code
    this.retryable = failure.retryable
    this.traceId = failure.traceId
  }
}

export function isUncertainWrite(error: unknown) {
  return error instanceof ApiProblem && [0, 502, 504].includes(error.status)
}

export function isVersionConflict(error: unknown): error is ApiProblem {
  return error instanceof ApiProblem && (error.status === 409 || error.status === 412)
}

function fallbackFailure(status: number, statusText: string, detail?: string): Failure {
  return {
    code: `HTTP_${status}`,
    message: detail || statusText || '请求失败',
    traceId: '',
    retryable: status === 503 || status === 429,
  }
}

function mergeHeaders(token: string | undefined, init?: RequestInit): Headers {
  const headers = new Headers(init?.headers)
  if (token && !headers.has('Authorization')) headers.set('Authorization', `Bearer ${token}`)
  const method = (init?.method ?? 'GET').toUpperCase()
  if (init?.body && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json')
  if (method !== 'GET' && method !== 'HEAD' && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json')
  }
  if (!headers.has('X-Request-Id')) headers.set('X-Request-Id', crypto.randomUUID())
  return headers
}

export async function request<T>(path: string, init: RequestInit | undefined, parse: (value: unknown) => T, format: 'json' | 'blob' = 'json'): Promise<T> {
  const method = (init?.method ?? 'GET').toUpperCase()
  const token = accessTokenProvider()
  const controller = new AbortController()
  const timeout = window.setTimeout(() => controller.abort(), runtimeConfig.requestTimeoutMs)
  const parentAbort = init?.signal
  const onAbort = () => controller.abort()
  try {
    if (parentAbort) {
      // 同一轮渲染内可能立即撤销订阅，发起网络请求之前先处理这类取消。
      await Promise.resolve()
      parentAbort.throwIfAborted()
      parentAbort.addEventListener('abort', onAbort)
    }
    const response = await fetch(`${runtimeConfig.apiBaseUrl}${path}`, {
      ...init,
      method,
      headers: mergeHeaders(token, init),
      signal: controller.signal,
    })
    if (response.status === 401 && token === accessTokenProvider()) unauthorizedHandler()
    if (!response.ok) {
      const raw = await response.json().catch(() => undefined)
      const parsed = failureSchema.safeParse(raw)
      const retryAfter = response.headers.get('Retry-After')
      const retryAfterSeconds = retryAfter && /^\d+$/.test(retryAfter) ? Number(retryAfter) : undefined
      throw new ApiProblem(parsed.success ? parsed.data : fallbackFailure(response.status, response.statusText), response.status, retryAfterSeconds)
    }
    if (response.status === 204) return undefined as T
    if (format === 'blob') return parse(await response.blob())
    const text = await response.text()
    if (!text) return parse(undefined)
    return parse(JSON.parse(text) as unknown)
  } catch (cause) {
    if (parentAbort?.aborted) throw parentAbort.reason
    if (cause instanceof ApiProblem) throw cause
    if (cause instanceof Error && cause.name === 'ContractMismatch') {
      throw new ApiProblem(fallbackFailure(502, 'Bad Gateway', '接口返回与 OpenAPI 合同不符'), 502)
    }
    if (cause instanceof DOMException && cause.name === 'AbortError') {
      throw new ApiProblem(fallbackFailure(504, 'Gateway Timeout', '请求超时或已取消'), 504)
    }
    throw new ApiProblem(fallbackFailure(0, 'Network Error', cause instanceof Error ? cause.message : '网络不可用'), 0)
  } finally {
    window.clearTimeout(timeout)
    parentAbort?.removeEventListener('abort', onAbort)
  }
}

export function commandHeaders(action: string, body: unknown, version?: number): Record<string, string> {
  const headers: Record<string, string> = {
    'Idempotency-Key': rememberIdempotencyKey(action, bodyHash({ body, version })),
  }
  if (version !== undefined) headers['If-Match'] = strongEtag(version)
  return headers
}

export function describeProblem(error: unknown): { title: string; detail: string } {
  if (!(error instanceof ApiProblem)) {
    return { title: '请求失败', detail: error instanceof Error ? error.message : '未知错误' }
  }
  if (error.status === 429) {
    const trace = error.traceId ? ` 追踪编号 ${error.traceId}` : ''
    return { title: '管理查询繁忙', detail: `${error.message} 请在 ${error.retryAfterSeconds ?? 1} 秒后重试。${trace}` }
  }
  if (error.status === 503 && error.code === 'EVIDENCE_DISABLED') {
    const trace = error.traceId ? ` 追踪编号 ${error.traceId}` : ''
    return { title: '证据入口已关闭', detail: `${error.message}${trace}` }
  }
  if (error.status === 503 && error.code === 'EVIDENCE_UNAVAILABLE') {
    const trace = error.traceId ? ` 追踪编号 ${error.traceId}` : ''
    return { title: '证据暂不可用', detail: `${error.message} 请保留接口返回，不要用零值填补。${trace}` }
  }
  if (error.status === 503 && error.code === 'ADMIN_QUERY_UNAVAILABLE') {
    const trace = error.traceId ? ` 追踪编号 ${error.traceId}` : ''
    return { title: '管理查询暂不可用', detail: `${error.message}${trace}` }
  }
  const titles: Record<number, string> = {
    0: '网络不可用',
    400: '请求格式无效',
    401: '需要重新登录',
    403: '没有权限',
    404: '资源不存在',
    409: '版本或幂等冲突',
    412: '版本已过期',
    422: '业务条件不满足',
    428: '缺少当前版本',
    502: '合同校验失败',
    503: '入口暂不可用',
    504: '请求超时',
  }
  const title = titles[error.status] ?? `请求失败（${error.status}）`
  const frozen = error.code === 'MEMBER_FROZEN' ? '会员已冻结。' : ''
  const hint = error.status === 409 || error.status === 412
    ? '请刷新并核对当前记录与原请求结果，确认后再操作。'
    : error.status === 403
      ? '请核对当前租户和账号权限。'
      : error.status === 503
        ? '请先核对原请求结果，避免重复提交。'
        : ''
  const trace = error.traceId ? ` 追踪编号 ${error.traceId}` : ''
  return { title, detail: `${frozen}${error.message}${hint ? ` ${hint}` : ''}${trace}` }
}

export const admin = '/api/v1/trade/admin'

// 展示密文解密结果不进入通用查询缓存、错误对象或日志。
export async function fetchCheckout(paymentNo: string, signal: AbortSignal) {
  const token = accessTokenProvider()
  const response = await fetch(`${runtimeConfig.apiBaseUrl}/api/v1/trade/payments/${encodeURIComponent(paymentNo)}/checkout`, {
    signal, cache: 'no-store', headers: mergeHeaders(token), redirect: 'error', referrerPolicy: 'no-referrer',
  })
  if (response.status === 401 && token === accessTokenProvider()) unauthorizedHandler()
  if (![200, 202, 409].includes(response.status)) throw new Error('无法读取支付进度')
  return { status: response.status, serverDate: response.headers.get('Date'), retry: response.headers.get('Retry-After'), data: await response.json() as unknown }
}
