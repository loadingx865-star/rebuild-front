import {
  fetchDashboardRoutes,
  fetchDashboardSnapshot,
  type DashboardRouteRecord,
  type DashboardSnapshotFetchOptions,
  type DashboardSnapshotResult,
} from '@/api/dashboardSnapshots'
import { getAuthCacheNamespace } from '@/security/authCacheSession'
import { fetchKbn01Routes } from '@/api/kbn01'
import { filterSmtRoutesByOrg, findAuthorizedSmtKbn01Route } from '@/api/smtPortalFilters'
import { readKbn01ProcessSection } from '@/api/kbn01ProcessSections'
import type { Kbn01RouteOption } from '@/types/kbn01'
import type {
  SmtInspectionCounts,
  SmtInspectionProvenance,
  SmtInspectionSummary,
  SmtProductionQuery,
} from '@/types/smtProduction'

const DASHBOARD_CODE = 'EQUIPMENT_MAINTENANCE'
/** Inspection is an auxiliary card; it must not hold the completed production snapshot. */
export const KBN01_INSPECTION_WAIT_BUDGET_MS = 5_000
type InspectionQuery = Pick<SmtProductionQuery,
  'lineBoardVariant' | 'showDeploymentPoint' | 'line' | 'routeId'
  | 'processSection' | 'base' | 'department' | 'majorLine' | 'workshop'>

export interface Kbn01InspectionDependencies {
  fetchKbn01Routes: (signal?: AbortSignal) => Promise<readonly Kbn01RouteOption[]>
  fetchRoutes: (signal?: AbortSignal) => Promise<readonly DashboardRouteRecord[]>
  fetchSnapshot: (routeId: string, options: DashboardSnapshotFetchOptions) => Promise<DashboardSnapshotResult<unknown>>
  getCacheNamespace: () => string
}

const dependencies: Kbn01InspectionDependencies = {
  fetchKbn01Routes: async () => {
    const result = await fetchKbn01Routes()
    if (!result.data || result.error) {
      throw Object.assign(new Error('点检线体范围不可用'), { code: result.error?.code, status: result.status })
    }
    return result.data
  },
  // The shared routes client has no transport cancellation option. Cancel this
  // consumer's wait below; let its auth-scoped directory cache serve other callers.
  fetchRoutes: () => fetchDashboardRoutes(DASHBOARD_CODE),
  fetchSnapshot: (routeId, options) => fetchDashboardSnapshot(DASHBOARD_CODE, routeId, options),
  getCacheNamespace: getAuthCacheNamespace,
}

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown> : null
}

function nonempty(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0
}

function inspectionMesSource(route: DashboardRouteRecord): unknown {
  // New K09 routes identify the real AMS source separately from their proven MES mapping.
  // An explicit unknown mapping must never fall back to guessing from the AMS source/name.
  return Object.prototype.hasOwnProperty.call(route, 'mesSourceSystemCode')
    ? route.mesSourceSystemCode : route.sourceSystemCode
}

function cancelled(): Error {
  const error = new Error('点检请求已取消')
  error.name = 'AbortError'
  return error
}

/** A shared directory read may finish later, but a cancelled consumer never receives it. */
function waitForActive<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(cancelled())
    signal.addEventListener('abort', onAbort, { once: true })
    promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', onAbort))
    if (signal.aborted) onAbort()
  })
}

function unavailable(
  provenance: SmtInspectionProvenance,
  code: string,
  message: string,
  status?: number,
): SmtInspectionSummary {
  return { ...provenance, state: 'unavailable', counts: null, error: { code, message, status } }
}

export function shouldLoadKbn01Inspection(query: InspectionQuery): boolean {
  return query.lineBoardVariant !== 'HMI' && query.showDeploymentPoint !== false
}

function inspectionSelection(query: InspectionQuery): SmtInspectionProvenance['selection'] {
  const { base, department, majorLine, workshop, processSection } = query
  return { base, department, majorLine, workshop, processSection }
}

/** Guard retained production responses while a different selection is loading. */
export function isKbn01InspectionForQuery(
  inspection: SmtInspectionSummary | undefined,
  query: InspectionQuery,
): boolean {
  if (!shouldLoadKbn01Inspection(query) || !inspection?.selection
    || inspection.line !== query.line
    || (query.routeId && inspection.kbn01RouteId !== query.routeId)) return false
  return (['base', 'department', 'majorLine', 'workshop', 'processSection'] as const)
    .every((key) => (inspection.selection[key] ?? '') === (query[key] ?? ''))
}

