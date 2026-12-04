/**
 * KBN-13 HMI 在制工单 Portal 级联筛选。
 *
 * C# 级联：基地 → 账套/FACCODE → TBLSYSPARAM(zkkbsscode) 车间 → 制程。
 * 车间与制程只来自 discovery；线体 / 项目在 routeId 确定后来自快照。
 */

import type { DashboardFilterOptions } from '@/types/filterOptions'
import { clearDashboardDirectoryCache, fetchReadyDashboardDirectoryResult } from './dashboardDirectory'
import { getAuthCacheNamespace, onAuthCacheSessionChange } from '@/security/authCacheSession'
import {
  cascadeWorkOrderFilterOptions,
  filterWorkOrderDepartmentsForBase,
  matchesWorkOrderDimension,
  resolveWorkOrderFactoryCode,
  type WorkOrderRouteRecord,
} from './kbn02WorkOrderPortalFilters'
import { formatUserFacingFilterError } from '@/utils/userFacingError'

export const KBN13_CSHARP_FACTORY_CODES = [
  'LCT_MESSMT',
  'LCT_MESNCSMT',
  'LCT_MES01',
  'LCT_MESProd',
  'LCT_MES05',
  'LCT_MES3HSMT',
  'LCT_MES3HZB',
  'LCT_MESNCSHR',
  'LCT_MESNCHW',
  'LCT_MESNC',
  'LCT_MESNCKSG',
  'LCT_MESAE',
] as const

export const KBN13_PROCESS_VARIANTS = ['PRE_ASSEMBLY', 'ASSEMBLY', 'PACKAGING', 'SMT'] as const

export type HmiWorkOrderRouteRecord = WorkOrderRouteRecord & {
  processVariant?: unknown
  segcode?: unknown
  segCode?: unknown
  customType?: unknown
  /** Backend capability flags from `/routes`; false means the snapshot endpoint would 422/501. */
  snapshotSupported?: unknown
  blockedReason?: unknown
}

/** A registered route is selectable only when its snapshot capability is actually available. */
export function isHmiWorkOrderRouteExecutable(route: HmiWorkOrderRouteRecord): boolean {
  const blocked = text(route.blockedReason)
  if (blocked) return false
  return route.snapshotSupported !== false
}

/** C# HMIWorkOrderDal.GetSegData row (TBLSYSPARAM zkkbsscode). */
export type HmiWorkOrderDiscoveryRecord = {
  factoryCode?: string
  paramCode: string
  paramAlias: string
  segName: string
  processName: string
}

const hmiWorkOrderDiscoveryByFactory = new Map<string, HmiWorkOrderDiscoveryRecord[]>()
onAuthCacheSessionChange(() => hmiWorkOrderDiscoveryByFactory.clear())

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' ? value as Record<string, unknown> : {}
}

export function normalizeDiscoveryRecord(raw: unknown): HmiWorkOrderDiscoveryRecord | null {
  const row = record(raw)
  // HMI_WORK_ORDER_WIP discovery is a route-scoped endpoint with a stable
  // camel-case response contract. Keep PARAMCODE/PARAMALIAS values raw; the
  // Portal later submits them as bigsscode/SSCODE without deriving substitutes.
  const paramCode = discoveryField(row.paramCode)
  const paramAlias = discoveryField(row.paramAlias)
  const segName = discoveryField(row.segName)
  const processName = discoveryField(row.processName)
  // C# uses String.IsNullOrEmpty only for the source PARAMCODE/PARAMALIAS.
  // Its parser still returns rows when either derived display field is blank.
  if (paramCode === '' || paramAlias === '') return null
  return {
    paramCode,
    paramAlias,
    segName,
    processName,
  }
}

function formatHmiWorkOrderDiscoveryError(
  response: { code: number; message: string },
): string {
  // 界面文案只在 formatUserFacingFilterError 里决定（无 HTTP 码 / 后端说明），细节只进 console。
  return formatUserFacingFilterError({
    source: 'kbn13-filter',
    status: response.code,
    detail: response.message,
  })
}

