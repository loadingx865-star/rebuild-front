import axios from 'axios'
import { getAuthCacheNamespace, onAuthCacheSessionChange } from '@/security/authCacheSession'
import {
  clearPersistedKbn01Routes,
  isKbn01RoutesPersistenceFresh,
  readPersistedKbn01Routes,
  shouldBackgroundRefreshKbn01Routes,
  writePersistedKbn01Routes,
} from '@/api/kbn01RoutesPersistence'
import {
  buildKbn01RoutesCacheIdentity,
  buildKbn01RoutesQueryString,
  normalizeKbn01RoutesBigsscode,
  normalizeKbn01RoutesFields,
  type Kbn01RoutesScope,
} from '@/api/kbn01RoutesScope'
import { isSnapshotRetryable } from '@/api/dashboardSnapshots'
import { encodeRouteId } from '@/api/routeIdPath'
import { httpClient } from '@/utils/request'
import {
  DEFAULT_SNAPSHOT_RETRY_BUDGET_MS,
  normalizeSnapshotRetryAfterMs,
  snapshotRetryBudgetExpired,
  snapshotRetryDelayMs,
  scheduleBrowserSafeTimeout,
} from '@/utils/dashboardSnapshotRetry'
import { DASHBOARD_HTTP_TIMEOUT_MS } from '@/config/dashboardRefresh'
import { normalizeKbn01Routes } from '@/utils/smtRouteMetadata'
import { formatUserFacingFilterError } from '@/utils/userFacingError'
import type {
  Kbn01ApiError,
  Kbn01ApiResult,
  Kbn01RouteOption,
  Kbn01Snapshot,
  Kbn01UnavailableCode,
} from '@/types/kbn01'

const KBN01_API_PREFIX = '/v1/kbn01'

interface CachedSnapshot {
  etag?: string
  data: Kbn01Snapshot
}

const snapshotCache = new Map<string, CachedSnapshot>()
type SnapshotRead = {
  controller: AbortController
  promise: Promise<Kbn01ApiResult<Kbn01Snapshot>>
  consumers: number
}
const snapshotInflight = new Map<string, SnapshotRead>()
type SnapshotWaiter = (result: Kbn01ApiResult<Kbn01Snapshot>) => void
// Only active retry waits subscribe; completed responses are never retained here.
const snapshotWaiters = new Map<string, Set<SnapshotWaiter>>()

type RoutesCacheEntry = {
  data: Kbn01RouteOption[]
  fetchedAt: number
  etag?: string
}

/**
 * 授权路由缓存按 `namespace + bigsscode 切片 + fields 投影` 分区。
 * 全量身份（无 bigsscode / 无 fields）与既有行为完全一致。
 */
const routesCaches = new Map<string, RoutesCacheEntry>()
const routesInflight = new Map<string, Promise<Kbn01ApiResult<Kbn01RouteOption[]>>>()
const routesPersistenceHydration = new Map<string, Promise<void>>()
const routesBackgroundRefreshInflight = new Map<string, Promise<void>>()
/** One controller per active slice so a session change cancels every in-flight request. */
const routesControllers = new Set<AbortController>()
const ROUTES_CACHE_TTL_MS = 120_000
let cacheEpoch = 0
let cacheNamespace = getAuthCacheNamespace()
onAuthCacheSessionChange(invalidateKbn01RoutesCache)

function sessionChangedResult<T>(): Kbn01ApiResult<T> {
  return { status: 0, data: null, error: { code: 'LOAD_CANCELLED', message: '请求所属会话已变更' } }
}

function routesCacheKey(
  namespace: string,
  scope: Kbn01RoutesScope,
): string {
  return buildKbn01RoutesCacheIdentity(namespace, scope.bigsscode, scope.fields)
}

function routesCacheResult(entry: RoutesCacheEntry): Kbn01ApiResult<Kbn01RouteOption[]> {
  return {
    status: 200,
    data: entry.data,
    error: null,
    ...(entry.etag ? { etag: entry.etag } : {}),
  }
}

function primeRoutesCache(
  key: string,
  routes: readonly Kbn01RouteOption[],
  fetchedAt = Date.now(),
  etag?: string,
): void {
  routesCaches.set(key, {
    data: normalizeKbn01Routes(routes),
    fetchedAt,
    ...(etag ? { etag } : {}),
  })
}

