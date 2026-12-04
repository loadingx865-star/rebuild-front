/**
 * 看板数据请求的浏览器侧并发闸门。
 *
 * 同一用户同时打开多个看板/筛选面板时，routes、snapshot、筛选目录会并发打满
 * 后端连接池。这里在 axios 适配器之前排队：
 *   · 快照（snapshot）为 critical，优先获得槽位；
 *   · routes / details 为 normal；
 *   · 筛选目录/级联为 low，单独限制并发，至少为快照保留一半槽位。
 *
 * 只作用于 `/v1/dashboards/*` 与 `/v1/kbn01/*`；认证、管理接口不排队。
 * 队列无定时器，取消中的请求会立即出队且不占槽位。
 */
import {
  DASHBOARD_REQUEST_MAX_CONCURRENCY,
  DASHBOARD_REQUEST_MAX_LOW_CONCURRENCY,
} from '@/config/dashboardRefresh'

export type RequestPriority = 'critical' | 'normal' | 'low'

const PRIORITY_RANK: Record<RequestPriority, number> = {
  critical: 0,
  normal: 1,
  low: 2,
}

export interface RequestSchedulerOptions {
  maxConcurrent?: number
  maxLowConcurrent?: number
}

export interface RequestSchedulerStats {
  active: number
  activeLow: number
  queued: number
  maxConcurrent: number
  maxLowConcurrent: number
}

export interface RequestSlot {
  release: () => void
  /** 在队列中等待的毫秒数（诊断用）。 */
  waitMs: number
}

interface QueueEntry {
  priority: RequestPriority
  sequence: number
  queuedAtMs: number
  signal?: AbortSignal
  onAbort?: () => void
  resolve: (slot: RequestSlot) => void
  reject: (error: unknown) => void
}

function normalizedLimit(value: number | undefined, fallback: number, minimum = 1): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < minimum) return fallback
  return Math.floor(value)
}

function nowMs(): number {
  if (typeof performance !== 'undefined' && typeof performance.now === 'function') {
    return performance.now()
  }
  return Date.now()
}

function canceledError(): Error {
  const error = new Error('请求已取消')
  error.name = 'CanceledError'
  ;(error as Error & { code?: string }).code = 'ERR_CANCELED'
  return error
}

function requestPath(url: string): string {
  const raw = String(url ?? '').trim()
  if (!raw) return ''
  try {
    return new URL(raw, 'http://kanban.local').pathname
  } catch {
    return raw.split('?')[0] ?? raw
  }
}

/**
 * 返回 null 表示该请求不参与看板数据闸门（认证、管理、目录等）。
 */
export function classifyRequestPriority(url: string): RequestPriority | null {
  const path = requestPath(url)
  if (!path) return null
  if (!/^\/?(?:api\/)?v1\/(?:dashboards|kbn01)(?:\/|$)/i.test(path)) return null
  if (/\/v1\/kbn01\/snapshots(?:\/|$)/i.test(path)) return 'critical'
  if (/\/v1\/dashboards\/[^/]+\/routes\/[^/]+\/snapshot(?:\/|$)/i.test(path)) return 'critical'
  if (/\/v1\/dashboards\/[^/]+\/routes\/[^/]+\/details(?:\/|$)/i.test(path)) return 'normal'
  if (/\/v1\/kbn01\/routes(?:\/|$)/i.test(path)) return 'normal'
  if (/\/v1\/dashboards\/[^/]+\/routes(?:\/|$)/i.test(path)) return 'normal'
  return 'low'
}

export function createRequestScheduler(options: RequestSchedulerOptions = {}) {
  const maxConcurrent = normalizedLimit(options.maxConcurrent, DASHBOARD_REQUEST_MAX_CONCURRENCY)
  const maxLowConcurrent = Math.min(
    maxConcurrent,
    normalizedLimit(options.maxLowConcurrent, DASHBOARD_REQUEST_MAX_LOW_CONCURRENCY),
  )
  const queue: QueueEntry[] = []
  let active = 0
  let activeLow = 0
  let sequence = 0

  function drain(): void {
    if (queue.length === 0) return
    queue.sort((left, right) => (
      PRIORITY_RANK[left.priority] - PRIORITY_RANK[right.priority]
      || left.sequence - right.sequence
    ))
    for (let index = 0; index < queue.length && active < maxConcurrent;) {
      const entry = queue[index]!
      if (entry.priority === 'low' && activeLow >= maxLowConcurrent) {
        index += 1
        continue
      }
      queue.splice(index, 1)
      grant(entry)
    }
  }

  function grant(entry: QueueEntry): void {
    active += 1
    if (entry.priority === 'low') activeLow += 1
    if (entry.signal && entry.onAbort) {
      entry.signal.removeEventListener('abort', entry.onAbort)
    }
    let released = false
    const waitMs = Math.max(0, nowMs() - entry.queuedAtMs)
    entry.resolve({
      waitMs: Number.isFinite(waitMs) ? waitMs : 0,
      release: () => {
        if (released) return
        released = true
        active = Math.max(0, active - 1)
        if (entry.priority === 'low') activeLow = Math.max(0, activeLow - 1)
        drain()
      },
    })
  }

  function removeQueued(entry: QueueEntry): void {
    const index = queue.indexOf(entry)
    if (index >= 0) queue.splice(index, 1)
  }

  function acquire(url: string, signal?: AbortSignal): Promise<RequestSlot> {
    const priority = classifyRequestPriority(url)
    if (priority === null) {
      return Promise.resolve({ waitMs: 0, release: () => undefined })
    }
    if (signal?.aborted) return Promise.reject(canceledError())
    return new Promise<RequestSlot>((resolve, reject) => {
      const entry: QueueEntry = {
        priority,
        sequence: ++sequence,
        signal,
        queuedAtMs: nowMs(),
        resolve,
        reject,
      }
      if (signal) {
        entry.onAbort = () => {
          removeQueued(entry)
          reject(canceledError())
        }
        signal.addEventListener('abort', entry.onAbort, { once: true })
      }
      queue.push(entry)
      drain()
    })
  }

  function stats(): RequestSchedulerStats {
    return { active, activeLow, queued: queue.length, maxConcurrent, maxLowConcurrent }
  }

  return { acquire, stats }
}

/** 全局单例：httpClient 所有看板数据请求共用。 */
export const requestScheduler = createRequestScheduler()

export function acquireRequestSlot(url: string, signal?: AbortSignal): Promise<RequestSlot> {
  return requestScheduler.acquire(url, signal)
}

export function getRequestSchedulerStats(): RequestSchedulerStats {
  return requestScheduler.stats()
}