/** Read-only C#-compatible discovery; there is intentionally no route/snapshot fallback. */
export class HmiWorkOrderDiscoveryRequestError extends Error {
  readonly status: number
  readonly code: string

  constructor(message: string, status: number, code: string) {
    super(message)
    this.name = 'HmiWorkOrderDiscoveryRequestError'
    this.status = status
    this.code = code
  }
}

export async function fetchHmiWorkOrderDiscovery(routeId: string): Promise<HmiWorkOrderDiscoveryRecord[]> {
  const id = text(routeId)
  if (!id) return []
  let data: unknown[]
  try {
    // Wait through a cold publication instead of publishing an empty workshop/process list.
    // A FRESH empty directory is still a legitimate terminal result.
    const result = await fetchReadyDashboardDirectoryResult<unknown>(
      `/v1/dashboards/HMI_WORK_ORDER_WIP/routes/${encodeURIComponent(id)}/discovery`,
    )
    data = result.options
  } catch (error) {
    const detail = error as { code?: string; status?: number; message?: string }
    if (detail.code === 'DATA_WARMING_UP' || detail.code === 'LOAD_CANCELLED') throw error
    throw new HmiWorkOrderDiscoveryRequestError(
      formatHmiWorkOrderDiscoveryError({ code: detail.status ?? -1, message: detail.message || '' }),
      detail.status ?? -1,
      detail.code || '',
    )
  }
  return data
    .map((row) => normalizeDiscoveryRecord(row))
    .filter((row): row is HmiWorkOrderDiscoveryRecord => row !== null)
}

/**
 * 该失败是否值得换同厂另一条路由重试。401/403 是会话/权限问题，换路由无益；
 * 503/502/504/404/422/202（预热）等都可能只是某个制程段的事实暂时不可用。
 */
export function isHmiWorkOrderDiscoveryFallbackAllowed(error: unknown): boolean {
  const detail = error as { code?: unknown; status?: unknown }
  if (detail?.code === 'LOAD_CANCELLED') return false
  const status = Number(detail?.status)
  if (status === 401 || status === 403) return false
  return true
}

/**
 * 按候选路由顺序拉取工厂级 discovery；遇到单条路由的暂时不可用/预热时换下一条。
 * 全部失败时抛出最后一次错误，保持原有用户文案与错误语义。
 */
export async function fetchHmiWorkOrderDiscoveryWithFallback(
  routeIds: readonly string[],
  fetcher: (routeId: string) => Promise<HmiWorkOrderDiscoveryRecord[]> = fetchHmiWorkOrderDiscovery,
): Promise<HmiWorkOrderDiscoveryRecord[]> {
  let lastError: unknown = null
  for (const routeId of routeIds) {
    if (!text(routeId)) continue
    try {
      return await fetcher(routeId)
    } catch (error) {
      lastError = error
      if (!isHmiWorkOrderDiscoveryFallbackAllowed(error)) throw error
    }
  }
  if (lastError) throw lastError
  throw new Error('HMI discovery route is unavailable')
}

export function setHmiWorkOrderDiscovery(
  factoryCode: string,
  rows: readonly HmiWorkOrderDiscoveryRecord[],
): void {
  const snapshot = [...rows]
  hmiWorkOrderDiscoveryByFactory.set(normalized(factoryCode), snapshot)
}

export function clearHmiWorkOrderDiscovery(factoryCode?: string): void {
  clearDashboardDirectoryCache('/v1/dashboards/HMI_WORK_ORDER_WIP/')
  if (factoryCode) {
    hmiWorkOrderDiscoveryByFactory.delete(normalized(factoryCode))
  } else {
    hmiWorkOrderDiscoveryByFactory.clear()
  }
}

function getHmiWorkOrderDiscovery(
  factoryCode: string,
  discoveryByFactory: ReadonlyMap<string, readonly HmiWorkOrderDiscoveryRecord[]> = hmiWorkOrderDiscoveryByFactory,
): readonly HmiWorkOrderDiscoveryRecord[] {
  getAuthCacheNamespace()
  return discoveryByFactory.get(normalized(factoryCode)) || []
}

