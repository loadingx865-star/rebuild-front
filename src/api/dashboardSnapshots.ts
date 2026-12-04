import axios from 'axios'
import { getAuthCacheNamespace, onAuthCacheSessionChange } from '@/security/authCacheSession'
import { httpClient, request } from './http'
import { requestFilterOptionListReady } from './filterOptionRequest'
import { normalizeSnapshotRetryAfterMs } from '@/utils/dashboardSnapshotRetry'
import { encodeRouteId } from './routeIdPath'
import { formatUserFacingFilterError } from '@/utils/userFacingError'
import type { KanbanFilterState } from './filterSyncStatus'

export interface DashboardRouteRecord {
  routeId: string
  [key: string]: unknown
}

export interface DashboardApiError {
  code: string
  message: string
  traceId?: string
  timestamp?: string
  status?: number
  retryAfterMs?: number
}

export interface DashboardSnapshotResult<T> {
  status: number
  data: T | null
  error: DashboardApiError | null
  etag?: string
  notModified?: boolean
  /** Backend refresh may still be running while this cache snapshot is readable. */
  refreshing?: boolean
  /**
   * 共享事实快照把源数据时间放在响应头 `X-Kanban-Source-Updated-At`，
   * 部分投影体根节点不重复该字段；保留在结果里供时效判断兜底。
   */
  sourceUpdatedAt?: string
}

interface CachedSnapshot<T> {
  data: T
  etag?: string
}

const ROUTE_CACHE_MS = 60_000
/** 过期路由目录仍可作为 last-good 立即返回，超过该上限才丢弃。 */
const ROUTE_CACHE_MAX_STALE_MS = 30 * 60_000
/** 路由后台重校验失败后的冷却，避免过期后每次调用都打一次后端。 */
const ROUTE_REVALIDATION_COOLDOWN_MS = 30_000
interface CachedRouteDirectory {
  routes: DashboardRouteRecord[]
  state: KanbanFilterState | null
  expiresAt: number
  fetchedAt: number
  /** Validator for the exact URL (including any `fields=` projection) that produced `routes`. */
  etag?: string
}
/** Route directories keyed by auth namespace + dashboard + optional field projection. */
const routeCache = new Map<string, CachedRouteDirectory>()
const inflightRouteRequests = new Map<string, Promise<DashboardRoutesResult<DashboardRouteRecord>>>()
const routeRevalidations = new Map<string, Promise<void>>()
const routeRevalidationCooldownUntil = new Map<string, number>()
/** 每次 clear/force 刷新递增；旧请求完成时不再写回已失效的目录。 */
const routeCacheGenerations = new Map<string, number>()

export interface DashboardRoutesResult<T extends DashboardRouteRecord = DashboardRouteRecord> {
  routes: T[]
  /** Directory completeness reported by the backend; null for legacy responses without the header. */
  state: KanbanFilterState | null
}

export interface DashboardRoutesFetchOptions {
  /**
   * Optional backend projection for `/routes` (sent as `fields=a,b,c`). Omitted or empty
   * keeps the full directory and its original cache identity. The projection is part of the
   * cache key, so a summary response can never satisfy a full-directory reader.
   */
  fields?: readonly string[]
}

/** Stable, order-insensitive projection identity; `[]` is the full directory. */
function canonicalRouteFields(fields?: readonly string[]): string[] {
  if (!fields?.length) return []
  return [...new Set(fields.map((field) => String(field).trim()).filter(Boolean))].sort()
}

function buildRouteCacheKey(namespace: string, dashboardCode: string, fields: string[]): string {
  return namespace + ':' + dashboardCode + (fields.length ? ':fields=' + fields.join(',') : '')
}

function buildDashboardRoutesUrl(dashboardCode: string, fields: string[]): string {
  const base = `/v1/dashboards/${encodeURIComponent(dashboardCode)}/routes`
  return fields.length ? `${base}?fields=${fields.join(',')}` : base
}
const snapshotCache = new Map<string, CachedSnapshot<unknown>>()
// Steel status queries can generate one large snapshot per selected line.
const STENCIL_SNAPSHOT_CACHE_LIMIT = 32
// Paginated details endpoints (e.g. KBN-12 detail table) are ETag-cacheable as well.
const DETAILS_CACHE_LIMIT = 32
const detailsCache = new Map<string, CachedSnapshot<unknown>>()
interface InflightResultRequest {
  controller: AbortController
  promise: Promise<DashboardSnapshotResult<unknown>>
  consumers: number
}
const inflightSnapshotRequests = new Map<string, InflightResultRequest>()
const inflightDetailsRequests = new Map<string, InflightResultRequest>()

function cacheSnapshot(cacheKey: string, value: CachedSnapshot<unknown>, dashboardCode: string): void {
  // Map insertion order is used as a small LRU: refreshing an existing entry
  // moves it to the end, and old route/query payloads are evicted first.
  snapshotCache.delete(cacheKey)
  snapshotCache.set(cacheKey, value)
  if (dashboardCode !== 'STENCIL_STATUS') return
  const limit = STENCIL_SNAPSHOT_CACHE_LIMIT
  const prefix = `${getCacheNamespace()}:${dashboardCode}:`
  const keys = [...snapshotCache.keys()].filter((key) => key.startsWith(prefix))
  while (keys.length > limit) {
    const oldest = keys.shift()
    if (oldest) snapshotCache.delete(oldest)
  }
}

const getCacheNamespace = getAuthCacheNamespace
onAuthCacheSessionChange(() => {
  routeCache.clear()
  routeCacheGenerations.clear()
  routeRevalidations.clear()
  routeRevalidationCooldownUntil.clear()
  inflightRouteRequests.clear()
  snapshotCache.clear()
  for (const entry of inflightSnapshotRequests.values()) entry.controller.abort()
  inflightSnapshotRequests.clear()
  detailsCache.clear()
  for (const entry of inflightDetailsRequests.values()) entry.controller.abort()
  inflightDetailsRequests.clear()
})

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' ? (value as Record<string, unknown>) : {}
}

