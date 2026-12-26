import { z } from 'zod'
import { idString } from './primitives'

export const channelViewSchema = z.object({
  channelId: idString,
  merchantNo: z.string().min(1).max(64),
  channelCode: z.string().min(1).max(64),
  channelMerchantNo: z.string().min(1).max(255),
  currency: z.string().min(1).max(3),
  returnUrlId: z.string().min(1).max(64),
  status: z.enum(['ACTIVE', 'FROZEN']),
  version: z.number().int().min(0),
})
export type ChannelView = z.infer<typeof channelViewSchema>