export function primeKbn01RoutesCache(
  routes: readonly Kbn01RouteOption[],
  fetchedAt = Date.now(),
  etag?: string,
  scope: Kbn01RoutesScope = {},
): void {
  getAuthCacheNamespace()
  const key = routesCacheKey(cacheNamespace, scope)
  const normalized = normalizeKbn01Routes(routes)
  primeRoutesCache(key, normalized, fetchedAt, etag)
  const namespace = cacheNamespace
  const epoch = cacheEpoch
  void writePersistedKbn01Routes(
    normalized,
    fetchedAt,
    namespace,
    () => epoch === cacheEpoch && getAuthCacheNamespace() === namespace,
    scope,
  ).catch(() => undefined)
}

export function invalidateKbn01RoutesCache(): void {
  const previousNamespace = cacheNamespace
  cacheNamespace = getAuthCacheNamespace()
  cacheEpoch += 1
  for (const controller of routesControllers) controller.abort()
  routesControllers.clear()
  routesInflight.clear()
  routesBackgroundRefreshInflight.clear()
  routesPersistenceHydration.clear()
  routesCaches.clear()
  snapshotCache.clear()
  for (const read of snapshotInflight.values()) read.controller.abort()
  snapshotInflight.clear()
  for (const waiters of snapshotWaiters.values()) {
    for (const notify of waiters) notify(sessionChangedResult())
  }
  snapshotWaiters.clear()
  activeSnapshotPrefetch?.cancel()
  void clearPersistedKbn01Routes(previousNamespace).catch(() => undefined)
}

function isMemoryRoutesCacheFresh(entry: RoutesCacheEntry | undefined, now: number): boolean {
  return Boolean(entry && now - entry.fetchedAt < ROUTES_CACHE_TTL_MS)
}

async function hydrateRoutesCacheFromPersistence(
  key: string,
  namespace: string,
  epoch: number,
  scope: Kbn01RoutesScope,
): Promise<boolean> {
  const persisted = await readPersistedKbn01Routes(namespace, scope)
  getAuthCacheNamespace()
  if (epoch !== cacheEpoch || !persisted) return false
  // A force read may have completed while IndexedDB was opening; never overwrite it.
  if (routesCaches.has(key)) return false
  const now = Date.now()
  if (!isKbn01RoutesPersistenceFresh(persisted.fetchedAt, now)) {
    void clearPersistedKbn01Routes(namespace, scope).catch(() => undefined)
    return false
  }
  primeRoutesCache(key, persisted.routes, persisted.fetchedAt)
  return true
}

async function ensureRoutesCacheHydrated(
  key: string,
  namespace: string,
  epoch: number,
  scope: Kbn01RoutesScope,
): Promise<void> {
  getAuthCacheNamespace()
  if (routesCaches.has(key)) return
  let hydration = routesPersistenceHydration.get(key)
  if (!hydration) {
    hydration = hydrateRoutesCacheFromPersistence(key, namespace, epoch, scope)
      .then(() => undefined)
      .finally(() => {
        if (routesPersistenceHydration.get(key) === hydration) routesPersistenceHydration.delete(key)
      })
    routesPersistenceHydration.set(key, hydration)
  }
  await hydration
}

function scheduleBackgroundRoutesRefresh(scope: Kbn01RoutesScope): void {
  const key = routesCacheKey(cacheNamespace, scope)
  if (routesBackgroundRefreshInflight.has(key) || routesInflight.has(key)) return
  const task = fetchKbn01Routes({ force: true, ...scope })
    .then(() => undefined)
    .catch(() => undefined)
    .finally(() => {
      if (routesBackgroundRefreshInflight.get(key) === task) routesBackgroundRefreshInflight.delete(key)
    })
  routesBackgroundRefreshInflight.set(key, task)
}

function maybeScheduleBackgroundRoutesRefresh(
  fetchedAt: number,
  scope: Kbn01RoutesScope,
): void {
  if (shouldBackgroundRefreshKbn01Routes(fetchedAt, Date.now(), ROUTES_CACHE_TTL_MS)) {
    scheduleBackgroundRoutesRefresh(scope)
  }
}

/**
 * 登录后静默预热：无参不再预取全量目录（避免登录即拉 9.7MB）；
 * 传入 bigsscode 时只预热该切片。
 */
