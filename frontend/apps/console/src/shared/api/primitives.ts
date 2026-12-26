import { z } from 'zod'

export const idString = z.string().regex(/^[1-9][0-9]{0,18}$/)
export const memberIdString = z.string().regex(/^[1-9][0-9]*$/)
export const currencyCode = z.string().regex(/^[A-Z]{3}$/)
export const isoDateTime = z.string().min(1)
