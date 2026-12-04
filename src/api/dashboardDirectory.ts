import { httpClient } from './http'
import axios, { AxiosHeaders } from 'axios'
import { getAuthCacheNamespace, onAuthCacheSessionChange } from '@/security/authCacheSession'
import { normalizeSnapshotRetryAfterMs } from '@/utils/dashboardSnapshotRetry'
import type { KanbanFilterState } from './filterSyncStatus'

// Public business directories remain separate from the route authorization
// catalog. Only successful lists are cached, briefly, in the current auth scope.
const CACHE_MS = 30_000
/** Local directories may be cold until their background synchronization publishes. */
const WARMING_BUDGET_MS = 20_000
const WARMING_RETRY_AFTER_CAP_MS = 10_000
const cached = new Map<string, {
  data: unknown[]
  expiresAt: number
  state: KanbanFilterState | null
  syncedAt: string | null
}>()
const inflight = new Map<string, Promise<DashboardDirectoryResult<unknown>>>()

/** One directory read with the publication state that produced it. */
export interface DashboardDirectoryResult<T> {
  options: T[]
  /** `FRESH` / `STALE` / `SYNCING`, or null when the endpoint did not publish the header. */
  state: KanbanFilterState | null
  syncedAt: string | null
  /** Canonical request scope (URL); useful for diagnostics and late-response guards. */
  scope: string
}

export interface DashboardDirectoryError extends Error {
  code?: string
  status?: number
  state?: KanbanFilterState | null
  retryAfterMs?: number
}

function warmingDelayMs(detail: { retryAfterMs?: number }): number {
  return Math.min(Math.max(detail.retryAfterMs ?? 2000, 1000), WARMING_RETRY_AFTER_CAP_MS)
}

function cancelled(): Error {
  return Object.assign(new Error('请求已取消'), { code: 'LOAD_CANCELLED' })
}

onAuthCacheSessionChange(() => {
  cached.clear()
  inflight.clear()
})

export function clearDashboardDirectoryCache(prefix = ''): void {
  for (const key of cached.keys()) if (key.includes(':' + prefix)) cached.delete(key)
  for (const key of inflight.keys()) if (key.includes(':' + prefix)) inflight.delete(key)
}

/** Read the current directory without waiting for its background publication. */
export function fetchDashboardDirectory<T>(url: string, forceRefresh = false): Promise<T[]> {
  return fetchDashboardDirectoryResult<T>(url, forceRefresh).then((result) => result.options)
}

/** Wait briefly for cold interactive dropdowns; existing directory callers keep immediate reads. */
export function fetchReadyDashboardDirectory<T>(url: string, forceRefresh = false): Promise<T[]> {
  return fetchReadyDashboardDirectoryResult<T>(url, forceRefresh).then((result) => result.options)
}

/**
 * Immediate read that keeps the response's publication state. A `SYNCING` empty list is
 * returned as an empty result with `state: 'SYNCING'`; the caller must not present it as
 * "no matching rows" and should retry through the ready reader.
 */
export function fetchDashboardDirectoryResult<T>(
  url: string,
  forceRefresh = false,
): Promise<DashboardDirectoryResult<T>> {
  return fetchDirectory<T>(url, forceRefresh, false)
}

/** Bounded wait for interactive dropdowns; keeps `FRESH` empty apart from `SYNCING` empty. */
export function fetchReadyDashboardDirectoryResult<T>(
  url: string,
  forceRefresh = false,
): Promise<DashboardDirectoryResult<T>> {
  return fetchDirectory<T>(url, forceRefresh, true)
}