export function prefetchKbn01Routes(bigsscode?: string): void {
  const scope = normalizeKbn01RoutesBigsscode(bigsscode)
  if (!scope) return
  void (async () => {
    getAuthCacheNamespace()
    const epoch = cacheEpoch
    const namespace = cacheNamespace
    const slice: Kbn01RoutesScope = { bigsscode: scope }
    const key = routesCacheKey(namespace, slice)
    await ensureRoutesCacheHydrated(key, namespace, epoch, slice)
    if (epoch !== cacheEpoch) return
    if (isMemoryRoutesCacheFresh(routesCaches.get(key), Date.now())) return
    await fetchKbn01Routes(slice)
  })().catch(() => undefined)
}

/** 从 IndexedDB 恢复全量内存缓存，供筛选面板秒开。 */
export async function hydrateKbn01RoutesFromPersistence(): Promise<boolean> {
  getAuthCacheNamespace()
  const epoch = cacheEpoch
  const namespace = cacheNamespace
  const scope: Kbn01RoutesScope = {}
  const key = routesCacheKey(namespace, scope)
  await ensureRoutesCacheHydrated(key, namespace, epoch, scope)
  return routesCaches.has(key)
}

function resolveKbn01TransportError(error: unknown, status = -1): Kbn01ApiError {
  if (axios.isAxiosError(error)) {
    const httpStatus = error.response?.status ?? status
    if (httpStatus > 0) {
      return normalizeError(error.response?.data, httpStatus, error.response?.headers)
    }
    if (error.code === 'ECONNABORTED') {
      return {
        code: 'REQUEST_TIMEOUT',
        message: '看板数据请求超时，请稍后重试。',
      }
    }
    return {
      code: 'REQUEST_FAILED',
      message: '看板数据请求失败，请稍后重试。',
    }
  }

  return normalizeError(null, -1)
}

async function fetchKbn01RoutesFromNetwork(
  signal: AbortSignal,
  etag?: string,
  scope: Kbn01RoutesScope = {},
): Promise<Kbn01ApiResult<Kbn01RouteOption[]>> {
  try {
    const response = await httpClient.get(
      `${KBN01_API_PREFIX}/routes${buildKbn01RoutesQueryString(scope.bigsscode, scope.fields)}`,
      {
        signal,
        timeout: DASHBOARD_HTTP_TIMEOUT_MS,
        headers: {
          'Cache-Control': 'no-cache',
          ...(etag ? { 'If-None-Match': etag } : {}),
        },
        validateStatus: (status) => status === 200 || status === 304,
      },
    )
    const headers = response.headers as unknown as { get?: unknown; [key: string]: unknown }
    const responseEtag = typeof headers.get === 'function'
      ? (headers.get as (name: string) => unknown)('etag')
      : headers.etag ?? headers.ETag
    const nextEtag = typeof responseEtag === 'string' ? responseEtag : etag
    if (response.status === 304) {
      return { status: 304, data: null, error: null, ...(nextEtag ? { etag: nextEtag } : {}), notModified: true }
    }
    const result = unwrapKbn01RoutesPayload(response.status, response.data)
    return nextEtag ? { ...result, etag: nextEtag } : result
  } catch (error: unknown) {
    if (axios.isAxiosError(error)) {
      const status = error.response?.status ?? -1
      return {
        status,
        data: null,
        error: resolveKbn01TransportError(error, status),
      }
    }

    return {
      status: -1,
      data: null,
      error: resolveKbn01TransportError(error),
    }
  }
}

function readErrorFields(payload: unknown): {
  code?: string
  retryAfterMs?: number
} {
  if (!payload || typeof payload !== 'object') return {}
  const source = payload as Record<string, unknown>
  const code = source.code
  return {
    code:
      typeof code === 'string'
        ? code
        : typeof code === 'number' && Number.isFinite(code)
          ? String(code)
          : undefined,
    retryAfterMs: normalizeSnapshotRetryAfterMs(payload),
  }
}

function isKbn01NotDeployed(status: number, code?: string): boolean {
  return status === 404 || code === 'KBN01D_NOT_DEPLOYED'
}