function readHeader(headers: unknown, name: string): string | undefined {
  const record = asRecord(headers)
  const getter = record.get
  if (typeof getter === 'function') {
    const value = (getter as (this: unknown, header: string) => unknown).call(headers, name)
    return typeof value === 'string' ? value : undefined
  }
  const value = record[name] ?? record[name.toLowerCase()] ?? record[name.toUpperCase()]
  return typeof value === 'string' ? value : undefined
}

function isRefreshingSnapshot(headers: unknown): boolean {
  return readHeader(headers, 'X-Kanban-Refreshing')?.trim().toLowerCase() === 'true'
}

/** 共享事实投影的源数据时间在响应头里；304 时 body 为空，只能从这里取。 */
function readSourceUpdatedAt(headers: unknown): string | undefined {
  return readHeader(headers, 'X-Kanban-Source-Updated-At')?.trim() || undefined
}

function normalizeApiError(payload: unknown, status: number, headers?: unknown): DashboardApiError {
  const source = asRecord(payload)
  const nested = asRecord(source.error)
  const codeValue = source.code ?? nested.code
  const messageValue = source.message ?? source.msg ?? nested.message
  const code = typeof codeValue === 'string' && codeValue.trim()
    ? codeValue
    : status === 202 ? 'DATA_WARMING_UP' : 'REQUEST_FAILED'

  return {
    code,
    message: typeof messageValue === 'string' ? messageValue : '看板数据请求失败',
    traceId: typeof source.traceId === 'string' ? source.traceId : undefined,
    timestamp: typeof source.timestamp === 'string' ? source.timestamp : undefined,
    status,
    retryAfterMs: normalizeSnapshotRetryAfterMs(payload, headers),
  }
}

function text(value: unknown): string {
  return typeof value === 'string' || typeof value === 'number' ? String(value).trim() : ''
}

function normalizeDashboardRoute(route: unknown): DashboardRouteRecord | null {
  if (!route || typeof route !== 'object') return null
  const record = route as Record<string, unknown>
  const routeId = text(record.routeId ?? record.route_id ?? record.id)
  if (!routeId) return null
  const factoryCode = record.factoryCode ?? record.factory_code ?? record.factory
  return {
    ...record,
    routeId,
    ...(factoryCode !== undefined ? { factoryCode } : {}),
    ...(record.bigsscode ?? record.big_sscode ? { bigsscode: text(record.bigsscode ?? record.big_sscode) } : {}),
    ...(record.segcode ?? record.seg_code ? { segcode: text(record.segcode ?? record.seg_code) } : {}),
    ...(record.sscode ?? record.ss_code ? { sscode: text(record.sscode ?? record.ss_code) } : {}),
    ...(record.shiftCode ?? record.shift_code ? { shiftCode: text(record.shiftCode ?? record.shift_code) } : {}),
    ...(record.oracleSourceSystemCode ?? record.oracle_source_system_code ?? record.sourceSystemCode ?? record.source_system_code
      ? {
        oracleSourceSystemCode: text(
          record.oracleSourceSystemCode
          ?? record.oracle_source_system_code
          ?? record.sourceSystemCode
          ?? record.source_system_code,
        ),
      }
      : {}),
  }
}

function serializeSnapshotQueryParams(
  queryParams?: Record<string, string | undefined>,
  preserveRawValues = false,
): string {
  if (!queryParams) return ''
  const entries = Object.entries(queryParams)
    .filter(([, value]) => preserveRawValues ? typeof value === 'string' : Boolean(text(value)))
    .sort(([left], [right]) => left.localeCompare(right))
  if (entries.length === 0) return ''
  return ':' + (preserveRawValues
    ? JSON.stringify(entries)
    : entries.map(([key, value]) => `${key}=${value}`).join('&'))
}

function buildDashboardSnapshotUrl(
  dashboardCode: string,
  routeId: string,
  queryParams?: Record<string, string | undefined>,
): string {
  const base = `/v1/dashboards/${encodeURIComponent(dashboardCode)}/routes/${encodeRouteId(routeId)}/snapshot`
  if (!queryParams) return base
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(queryParams)) {
    if (dashboardCode === 'HMI_WORK_ORDER_WIP') {
      if (typeof value === 'string') search.set(key, value)
      continue
    }
    const trimmed = text(value)
    if (trimmed) search.set(key, trimmed)
  }
  const query = search.toString()
  return query ? `${base}?${query}` : base
}

export async function fetchDashboardRoutes<T extends DashboardRouteRecord = DashboardRouteRecord>(
  dashboardCode: string,
  forceRefresh = false,
  options: DashboardRoutesFetchOptions = {},
): Promise<T[]> {
  return (await fetchDashboardRoutesResult<T>(dashboardCode, forceRefresh, options)).routes
}

/**
 * Route directory including its backend completeness state. A `SYNCING` directory may be
 * partial, so callers must not treat it as an authoritative "no routes" answer.
 */
