import type { Failure } from './primitives'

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

export function currentToken() {
  return accessTokenProvider()
}

export function handleUnauthorized(token: string | undefined) {
  if (token === currentToken()) unauthorizedHandler()
}
