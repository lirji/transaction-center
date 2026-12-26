import { z } from 'zod'
import { isoDateTime } from './primitives'

export const outboxPublicationSchema = z.object({
  id: z.string(),
  eventId: z.string(),
  eventType: z.string(),
  aggregateId: z.string(),
  status: z.string(),
  lastError: z.string().nullable(),
  firstFailureAt: isoDateTime.nullable(),
  lastFailureAt: isoDateTime.nullable(),
  publishedAt: isoDateTime.nullable(),
  publishedTopic: z.string().nullable(),
  version: z.number().int(),
  attemptBase: z.number().int(),
  replayCount: z.number().int(),
  failureCount: z.number().int(),
  publishedPartition: z.number().int().nullable(),
  publishedOffset: z.number().int().nullable(),
})
export type OutboxPublication = z.infer<typeof outboxPublicationSchema>

export const outboxReplayResultSchema = z.object({
  eventId: z.string(),
  version: z.number().int(),
  replayCount: z.number().int(),
})

export const outboxTaskSchema = z.object({
  id: z.string(),
  eventId: z.string().nullable(),
  referenceHash: z.string(),
  status: z.enum(['READY', 'RUNNING', 'DONE', 'REVIEW']),
  attempts: z.number().int(),
  nextRunAt: isoDateTime,
  lastError: z.string().nullable(),
})
export type OutboxTask = z.infer<typeof outboxTaskSchema>