const PROCESS_VARIANT_LABELS: Record<string, string> = {
  SMT: 'SMT',
  PRE_ASSEMBLY: '预组',
  ASSEMBLY: '组装',
  PACKAGING: '包装',
}

const SECTION_TO_PROCESS_VARIANT: Record<string, string> = {
  smt: 'SMT',
  贴片: 'SMT',
  预组: 'PRE_ASSEMBLY',
  贴合: 'PRE_ASSEMBLY',
  预组段: 'PRE_ASSEMBLY',
  组装: 'ASSEMBLY',
  包装: 'PACKAGING',
  包装前段: 'PACKAGING',
}

function text(value: unknown): string {
  return typeof value === 'string' || typeof value === 'number' ? String(value).trim() : ''
}

function discoveryField(value: unknown): string {
  return typeof value === 'string' || typeof value === 'number' ? String(value) : ''
}

function normalized(value: unknown): string {
  return text(value).toLowerCase()
}

function unique(values: unknown[]): string[] {
  return [...new Set(values.map(text).filter(Boolean))]
}

export function isHmiWorkOrderPortalCode(dashboardCode?: string | null): boolean {
  return dashboardCode === 'assembly_work_order' || dashboardCode === 'hmi_work_order'
}

export function resolveProcessVariant(route: HmiWorkOrderRouteRecord): string {
  return text(route.processVariant ?? route.segcode ?? route.segCode)
}

export function displayProcessSection(processVariant: string): string {
  const key = text(processVariant)
  return PROCESS_VARIANT_LABELS[key] || key
}

export function resolveProcessVariantFromSection(section: string): string {
  const trimmed = section.trim()
  if (!trimmed) return ''
  const direct = PROCESS_VARIANT_LABELS[trimmed] ? trimmed : ''
  if (direct) return direct
  const alias = SECTION_TO_PROCESS_VARIANT[trimmed] || SECTION_TO_PROCESS_VARIANT[trimmed.toLowerCase()]
  return alias || trimmed
}

export function listHmiWorkOrderRoutesForQuery(
  routes: HmiWorkOrderRouteRecord[],
  query: Record<string, unknown> = {},
): HmiWorkOrderRouteRecord[] {
  const selectedBase = text(query.base)
  const selectedDepartment = text(query.department)
  return routes.filter((route) => {
    if (selectedBase && !matchesWorkOrderDimension(route, 'base', selectedBase)) return false
    if (selectedDepartment && !matchesWorkOrderDimension(route, 'department', selectedDepartment)) return false
    return true
  })
}

export function resolveHmiWorkOrderFactoryCode(
  routes: HmiWorkOrderRouteRecord[],
  query: Record<string, unknown> = {},
): string | null {
  const candidates = unique(
    listHmiWorkOrderRoutesForQuery(routes, query).map((route) => resolveWorkOrderFactoryCode(route)),
  )
  return candidates.length === 1 ? candidates[0] : null
}

/**
 * Resolve a registered route that can authorize route-scoped HMI discovery.
 * Discovery is queried before workshop/process are known, so use the first
 * backend-published route for the selected FACCODE rather than inventing a
 * route ID or falling back to another dashboard's discovery API.
 */
export function resolveHmiWorkOrderDiscoveryRouteId(
  routes: HmiWorkOrderRouteRecord[],
  query: Record<string, unknown> = {},
): string | null {
  const factoryCode = resolveHmiWorkOrderFactoryCode(routes, query)
  if (!factoryCode) return null
  const route = listHmiWorkOrderRoutesForQuery(routes, query)
    .find((candidate) => normalized(resolveWorkOrderFactoryCode(candidate)) === normalized(factoryCode))
  const routeId = text(route?.routeId)
  return routeId || null
}

/**
 * 一个工厂的 discovery 内容来自 TBLSYSPARAM，与具体制程段路由无关；
 * 但 discovery 接口挂在 `/routes/{routeId}/discovery` 下，必须用一个已发布的该厂路由。
 * C# `GetSegData` 是工厂级读取；Java 侧任一该厂路由都能返回同一份车间/制程目录。
 *
 * 因此候选按「当前已选制程 → 组装 → 包装 → 贴片 → 预组 → 其余」排序：
 * 某个制程段的共享事实暂时不可用（503/兼容性重建）时，仍可用同厂其它路由
 * 拉取目录，避免整个筛选面板被一个不可用变体卡死。
 */