function snapshotProvenance(
  provenance: SmtInspectionProvenance,
  snapshot: Record<string, unknown>,
  component: Record<string, unknown> | null,
  result: DashboardSnapshotResult<unknown>,
): SmtInspectionProvenance {
  const sourceUpdatedAt = snapshot.sourceUpdatedAt ?? component?.sourceUpdatedAt
  const estimated = snapshot.sourceUpdatedAtEstimated ?? component?.sourceUpdatedAtEstimated
  const version = snapshot.snapshotVersion
  return {
    ...provenance,
    ...(nonempty(version) || (typeof version === 'number' && Number.isFinite(version)) ? { snapshotVersion: version } : {}),
    ...(nonempty(snapshot.generatedAt) ? { generatedAt: snapshot.generatedAt } : {}),
    ...(nonempty(sourceUpdatedAt) ? { sourceUpdatedAt } : {}),
    ...(typeof estimated === 'boolean' ? { sourceUpdatedAtEstimated: estimated } : {}),
    ...(result.etag ? { etag: result.etag } : {}),
    ...(typeof result.notModified === 'boolean' ? { notModified: result.notModified } : {}),
    ...(typeof result.refreshing === 'boolean' ? { refreshing: result.refreshing } : {}),
  }
}

/**
 * K09 DayTV 的部门线体清单；载荷不是可读的 DayTV 快照时返回 null。
 * 仅用于按线体定位所属部门，不改变 K09 自身的去重与状态优先级。
 */
function snapshotDayWeekLines(result: DashboardSnapshotResult<unknown>): Array<{ sscode: string }> | null {
  const snapshot = record(result.data)
  const component = record(record(snapshot?.components)?.dayWeekStatus ?? snapshot?.dayWeekStatus)
  if (!snapshot || !component || !Array.isArray(component.lines)) return null
  if (snapshot.dashboardCode !== undefined && snapshot.dashboardCode !== DASHBOARD_CODE) return null
  if (snapshot.branch !== undefined && snapshot.branch !== 'DayTV' && snapshot.branch !== 'DAY_TV') return null
  const lines = component.lines.map(record)
  if (lines.some((line) => !line || !nonempty(line.sscode))) return null
  return lines as Array<{ sscode: string }>
}

/** Consume the Java dayWeekStatus projection without changing K09's deduplication or status priority. */
function summarizeSnapshot(
  provenance: SmtInspectionProvenance,
  result: DashboardSnapshotResult<unknown>,
): SmtInspectionSummary {
  const snapshot = record(result.data)
  const component = record(record(snapshot?.components)?.dayWeekStatus ?? snapshot?.dayWeekStatus)
  const source = snapshot ? snapshotProvenance(provenance, snapshot, component, result) : provenance
  const invalid = () => unavailable(source, 'INSPECTION_INVALID_RESPONSE', '点检数据暂不可用', result.status)
  if (!snapshot || !component || !Array.isArray(component.lines)) return invalid()
  if (snapshot.dashboardCode !== undefined && snapshot.dashboardCode !== DASHBOARD_CODE) return invalid()
  if (snapshot.branch !== undefined && snapshot.branch !== 'DayTV' && snapshot.branch !== 'DAY_TV') return invalid()

  const lines = component.lines.map(record)
  // A malformed line cannot establish an empty selected range.
  if (lines.some((line) => !line || !nonempty(line.sscode))) return invalid()
  const matching = lines.filter((line) => line?.sscode === provenance.line)
  if (matching.length > 1) return invalid()
  const processes = matching.length === 0 ? [] : matching[0]?.processes
  if (!Array.isArray(processes)) return invalid()

  const counts: SmtInspectionCounts = { equipmentCount: 0, inspectedCount: 0, reviewedCount: 0, completedCount: 0 }
  const indices = new Set<number>()
  for (const value of processes) {
    const process = record(value)
    if (!process || typeof process.processIndex !== 'number' || !Number.isInteger(process.processIndex)
      || indices.has(process.processIndex)) return invalid()
    indices.add(process.processIndex)
    switch (process.status) {
      case '审核OK':
        counts.completedCount += 1
        counts.reviewedCount += 1
        counts.inspectedCount += 1
        break
      case '审核NG':
        counts.reviewedCount += 1
        counts.inspectedCount += 1
        break
      case '点检OK':
      case '点检NG':
        counts.inspectedCount += 1
        break
      case '待点检':
        break
      default:
        // Unknown states are not silently interpreted as either pending or completed.
        return invalid()
    }
    counts.equipmentCount += 1
  }
  return { ...source, state: counts.equipmentCount === 0 ? 'empty' : 'ready', counts }
}

type InspectionFetchOptions = {
  signal?: AbortSignal
  /** Only the authoritative records returned by the existing K01 route client. */
  trustedRoutes?: readonly Kbn01RouteOption[]
  dependencies?: Kbn01InspectionDependencies
  /** Tests may shorten the wait; callers cannot increase the production budget. */
  waitBudgetMs?: number
}