export async function fetchDashboardRoutesResult<T extends DashboardRouteRecord = DashboardRouteRecord>(
  dashboardCode: string,
  forceRefresh = false,
  options: DashboardRoutesFetchOptions = {},
): Promise<DashboardRoutesResult<T>> {
  const namespace = getCacheNamespace()
  const fields = canonicalRouteFields(options.fields)
  const routeCacheKey = buildRouteCacheKey(namespace, dashboardCode, fields)
  if (!forceRefresh) {
    const cached = routeCache.get(routeCacheKey)
    if (cached && cached.expiresAt > Date.now()) {
      return { routes: cached.routes as T[], state: cached.state }
    }
    if (cached) {
      // 目录已过 60s 新鲜期但仍可作 last-good：立即返回并后台重校验，避免筛选面板
      // 每次打开都阻塞在几百 KB 的 `/routes` 全量请求上。
      const staleMs = Date.now() - cached.fetchedAt
      if (staleMs <= ROUTE_CACHE_MAX_STALE_MS) {
        scheduleRouteRevalidation(dashboardCode, routeCacheKey, fields)
        return { routes: cached.routes as T[], state: cached.state }
      }
      routeCache.delete(routeCacheKey)
    }
  }

  const pending = inflightRouteRequests.get(routeCacheKey)
  if (pending) return pending as Promise<DashboardRoutesResult<T>>
  if (forceRefresh) {
    // 只有真正发起新请求时才让旧请求的完成结果失效；加入已有 in-flight 请求
    // 的强制刷新不能把它标记为过期，否则首个请求的结果会被丢弃。
    bumpRouteCacheGeneration(routeCacheKey)
  }
  const generation = routeCacheGeneration(routeCacheKey)
  const task: Promise<DashboardRoutesResult<DashboardRouteRecord>> = fetchDashboardRoutesOnce(
    dashboardCode, routeCacheKey, namespace, fields, generation,
    () => inflightRouteRequests.get(routeCacheKey) === task,
  )
  inflightRouteRequests.set(routeCacheKey, task)
  try {
    return await task as DashboardRoutesResult<T>
  } finally {
    if (inflightRouteRequests.get(routeCacheKey) === task) inflightRouteRequests.delete(routeCacheKey)
  }
}

function routeCacheGeneration(key: string): number {
  return routeCacheGenerations.get(key) ?? 0
}

function bumpRouteCacheGeneration(key: string): void {
  routeCacheGenerations.set(key, routeCacheGeneration(key) + 1)
}

function scheduleRouteRevalidation(
  dashboardCode: string,
  routeCacheKey: string,
  fields: string[],
): void {
  if (routeRevalidations.has(routeCacheKey)) return
  const cooldownUntil = routeRevalidationCooldownUntil.get(routeCacheKey) ?? 0
  if (cooldownUntil > Date.now()) return
  const task = fetchDashboardRoutesResult(dashboardCode, true, { fields })
    .then(() => undefined)
    .catch((error: unknown) => {
      if (import.meta.env.DEV) {
        console.warn('[dashboard routes] background revalidation failed; keep last-good directory', error)
      }
    })
    .finally(() => {
      // 成功但仍是 SYNCING（未写缓存）时也短暂冷却，避免每次筛选调用都触发全量目录请求。
      routeRevalidationCooldownUntil.set(routeCacheKey, Date.now() + ROUTE_REVALIDATION_COOLDOWN_MS)
      if (routeRevalidations.get(routeCacheKey) === task) routeRevalidations.delete(routeCacheKey)
    })
  routeRevalidations.set(routeCacheKey, task)
}

async function fetchDashboardRoutesOnce(
  dashboardCode: string,
  routeCacheKey: string,
  namespace: string,
  fields: string[],
  cacheGeneration: number,
  isCurrent: () => boolean,
): Promise<DashboardRoutesResult<DashboardRouteRecord>> {

  // The same directory body backs a 304. Keep the exact array identity so a revalidated
  // directory does not reparse or re-render the consumer's route list.
  const cachedDirectory = routeCache.get(routeCacheKey)
  let conditionalEtag = cachedDirectory?.etag
  let response: Awaited<ReturnType<typeof request<DashboardRouteRecord[]>>> | undefined
  // 网关 5xx 快速重试两次（原有行为不变）；202 DATA_WARMING_UP 按服务端建议间隔
  // 有界轮询——与快照管线口径一致：预热是「数据准备中」，不是「筛选加载失败」。
  // 面板打开时后端恰在预热（如 SMT_SUCTION_NOZZLE_USAGE/routes 实测 202 + Retry-After），
  // 在此预算内自动恢复，超时后抛出 DATA_WARMING_UP，文案由 formatUserFacingFilterError 翻译。
  const transientRetryDelaysMs = [1000, 2000]
  const ROUTES_WARMING_BUDGET_MS = 20_000
  let transientAttempt = 0
  let warmingStartedAtMs: number | null = null

  for (;;) {
    if (getCacheNamespace() !== namespace) throw new Error('请求所属会话已变更')
    response = await request<DashboardRouteRecord[]>({
      url: buildDashboardRoutesUrl(dashboardCode, fields),
      method: 'GET',
      ...(conditionalEtag ? { headers: { 'If-None-Match': conditionalEtag } } : {}),
      // A conditional hit has no body; let it resolve as a normal response and reuse the
      // cached array instead of turning 304 into a transport error. Keep every 2xx accepted
      // (202 warming, 5xx retry behavior) exactly as the previous default did.
      validateStatus: (status) => (status >= 200 && status < 300) || status === 304,
    })
    if (getCacheNamespace() !== namespace || !isCurrent()) throw new Error('请求已取消')
    if (response.success && response.code === 304) {
      if (cachedDirectory) {
        const nowMs = Date.now()
        const state = response.filterState ?? cachedDirectory.state
        if (routeCacheGeneration(routeCacheKey) === cacheGeneration) {
          routeCache.set(routeCacheKey, {
            routes: cachedDirectory.routes,
            state,
            expiresAt: nowMs + ROUTE_CACHE_MS,
            fetchedAt: nowMs,
            // A 304 normally repeats the validator; keep the known one if it does not.
            etag: response.etag ?? cachedDirectory.etag,
          })
          routeRevalidationCooldownUntil.delete(routeCacheKey)
        }
        return { routes: cachedDirectory.routes, state }
      }
      // A 304 without a local copy can only happen if the cache was dropped mid-flight.
      // Retry once unconditionally so the caller still receives a body.
      if (conditionalEtag) {
        conditionalEtag = undefined
        continue
      }
    }
    if (response.success && Array.isArray(response.data)) {
      // A cold local route directory answers 200 + SYNCING + empty before its publication.
      // Keep waiting inside the budget instead of treating it as "no authorized routes".
      if (response.filterState === 'SYNCING' && response.data.length === 0) {
        warmingStartedAtMs ??= Date.now()
        if (Date.now() - warmingStartedAtMs >= ROUTES_WARMING_BUDGET_MS) {
          throw Object.assign(new Error('数据准备中，请稍后重试'), {
            code: 'DATA_WARMING_UP',
            state: 'SYNCING',
          })
        }
        const retryAfter = normalizeSnapshotRetryAfterMs(response, undefined) ?? 2000
        await new Promise((resolve) => window.setTimeout(
          resolve, Math.min(Math.max(retryAfter, 1000), 10_000)))
        continue
      }
      break
    }

    // 202 信封在 normalizeSuccess 里是 success=true 但 data=null；错误信封走 errorCode。
    const isWarming = response.code === 202 || response.errorCode === 'DATA_WARMING_UP'
    if (!isWarming && !isRetryableRouteHttpStatus(response.code ?? -1)) break

    let delayMs: number
    if (isWarming) {
      warmingStartedAtMs ??= Date.now()
      if (Date.now() - warmingStartedAtMs >= ROUTES_WARMING_BUDGET_MS) break
      delayMs = Math.min(Math.max(response.retryAfterMillis ?? 2000, 1000), 10_000)
    } else {
      if (transientAttempt >= transientRetryDelaysMs.length) break
      delayMs = transientRetryDelaysMs[transientAttempt]
      transientAttempt += 1
    }
    await new Promise((resolve) => window.setTimeout(resolve, delayMs))
  }
  if (!response || !response.success || !Array.isArray(response.data)) {
    const error = new Error(formatDashboardRoutesError(
      dashboardCode,
      response?.code ?? -1,
      [response?.errorCode, response?.message].filter(Boolean).join(' | ') || '获取看板路由失败',
    ))
    // Preserve transport metadata so callers can distinguish authorization (401/403),
    // deployment (404) and warming states instead of guessing from display text.
    throw Object.assign(error, {
      status: response?.code ?? -1,
      code: response?.errorCode || String(response?.code ?? -1),
      state: response?.filterState ?? null,
      retryAfterMs: response?.retryAfterMillis,
    })
  }

  if (getCacheNamespace() !== namespace) throw new Error('请求所属会话已变更')
  const routes = response.data
    .map((route) => normalizeDashboardRoute(route))
    .filter((route): route is DashboardRouteRecord => route !== null)
  const state = response.filterState ?? null
  // A partial SYNCING directory (some unrelated factory still preparing) is a transient set;
  // do not freeze it for the session, so the next open can pick up the newly published routes.
  const nowMs = Date.now()
  if (state !== 'SYNCING' && routeCacheGeneration(routeCacheKey) === cacheGeneration) {
    routeCache.set(routeCacheKey, {
      routes,
      state,
      expiresAt: nowMs + ROUTE_CACHE_MS,
      fetchedAt: nowMs,
      // Only a full 200 is a new representation; never carry a validator over to new content.
      ...(response.etag ? { etag: response.etag } : {}),
    })
    routeRevalidationCooldownUntil.delete(routeCacheKey)
  }
  return { routes, state }
}

