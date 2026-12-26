import { z } from 'zod'

export const reviewReceiptSchema = z.object({ reviewNo: z.string().uuid() })
export const reviewViewSchema = z.object({
  canRequest: z.boolean(), canReview: z.boolean(), reviewNo: z.string().uuid().nullish(),
  ticket: z.string().nullish(), action: z.enum(['FREEZE', 'REOPEN', 'VERIFIED', 'ESCALATE']).nullish(),
  status: z.enum(['PENDING', 'APPROVED', 'REJECTED']).nullish(),
})