function normalizeError(payload: unknown, status: number, headers?: unknown): Kbn01ApiError {
  const source = readErrorFields(payload)
  const retryable = source.code
    ? isSnapshotRetryable({ code: source.code, message: '' })
    : false
  const code = status === 401
    ? 'AUTHENTICATION_REQUIRED'
    : status === 403
      ? 'FORBIDDEN'
      : retryable
        ? source.code!
        : 'REQUEST_FAILED'
  // 用户可见文案统一走 formatUserFacingFilterError。
  // 例外：**预热态**（retryable）保留独立语义 —— 它不是错误，不能并成「服务暂不可用」，
  // 否则现场会把「数据在准备」误判成故障。
  const message = status === 404 || isKbn01NotDeployed(status, source.code)
    ? formatUserFacingFilterError({ source: 'kbn01-routes', status: 404, detail: source.code })
    : retryable
      ? '数据准备中，请稍后重试'
      : formatUserFacingFilterError({
          source: 'kbn01-routes',
          status,
          // 注意：`source` 的类型是 `{ code?, retryAfterMs? }`，**没有** message 字段。
          detail: source.code,
        })

  return {
    code,
    message,
    retryAfterMs: normalizeSnapshotRetryAfterMs(payload, headers),
  }
}

function isSuccessfulEnvelopeCode(code: unknown): boolean {
  return code === undefined || code === null || code === 0 || code === 200 || code === '0' || code === '200'
}

function unwrapKbn01RoutesPayload(status: number, payload: unknown): Kbn01ApiResult<Kbn01RouteOption[]> {
  if (Array.isArray(payload)) {
    return { status, data: normalizeKbn01Routes(payload), error: null }
  }

  if (payload && typeof payload === 'object' && 'data' in payload) {
    const record = payload as { data?: unknown; code?: unknown }
    if (isSuccessfulEnvelopeCode(record.code)) {
      return {
        status,
        data: Array.isArray(record.data) ? normalizeKbn01Routes(record.data) : null,
        error: null,
      }
    }
    return {
      status: typeof record.code === 'number' ? record.code : status,
      data: null,
      error: normalizeError(payload, status),
    }
  }

  return {
    status,
    data: null,
    error: normalizeError(payload, status),
  }
}

export type FetchKbn01RoutesOptions = {
  force?: boolean
  signal?: AbortSignal
  /** 账套切片；空串/未传 = 全量。 */
  bigsscode?: string
  /** 字段投影；去重排序后作为缓存身份的一部分，未传 = 默认完整字段集。 */
  fields?: readonly string[]
}

/** Let one consumer cancel its wait without aborting the shared in-flight request. */
function awaitWithAbort<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T | null> {
  if (!signal) return promise
  if (signal.aborted) return Promise.resolve(null)
  return new Promise((resolve, reject) => {
    const aborted = (): void => resolve(null)
    signal.addEventListener('abort', aborted, { once: true })
    promise.then(
      (value) => { signal.removeEventListener('abort', aborted); resolve(value) },
      (error: unknown) => { signal.removeEventListener('abort', aborted); reject(error) },
    )
  })
}