/** Routes already fetched via fetchDashboardRoutes for the current auth scope. */
export function getHttpCachedDashboardRoutes(dashboardCode: string): DashboardRouteRecord[] {
  // Always the full directory: a `fields=` projection is not a substitute for full readers.
  const routeCacheKey = buildRouteCacheKey(getCacheNamespace(), dashboardCode, [])
  const cached = routeCache.get(routeCacheKey)
  if (!cached) return []
  if (Date.now() - cached.fetchedAt > ROUTE_CACHE_MAX_STALE_MS) {
    routeCache.delete(routeCacheKey)
    return []
  }
  return cached.routes
}

export function clearDashboardRouteCache(dashboardCode?: string): void {
  const matches = (key: string) => !dashboardCode
    || key.endsWith(':' + dashboardCode)
    || key.includes(':' + dashboardCode + ':fields=')
  const keys = new Set<string>([
    ...routeCache.keys(),
    ...inflightRouteRequests.keys(),
    ...routeRevalidations.keys(),
    ...routeRevalidationCooldownUntil.keys(),
  ])
  for (const key of keys) {
    if (!matches(key)) continue
    bumpRouteCacheGeneration(key)
    routeCache.delete(key)
    inflightRouteRequests.delete(key)
    routeRevalidations.delete(key)
    routeRevalidationCooldownUntil.delete(key)
  }
}

export type DashboardSnapshotFetchOptions = {
  /** Skip client ETag cache (e.g. manual retry after backend data fix). */
  bypassCache?: boolean
  signal?: AbortSignal
  /** Optional query string params (e.g. KBN-16 segcode / projectCode filters). */
  queryParams?: Record<string, string | undefined>
}

/**
 * Fetch a route-scoped paginated dashboard endpoint (e.g. KBN-12 details page).
 *
 * The endpoint accepts repeated keys (notably `sort`), so callers supply a
 * URLSearchParams instance. Responses are ETag-cached by full URL: polling the
 * same page/sort returns 304 with an empty body instead of re-sending the page.
 */