export function resolveHmiWorkOrderDiscoveryRouteIds(
  routes: HmiWorkOrderRouteRecord[],
  query: Record<string, unknown> = {},
): string[] {
  const factoryCode = resolveHmiWorkOrderFactoryCode(routes, query)
  if (!factoryCode) return []
  const forFactory = listHmiWorkOrderRoutesForQuery(routes, query)
    .filter((candidate) => normalized(resolveWorkOrderFactoryCode(candidate)) === normalized(factoryCode))
  const selectedVariant = resolveProcessVariantFromSection(
    text(query.processSection ?? query.process ?? query.segCode),
  )
  const ordered: HmiWorkOrderRouteRecord[] = []
  const push = (route: HmiWorkOrderRouteRecord | undefined) => {
    if (route && !ordered.includes(route)) ordered.push(route)
  }
  const byVariant = (variant: string) => forFactory.find(
    (candidate) => normalized(resolveProcessVariant(candidate)) === variant,
  )
  if (selectedVariant) push(byVariant(normalized(selectedVariant)))
  push(byVariant('assembly'))
  push(byVariant('packaging'))
  push(byVariant('smt'))
  push(byVariant('pre_assembly'))
  for (const route of forFactory) push(route)
  return ordered.map((route) => text(route.routeId)).filter(Boolean)
}

function discoveryRecordsForQuery(
  routes: HmiWorkOrderRouteRecord[],
  query: Record<string, unknown>,
  discoveryByFactory: ReadonlyMap<string, readonly HmiWorkOrderDiscoveryRecord[]> = hmiWorkOrderDiscoveryByFactory,
): HmiWorkOrderDiscoveryRecord[] {
  const factoryCodes = unique(
    listHmiWorkOrderRoutesForQuery(routes, query).map((route) => resolveWorkOrderFactoryCode(route)),
  )
  return factoryCodes.flatMap((factoryCode) => [...getHmiWorkOrderDiscovery(factoryCode, discoveryByFactory)])
}

export function resolveHmiWorkOrderSourceSelection(
  routes: HmiWorkOrderRouteRecord[],
  query: Record<string, unknown> = {},
  discoveryByFactory: ReadonlyMap<string, readonly HmiWorkOrderDiscoveryRecord[]> = hmiWorkOrderDiscoveryByFactory,
): { factoryCode: string; bigsscode: string; sscode: string; processName: string } | null {
  const workshop = text(query.workshop)
  const processSection = text(query.processSection || query.process)
  if (!workshop || !processSection) return null
  const selectedVariant = resolveProcessVariantFromSection(processSection)
  const rows = discoveryRecordsForQuery(routes, query, discoveryByFactory).filter((row) =>
    normalized(row.segName) === normalized(workshop)
    && (
      normalized(row.processName) === normalized(processSection)
      || normalized(displayProcessSection(resolveProcessVariantFromSection(row.processName))) === normalized(processSection)
    )
    && normalized(resolveProcessVariantFromSection(row.processName)) === normalized(selectedVariant),
  )
  // C# GetSegProcessCode selects the first matching workshop/process source row.
  // Duplicate discovery rows do not make that source selection ambiguous;
  // the trusted factory/route uniqueness checks remain independent below.
  if (rows.length === 0) return null
  const row = rows[0]
  const factoryCode = resolveHmiWorkOrderFactoryCode(routes, query)
  if (!factoryCode) return null
  return {
    factoryCode,
    bigsscode: row.paramCode,
    sscode: row.paramAlias,
    processName: row.processName,
  }
}