export async function fetchKbn01InspectionSummary(
  query: InspectionQuery,
  resolvedRoute: Kbn01RouteOption,
  options: InspectionFetchOptions = {},
): Promise<SmtInspectionSummary | undefined> {
  // Capture one selection before directory reads; reactive callers may change it meanwhile.
  query = { ...query }
  resolvedRoute = { ...resolvedRoute }
  const client = options.dependencies ?? dependencies
  const namespace = client.getCacheNamespace()
  const assertActive = () => {
    if (options.signal?.aborted || client.getCacheNamespace() !== namespace) throw cancelled()
  }
  assertActive()
  if (!shouldLoadKbn01Inspection(query)) return undefined
  const controller = new AbortController()
  const onAbort = () => controller.abort()
  options.signal?.addEventListener('abort', onAbort, { once: true })
  const configuredBudget = options.waitBudgetMs
  const budget = typeof configuredBudget === 'number' && Number.isFinite(configuredBudget)
    ? Math.max(0, Math.min(KBN01_INSPECTION_WAIT_BUDGET_MS, configuredBudget))
    : KBN01_INSPECTION_WAIT_BUDGET_MS
  let timer: ReturnType<typeof setTimeout> | undefined
  const expired = new Promise<SmtInspectionSummary>((resolve) => {
    timer = setTimeout(() => {
      resolve(unavailable(
        { kbn01RouteId: resolvedRoute.routeId, factoryCode: '', sourceSystemCode: '', line: query.line,
          selection: inspectionSelection(query), window: 'SOURCE_CURRENT_DAY' },
        'INSPECTION_TIMEOUT', '点检数据暂不可用，请稍后重试',
      ))
      // Cancel only this auxiliary consumer, never the production snapshot or another reader.
      controller.abort()
    }, budget)
  })
  try {
    const result = await Promise.race([
      fetchInspectionWithinBudget(query, resolvedRoute, { ...options, signal: controller.signal }), expired,
    ])
    assertActive()
    return result
  } finally {
    clearTimeout(timer)
    options.signal?.removeEventListener('abort', onAbort)
    controller.abort()
  }
}