export async function fetchDashboardRouteEndpoint<T>(
  dashboardCode: string,
  routeId: string,
  endpoint: string,
  query: URLSearchParams,
  options: Pick<DashboardSnapshotFetchOptions, 'signal'> = {},
): Promise<DashboardSnapshotResult<T>> {
  const namespace = getCacheNamespace()
  const normalizedEndpoint = endpoint.replace(/^\/+/, '')
  const base = `/v1/dashboards/${encodeURIComponent(dashboardCode)}/routes/${encodeRouteId(routeId)}/${normalizedEndpoint}`
  const suffix = query.toString()
  const url = suffix ? `${base}?${suffix}` : base
  if (options.signal?.aborted) return cancelledSnapshotResult<T>()
  const cacheKey = namespace + ':' + url
  const cached = detailsCache.get(cacheKey) as CachedSnapshot<T> | undefined

  let entry = inflightDetailsRequests.get(cacheKey)
  if (!entry) {
    const controller = new AbortController()
    const promise = fetchDashboardRouteEndpointOnce<T>(
      url, cached, cacheKey, namespace, controller.signal,
    )
    entry = {
      controller,
      promise: promise as Promise<DashboardSnapshotResult<unknown>>,
      consumers: 0,
    }
    inflightDetailsRequests.set(cacheKey, entry)
    void promise.finally(() => {
      if (inflightDetailsRequests.get(cacheKey) === entry) inflightDetailsRequests.delete(cacheKey)
    })
  }
  entry.consumers += 1
  return waitForSharedSnapshotResult<T>(entry, options.signal, () => {
    entry!.controller.abort()
    if (inflightDetailsRequests.get(cacheKey) === entry) inflightDetailsRequests.delete(cacheKey)
  })
}

function cacheDetailsSnapshot(cacheKey: string, value: CachedSnapshot<unknown>): void {
  detailsCache.delete(cacheKey)
  detailsCache.set(cacheKey, value)
  while (detailsCache.size > DETAILS_CACHE_LIMIT) {
    const oldest = detailsCache.keys().next().value
    if (oldest === undefined) break
    detailsCache.delete(oldest)
  }
}

async function fetchDashboardRouteEndpointOnce<T>(
  url: string,
  cached: CachedSnapshot<T> | undefined,
  cacheKey: string,
  namespace: string,
  signal: AbortSignal,
): Promise<DashboardSnapshotResult<T>> {
  const conditional = cached?.etag ? { 'If-None-Match': cached.etag } : undefined
  try {
    const response = await httpClient.get<T>(url, {
      signal,
      headers: conditional,
      validateStatus: (status) => status === 200 || status === 202 || status === 304,
    })
    if (getCacheNamespace() !== namespace) return cancelledSnapshotResult<T>('请求所属会话已变更')
    if (signal.aborted) return cancelledSnapshotResult<T>()
    if (response.status === 202) {
      return {
        status: 202,
        data: null,
        error: normalizeApiError(response.data, 202, response.headers),
        sourceUpdatedAt: readSourceUpdatedAt(response.headers),
      }
    }
    if (response.status === 304) {
      if (cached) {
        cacheDetailsSnapshot(cacheKey, cached)
        return {
          status: 304,
          data: cached.data,
          error: null,
          etag: cached.etag,
          notModified: true,
          refreshing: isRefreshingSnapshot(response.headers),
          sourceUpdatedAt: readSourceUpdatedAt(response.headers),
        }
      }
      const fallback = await httpClient.get<T>(url, {
        signal,
        validateStatus: (status) => status === 200 || status === 202,
      })
      if (getCacheNamespace() !== namespace || signal.aborted) return cancelledSnapshotResult<T>()
      if (fallback.status === 202) {
        return {
          status: 202,
          data: null,
          error: normalizeApiError(fallback.data, 202, fallback.headers),
          sourceUpdatedAt: readSourceUpdatedAt(fallback.headers),
        }
      }
      const fallbackEtag = readHeader(fallback.headers, 'ETag')
      cacheDetailsSnapshot(cacheKey, { data: fallback.data, etag: fallbackEtag })
      return {
        status: fallback.status,
        data: fallback.data,
        error: null,
        etag: fallbackEtag,
        refreshing: isRefreshingSnapshot(fallback.headers),
        sourceUpdatedAt: readSourceUpdatedAt(fallback.headers),
      }
    }
    const etag = readHeader(response.headers, 'ETag')
    cacheDetailsSnapshot(cacheKey, { data: response.data, etag })
    return {
      status: response.status,
      data: response.data,
      error: null,
      etag,
      refreshing: isRefreshingSnapshot(response.headers),
      sourceUpdatedAt: readSourceUpdatedAt(response.headers),
    }
  } catch (error: unknown) {
    if (signal.aborted || axios.isCancel(error) || getCacheNamespace() !== namespace) {
      return cancelledSnapshotResult<T>()
    }
    if (axios.isAxiosError(error)) {
      return {
        status: error.response?.status ?? -1,
        data: null,
        error: normalizeApiError(
          error.response?.data ?? { code: error.code, message: error.message },
          error.response?.status ?? -1,
          error.response?.headers,
        ),
      }
    }
    return {
      status: -1,
      data: null,
      error: normalizeApiError(
        error instanceof Error ? { code: (error as { code?: string }).code, message: error.message } : null,
        -1,
      ),
    }
  }
}

function cancelledSnapshotResult<T>(message = '请求已取消'): DashboardSnapshotResult<T> {
  return { status: 0, data: null, error: { code: 'LOAD_CANCELLED', message } }
}

/**
 * One shared in-flight request can serve multiple consumers (dashboard view,
 * Portal prefetch, modal preview). Aborting one consumer only detaches that
 * consumer; the underlying request is aborted when the last one leaves.
 */
function waitForSharedSnapshotResult<T>(
  entry: InflightResultRequest,
  signal: AbortSignal | undefined,
  onLastConsumer: () => void,
): Promise<DashboardSnapshotResult<T>> {
  return new Promise((resolve) => {
    let settled = false
    const finish = (result: DashboardSnapshotResult<unknown>): void => {
      if (settled) return
      settled = true
      signal?.removeEventListener('abort', onAbort)
      entry.consumers = Math.max(0, entry.consumers - 1)
      if (entry.consumers === 0) onLastConsumer()
      resolve(result as DashboardSnapshotResult<T>)
    }
    const onAbort = (): void => finish(cancelledSnapshotResult<T>())
    if (signal) {
      if (signal.aborted) {
        finish(cancelledSnapshotResult<T>())
        return
      }
      signal.addEventListener('abort', onAbort, { once: true })
    }
    entry.promise.then(
      (result) => finish(result),
      (error: unknown) => finish({
        status: -1,
        data: null,
        error: {
          code: 'REQUEST_FAILED',
          message: error instanceof Error ? error.message : '看板数据请求失败',
          status: -1,
        },
      }),
    )
  })
}