/** GET /api/v1/kbn01/routes via the shared Bearer-token httpClient. */
export async function fetchKbn01Routes(
  options: FetchKbn01RoutesOptions = {},
): Promise<Kbn01ApiResult<Kbn01RouteOption[]>> {
  getAuthCacheNamespace()
  const epoch = cacheEpoch
  const namespace = cacheNamespace
  const scope: Kbn01RoutesScope = {
    bigsscode: normalizeKbn01RoutesBigsscode(options.bigsscode),
    fields: normalizeKbn01RoutesFields(options.fields),
  }
  const key = routesCacheKey(namespace, scope)
  if (options.signal?.aborted) return sessionChangedResult()
  if (!options.force) {
    await ensureRoutesCacheHydrated(key, namespace, epoch, scope)
    if (epoch !== cacheEpoch || options.signal?.aborted) return sessionChangedResult()
    const now = Date.now()
    const cached = routesCaches.get(key)
    if (cached && isMemoryRoutesCacheFresh(cached, now)) {
      return routesCacheResult(cached)
    }
    if (cached && isKbn01RoutesPersistenceFresh(cached.fetchedAt, now)) {
      maybeScheduleBackgroundRoutesRefresh(cached.fetchedAt, scope)
      return routesCacheResult(cached)
    }
  }

  const inflight = routesInflight.get(key)
  if (inflight) {
    const shared = await awaitWithAbort(inflight, options.signal)
    return shared ?? sessionChangedResult()
  }

  const controller = new AbortController()
  routesControllers.add(controller)
  const cachedBeforeRequest = routesCaches.get(key)
  const requestEtag = !options.force ? cachedBeforeRequest?.etag : undefined
  const task = (async () => {
    // 与 /v1/dashboards/*/routes 一致：DATA_WARMING_UP 按服务端建议间隔有界轮询，
    // 超时后保留预热态错误（文案「数据准备中，请稍后重试」），不并成「加载失败」。
    async function readRoutes(): Promise<Kbn01ApiResult<Kbn01RouteOption[]>> {
      const result = await fetchKbn01RoutesFromNetwork(controller.signal, requestEtag, scope)
      getAuthCacheNamespace()
      if (epoch !== cacheEpoch || controller.signal.aborted) return sessionChangedResult()
      if (result.status !== 304 || !result.notModified) return result
      const local = routesCaches.get(key)
      if (local) return { ...result, data: local.data }
      // A 304 without a local copy: retry once without the conditional header.
      return fetchKbn01RoutesFromNetwork(controller.signal, undefined, scope)
    }
    let result = await readRoutes()
    const warmingStartedAt = Date.now()
    const KBN01_ROUTES_WARMING_BUDGET_MS = 20_000
    while (
      result.error?.code === 'DATA_WARMING_UP'
      && !controller.signal.aborted
      && Date.now() - warmingStartedAt < KBN01_ROUTES_WARMING_BUDGET_MS
    ) {
      const retryAfterMs = Math.min(Math.max(result.error.retryAfterMs ?? 2000, 1000), 10_000)
      await new Promise((resolve) => window.setTimeout(resolve, retryAfterMs))
      if (controller.signal.aborted) break
      result = await readRoutes()
    }
    getAuthCacheNamespace()
    if (epoch !== cacheEpoch || controller.signal.aborted) return sessionChangedResult<Kbn01RouteOption[]>()
    if (result.data) {
      const fetchedAt = Date.now()
      primeRoutesCache(key, result.data, fetchedAt, result.etag)
      void writePersistedKbn01Routes(
        result.data,
        fetchedAt,
        namespace,
        () => epoch === cacheEpoch && getAuthCacheNamespace() === namespace,
        scope,
      ).catch(() => undefined)
    }
    return result
  })().finally(() => {
    if (routesInflight.get(key) === task) routesInflight.delete(key)
    routesControllers.delete(controller)
  })
  routesInflight.set(key, task)

  const shared = await awaitWithAbort(task, options.signal)
  return shared ?? sessionChangedResult()
}

/** 兼容旧调用方的次数上限；共享五分钟预算仍是首要边界。 */
export const KBN01_SNAPSHOT_WARMUP_MAX_ATTEMPTS = 150
const DEFAULT_KBN01_WARMUP_MAX_ATTEMPTS = KBN01_SNAPSHOT_WARMUP_MAX_ATTEMPTS

export type Kbn01SnapshotPrefetchCancel = () => void

type ActiveKbn01SnapshotPrefetch = {
  routeId: string
  controller: AbortController
  cancel: Kbn01SnapshotPrefetchCancel
}

let activeSnapshotPrefetch: ActiveKbn01SnapshotPrefetch | null = null
const NOOP_SNAPSHOT_PREFETCH_CANCEL: Kbn01SnapshotPrefetchCancel = () => undefined

/** 在 Portal 选完线体后后台预热快照，减少打开看板时的 DATA_WARMING_UP 等待。 */
export function prefetchKbn01Snapshot(routeId: string): () => void {
  const key = routeId.trim()
  if (!key) return NOOP_SNAPSHOT_PREFETCH_CANCEL
  if (activeSnapshotPrefetch?.routeId === key && !activeSnapshotPrefetch.controller.signal.aborted) {
    return activeSnapshotPrefetch.cancel
  }

  activeSnapshotPrefetch?.cancel()
  const controller = new AbortController()
  const cancel: Kbn01SnapshotPrefetchCancel = () => {
    if (!controller.signal.aborted) {
      controller.abort(new Error('KBN-01 快照预取已取消'))
    }
    if (activeSnapshotPrefetch === entry) activeSnapshotPrefetch = null
  }
  const entry: ActiveKbn01SnapshotPrefetch = { routeId: key, controller, cancel }
  activeSnapshotPrefetch = entry

  void fetchKbn01Snapshot(key, {
    signal: controller.signal,
    maxWarmupAttempts: KBN01_SNAPSHOT_WARMUP_MAX_ATTEMPTS,
  })
    .then(() => undefined)
    .catch(() => undefined)
    .finally(() => {
      if (activeSnapshotPrefetch === entry) activeSnapshotPrefetch = null
    })
  return cancel
}