export function resolveHmiWorkOrderProcessSectionOptions(
  routes: HmiWorkOrderRouteRecord[],
  query: Record<string, unknown> = {},
  workshopRouteIds?: ReadonlySet<string>,
  discoveryByFactory: ReadonlyMap<string, readonly HmiWorkOrderDiscoveryRecord[]> = hmiWorkOrderDiscoveryByFactory,
): string[] {
  const selectedWorkshop = text(query.workshop)
  if (!selectedWorkshop) return []
  const routeIds = workshopRouteIds
  const scopedRoutes = listHmiWorkOrderRoutesForQuery(routes, query).filter((route) => {
    const routeId = text(route.routeId)
    if (!routeIds || routeIds.size === 0) return true
    return routeIds.has(routeId)
  })
  const factoryCodes = unique(scopedRoutes.map((route) => resolveWorkOrderFactoryCode(route)))
  // C# GetSegData is the source of truth for this cascade. A discovery row
  // may describe a process that has no Java snapshot variant yet (for
  // example board test); keep it visible and let route resolution fail closed
  // below instead of silently hiding the source option.
  const processNames = factoryCodes.flatMap((factoryCode) => getHmiWorkOrderDiscovery(factoryCode, discoveryByFactory))
    .filter((row) => normalized(row.segName) === normalized(selectedWorkshop))
    .map((row) => row.processName)
  /**
   * ⚠️ 只留下**本看板真的有快照路由**的制程段（SMT / 预组 / 组装 / 包装）。
   *
   * 2026-09-27 用户报案：「下面的选择项在上面的选项选择后，范围应该是上面选中的范围」——
   * 实测（真实后端）选完 车间 + 制程段=板测 后，**线体/项目永远为空**：
   * `板测` 在 `resolveProcessVariantFromSection` 里映射不到任何 `processVariant`，
   * 于是 `resolveHmiWorkOrderRouteId` 返回 null、不发快照（实测无 snapshot 请求）。
   * 二检/测试 等同理。可见的选项必须是「选了就能往下走」的选项，不应给人死胡同。
   * 该过滤是**路由驱动**的：后端一旦补上板测路由，它自动重新出现。
   */
  // Only routes whose snapshot capability is actually available may keep a process option
  // visible; a registered-but-unconfigured route would pass the filter phase and fail on confirm.
  const routableVariants = new Set(
    scopedRoutes
      .filter(isHmiWorkOrderRouteExecutable)
      .map((route) => normalized(resolveProcessVariant(route)))
      .filter(Boolean),
  )
  return unique(processNames.filter((name) => {
    const variant = normalized(resolveProcessVariantFromSection(name))
    return Boolean(variant) && routableVariants.has(variant)
  }))
}

/**
 * 「线体」候选 = 当前**车间 + 制程段**在 discovery 里登记的 `PARAMALIAS`。
 *
 * 为什么从 discovery 取而不是等快照：C# 用同一对值（`bigsscode` + `SSCODE`）去取快照，
 * discovery 的 `paramAlias` 就是后端为该车间/制程段下发的**线体清单**（Portal 现已把它
 * 当作 `SSCODE` 送给快照接口）。原先只等快照行 → 后端预热（实测 503 DATA_WARMING_UP）时
 * 线体永远是空的（用户报「下面的选择项…范围应该是上面选中的范围」）。
 * 快照可用后，`cascadeHmiWorkOrderSnapshotFilterOptions` 会用行级 `sscode` 覆盖本值
 * （行是本清单的子集，仍在本范围内）。
 */
export function resolveHmiWorkOrderLineOptions(
  routes: HmiWorkOrderRouteRecord[],
  query: Record<string, unknown> = {},
  discoveryByFactory: ReadonlyMap<string, readonly HmiWorkOrderDiscoveryRecord[]> = hmiWorkOrderDiscoveryByFactory,
): string[] {
  const selection = resolveHmiWorkOrderSourceSelection(routes, query, discoveryByFactory)
  if (!selection) return []
  return unique(selection.sscode.split(',').map((value) => value.trim()).filter(Boolean))
}