export type StencilStatusLineRecord = {
  factoryCode: string
  sscode: string
  routeId: string
  workshopName?: string
  workshopDesc?: string
}

export type StencilStatusLineFetchOptions = {
  queryPrefix?: string
  /** Oracle 大线 PARAMALIAS（如「制造六部」），对齐 C# GetSEGDESC。 */
  paramAlias?: string
  /** @deprecated 使用 paramAlias；账套代号会自动映射到大线。 */
  bigsscode?: string
}

export type StencilStatusBigLineRecord = {
  paramCode: string
  paramAlias: string
}

// 暂停状态接口，保留实现供后续恢复；当前筛选使用固定七项。
// export async function fetchStencilStatusStatuses(factoryCode: string): Promise<string[]> {
//   const trimmedFactory = factoryCode.trim().toUpperCase()
//   if (!trimmedFactory) return []
//   const data = await requestFilterOptionList<unknown>({
//     url: `/v1/dashboards/STENCIL_STATUS/factories/${encodeURIComponent(trimmedFactory)}/statuses`,
//     method: 'GET',
//   }, '获取钢网状态列表失败')
//   return [...new Set(data.map(text).filter(Boolean))]
//     .sort((left, right) => left.localeCompare(right, 'zh-CN'))
// }

export async function fetchStencilStatusBigLines(factoryCode: string): Promise<StencilStatusBigLineRecord[]> {
  const trimmedFactory = factoryCode.trim().toUpperCase()
  if (!trimmedFactory) return []

  const loadFromStencil = async (): Promise<StencilStatusBigLineRecord[]> => {
    const data = await requestFilterOptionListReady<StencilStatusBigLineRecord>({
      url: `/v1/dashboards/STENCIL_STATUS/factories/${encodeURIComponent(trimmedFactory)}/big-lines`,
      method: 'GET',
    }, '获取钢网大线列表失败')
    return data.map((row) => {
      const record = asRecord(row)
      return {
        paramCode: text(record.paramCode),
        paramAlias: text(record.paramAlias),
      }
    }).filter((row) => row.paramAlias || row.paramCode)
  }

  const loadFromKbn01Fallback = async (): Promise<StencilStatusBigLineRecord[]> => {
    const data = await requestFilterOptionListReady<StencilStatusBigLineRecord>({
      url: `/v1/kbn01/factories/${encodeURIComponent(trimmedFactory)}/big-lines`,
      method: 'GET',
    }, '获取大线列表失败（KBN-01 回退）')
    return data.map((row) => {
      const record = asRecord(row)
      return {
        paramCode: text(record.paramCode),
        paramAlias: text(record.paramAlias),
      }
    }).filter((row) => row.paramAlias || row.paramCode)
  }

  try {
    return await loadFromStencil()
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    const retryable = /404|未启用|不可用|NOT_FOUND/i.test(message)
    if (!retryable) throw error
    return loadFromKbn01Fallback()
  }
}

export type StencilStatusWorkshopRecord = {
  segcode: string
  segdesc: string
}

export async function fetchStencilStatusWorkshops(
  factoryCode: string,
  paramAlias: string,
): Promise<StencilStatusWorkshopRecord[]> {
  const trimmedFactory = factoryCode.trim().toUpperCase()
  const majorLine = paramAlias.trim()
  if (!trimmedFactory || !majorLine) return []
  const data = await requestFilterOptionListReady<StencilStatusWorkshopRecord>({
    url: `/v1/dashboards/STENCIL_STATUS/factories/${encodeURIComponent(trimmedFactory)}/big-lines/${encodeURIComponent(majorLine)}/workshops`,
    method: 'GET',
  }, '获取钢网车间列表失败')
  return data.map((row) => {
    const record = asRecord(row)
    return {
      segcode: text(record.segcode) || text(record.workshopName),
      segdesc: text(record.segdesc) || text(record.workshopDesc),
    }
  })
}

export async function fetchStencilStatusWorkshopLines(
  factoryCode: string,
  paramAlias: string,
  segcode: string,
  queryPrefix = '',
): Promise<string[]> {
  const trimmedFactory = factoryCode.trim().toUpperCase()
  const majorLine = paramAlias.trim()
  const code = segcode.trim()
  if (!trimmedFactory || !majorLine) return []
  const pathCode = code || '__BLANK__'
  const q = queryPrefix.trim()
  const suffix = q ? `?q=${encodeURIComponent(q)}` : ''
  const data = await requestFilterOptionListReady<StencilStatusLineRecord>({
    url: `/v1/dashboards/STENCIL_STATUS/factories/${encodeURIComponent(trimmedFactory)}/big-lines/${encodeURIComponent(majorLine)}/workshops/${encodeURIComponent(pathCode)}/lines${suffix}`,
    method: 'GET',
  }, '获取钢网线体列表失败')
  return data.map((row) => text(asRecord(row).sscode)).filter(Boolean)
}

