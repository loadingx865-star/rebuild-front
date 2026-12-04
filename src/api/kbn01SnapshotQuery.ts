import { fetchKbn01Routes, fetchKbn01Snapshot, KBN01_SNAPSHOT_WARMUP_MAX_ATTEMPTS } from '@/api/kbn01'
import { resolveKbn01Route, type Kbn01RouteResolveResult } from '@/api/kbn01RouteResolve'
import { findAuthorizedSmtKbn01Route } from '@/api/smtPortalFilters'
import { SMT_PROCESS_BACKEND_ROUTE_MAP } from '@/config/smtProduction'
import { formatUserFacingFilterError } from '@/utils/userFacingError'
import { normalizeKbn01Route } from '@/utils/smtRouteMetadata'
import type { Kbn01RouteOption, Kbn01Snapshot } from '@/types/kbn01'
import type { SmtProductionQuery } from '@/types/smtProduction'
import type { FetchKbn01SnapshotOptions } from '@/api/kbn01'

export type ResolvedKbn01Snapshot = {
  route: Kbn01RouteOption
  routes: readonly Kbn01RouteOption[]
  snapshot: Kbn01Snapshot
  notModified?: boolean
  etag?: string
}

export type ResolveKbn01SnapshotFromFilterOptions = FetchKbn01SnapshotOptions

function buildRouteFromQuery(
  query: SmtProductionQuery,
  routeId: string,
  serverRoute: Partial<Kbn01RouteOption> = {},
): Kbn01RouteOption {
  const expectedRoute = SMT_PROCESS_BACKEND_ROUTE_MAP[query.processSection]
  return normalizeKbn01Route({
    routeId,
    factoryCode: serverRoute.factoryCode ?? query.base ?? '',
    bigsscode: serverRoute.bigsscode ?? query.department ?? '',
    paramAlias: serverRoute.paramAlias ?? query.majorLine ?? query.line,
    segcode: serverRoute.segcode ?? '',
    ...(serverRoute.segDesc ? { segDesc: serverRoute.segDesc } : {}),
    sscode: serverRoute.sscode ?? query.line,
    kanbanType: serverRoute.kanbanType ?? expectedRoute?.kanbanType ?? 'SMT',
    esdApplicable: serverRoute.esdApplicable ?? false,
    ...(serverRoute.sourceSystemCode ? { sourceSystemCode: serverRoute.sourceSystemCode } : {}),
    ...(serverRoute.processSectionCode !== undefined
      ? { processSectionCode: serverRoute.processSectionCode }
      : {}),
    ...(serverRoute.processSectionName ? { processSectionName: serverRoute.processSectionName } : {}),
  })
}

function routeResolveError(result: Kbn01RouteResolveResult, query: SmtProductionQuery): Error {
  const code = result.code ?? 'NO_ROUTE'
  const detail = `${code}${result.matchCount !== undefined ? ` matchCount=${result.matchCount}` : ''}`
  console.warn(`[kbn01-route-resolve] ${detail} line=${query.line}`)
  const message = formatUserFacingFilterError({
    source: 'kbn01-route-resolve',
    status: result.status,
    detail,
  })
  // Preserve the legacy code consumers used before server-side resolution.
  const legacyCode = code === 'NO_ROUTE' || code === 'AMBIGUOUS_ROUTE'
    ? 'ROUTE_NOT_FOUND'
    : code === 'NOT_AUTHORIZED'
      ? 'FORBIDDEN'
      : code === 'SCOPE_NOT_READY'
        ? 'DATA_WARMING_UP'
        : 'REQUEST_FAILED'
  return Object.assign(new Error(message), {
    code: legacyCode,
    routeResolveCode: code,
    matchCount: result.matchCount,
    status: result.status,
  })
}

async function resolveRouteForQuery(
  query: SmtProductionQuery,
  options: { signal?: AbortSignal } = {},
): Promise<{ route: Kbn01RouteOption; routes: readonly Kbn01RouteOption[] }> {
  const trustedRouteId = query.routeId?.trim()
  if (trustedRouteId) {
    return {
      route: buildRouteFromQuery(query, trustedRouteId),
      routes: [],
    }
  }

  // Server-side resolution is authoritative: one opaque routeId, no 31k list.
  const resolved = await resolveKbn01Route(query, { signal: options.signal })
  if (options.signal?.aborted) {
    throw options.signal.reason instanceof Error
      ? options.signal.reason
      : new Error('KBN-01 路由解析已取消')
  }
  if (resolved.routeId) {
    return {
      route: buildRouteFromQuery(query, resolved.routeId, resolved.route),
      routes: [],
    }
  }
  if (!resolved.notDeployed) {
    throw routeResolveError(resolved, query)
  }

  // Legacy backend without the resolver endpoint: keep the existing list match.
  const routes = await fetchKbn01Routes({ signal: options.signal })
  if (!routes.data) {
    throw new Error(
      `KBN-01D 路由加载失败：${routes.error?.code ?? 'REQUEST_FAILED'} ${routes.error?.message ?? ''}`.trim(),
    )
  }

  const routeLookup = findAuthorizedSmtKbn01Route(routes.data, query)
  if (!routeLookup.route) {
    const expectedRoute = SMT_PROCESS_BACKEND_ROUTE_MAP[query.processSection]
    if (routeLookup.reason === 'ambiguous') {
      throw new Error(
        `ROUTE_NOT_FOUND：线体 ${query.line} 匹配到 ${routeLookup.matchCount} 条授权路由，请补充基地/制造部/车间后重试`,
      )
    }
    throw new Error(
      `ROUTE_NOT_FOUND：未找到唯一授权的 ${expectedRoute?.processName ?? query.processSection} 线体路由 ${query.line}`,
    )
  }

  return { route: normalizeKbn01Route(routeLookup.route), routes: routes.data }
}

/** GET /routes 解析 routeId，再 GET /snapshots/{routeId} 拉取看板数据。 */
export async function resolveKbn01SnapshotFromFilter(
  query: SmtProductionQuery,
  options: ResolveKbn01SnapshotFromFilterOptions = {},
): Promise<ResolvedKbn01Snapshot> {
  if (options.signal?.aborted) {
    throw options.signal.reason instanceof Error
      ? options.signal.reason
      : new Error('KBN-01 快照请求已取消')
  }

  const { route, routes } = await resolveRouteForQuery(query, options)
  const snapshot = await fetchKbn01Snapshot(route.routeId, {
    signal: options.signal,
    onWarmupAttempt: options.onWarmupAttempt,
    maxWarmupAttempts: options.maxWarmupAttempts ?? KBN01_SNAPSHOT_WARMUP_MAX_ATTEMPTS,
    warmupRetryMs: options.warmupRetryMs,
    maxRetryElapsedMs: options.maxRetryElapsedMs,
    retryRandom: options.retryRandom,
    force: options.force,
  })
  if (!snapshot.data) {
    throw Object.assign(new Error(snapshot.error?.message ?? '看板数据暂时不可用，请稍后重试。'), {
      snapshotError: snapshot.error ? { ...snapshot.error, status: snapshot.status } : undefined,
    })
  }

  return {
    route,
    routes,
    snapshot: snapshot.data,
    notModified: snapshot.notModified,
    etag: snapshot.etag,
  }
}
