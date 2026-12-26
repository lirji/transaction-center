import { admin, request, commandHeaders } from './transport'
import { reviewViewSchema, reviewReceiptSchema } from './reviewSchemas'
import { parseWith } from './primitives'

export const reviewApi = {
  latestReview: (kind: string, target: string, version: number, signal?: AbortSignal) =>
    request(`${admin}/operations-reviews/${kind}/${encodeURIComponent(target)}?version=${version}`, { signal },
      (value) => parseWith(reviewViewSchema, value)),
  submitReview: (kind: string, target: string, body: { action: string; expectedVersion: number; ticket?: string; reviewNo?: string }, previous?: string | null) =>
    request(`${admin}/operations-reviews/${kind}/${encodeURIComponent(target)}`, {
      method: 'POST',
      headers: commandHeaders(`review:${kind}:${target}:${previous ?? 'new'}:${body.action}`, body, body.expectedVersion),
      body: JSON.stringify(body),
    }, (value) => parseWith(reviewReceiptSchema, value)),
}