export async function fetchStencilStatusLines(
  factoryCode: string,
  options: StencilStatusLineFetchOptions | string = '',
): Promise<StencilStatusLineRecord[]> {
  const trimmedFactory = factoryCode.trim()
  if (!trimmedFactory) return []
  const resolved = typeof options === 'string'
    ? { queryPrefix: options }
    : (options || {})
  const q = text(resolved.queryPrefix)
  const paramAlias = text(resolved.paramAlias)
  const bigsscode = text(resolved.bigsscode)
  const params = new URLSearchParams()
  if (q) params.set('q', q)
  if (paramAlias) params.set('paramAlias', paramAlias)
  else if (bigsscode) params.set('bigsscode', bigsscode)
  const suffix = params.size > 0 ? `?${params.toString()}` : ''
  const data = await requestFilterOptionListReady<StencilStatusLineRecord>({
    url: `/v1/dashboards/STENCIL_STATUS/factories/${encodeURIComponent(trimmedFactory)}/lines${suffix}`,
    method: 'GET',
  }, '获取钢网线体列表失败')
  const rows: StencilStatusLineRecord[] = []
  for (const row of data) {
    const record = asRecord(row)
    const sscode = text(record.sscode)
    if (!sscode) continue
    const mapped: StencilStatusLineRecord = {
      factoryCode: text(record.factoryCode) || trimmedFactory,
      sscode,
      routeId: text(record.routeId),
    }
    const workshopName = text(record.workshopName)
    const workshopDesc = text(record.workshopDesc)
    if (workshopName) mapped.workshopName = workshopName
    if (workshopDesc) mapped.workshopDesc = workshopDesc
    rows.push(mapped)
  }
  return rows
}

export async function fetchDashboardSnapshot<T>(
  dashboardCode: string,
  routeId: string,
  options: DashboardSnapshotFetchOptions = {},
): Promise<DashboardSnapshotResult<T>> {
  const namespace = getCacheNamespace()
  const querySuffix = serializeSnapshotQueryParams(options.queryParams, dashboardCode === 'HMI_WORK_ORDER_WIP')
  const cacheKey = namespace + ':' + dashboardCode + ':' + routeId + querySuffix
  const inflightKey = cacheKey + (options.bypassCache ? ':bypass' : '')
  if (options.signal?.aborted) return cancelledSnapshotResult<T>()

  let entry = inflightSnapshotRequests.get(inflightKey)
  if (!entry) {
    const controller = new AbortController()
    // 共享请求使用内部 signal；任一调用方的取消只解除自己的等待，最后一个消费者
    // 离开时才真正中止网络请求。
    const task = fetchDashboardSnapshotOnce<T>(
      dashboardCode,
      routeId,
      { ...options, signal: controller.signal },
      cacheKey,
      namespace,
    )
    entry = {
      controller,
      promise: task as Promise<DashboardSnapshotResult<unknown>>,
      consumers: 0,
    }
    inflightSnapshotRequests.set(inflightKey, entry)
    void task.finally(() => {
      if (inflightSnapshotRequests.get(inflightKey) === entry) inflightSnapshotRequests.delete(inflightKey)
    })
  }
  entry.consumers += 1
  return waitForSharedSnapshotResult<T>(entry, options.signal, () => {
    entry!.controller.abort()
    if (inflightSnapshotRequests.get(inflightKey) === entry) inflightSnapshotRequests.delete(inflightKey)
  })
}

async function fetchDashboardSnapshotOnce<T>(
  dashboardCode: string,
  routeId: string,
  options: DashboardSnapshotFetchOptions,
  cacheKey: string,
  namespace: string,
): Promise<DashboardSnapshotResult<T>> {
  if (options.bypassCache) {
    snapshotCache.delete(cacheKey)
  }
  const cached = snapshotCache.get(cacheKey) as CachedSnapshot<T> | undefined
  const snapshotUrl = buildDashboardSnapshotUrl(dashboardCode, routeId, options.queryParams)

  try {
    const response = await httpClient.get<T>(
      snapshotUrl,
      {
        signal: options.signal,
        headers: cached?.etag && !options.bypassCache ? { 'If-None-Match': cached.etag } : undefined,
        validateStatus: (status) => status === 200 || status === 202 || status === 304,
      },
    )

    if (getCacheNamespace() !== namespace) return { status: 0, data: null, error: { code: 'LOAD_CANCELLED', message: '请求所属会话已变更' } }
    if (options.signal?.aborted) return { status: 0, data: null, error: { code: 'LOAD_CANCELLED', message: '请求已取消' } }
    if (response.status === 202) {
      return { status: 202, data: null, error: normalizeApiError(response.data, 202, response.headers), sourceUpdatedAt: readSourceUpdatedAt(response.headers) }
    }
    if (response.status === 304) {
      if (cached) {
        cacheSnapshot(cacheKey, cached, dashboardCode)
        return {
          status: 304,
          data: cached.data,
          error: null,
          etag: cached.etag,
          notModified: true,
          refreshing: isRefreshingSnapshot(response.headers),
          sourceUpdatedAt: readSourceUpdatedAt(response.headers),
        }
      }
      // 全屏跳转后 query 参数与 Portal 预览缓存键可能不一致，304 时本地无条目则回退为完整拉取。
      const fallback = await httpClient.get<T>(snapshotUrl, {
        signal: options.signal,
        validateStatus: (status) => status === 200 || status === 202,
      })
      if (getCacheNamespace() !== namespace) return { status: 0, data: null, error: { code: 'LOAD_CANCELLED', message: '请求所属会话已变更' } }
      if (fallback.status === 202) {
        return { status: 202, data: null, error: normalizeApiError(fallback.data, 202, fallback.headers), sourceUpdatedAt: readSourceUpdatedAt(fallback.headers) }
      }
      const etag = readHeader(fallback.headers, 'ETag')
      if (options.signal?.aborted) return { status: 0, data: null, error: { code: 'LOAD_CANCELLED', message: '请求已取消' } }
      cacheSnapshot(cacheKey, { data: fallback.data, etag }, dashboardCode)
      return {
        status: fallback.status,
        data: fallback.data,
        error: null,
        etag,
        refreshing: isRefreshingSnapshot(fallback.headers),
        sourceUpdatedAt: readSourceUpdatedAt(fallback.headers),
      }
    }

    const etag = readHeader(response.headers, 'ETag')
    if (options.signal?.aborted) return { status: 0, data: null, error: { code: 'LOAD_CANCELLED', message: '请求已取消' } }
    cacheSnapshot(cacheKey, { data: response.data, etag }, dashboardCode)
    return {
      status: response.status,
      data: response.data,
      error: null,
      etag,
      refreshing: isRefreshingSnapshot(response.headers),
      sourceUpdatedAt: readSourceUpdatedAt(response.headers),
    }
  } catch (error: unknown) {
    if (options.signal?.aborted || axios.isCancel(error) || getCacheNamespace() !== namespace) {
      return { status: 0, data: null, error: { code: 'LOAD_CANCELLED', message: '请求已取消' } }
    }
    if (axios.isAxiosError(error)) {
      if (import.meta.env.DEV) {
        console.error('[dashboard snapshot request failed]', JSON.stringify({
          dashboardCode,
          routeId,
          status: error.response?.status ?? -1,
          code: error.code,
          message: error.message,
          url: error.config?.url,
          baseURL: error.config?.baseURL,
        }))
      }
      return {
        status: error.response?.status ?? -1,
        data: null,
        error: normalizeApiError(error.response?.data ?? { code: error.code, message: error.message }, error.response?.status ?? -1, error.response?.headers),
      }
    }
    const detail = error instanceof Error
      ? { code: (error as { code?: string }).code, message: error.message }
      : null
    return { status: -1, data: null, error: normalizeApiError(detail, -1) }
  }
}