async function fetchDirectory<T>(
  url: string,
  forceRefresh: boolean,
  waitForSync: boolean,
): Promise<DashboardDirectoryResult<T>> {
  const namespace = getAuthCacheNamespace()
  const key = namespace + ':' + url
  const requestKey = key + (waitForSync ? ':ready' : ':once')
  // Keep immediate and waiting reads isolated so a late last-good response cannot
  // overwrite a newer publication fetched by the interactive dropdown.
  const hit = cached.get(requestKey)
  if (!forceRefresh && hit && hit.expiresAt > Date.now()) {
    return { options: hit.data as T[], state: hit.state, syncedAt: hit.syncedAt, scope: url }
  }
  const pending = inflight.get(requestKey)
  if (pending) return pending as Promise<DashboardDirectoryResult<T>>

  let task!: Promise<DashboardDirectoryResult<unknown>>
  // eslint-disable-next-line prefer-const -- Deferred assignment permits the promise's own identity check after await.
  task = (async () => {
    const warmingStartedAt = Date.now()
    let observedState: KanbanFilterState | null = null
    let observedSyncedAt: string | null = null
    for (;;) {
      try {
        const response = await httpClient.get(url).catch((error: unknown) => {
          if (getAuthCacheNamespace() !== namespace) throw cancelled()
          if (!axios.isAxiosError(error)) throw error
          const payload = error.response?.data as Record<string, unknown> | undefined
          const payloadCode = typeof payload?.code === 'string'
            ? payload.code
            : typeof payload?.errorCode === 'string' ? payload.errorCode : ''
          // 预热错误统一使用中文提示，避免把后端英文原始 message 直接弹给现场用户。
          const message = payloadCode === 'DATA_WARMING_UP'
            ? '数据准备中，请稍候…'
            : String(payload?.message || error.message)
          throw Object.assign(new Error(message), {
            code: payloadCode || error.code,
            status: error.response?.status ?? -1,
            retryAfterMs: normalizeSnapshotRetryAfterMs(payload, error.response?.headers),
          })
        })
        if (getAuthCacheNamespace() !== namespace || inflight.get(requestKey) !== task) throw cancelled()
        const payload: unknown = response.data
        const envelope = payload && typeof payload === 'object' && !Array.isArray(payload)
          ? payload as Record<string, unknown> : null
        const data = envelope ? envelope.data : payload
        const code = envelope?.code
        if (response.status === 202 || (code != null && ![0, 200, '0', '200'].includes(code as string | number))) {
          throw Object.assign(new Error(response.status === 202 ? '数据准备中，请稍候…' : String(envelope?.message || '筛选选项加载失败')), {
            code: response.status === 202 ? 'DATA_WARMING_UP' : typeof code === 'string' ? code : 'REQUEST_FAILED',
            status: response.status,
            retryAfterMs: normalizeSnapshotRetryAfterMs(payload, response.headers),
          })
        }
        if (!Array.isArray(data)) throw new Error('筛选接口返回无效目录')
        const filterState = String((response.headers instanceof AxiosHeaders
          ? response.headers.get('X-Kanban-Filter-State')
          : Object.entries(response.headers).find(([name]) => name.toLowerCase() === 'x-kanban-filter-state')?.[1]
        ) ?? '').trim().toUpperCase()
        observedState = filterState === 'FRESH' || filterState === 'STALE' || filterState === 'SYNCING'
          ? filterState : null
        const syncedAt = response.headers instanceof AxiosHeaders
          ? response.headers.get('X-Kanban-Filter-Synced-At')
          : Object.entries(response.headers).find(([name]) => name.toLowerCase() === 'x-kanban-filter-synced-at')?.[1]
        observedSyncedAt = typeof syncedAt === 'string' && syncedAt.trim() ? syncedAt.trim() : null
        // A cold local directory returns HTTP 200 before its first publication.
        // FRESH empty lists and STALE last-good lists remain usable results.
        if (waitForSync && observedState === 'SYNCING' && data.length === 0) {
          throw Object.assign(new Error('数据准备中，请稍候…'), {
            code: 'DATA_WARMING_UP',
            status: response.status,
            state: 'SYNCING' as KanbanFilterState,
            retryAfterMs: normalizeSnapshotRetryAfterMs(payload, response.headers),
          })
        }
        if (observedState !== 'SYNCING' || data.length > 0) {
          cached.set(requestKey, {
            data, expiresAt: Date.now() + CACHE_MS, state: observedState, syncedAt: observedSyncedAt,
          })
        }
        return { options: data as unknown[], state: observedState, syncedAt: observedSyncedAt, scope: url }
      } catch (error) {
        if (getAuthCacheNamespace() !== namespace || inflight.get(requestKey) !== task) throw cancelled()
        const detail = error as { code?: string; retryAfterMs?: number; state?: KanbanFilterState }
        const remainingMs = WARMING_BUDGET_MS - (Date.now() - warmingStartedAt)
        if (!waitForSync || detail.code !== 'DATA_WARMING_UP' || remainingMs <= 0) {
          if (waitForSync && detail.code === 'DATA_WARMING_UP') {
            // Budget exhausted: keep the state so the panel can offer a retry instead of
            // silently treating the cold scope as an ordinary empty result.
            throw Object.assign(error as Error, {
              code: 'DATA_WARMING_UP',
              state: detail.state ?? observedState ?? 'SYNCING',
            })
          }
          throw error
        }
        await new Promise((resolve) => window.setTimeout(resolve, Math.min(warmingDelayMs(detail), remainingMs)))
        if (getAuthCacheNamespace() !== namespace || inflight.get(requestKey) !== task) throw cancelled()
      }
    }
  })()
  inflight.set(requestKey, task)
  try {
    return await task as DashboardDirectoryResult<T>
  } finally {
    if (inflight.get(requestKey) === task) inflight.delete(requestKey)
  }
}