export function cascadeHmiWorkOrderWorkshopOptions(
  routes: HmiWorkOrderRouteRecord[],
  query: Record<string, unknown> = {},
  discoveryByFactory: ReadonlyMap<string, readonly HmiWorkOrderDiscoveryRecord[]> = hmiWorkOrderDiscoveryByFactory,
): string[] {
  const factoryCodes = unique(listHmiWorkOrderRoutesForQuery(routes, query)
    .map((route) => resolveWorkOrderFactoryCode(route)))
  // Do not use the four snapshot variants as a discovery whitelist. The
  // selected workshop/process still has to resolve to one published route
  // before any snapshot request can be made.
  return unique(factoryCodes.flatMap((factoryCode) => getHmiWorkOrderDiscovery(factoryCode, discoveryByFactory)
    .map((row) => row.segName)))
}

export function resolveHmiWorkOrderRouteIdsForWorkshop(
  routes: HmiWorkOrderRouteRecord[],
  query: Record<string, unknown> = {},
  discoveryByFactory: ReadonlyMap<string, readonly HmiWorkOrderDiscoveryRecord[]> = hmiWorkOrderDiscoveryByFactory,
): Set<string> {
  const selectedWorkshop = normalized(text(query.workshop))
  if (!selectedWorkshop) return new Set()
  const matched = new Set<string>()
  for (const route of listHmiWorkOrderRoutesForQuery(routes, query)) {
    const routeId = text(route.routeId)
    if (!routeId) continue
    const factoryCode = resolveWorkOrderFactoryCode(route)
    if (getHmiWorkOrderDiscovery(factoryCode, discoveryByFactory)
      .some((row) => normalized(row.segName) === selectedWorkshop)) matched.add(routeId)
  }
  return matched
}

export function cascadeHmiWorkOrderFilterOptions(
  routes: HmiWorkOrderRouteRecord[],
  query: Record<string, unknown> = {},
): DashboardFilterOptions {
  if (routes.length === 0) {
    return {
      base: [],
      department: [],
      processSection: [],
      workshop: [],
      line: [],
      project: [],
    }
  }

  const selectedBase = text(query.base)
  const workOrderOptions = cascadeWorkOrderFilterOptions(routes, query)
  const department = filterWorkOrderDepartmentsForBase(
    workOrderOptions.department ?? [],
    selectedBase,
    routes,
  )
  const workshops = cascadeHmiWorkOrderWorkshopOptions(routes, query)
  const processSections = resolveHmiWorkOrderProcessSectionOptions(routes, query)

  return {
    base: workOrderOptions.base ?? [],
    department,
    processSection: processSections,
    workshop: workshops,
    // 线体先由 discovery 的 PARAMALIAS 给出（快照预热时也能选）；
    // 快照到达后由 `cascadeHmiWorkOrderSnapshotFilterOptions` 覆盖为行级 sscode。
    line: resolveHmiWorkOrderLineOptions(routes, query),
    project: [],
  }
}

export function resolveHmiWorkOrderRouteId(
  routes: HmiWorkOrderRouteRecord[],
  query: Record<string, unknown> = {},
): string | null {
  const requestedRouteId = text(query.routeId)
  if (requestedRouteId) {
    const matched = routes.find((route) => normalized(route.routeId) === normalized(requestedRouteId))
    return matched ? text(matched.routeId) : null
  }

  const selectedBase = text(query.base)
  const selectedDepartment = text(query.department)
  const selectedWorkshop = text(query.workshop)
  const processSection = text(query.processSection || query.process)
  const selectedVariant = processSection ? resolveProcessVariantFromSection(processSection) : ''

  if (!selectedBase || !selectedDepartment || !selectedWorkshop || !selectedVariant) return null

  const matched = routes.filter((route) => {
    const factoryCode = resolveWorkOrderFactoryCode(route)
    if (!factoryCode) return false
    if (selectedBase && !matchesWorkOrderDimension(route, 'base', selectedBase)) return false
    if (selectedDepartment && !matchesWorkOrderDimension(route, 'department', selectedDepartment)) return false
    if (selectedVariant && normalized(resolveProcessVariant(route)) !== normalized(selectedVariant)) return false
    return true
  })
  if (matched.length !== 1) return null
  return resolveHmiWorkOrderSourceSelection(routes, query)
    ? text(matched[0].routeId)
    : null
}
