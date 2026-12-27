import { useSearchParams } from 'react-router-dom'
import { validCursor } from '../api/keys'
import { usePageSize, validPageSize } from './usePageSize'

// 同页队列分别管理分页。提交筛选只重置当前表，保留另一张表的已生效条件。
export function useQueueSearch<T extends string>(scope: string, states: readonly T[], prefix = '') {
  const [params, setParams] = useSearchParams()
  const [preferred, remember] = usePageSize(scope, 50)
  const key = (field: string) => prefix ? prefix + field[0].toUpperCase() + field.slice(1) : field
  const state = states.find(value => value === params.get(key('state'))) ?? states[0]
  const number = (params.get(key('number')) ?? '').trim().slice(0, 64)
  const cursor = params.get(key('after')) ?? ''
  const after = validCursor(cursor) ? cursor : '0'
  const raw = params.get(key('page')) ?? ''
  const page = after === '0' && /^[1-9]\d*$/.test(raw) && Number.isSafeInteger(Number(raw)) ? Number(raw) : 1
  const pageSize = validPageSize(params.get(key('size')), preferred)

  function apply(field: string, value: string) {
    const next = new URLSearchParams(params)
    next.delete(key('after'))
    next.delete(key('page'))
    next.set(key('size'), String(pageSize))
    if (value) next.set(key(field), value)
    else next.delete(key(field))
    setParams(next, { replace: true })
  }

  return {
    state, number, after, page, pageSize,
    setState: (value: string) => apply('state', value),
    setNumber: (value: string) => apply('number', value.trim()),
    setAfter: (value: string) => apply('after', validCursor(value) ? value : ''),
    setPage: (value: number) => apply('page', value > 1 ? String(value) : ''),
    setPageSize: (value: number) => {
      const size = validPageSize(value, 50)
      remember(size)
      apply('size', String(size))
    },
  }
}
