import { admin, request, commandHeaders } from './transport'
import { channelViewSchema } from './channelSchemas'
import { resourceSchema, parseArray, parseWith } from './primitives'
import { cursorQuery } from './keys'

export const channelApi = {
  paymentChannels: (after = '0', limit = 20, signal?: AbortSignal) =>
    request(`${admin}/payment-channels${cursorQuery(after, limit)}`, { signal }, (value) => parseArray(channelViewSchema, value)),
  createPaymentChannel: (body: {
    channelCode: string
    channelMerchantNo: string
    currency: string
    credentialRef: string
    returnUrlId: string
    returnUrl: string
  }) =>
    request(`${admin}/payment-channels`, {
      method: 'POST',
      headers: commandHeaders(`channel:${body.channelCode}`, body),
      body: JSON.stringify(body),
    }, (value) => parseWith(resourceSchema, value)),
}
