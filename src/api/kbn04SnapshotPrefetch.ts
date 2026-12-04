import {
  fetchDashboardSnapshot,
  isSnapshotRetryable,
  type DashboardSnapshotResult,
} from './dashboardSnapshots'
import {
  DEFAULT_SNAPSHOT_RETRY_BUDGET_MS,
  snapshotRetryBudgetExpired,
  snapshotRetryDelayMs,
  waitForBrowserSafeTimeout,
} from '@/utils/dashboardSnapshotRetry'

const KBN04_DASHBOARD_CODE = 'SMT_MATERIAL_DEDUCTION'

/** 兼容旧调用方的次数上限；共享五分钟预算仍是首要边界。 */
export const KBN04_SNAPSHOT_WARMUP_MAX_ATTEMPTS = 30

export type Kbn04SnapshotPrefetchCancel = () => void

type ActiveKbn04SnapshotPrefetch = {
  routeId: string
  controller: AbortController
  cancel: Kbn04SnapshotPrefetchCancel
}

let activeSnapshotPrefetch: ActiveKbn04SnapshotPrefetch | null = null
const NOOP_SNAPSHOT_PREFETCH_CANCEL: Kbn04SnapshotPrefetchCancel = () => undefined

async function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (await waitForBrowserSafeTimeout(ms, signal)) return
  throw signal?.reason instanceof Error ? signal.reason : new Error('KBN-04 快照预取已取消')
}

export type FetchKbn04SnapshotOptions = {
  signal?: AbortSignal
  maxWarmupAttempts?: number
  warmupRetryMs?: number
  maxRetryElapsedMs?: number
  retryRandom?: () => number
}

async function fetchKbn04SnapshotWithWarmup(
  routeId: string,
  options: FetchKbn04SnapshotOptions = {},
): Promise<DashboardSnapshotResult<unknown>> {
  const configuredMaxAttempts = options.maxWarmupAttempts ?? KBN04_SNAPSHOT_WARMUP_MAX_ATTEMPTS
  const maxAttempts = Number.isFinite(configuredMaxAttempts) && configuredMaxAttempts >= 0
    ? Math.floor(configuredMaxAttempts)
    : 0
  const maxElapsedMs = options.maxRetryElapsedMs ?? DEFAULT_SNAPSHOT_RETRY_BUDGET_MS
  let retryStartedAtMs: number | null = null
  let retryCount = 0

  while (true) {
    if (options.signal?.aborted) {
      throw options.signal.reason instanceof Error
        ? options.signal.reason
        : new Error('KBN-04 快照预取已取消')
    }

    const result = await fetchDashboardSnapshot<unknown>(KBN04_DASHBOARD_CODE, routeId)
    if (result.data !== null) return result
    if (!result.error || !isSnapshotRetryable(result.error) || retryCount >= maxAttempts) return result

    retryStartedAtMs ??= Date.now()
    const nowMs = Date.now()
    if (snapshotRetryBudgetExpired(retryStartedAtMs, nowMs, maxElapsedMs)) return result

    const retryDelayMs = snapshotRetryDelayMs(
      result.error,
      retryCount,
      options.retryRandom,
      options.warmupRetryMs,
    )
    const elapsedMs = Math.max(0, nowMs - retryStartedAtMs)
    const remainingMs = Math.max(0, maxElapsedMs - elapsedMs)
    await sleep(Math.min(retryDelayMs, remainingMs), options.signal)
    if (snapshotRetryBudgetExpired(retryStartedAtMs, Date.now(), maxElapsedMs)) return result
    retryCount += 1
  }
}

/** Portal 确认筛选后后台预热 KBN-04 快照，减少打开看板时的 DATA_WARMING_UP 等待。 */
export function prefetchKbn04Snapshot(routeId: string): Kbn04SnapshotPrefetchCancel {
  const key = routeId.trim()
  if (!key) return NOOP_SNAPSHOT_PREFETCH_CANCEL
  if (activeSnapshotPrefetch?.routeId === key && !activeSnapshotPrefetch.controller.signal.aborted) {
    return activeSnapshotPrefetch.cancel
  }

  activeSnapshotPrefetch?.cancel()
  const controller = new AbortController()
  const cancel: Kbn04SnapshotPrefetchCancel = () => {
    if (!controller.signal.aborted) {
      controller.abort(new Error('KBN-04 快照预取已取消'))
    }
    if (activeSnapshotPrefetch === entry) activeSnapshotPrefetch = null
  }
  const entry: ActiveKbn04SnapshotPrefetch = { routeId: key, controller, cancel }
  activeSnapshotPrefetch = entry

  void fetchKbn04SnapshotWithWarmup(key, {
    signal: controller.signal,
    maxWarmupAttempts: KBN04_SNAPSHOT_WARMUP_MAX_ATTEMPTS,
  })
    .then(() => undefined)
    .catch(() => undefined)
    .finally(() => {
      if (activeSnapshotPrefetch === entry) activeSnapshotPrefetch = null
    })
  return cancel
}