export function isDataWarmingUp(error: DashboardApiError | null): boolean {
  return error?.code === 'DATA_WARMING_UP'
}

export function isRefreshQueueBusy(error: DashboardApiError | null): boolean {
  return error?.code === 'REFRESH_QUEUE_BUSY'
}

export function isRefreshQueueGovernanceUnavailable(error: DashboardApiError | null): boolean {
  return error?.code === 'REFRESH_QUEUE_GOVERNANCE_UNAVAILABLE'
}

const SNAPSHOT_RETRYABLE_CODES = new Set([
  'DATA_WARMING_UP',
  'DATA_TEMPORARILY_UNAVAILABLE',
  'REFRESH_QUEUE_BUSY',
  'REFRESH_QUEUE_GOVERNANCE_UNAVAILABLE',
  'SOURCE_REFRESH_PAUSED',
  'REFRESH_RUNTIME_NOT_READY',
])

/** 快照短暂不可用时按有界退避策略重试，而非立即终止。 */
export function isSnapshotRetryable(error: DashboardApiError | null): boolean {
  return Boolean(error && SNAPSHOT_RETRYABLE_CODES.has(error.code))
}

/** 网关/服务不可用或未携带治理错误码的 5xx，应按较长间隔退避而非高频轮询。 */
export function isTransientSnapshotHttpError(error: DashboardApiError | null): boolean {
  if (!error) return false
  if (isSnapshotRetryable(error)) return true
  const status = error.status ?? -1
  return status === -1 || (status >= 500 && status <= 599)
}

const SNAPSHOT_ERROR_HINTS: Record<string, string> = {
  DATA_WARMING_UP:
    '看板数据正在准备中，页面会按服务端建议间隔自动轮询。',
  DATA_TEMPORARILY_UNAVAILABLE:
    '看板数据暂时不可用，页面会自动退避后重试。',
  REFRESH_QUEUE_BUSY:
    '后端有界刷新队列当前繁忙，页面会按服务端建议间隔自动轮询。',
  REFRESH_QUEUE_GOVERNANCE_UNAVAILABLE:
    '刷新元数据或治理服务暂时不可用，页面会自动退避后重试。',
  SOURCE_REFRESH_PAUSED:
    '业务数据源暂时不可用，后端正在保护数据源，页面会自动退避后重试。',
  REFRESH_RUNTIME_NOT_READY:
    '后端启动或刷新治理初始化仍在进行，页面会自动退避后重试。',
}

export function formatDashboardSnapshotError(error: DashboardApiError | null): string {
  if (!error) return '看板数据请求失败'
  const hint = SNAPSHOT_ERROR_HINTS[error.code]
  const suffix = error.status && error.status > 0 ? ` (HTTP ${error.status})` : ''
  const detail = error.message?.trim() || '看板数据请求失败'
  return hint ? `${hint}${suffix}` : `${detail}${suffix}`
}

export function clearDashboardSnapshotCache(dashboardCode?: string): void {
  if (!dashboardCode) {
    snapshotCache.clear()
    detailsCache.clear()
    return
  }
  for (const key of snapshotCache.keys()) {
    if (key.includes(':' + dashboardCode + ':')) snapshotCache.delete(key)
  }
  for (const key of detailsCache.keys()) {
    if (key.includes('/v1/dashboards/' + dashboardCode + '/')) detailsCache.delete(key)
  }
}

function isRetryableRouteHttpStatus(status: number): boolean {
  return status === 502 || status === 503 || status === 504
}

/**
 * 看板路由错误 → 用户可见文案，是全仓筛选面板 banner 的唯一文案来源。
 * 不得出现后端地址 / 部署脚本 / 环境变量与配置键 / 看板代号 / HTTP 状态码；
 * 后端错误码与原始 message 只随 `formatUserFacingFilterError` 进 console。
 */
export function formatDashboardRoutesError(
  dashboardCode: string,
  status: number,
  message: string,
): string {
  return formatUserFacingFilterError({
    source: 'dashboard-routes',
    status,
    // 界面文案由 formatUserFacingFilterError 统一决定；这里只组织控制台诊断素材。
    detail: [dashboardCode, message?.trim()]
      .filter((item) => Boolean(item))
      .join(' | '),
  })
}

export async function resolveDashboardRouteId(
  dashboardCode: string,
  query: Record<string, unknown> = {},
): Promise<string> {
  const namespace = getCacheNamespace()
  const [routes, { resolveLoadedDashboardRouteId }] = await Promise.all([
    fetchDashboardRoutes(dashboardCode),
    import('./dashboardRouteResolve'),
  ])
  if (getCacheNamespace() !== namespace) throw new Error('请求所属会话已变更')
  return resolveLoadedDashboardRouteId(dashboardCode, routes, query)
}
