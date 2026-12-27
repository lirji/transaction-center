import { useEffect, useState, type ReactNode } from 'react'
import { RefreshCw, FilterX } from 'lucide-react'
import type { UseQueryResult } from '@tanstack/react-query'
import { Button, EmptyState, StateBanner } from '../../components/ui'
import { TableQueryContext } from './tableQuery'
import { ApiProblem } from '../api/session'
import { isUncertainWrite, describeProblem, isVersionConflict } from '../api/transport'

type QueryView<T> = Pick<UseQueryResult<T>, 'data' | 'isLoading' | 'isError' | 'error' | 'isFetching'>
  & { isFetchedAfterMount?: boolean; refetch: () => Promise<unknown> }

export function QueryError({ query }: { query: QueryView<unknown> }) {
  const problem = describeProblem(query.error)
  const failure = query.error instanceof ApiProblem ? query.error : undefined
  const limited = failure?.status === 429 && failure.retryable
  const deadline = limited ? failure.receivedAt + (failure.retryAfterSeconds ?? 1) * 1000 : 0
  const [now, setNow] = useState(Date.now)
  const remaining = Math.max(0, Math.ceil((deadline - now) / 1000))
  useEffect(() => {
    if (!deadline) return
    setNow(Date.now())
    const timer = window.setInterval(() => {
      setNow(Date.now())
      if (Date.now() >= deadline) window.clearInterval(timer)
    }, 500)
    return () => window.clearInterval(timer)
  }, [deadline])
  return (
    <>
      <StateBanner tone="error" title={problem.title} detail={limited
        ? failure.message + (failure.traceId ? ' 追踪编号 ' + failure.traceId : '') : problem.detail} />
      {failure?.retryable && <div className="state-actions">
        <Button disabled={query.isFetching || remaining > 0} onClick={() => void query.refetch()}>
          {query.isFetching ? '正在读取…' : remaining ? `${remaining} 秒后重试` : '重试'}
        </Button>
      </div>}
    </>
  )
}

function EmptyActions({ query, reset }: { query: QueryView<unknown>; reset?: () => void }) {
  return <div className="empty-actions">
    {reset && <Button onClick={reset}><FilterX size={15} aria-hidden="true" />重置条件</Button>}
    <Button tone="ghost" loading={query.isFetching} onClick={() => void query.refetch()}>
      {!query.isFetching && <RefreshCw size={14} aria-hidden="true" />}重新查询
    </Button>
  </div>
}

export function QueryGate<T>({ query, waitForFresh, emptyTitle, emptyDetail, onResetFilters, children }: {
  query: QueryView<T>
  waitForFresh?: boolean
  emptyTitle: string
  emptyDetail: string
  onResetFilters?: () => void
  children: (data: T) => ReactNode
}) {
  // 返回定位要等首次读取完成，防止焦点先落在缓存中已移出的记录上。
  if (query.isLoading || (waitForFresh && query.isFetching && !query.isFetchedAfterMount)) return <QuerySkeleton />
  if (query.isError) return <QueryError query={query} />
  const data = query.data
  if (data === undefined || (Array.isArray(data) && data.length === 0)) {
    return <EmptyState title={emptyTitle} detail={emptyDetail} action={<EmptyActions query={query} reset={onResetFilters} />} />
  }
  return <TableQueryContext.Provider value={{ refreshing: query.isFetching, refresh: () => void query.refetch() }}>
    {children(data)}
  </TableQueryContext.Provider>
}

export function PageQueryGate<T extends { items: unknown[] }>({ query, emptyTitle, emptyDetail, onResetFilters, children }: {
  query: QueryView<T>
  emptyTitle: string
  emptyDetail: string
  onResetFilters?: () => void
  children: (data: T) => ReactNode
}) {
  if (query.isLoading) return <QuerySkeleton />
  if (query.isError) return <QueryError query={query} />
  const data = query.data
  if (!data || data.items.length === 0) {
    return <EmptyState title={emptyTitle} detail={emptyDetail} action={<EmptyActions query={query} reset={onResetFilters} />} />
  }
  return <TableQueryContext.Provider value={{ refreshing: query.isFetching, refresh: () => void query.refetch() }}>
    {children(data)}
  </TableQueryContext.Provider>
}

function QuerySkeleton() {
  return <div className="query-skeleton" role="status" aria-label="正在读取">
    <span /><span /><span />
  </div>
}

export function MutationBanner({ error, success, accepted, readOnly }: {
  error: unknown; success?: string; accepted?: boolean; readOnly?: boolean
}) {
  if (error) {
    const problem = describeProblem(error)
    if (!readOnly && error instanceof ApiProblem && isUncertainWrite(error)) {
      return <StateBanner tone="warn" title="提交结果待核对"
        detail={`${problem.title}。请先查询原记录，确认未生效后再提交。${error.traceId ? '追踪编号 ' + error.traceId : ''}`} />
    }
    return <StateBanner tone={isVersionConflict(error) ? 'warn' : 'error'} title={problem.title} detail={problem.detail} />
  }
  if (success && accepted) return <StateBanner tone="info" title="已受理，等待处理" detail={success} />
  if (success) return <StateBanner tone="success" title="已写入" detail={success} />
  return null
}