async function fetchInspectionWithinBudget(
  query: InspectionQuery,
  resolvedRoute: Kbn01RouteOption,
  options: InspectionFetchOptions,
): Promise<SmtInspectionSummary | undefined> {
  const client = options.dependencies ?? dependencies
  const namespace = client.getCacheNamespace()
  const assertActive = () => {
    if (options.signal?.aborted || client.getCacheNamespace() !== namespace) throw cancelled()
  }
  assertActive()
  if (!shouldLoadKbn01Inspection(query)) return undefined

  let provenance: SmtInspectionProvenance = {
    kbn01RouteId: resolvedRoute.routeId,
    factoryCode: '',
    sourceSystemCode: '',
    line: query.line,
    selection: inspectionSelection(query),
    window: 'SOURCE_CURRENT_DAY',
  }
  if (!nonempty(resolvedRoute.routeId) || !nonempty(query.line)
    || (query.routeId !== undefined && query.routeId !== resolvedRoute.routeId)) {
    return unavailable(provenance, 'INSPECTION_SCOPE_MISMATCH', '点检线体范围不可用')
  }

  try {
    // K01's routeId shortcut builds a display-only route from the URL. Recover
    // its authority from the authenticated directory, never from URL labels.
    const kbn01Routes = options.trustedRoutes
      ?? await waitForActive(client.fetchKbn01Routes(options.signal), options.signal)
    assertActive()
    const selected = kbn01Routes.filter((candidate) => candidate.routeId === resolvedRoute.routeId)
    if (selected.length !== 1) return unavailable(provenance, 'INSPECTION_SCOPE_MISMATCH', '点检线体范围不可用')
    const route = selected[0]!
    provenance = { ...provenance, factoryCode: route.factoryCode, sourceSystemCode: route.sourceSystemCode ?? '', line: route.sscode }
    if (!nonempty(route.factoryCode) || !nonempty(route.sourceSystemCode)
      || !nonempty(route.bigsscode) || !nonempty(route.segcode)
      || !nonempty(route.processSectionCode) || !readKbn01ProcessSection(route)
      || !nonempty(query.processSection) || !nonempty(route.sscode) || query.line !== route.sscode) {
      return unavailable(provenance, 'INSPECTION_SCOPE_MISMATCH', '点检线体范围不可用')
    }
    // K09 projects by line only. Conflicting MES workshop/process identities
    // for that same account/line cannot prove the selected subset.
    if (kbn01Routes.some((candidate) => candidate.factoryCode === route.factoryCode
      && candidate.sourceSystemCode === route.sourceSystemCode && candidate.sscode === route.sscode
      && (candidate.segcode !== route.segcode
        || readKbn01ProcessSection(candidate) !== readKbn01ProcessSection(route)))) {
      return unavailable(provenance, 'INSPECTION_SCOPE_MISMATCH', '点检线体范围不可用')
    }
    // Check every selected organization/process dimension first. The legacy
    // route finder alone can fall back to a globally unique line after a mismatch.
    // A reused SEGCODE in another account cannot provide this route's workshop label.
    const compatible = filterSmtRoutesByOrg([route], query, [route], true)
    if (!findAuthorizedSmtKbn01Route(compatible, query, true).route) {
      return unavailable(provenance, 'INSPECTION_SCOPE_MISMATCH', '点检线体范围不可用')
    }
    const routes = await waitForActive(client.fetchRoutes(options.signal), options.signal)
    assertActive()
    const matching = routes.filter((candidate) => candidate.factoryCode === route.factoryCode
      && inspectionMesSource(candidate) === route.sourceSystemCode && candidate.kanbanType === 'DayTV'
      && nonempty(candidate.routeId))
    if (matching.length > 1) {
      return unavailable(provenance, 'INSPECTION_ROUTE_AMBIGUOUS', '点检范围不可用')
    }
    let inspectionRoute: DashboardRouteRecord | null = matching.length === 1 ? matching[0]! : null
    let resolvedSnapshot: DashboardSnapshotResult<unknown> | null = null
    if (!inspectionRoute) {
      /*
       * 线体匹配回退（用户 2026-10-16 确认：设备点检表按线体匹配即可）。
       *
       * K09 的 AMS 部门与 K01 帐套不是一一对应：惠州制造三部 DayTV 含 23S11，
       * 而 K01 该线体属于 MES_ORACLE_HZ_SMT；只按「同工厂 + K09 已标注的 MES 源」精确匹配
       * 时没有任何候选，点检表只能显示不可用。这里改以部门快照 lines[].sscode 为准定位
       * 唯一含该线体的 DayTV 部门；多个部门同时命中仍判歧义，不猜、不回落全量。
       */
      const candidates = routes.filter((candidate) => candidate.factoryCode === route.factoryCode
        && candidate.kanbanType === 'DayTV' && nonempty(candidate.routeId))
      const probed = await Promise.all(candidates.map(async (candidate) => {
        try {
          const snapshot = await waitForActive(client.fetchSnapshot(candidate.routeId, { signal: options.signal }), options.signal)
          return { candidate, snapshot }
        } catch {
          return { candidate, snapshot: null }
        }
      }))
      assertActive()
      const matched = probed.filter(({ snapshot }) => {
        const lines = snapshot ? snapshotDayWeekLines(snapshot) : null
        return lines !== null && lines.some((line) => line.sscode === route.sscode)
      })
      if (matched.length > 1) {
        return unavailable(provenance, 'INSPECTION_ROUTE_AMBIGUOUS', '点检范围不可用')
      }
      if (matched.length === 1) {
        inspectionRoute = matched[0]!.candidate
        resolvedSnapshot = matched[0]!.snapshot
      } else if (probed.some(({ snapshot }) => snapshot?.status === 202)) {
        return {
          ...provenance,
          state: 'warming',
          counts: null,
          error: { code: 'DATA_WARMING_UP', message: '点检数据准备中', status: 202 },
        }
      } else {
        return unavailable(provenance, 'INSPECTION_ROUTE_NOT_FOUND', '点检范围不可用')
      }
    }
    provenance = { ...provenance, routeId: inspectionRoute.routeId }
    // DayTV is the source's current day. query.date must never become a history filter.
    const result = resolvedSnapshot
      ?? await waitForActive(client.fetchSnapshot(inspectionRoute.routeId, { signal: options.signal }), options.signal)
    assertActive()
    if (result.error?.code === 'LOAD_CANCELLED' || result.error?.code === 'ERR_CANCELED') throw cancelled()
    if (result.status === 202 || result.error?.code === 'DATA_WARMING_UP') {
      return {
        ...provenance,
        state: 'warming',
        counts: null,
        error: { code: 'DATA_WARMING_UP', message: '点检数据准备中', status: result.status, retryAfterMs: result.error?.retryAfterMs },
      }
    }
    if (result.error || (result.status !== 200 && result.status !== 304)) {
      return unavailable(provenance, result.error?.code ?? 'INSPECTION_REQUEST_FAILED', '点检数据暂不可用', result.status)
    }
    return summarizeSnapshot(provenance, result)
  } catch (error) {
    assertActive()
    if (error instanceof Error && error.name === 'AbortError') throw error
    const detail = record(error)
    if (detail?.code === 'ERR_CANCELED' || detail?.code === 'LOAD_CANCELLED') throw cancelled()
    const status = record(detail?.response)?.status ?? detail?.status
    return unavailable(provenance, 'INSPECTION_REQUEST_FAILED', '点检数据暂不可用', typeof status === 'number' ? status : undefined)
  }
}