function snapshotReadKey(routeId: string, force: boolean): string {
  return JSON.stringify([cacheNamespace, cacheEpoch, routeId, force])
}

function waitForSnapshotRetry(
  key: string,
  ms: number,
  signal?: AbortSignal,
): Promise<Kbn01ApiResult<Kbn01Snapshot> | null> {
  return new Promise((resolve, reject) => {
    const waiters = snapshotWaiters.get(key) ?? new Set<SnapshotWaiter>()
    let settled = false
    let cancelTimer = (): void => undefined
    const cleanup = (): boolean => {
      if (settled) return false
      settled = true
      cancelTimer()
      signal?.removeEventListener('abort', cancelled)
      waiters.delete(notify)
      if (waiters.size === 0 && snapshotWaiters.get(key) === waiters) snapshotWaiters.delete(key)
      return true
    }
    const notify: SnapshotWaiter = (result) => { if (cleanup()) resolve(result) }
    const cancelled = (): void => {
      if (cleanup()) reject(signal?.reason instanceof Error ? signal.reason : new Error('KBN-01 快照请求已取消'))
    }
    if (signal?.aborted) {
      cancelled()
      return
    }
    waiters.add(notify)
    snapshotWaiters.set(key, waiters)
    signal?.addEventListener('abort', cancelled, { once: true })
    cancelTimer = scheduleBrowserSafeTimeout(() => { if (cleanup()) resolve(null) }, ms)
  })
}

export type FetchKbn01SnapshotOptions = {
  signal?: AbortSignal
  maxWarmupAttempts?: number
  warmupRetryMs?: number
  maxRetryElapsedMs?: number
  retryRandom?: () => number
  onWarmupAttempt?: (attempt: number, maxAttempts: number) => void
  /** Skip the ETag condition so the backend receives an unconditional read. */
  force?: boolean
}

async function fetchKbn01SnapshotFromNetwork(routeId: string, signal: AbortSignal, force = false): Promise<Kbn01ApiResult<Kbn01Snapshot>> {
  getAuthCacheNamespace()
  const epoch = cacheEpoch
  const cached = snapshotCache.get(routeId)

  try {
    const response = await httpClient.get<Kbn01Snapshot>(
      `${KBN01_API_PREFIX}/snapshots/${encodeRouteId(routeId)}`,
      {
        // A poll must reach the backend: a fresh private HTTP cache entry can
        // otherwise answer locally and prevent the selected route's due refill.
        headers: {
          'Cache-Control': 'no-cache',
          ...(cached?.etag && !force ? { 'If-None-Match': cached.etag } : {}),
        },
        signal,
        timeout: DASHBOARD_HTTP_TIMEOUT_MS,
        validateStatus: (status) => status === 200 || status === 304,
      },
    )

    getAuthCacheNamespace()
    if (epoch !== cacheEpoch || signal?.aborted) return sessionChangedResult()
    if (response.status === 304) {
      if (cached) {
        return {
          status: 304,
          data: cached.data,
          error: null,
          etag: cached.etag,
          notModified: true,
        }
      }

      return {
        status: 304,
        data: null,
        error: { code: 'CACHE_MISS', message: 'Server returned 304 without a cached snapshot' },
        notModified: true,
      }
    }

    const headers = response.headers as unknown as { get?: unknown; [key: string]: unknown }
    const responseEtag = typeof headers.get === 'function'
      ? (headers.get as (name: string) => unknown)('etag')
      : headers.etag ?? headers.ETag
    const etag = typeof responseEtag === 'string' ? responseEtag : undefined
    snapshotCache.set(routeId, { data: response.data, etag })
    return { status: response.status, data: response.data, error: null, etag }
  } catch (error: unknown) {
    if (axios.isAxiosError(error)) {
      const status = error.response?.status ?? -1
      return {
        status,
        data: null,
        error: resolveKbn01TransportError(error, status),
      }
    }

    return {
      status: -1,
      data: null,
      error: resolveKbn01TransportError(error),
    }
  }
}

