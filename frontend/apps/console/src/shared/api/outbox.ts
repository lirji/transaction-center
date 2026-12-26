import { admin, commandHeaders, request } from './transport'
import { cursorQuery } from './keys'
import { parseArray, parseWith } from './primitives'
import { outboxPublicationSchema, outboxReplayResultSchema, outboxTaskSchema } from './outboxSchemas'

export const outboxApi = {
  outboxPublications: (state: 'PENDING' | 'SENT' | 'REVIEW' = 'REVIEW', after = '0', limit = 50, signal?: AbortSignal) =>
    request(`${admin}/outbox-publications${cursorQuery(after, limit)}&state=${state}`, { signal }, (value) => parseArray(outboxPublicationSchema, value)),
  outboxTasks: (state: 'READY' | 'RUNNING' | 'DONE' | 'REVIEW' = 'REVIEW', after = '0', limit = 50, signal?: AbortSignal) =>
    request(`${admin}/outbox-publications/tasks${cursorQuery(after, limit)}&state=${state}`, { signal }, (value) => parseArray(outboxTaskSchema, value)),
  replayOutbox: (eventId: string, body: { expectedVersion: number; reason: string; ticketRef: string }) =>
    request(`${admin}/outbox-publications/${encodeURIComponent(eventId)}:replay`, {
      method: 'POST',
      headers: commandHeaders(`replay:${eventId}:${body.expectedVersion}`, body, body.expectedVersion),
      body: JSON.stringify(body),
    }, (value) => parseWith(outboxReplayResultSchema, value)),
}
