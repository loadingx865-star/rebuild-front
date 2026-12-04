import {
  fetchDashboardSnapshot,
  isSnapshotRetryable,
  type DashboardSnapshotResult,
} from './dashboardSnapshots'
import { getCachedDashboardRoutes } from './dashboardFilters'
import { resolveSmtRepairWorkOrderSegcode } from './kbn17SmtRepairWorkOrderPortal'
import { splitSmtRepairFilterSelection } from './kbn17SmtRepairWorkOrderMapping'
import {
  DEFAULT_SNAPSHOT_RETRY_BUDGET_MS,
  snapshotRetryBudgetExpired,
  snapshotRetryDelayMs,
  waitForBrowserSafeTimeout,
} from '@/utils/dashboardSnapshotRetry'

const DASHBOARD_CODE = 'SMT_REPAIR_WORK_ORDER'

export const KBN17_SNAPSHOT_WARMUP_MAX_ATTEMPTS = 30

export type Kbn17SnapshotPrefetchCancel = () => void

type ActiveKbn17SnapshotPrefetch = {
  cacheKey: string
  controller: AbortController
  cancel: Kbn17SnapshotPrefetchCancel
}

let activeSnapshotPrefetch: ActiveKbn17SnapshotPrefetch | null = null
const NOOP_SNAPSHOT_PREFETCH_CANCEL: Kbn17SnapshotPrefetchCancel = () => undefined

function text(value: unknown): string {
  return typeof value === 'string' || typeof value === 'number' ? String(value).trim() : ''
}

function buildPrefetchCacheKey(query: Record<string, unknown>): string {
  const routeId = text(query.routeId)
  if (!routeId) return ''
  const routes = getCachedDashboardRoutes('smt_repair_workorder')
  const segcode = resolveSmtRepairWorkOrderSegcode(query, routes)
  return segcode ? `${routeId}|${segcode}` : routeId
}

function buildSnapshotQueryParams(query: Record<string, unknown>): Record<string, string | undefined> {
  const routes = getCachedDashboardRoutes('smt_repair_workorder')
  const segcode = resolveSmtRepairWorkOrderSegcode(query, routes)
  const projectRaw = text(query.project ?? query.projectCode)
  const projectSelections = splitSmtRepairFilterSelection(projectRaw)
  // Match the dashboard request: never send a comma-separated project code to the API.
  const projectCode = projectSelections.length === 1 ? projectSelections[0] : ''
  const queryParams: Record<string, string | undefined> = {}
  if (segcode) queryParams.segcode = segcode
  if (projectCode) queryParams.projectCode = projectCode
  return queryParams
}

async function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (await waitForBrowserSafeTimeout(ms, signal)) return
  throw signal?.reason instanceof Error ? signal.reason : new Error('KBN-17 快照预取已取消')
}

async function fetchSmtRepairWorkOrderSnapshotWithWarmup(
  query: Record<string, unknown>,
  options: { signal?: AbortSignal; maxWarmupAttempts?: number } = {},
): Promise<DashboardSnapshotResult<Record<string, unknown>>> {
  const routeId = text(query.routeId)
  if (!routeId) {
    return { status: 400, data: null, error: { code: 'ROUTE_ID_REQUIRED', message: '缺少 routeId', status: 400 }, notModified: false }
  }

  const queryParams = buildSnapshotQueryParams(query)
  const fetchOptions = Object.keys(queryParams).length > 0 ? { queryParams } : {}
  const configuredMaxAttempts = options.maxWarmupAttempts ?? KBN17_SNAPSHOT_WARMUP_MAX_ATTEMPTS
  const maxAttempts = Number.isFinite(configuredMaxAttempts) && configuredMaxAttempts >= 0
    ? Math.floor(configuredMaxAttempts)
    : 0
  let retryStartedAtMs: number | null = null
  let retryCount = 0

  while (true) {
    if (options.signal?.aborted) {
      throw options.signal.reason instanceof Error
        ? options.signal.reason
        : new Error('KBN-17 快照预取已取消')
    }

    const result = await fetchDashboardSnapshot<Record<string, unknown>>(
      DASHBOARD_CODE,
      routeId,
      fetchOptions,
    )
    if (result.data !== null) return result
    if (!result.error || !isSnapshotRetryable(result.error) || retryCount >= maxAttempts) return result

    retryStartedAtMs ??= Date.now()
    const nowMs = Date.now()
    if (snapshotRetryBudgetExpired(retryStartedAtMs, nowMs)) return result

    const retryDelayMs = snapshotRetryDelayMs(result.error, retryCount)
    const elapsedMs = Math.max(0, nowMs - retryStartedAtMs)
    const remainingMs = Math.max(0, DEFAULT_SNAPSHOT_RETRY_BUDGET_MS - elapsedMs)
    await sleep(Math.min(retryDelayMs, remainingMs), options.signal)
    if (snapshotRetryBudgetExpired(retryStartedAtMs, Date.now())) return result
    retryCount += 1
  }
}

export type Kbn17SnapshotPrefetchOptions = {
  onPayload?: (payload: Record<string, unknown>) => void
}

/** Portal 确认筛选后后台预热 KBN-17 快照，减少打开看板时的等待。 */
export function prefetchSmtRepairWorkOrderSnapshot(
  query: Record<string, unknown>,
  options: Kbn17SnapshotPrefetchOptions = {},
): Kbn17SnapshotPrefetchCancel {
  const cacheKey = buildPrefetchCacheKey(query)
  if (!cacheKey) return NOOP_SNAPSHOT_PREFETCH_CANCEL
  if (activeSnapshotPrefetch?.cacheKey === cacheKey && !activeSnapshotPrefetch.controller.signal.aborted) {
    return activeSnapshotPrefetch.cancel
  }

  activeSnapshotPrefetch?.cancel()
  const controller = new AbortController()
  const cancel: Kbn17SnapshotPrefetchCancel = () => {
    if (!controller.signal.aborted) {
      controller.abort(new Error('KBN-17 快照预取已取消'))
    }
    if (activeSnapshotPrefetch === entry) activeSnapshotPrefetch = null
  }
  const entry: ActiveKbn17SnapshotPrefetch = { cacheKey, controller, cancel }
  activeSnapshotPrefetch = entry

  void fetchSmtRepairWorkOrderSnapshotWithWarmup(query, {
    signal: controller.signal,
    maxWarmupAttempts: KBN17_SNAPSHOT_WARMUP_MAX_ATTEMPTS,
  })
    .then((result) => {
      if (result.data && options.onPayload) options.onPayload(result.data)
    })
    .catch(() => undefined)
    .finally(() => {
      if (activeSnapshotPrefetch === entry) activeSnapshotPrefetch = null
    })
  return cancel
}