/** Share only an in-progress authorized read; subsequent reads still validate the ETag at the server. */
function fetchKbn01SnapshotOnce(routeId: string, options: FetchKbn01SnapshotOptions = {}): Promise<Kbn01ApiResult<Kbn01Snapshot>> {
  getAuthCacheNamespace()
  const signal = options.signal
  const force = options.force === true
  const inflightKey = snapshotReadKey(routeId, force)
  if (signal?.aborted) return Promise.resolve(sessionChangedResult())
  let read = snapshotInflight.get(inflightKey)
  if (!read) {
    const controller = new AbortController()
    const next: SnapshotRead = {
      controller,
      consumers: 0,
      promise: fetchKbn01SnapshotFromNetwork(routeId, controller.signal, force)
        .then((result) => {
          if (!result.error && result.data != null && (result.status === 200 || result.status === 304)) {
            for (const notify of snapshotWaiters.get(inflightKey) ?? []) notify(result)
          }
          return result
        })
        .finally(() => {
          if (snapshotInflight.get(inflightKey) === next) snapshotInflight.delete(inflightKey)
        }),
    }
    read = next
    snapshotInflight.set(inflightKey, next)
  }
  const shared = read
  shared.consumers += 1
  return new Promise((resolve, reject) => {
    let settled = false
    const release = (): boolean => {
      if (settled) return false
      settled = true
      signal?.removeEventListener('abort', cancelled)
      shared.consumers -= 1
      if (shared.consumers === 0 && snapshotInflight.get(inflightKey) === shared) {
        snapshotInflight.delete(inflightKey)
        shared.controller.abort()
      }
      return true
    }
    const cancelled = (): void => {
      if (release()) resolve(sessionChangedResult())
    }
    signal?.addEventListener('abort', cancelled, { once: true })
    shared.promise.then(
      (result) => { if (release()) resolve(result) },
      (error: unknown) => { if (release()) reject(error) },
    )
  })
}

/**
 * GET /api/v1/kbn01/snapshots/{routeId}. The shared httpClient supplies the
 * stored Bearer token; using it here also lets the client retain ETag/304.
 * DATA_WARMING_UP 时按 Retry-After / retryAfterMillis 自动轮询，与其他看板一致。
 */
export async function fetchKbn01Snapshot(
  routeId: string,
  options: FetchKbn01SnapshotOptions = {},
): Promise<Kbn01ApiResult<Kbn01Snapshot>> {
  const namespace = getAuthCacheNamespace()
  const epoch = cacheEpoch
  const inflightKey = snapshotReadKey(routeId, options.force === true)
  const configuredMaxAttempts = options.maxWarmupAttempts ?? DEFAULT_KBN01_WARMUP_MAX_ATTEMPTS
  const maxAttempts = Number.isFinite(configuredMaxAttempts) && configuredMaxAttempts >= 0
    ? Math.floor(configuredMaxAttempts)
    : 0
  const maxElapsedMs = options.maxRetryElapsedMs ?? DEFAULT_SNAPSHOT_RETRY_BUDGET_MS
  let retryStartedAtMs: number | null = null
  let retryCount = 0

  while (true) {
    if (getAuthCacheNamespace() !== namespace || epoch !== cacheEpoch) return sessionChangedResult()
    if (options.signal?.aborted) {
      throw options.signal.reason instanceof Error
        ? options.signal.reason
        : new Error('KBN-01 快照请求已取消')
    }

    const result = await fetchKbn01SnapshotOnce(routeId, options)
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
    options.onWarmupAttempt?.(retryCount + 1, maxAttempts)
    if (getAuthCacheNamespace() !== namespace || epoch !== cacheEpoch) return sessionChangedResult()
    const delivered = await waitForSnapshotRetry(inflightKey, Math.min(retryDelayMs, remainingMs), options.signal)
    if (getAuthCacheNamespace() !== namespace || epoch !== cacheEpoch) return sessionChangedResult()
    if (snapshotRetryBudgetExpired(retryStartedAtMs, Date.now(), maxElapsedMs)) return result
    if (delivered) {
      if (options.signal?.aborted) {
        throw options.signal.reason instanceof Error ? options.signal.reason : new Error('KBN-01 快照请求已取消')
      }
      return delivered
    }
    retryCount += 1
  }
}

export function isKbn01UnavailableCode(code: string | undefined): code is Kbn01UnavailableCode {
  return code === 'DATA_WARMING_UP' || code === 'DATA_TEMPORARILY_UNAVAILABLE'
}
