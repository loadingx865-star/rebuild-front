import {
  clearDashboardDirectoryCache,
  fetchReadyDashboardDirectoryResult,
} from './dashboardDirectory'
import { getAuthCacheNamespace, onAuthCacheSessionChange } from '@/security/authCacheSession'
import {
  accountSetValuesForRoute,
  isExcludedAccountSetRoute,
  routeSourceSystemCode,
  sourceSystemCodeForUnifiedAccountSetLabel,
  SOURCE_SYSTEM_CODE_LABELS,
} from './accountSetCatalog.ts'
import { accountSetLabelFromFactoryCode } from './smtPortalFilters.ts'
import type { DashboardFilterOptions } from '@/types/filterOptions'
import { formatUserFacingFilterError } from '@/utils/userFacingError'
import { shouldCacheFilterResult, type KanbanFilterState } from './filterSyncStatus'
import { parseBoardTestStationSelection } from './kbn15StationFilters'

export const KBN15_BOARD_TEST_DASHBOARD_CODE = 'BOARD_TEST_STATUS_MONITOR'
const KBN15_ENDPOINT = `/v1/dashboards/${KBN15_BOARD_TEST_DASHBOARD_CODE}`

/**
 * `/routes` projection sufficient for KBN-15 line-route resolution/confirm.
 * `resolveBoardTestStatusRouteIdFromRoutes` reads only routeId, sscode, factoryCode and
 * sourceSystemCode; the filter panel's own options come from `/modes` + cascade endpoints,
 * never from `/routes`. Keep this in sync with that resolver before adding another consumer.
 */
export const KBN15_ROUTE_RESOLUTION_FIELDS = [
  'routeId',
  'factoryCode',
  'sscode',
  'sourceSystemCode',
] as const

export interface Kbn15ModeOption {
  factoryCode: string
  displayName: string
}

export interface Kbn15FactoryOption {
  bigsscode: string
  routeId: string
  displayName: string
  factoryCode: string
  /** 账套权威代号（后端 `/factories` 已统一返回）。见 `accountSetCatalog.ts`。 */
  sourceSystemCode?: string
}

/**
 * 本后端 `/factories` 里**表外**的 `bigsscode`：`LCT_MESNC` = 组包库
 * （对应 `MES_ORACLE_NC_ZB`）。
 *
 * 🔴 旧别名表 `SMT_ACCOUNT_SET_LABELS` 把它写成「南昌-制造-制造三部」（那是 `MES_ORACLE_NC_XM` 的统称，
 * 实测 `/factories` 里真项是 `oracle-nc-xm-mesncmistb`）—— 直接复用会把一个**表外且撞名**的假统称
 * 放进下拉（同名单只能选到一个，还会让“组包库”被当成南昌三部）。用户 2026-09-23 裁定「表外一律不显示」，
 * 故在此**显式挡掉**（不删别名表：历史链接仍要能解析回代号）。
 * 实测 2026-09-27：该端点 11 条里只有这一条是表外。
 */
const KBN15_OUT_OF_CATALOG_BIGSSCODES: readonly string[] = ['LCT_MESNC']

/**
 * 账套维度的**统一展示名**（客户表 12 统称）。
 *
 * ⚠️ 本看板的账套**不走 `/routes`**，而是 `GET /factories`；而该后端**不下发 `sourceSystemCode`**
 * （实测 2026-09-27：11/11 条只有 `bigsscode`/`routeId`/`displayName`/`factoryCode`，
 * `displayName` 是改名前的旧短名，如 `惠州制造三部` —— 与客户表冲突且会被可见性收口整条挡下）。
 * 所以缺 `sourceSystemCode` 时**按 `bigsscode` 复用全仓既有客户表口径**
 * （`accountSetLabelFromFactoryCode`，与 KBN-03 / KBN-04 的 `/factories` 路径同源，**不新增映射**）：
 * 表外代号先挡掉 → 认不出的旧代号再回落调用方给的 `displayName`。
 *
 * 选项产出与 `resolveFactory`（把选中值匹配回工厂）**必须共用本函数**，否则会出现「能选不能用」。
 */
function accountSetDisplayName(factory: Kbn15FactoryOption): string {
  // 有权威代号：表内 → 统称；表外（NC_ZB / *_STANDBY）→ `[]` → 空串，该条不下发。
  if (routeSourceSystemCode(factory)) {
    return accountSetValuesForRoute(factory, [])[0] || ''
  }
  const bigsscode = text(factory.bigsscode)
  if (KBN15_OUT_OF_CATALOG_BIGSSCODES.includes(normalized(bigsscode))) return ''
  return (
    accountSetLabelFromFactoryCode(bigsscode)
    || accountSetLabelFromFactoryCode(text(factory.factoryCode))
    || text(factory.displayName)
  )
}

export interface Kbn15BigLineOption {
  paramCode: string
  paramAlias: string
}

export interface Kbn15WorkshopOption {
  segcode: string
  segdesc: string
}

export interface Kbn15LineOption {
  sscode: string
  routeId: string
}

export interface Kbn15StationFilterOption {
  resCode: string
  opCode: string
}

type Kbn15Catalog = {
  modes: Kbn15ModeOption[]
  factoriesByMode: Map<string, Kbn15FactoryOption[]>
  bigLinesByFactory: Map<string, Kbn15BigLineOption[]>
  workshopsByBigLine: Map<string, Kbn15WorkshopOption[]>
  linesByWorkshop: Map<string, Kbn15LineOption[]>
  stationFiltersByLine: Map<string, Kbn15StationFilterOption[]>
}

const DISPLAY_MODE_OPTIONS = ['简化版', '明细版'] as const

let catalog: Kbn15Catalog = createEmptyCatalog()
let boardTestStatusFilterRequestId = 0
/**
 * Line routeIds learned from the authorized `/lines` directories.
 *
 * The cascade catalog above is deliberately cleared by `clearKbn15BoardTestCatalog()` (manual
 * retry) and on an auth-session change. The line value can stay on screen after such a clear,
 * so confirm must still resolve its route without re-reading the full `/routes` directory.
 * Entries are scoped by the exact visible chain (base/account-set/major-line/workshop) and are
 * only used when that chain + sscode resolves to a single line-level routeId; an unknown or
 * ambiguous line stays unresolved. Auth-session changes clear the index.
 */
const lineRouteIdsByChain = new Map<string, Set<string>>()
/**
 * Last observed publication state of each line's station-filter directory.
 * Kept beside the option cache (not inside it): a SYNCING empty list is not cached as options,
 * but the panel still needs to distinguish "still syncing" from a stable empty directory.
 */
type Kbn15StationDirectoryState = { state: KanbanFilterState | null; updatedAt: number }
let stationFilterStates = new Map<string, Kbn15StationDirectoryState>()
const STATION_FILTER_CACHE_MS = 30_000

function createEmptyCatalog(): Kbn15Catalog {
  return {
    modes: [],
    factoriesByMode: new Map(),
    bigLinesByFactory: new Map(),
    workshopsByBigLine: new Map(),
    linesByWorkshop: new Map(),
    stationFiltersByLine: new Map(),
  }
}

function text(value: unknown): string {
  return typeof value === 'string' || typeof value === 'number' ? String(value).trim() : ''
}

function normalized(value: unknown): string {
  return text(value).toLowerCase()
}

function unique(values: string[]): string[] {
  return [...new Set(values.filter(Boolean))]
}

function catalogKey(...parts: string[]): string {
  return parts.map((part) => normalized(part)).join('|')
}

/** TBLSS.BIGSSCODE stores TBLSYSPARAM.PARAMALIAS (e.g. 制造三部), not PARAMCODE (NC-MD3). */
function bigLineBigsscode(bigLine: Kbn15BigLineOption): string {
  return text(bigLine.paramAlias) || text(bigLine.paramCode)
}

function isLineLevelKbn15Route(routeId: string): boolean {
  return routeId.includes('~')
}

/** Exact visible chain + line identity; never let a same-named line from another chain match. */
function boardTestStatusLineKey(query: Record<string, unknown>, line: string): string {
  return catalogKey(
    text(query.base),
    text(query.department),
    text(query.majorLine),
    text(query.workshop),
    line,
  )
}

function recordLineRouteIds(
  query: Record<string, unknown>,
  lines: readonly Kbn15LineOption[],
): void {
  for (const item of lines) {
    const line = normalized(item.sscode)
    const routeId = text(item.routeId)
    // Only line-level routes are valid confirm targets. A factory-level id is not a line route.
    if (!line || !routeId || !isLineLevelKbn15Route(routeId)) continue
    const key = boardTestStatusLineKey(query, line)
    const existing = lineRouteIdsByChain.get(key)
    if (existing) existing.add(routeId)
    else lineRouteIdsByChain.set(key, new Set([routeId]))
  }
}

/** Session-owned; intentionally separate from `clearKbn15BoardTestCatalog()`. */
export function clearKbn15LineRouteIdCache(): void {
  lineRouteIdsByChain.clear()
}

function formatKbn15FilterError(status: number, message: string, path = ''): string {
  // 界面文案只在 formatUserFacingFilterError 里决定；不再向现场展示
  // 「重启本地后端 / 改看板开关」这类开发说明。
  return formatUserFacingFilterError({
    source: 'kbn15-filter',
    status,
    detail: [message, path].filter((item) => Boolean(item)).join(' | '),
  })
}

/*
 * 级联目录必须是「等待同步」的读取，不能沿用即时读。
 *
 * 岗位资源/工序（`/lines/{sscode}/station-filters`）按线体按需同步：某个线体 30min 没被访问，
 * 第一次请求只会拿到 `200 [] + X-Kanban-Filter-State: SYNCING`（旧版共享事实后端则返回
 * 202 DATA_WARMING_UP），后台约几秒后才写入选项。即时读会把这次空结果直接当最终答案，
 * 两个下拉框就一直是空的，选不了岗位资源/工序。`fetchReadyDashboardDirectory` 在
 * SYNCING/202 空结果上等待需求同步（最多 20s），与 KBN-06/09/16 的筛选目录一致；
 * 已同步（FRESH/STALE）或确实为空的作用域仍立即返回。
 */
async function requestKbn15Result<T>(
  path: string,
): Promise<{ data: T; state: KanbanFilterState | null }> {
  try {
    const result = await fetchReadyDashboardDirectoryResult<unknown>(`${KBN15_ENDPOINT}${path}`)
    return { data: result.options as T, state: result.state }
  } catch (error) {
    const detail = error as { status?: number; message?: string; code?: string }
    if (detail.code === 'LOAD_CANCELLED' || detail.code === 'DATA_WARMING_UP') throw error
    throw Object.assign(new Error(formatKbn15FilterError(detail.status ?? -1, detail.message || '', path)), {
      status: detail.status, code: detail.code,
    })
  }
}

async function requestKbn15Json<T>(path: string): Promise<T> {
  return (await requestKbn15Result<T>(path)).data
}

export function clearKbn15BoardTestCatalog(): void {
  boardTestStatusFilterRequestId += 1
  catalog = createEmptyCatalog()
  stationFilterStates = new Map()
  clearDashboardDirectoryCache(KBN15_ENDPOINT)
}

onAuthCacheSessionChange(clearKbn15BoardTestCatalog)
// The `/lines` routeId index survives a catalog retry but must not cross auth sessions.
onAuthCacheSessionChange(clearKbn15LineRouteIdCache)

export async function fetchBoardTestStatusFilterOptions(): Promise<DashboardFilterOptions> {
  getAuthCacheNamespace()
  const requestId = boardTestStatusFilterRequestId
  const retryDelaysMs = [500, 1500]
  let modes: Kbn15ModeOption[] | null = null
  let lastError: Error | null = null

  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      modes = await requestKbn15Json<Kbn15ModeOption[]>('/modes')
      break
    } catch (error) {
      lastError = error instanceof Error ? error : new Error('板测看板筛选接口加载失败')
      const status = (error as { status?: number }).status
      if ((error as { code?: string }).code === 'LOAD_CANCELLED' || (status !== undefined && status < 500) || attempt === 2) throw lastError
      await new Promise((resolve) => window.setTimeout(resolve, retryDelaysMs[attempt]))
    }
  }

  if (!modes) throw lastError || new Error('板测看板筛选接口加载失败')
  if (requestId !== boardTestStatusFilterRequestId) {
    return cascadeBoardTestStatusFilterOptions()
  }
  catalog.modes = modes
  return {
    base: unique(catalog.modes.map((mode) => mode.displayName)),
    mode: [...DISPLAY_MODE_OPTIONS],
  }
}

async function loadFactories(factoryCode: string): Promise<Kbn15FactoryOption[]> {
  getAuthCacheNamespace()
  const owner = catalog
  const key = normalized(factoryCode)
  const cached = catalog.factoriesByMode.get(key)
  if (cached) return cached
  const result = await requestKbn15Result<Kbn15FactoryOption[]>(
    `/factories?factoryCode=${encodeURIComponent(factoryCode)}`,
  )
  if (owner !== catalog) throw Object.assign(new Error('请求已取消'), { code: 'LOAD_CANCELLED' })
  // A SYNCING empty directory is not a stable catalog entry.
  if (shouldCacheFilterResult(
    `${KBN15_ENDPOINT}/factories?factoryCode=${encodeURIComponent(factoryCode)}`,
    result.data.length,
    result.state,
  )) {
    catalog.factoriesByMode.set(key, result.data)
  }
  return result.data
}

async function loadBigLines(bigsscode: string): Promise<Kbn15BigLineOption[]> {
  getAuthCacheNamespace()
  const owner = catalog
  const key = normalized(bigsscode)
  const cached = catalog.bigLinesByFactory.get(key)
  if (cached) return cached
  const path = `/factories/${encodeURIComponent(bigsscode)}/big-lines`
  const result = await requestKbn15Result<Kbn15BigLineOption[]>(path)
  if (owner !== catalog) throw Object.assign(new Error('请求已取消'), { code: 'LOAD_CANCELLED' })
  if (shouldCacheFilterResult(`${KBN15_ENDPOINT}${path}`, result.data.length, result.state)) {
    catalog.bigLinesByFactory.set(key, result.data)
  }
  return result.data
}

async function loadWorkshops(bigsscode: string, bigLine: Kbn15BigLineOption): Promise<Kbn15WorkshopOption[]> {
  getAuthCacheNamespace()
  const owner = catalog
  const bigssKey = bigLineBigsscode(bigLine)
  const key = catalogKey(bigsscode, bigssKey)
  const cached = catalog.workshopsByBigLine.get(key)
  if (cached) return cached
  const path = `/factories/${encodeURIComponent(bigsscode)}/big-lines/${encodeURIComponent(bigssKey)}/workshops`
  const result = await requestKbn15Result<Kbn15WorkshopOption[]>(path)
  if (owner !== catalog) throw Object.assign(new Error('请求已取消'), { code: 'LOAD_CANCELLED' })
  if (shouldCacheFilterResult(`${KBN15_ENDPOINT}${path}`, result.data.length, result.state)) {
    catalog.workshopsByBigLine.set(key, result.data)
  }
  return result.data
}

async function loadLines(
  bigsscode: string,
  bigLine: Kbn15BigLineOption,
  segcode: string,
  query: Record<string, unknown>,
): Promise<Kbn15LineOption[]> {
  getAuthCacheNamespace()
  const owner = catalog
  const bigssKey = bigLineBigsscode(bigLine)
  const key = catalogKey(bigsscode, bigssKey, segcode)
  const cached = catalog.linesByWorkshop.get(key)
  if (cached) {
    recordLineRouteIds(query, cached)
    return cached
  }
  const path = `/factories/${encodeURIComponent(bigsscode)}/big-lines/${encodeURIComponent(bigssKey)}/workshops/${encodeURIComponent(segcode)}/lines`
  const result = await requestKbn15Result<Kbn15LineOption[]>(path)
  if (owner !== catalog) throw Object.assign(new Error('请求已取消'), { code: 'LOAD_CANCELLED' })
  // Keep the `/lines`-issued line routeIds even if the option list itself is transient.
  recordLineRouteIds(query, result.data)
  if (shouldCacheFilterResult(`${KBN15_ENDPOINT}${path}`, result.data.length, result.state)) {
    catalog.linesByWorkshop.set(key, result.data)
  }
  return result.data
}

async function loadStationFilters(bigsscode: string, sscode: string): Promise<Kbn15StationFilterOption[]> {
  getAuthCacheNamespace()
  const owner = catalog
  const key = catalogKey(bigsscode, sscode)
  const cached = catalog.stationFiltersByLine.get(key)
  const observed = stationFilterStates.get(key)
  if (cached && observed && Date.now() - observed.updatedAt < STATION_FILTER_CACHE_MS) return cached
  catalog.stationFiltersByLine.delete(key)
  const path = `/factories/${encodeURIComponent(bigsscode)}/lines/${encodeURIComponent(sscode)}/station-filters`
  try {
    const result = await requestKbn15Result<Kbn15StationFilterOption[]>(path)
    if (owner !== catalog) throw Object.assign(new Error('请求已取消'), { code: 'LOAD_CANCELLED' })
    stationFilterStates.set(key, { state: result.state, updatedAt: Date.now() })
    if (shouldCacheFilterResult(`${KBN15_ENDPOINT}${path}`, result.data.length, result.state)) {
      catalog.stationFiltersByLine.set(key, result.data)
    }
    return result.data
  } catch (error) {
    // The ready reader spends its whole warming budget polling a SYNCING directory and only
    // then throws DATA_WARMING_UP. Record the observed state so the panel can say "syncing"
    // instead of presenting the empty pair as "no data".
    if (owner === catalog && (error as { code?: string }).code === 'DATA_WARMING_UP') {
      stationFilterStates.set(key, { state: 'SYNCING', updatedAt: Date.now() })
    }
    throw error
  }
}

function resolveMode(query: Record<string, unknown>): Kbn15ModeOption | undefined {
  const selected = normalized(query.base)
  if (!selected) return undefined
  return catalog.modes.find((mode) =>
    normalized(mode.displayName) === selected || normalized(mode.factoryCode) === selected)
}

function resolveFactory(query: Record<string, unknown>): Kbn15FactoryOption | undefined {
  const mode = resolveMode(query)
  if (!mode) return undefined
  const factories = catalog.factoriesByMode.get(normalized(mode.factoryCode)) || []
  const selected = normalized(query.department)
  if (!selected) return undefined
  return factories.find((factory) =>
    normalized(accountSetDisplayName(factory)) === selected
    || normalized(factory.displayName) === selected
    || normalized(factory.bigsscode) === selected)
}

function resolveBigLine(query: Record<string, unknown>): Kbn15BigLineOption | undefined {
  const factory = resolveFactory(query)
  if (!factory) return undefined
  const bigLines = catalog.bigLinesByFactory.get(normalized(factory.bigsscode)) || []
  const selected = normalized(query.majorLine)
  if (!selected) return undefined
  return bigLines.find((line) =>
    normalized(line.paramAlias) === selected || normalized(line.paramCode) === selected)
}

function resolveWorkshop(query: Record<string, unknown>): Kbn15WorkshopOption | undefined {
  const factory = resolveFactory(query)
  const bigLine = resolveBigLine(query)
  if (!factory || !bigLine) return undefined
  const workshops = catalog.workshopsByBigLine.get(catalogKey(factory.bigsscode, bigLineBigsscode(bigLine))) || []
  const selected = normalized(query.workshop)
  if (!selected) return undefined
  return workshops.find((workshop) =>
    normalized(workshop.segdesc) === selected || normalized(workshop.segcode) === selected)
}

function resolveLine(query: Record<string, unknown>): Kbn15LineOption | undefined {
  const factory = resolveFactory(query)
  const bigLine = resolveBigLine(query)
  const workshop = resolveWorkshop(query)
  if (!factory || !bigLine || !workshop) return undefined
  const lines = catalog.linesByWorkshop.get(
    catalogKey(factory.bigsscode, bigLineBigsscode(bigLine), workshop.segcode),
  ) || []
  const selected = normalized(query.line)
  if (!selected) return undefined
  return lines.find((line) => normalized(line.sscode) === selected)
}

export function cascadeBoardTestStatusFilterOptions(
  query: Record<string, unknown> = {},
): DashboardFilterOptions {
  getAuthCacheNamespace()
  const mode = resolveMode(query)
  const factories = mode ? catalog.factoriesByMode.get(normalized(mode.factoryCode)) || [] : []
  const factory = resolveFactory(query)
  const bigLines = factory ? catalog.bigLinesByFactory.get(normalized(factory.bigsscode)) || [] : []
  const bigLine = resolveBigLine(query)
  const workshops = factory && bigLine
    ? catalog.workshopsByBigLine.get(catalogKey(factory.bigsscode, bigLineBigsscode(bigLine))) || []
    : []
  const workshop = resolveWorkshop(query)
  const lines = factory && bigLine && workshop
    ? catalog.linesByWorkshop.get(catalogKey(factory.bigsscode, bigLineBigsscode(bigLine), workshop.segcode)) || []
    : []
  return {
    base: unique(catalog.modes.map((item) => item.displayName)),
    department: unique(factories.map(accountSetDisplayName)),
    majorLine: unique(bigLines.map((item) => item.paramAlias)),
    workshop: unique(workshops.map((item) => item.segdesc)),
    line: unique(lines.map((item) => item.sscode)),
    mode: [...DISPLAY_MODE_OPTIONS],
    positionResource: resolveBoardTestStatusPositionResourceOptions(query),
    process: resolveBoardTestStatusProcessOptions(query),
  }
}

/** Current line's valid process opcodes for the selected station resource (or all). */
export function resolveBoardTestStatusProcessOptions(
  query: Record<string, unknown> = {},
): string[] {
  getAuthCacheNamespace()
  const factory = resolveFactory(query)
  const line = resolveLine(query)
  if (!factory || !line) return []
  const stationFilters = catalog.stationFiltersByLine.get(
    catalogKey(factory.bigsscode, line.sscode)) || []
  const selectedResources = new Set(parseBoardTestStationSelection(query.positionResource).map(normalized))
  return unique(stationFilters
    .filter((item) => !selectedResources.size || selectedResources.has(normalized(item.resCode)))
    .map((item) => item.opCode))
}

/** Current line's valid station resources for the selected process (or all). */
export function resolveBoardTestStatusPositionResourceOptions(
  query: Record<string, unknown> = {},
): string[] {
  getAuthCacheNamespace()
  const factory = resolveFactory(query)
  const line = resolveLine(query)
  if (!factory || !line) return []
  const stationFilters = catalog.stationFiltersByLine.get(
    catalogKey(factory.bigsscode, line.sscode)) || []
  const selectedProcesses = new Set(parseBoardTestStationSelection(query.process).map(normalized))
  return unique(stationFilters
    .filter((item) => !selectedProcesses.size || selectedProcesses.has(normalized(item.opCode)))
    .map((item) => item.resCode))
}

/** True once the board-test catalog has been published; an empty catalog is not authoritative. */
export function isBoardTestStatusCatalogLoaded(): boolean {
  return catalog.modes.length > 0 || catalog.factoriesByMode.size > 0
}

export async function loadBoardTestStatusCascadeOptions(
  changedKey: string,
  query: Record<string, unknown>,
): Promise<Partial<DashboardFilterOptions>> {
  if (changedKey === 'base') {
    const mode = resolveMode(query)
    if (!mode) return { department: [], majorLine: [], workshop: [], line: [], positionResource: [], process: [] }
    const factories = await loadFactories(mode.factoryCode)
    return {
      department: unique(factories.map(accountSetDisplayName)),
      majorLine: [],
      workshop: [],
      line: [],
      positionResource: [],
      process: [],
    }
  }

  if (changedKey === 'department') {
    const factory = resolveFactory(query)
    if (!factory) return { majorLine: [], workshop: [], line: [], positionResource: [], process: [] }
    const bigLines = await loadBigLines(factory.bigsscode)
    return {
      majorLine: unique(bigLines.map((item) => item.paramAlias)),
      workshop: [],
      line: [],
      positionResource: [],
      process: [],
    }
  }

  if (changedKey === 'majorLine') {
    const factory = resolveFactory(query)
    const bigLine = resolveBigLine(query)
    if (!factory || !bigLine) return { workshop: [], line: [], positionResource: [], process: [] }
    const workshops = await loadWorkshops(factory.bigsscode, bigLine)
    return {
      workshop: unique(workshops.map((item) => item.segdesc)),
      line: [],
      positionResource: [],
      process: [],
    }
  }

  if (changedKey === 'workshop') {
    const factory = resolveFactory(query)
    const bigLine = resolveBigLine(query)
    const workshop = resolveWorkshop(query)
    if (!factory || !bigLine || !workshop) return { line: [], positionResource: [], process: [] }
    const lines = await loadLines(factory.bigsscode, bigLine, workshop.segcode, query)
    return {
      line: unique(lines.map((item) => item.sscode)),
      positionResource: [],
      process: [],
    }
  }

  if (changedKey === 'line') {
    const factory = resolveFactory(query)
    const line = resolveLine(query)
    if (!factory || !line) return { positionResource: [], process: [] }
    const stationFilters = await loadStationFilters(factory.bigsscode, line.sscode)
    return {
      positionResource: unique(stationFilters.map((item) => item.resCode)),
      process: unique(stationFilters.map((item) => item.opCode)),
    }
  }

  if (changedKey === 'positionResource' || changedKey === 'process') {
    const factory = resolveFactory(query)
    const line = resolveLine(query)
    if (!factory || !line) return { positionResource: [], process: [] }
    await loadStationFilters(factory.bigsscode, line.sscode)
    return changedKey === 'positionResource'
      ? { process: resolveBoardTestStatusProcessOptions(query) }
      : { positionResource: resolveBoardTestStatusPositionResourceOptions(query) }
  }

  return {}
}

/**
 * Trusted line routeId for the selected chain.
 *
 * Order: explicit line-level `routeId` → the cascade catalog's `/lines` option → the
 * chain-scoped `/lines` index retained across `clearKbn15BoardTestCatalog()`. The index
 * only answers when the exact visible chain and sscode map to one distinct line-level id;
 * unknown, factory-level and ambiguous matches stay `null`.
 */
export function getBoardTestStatusLineRouteId(query: Record<string, unknown> = {}): string | null {
  getAuthCacheNamespace()
  const explicitRouteId = text(query.routeId)
  if (explicitRouteId) {
    return isLineLevelKbn15Route(explicitRouteId) ? explicitRouteId : null
  }
  const line = resolveLine(query)
  const catalogRouteId = text(line?.routeId)
  if (catalogRouteId && isLineLevelKbn15Route(catalogRouteId)) return catalogRouteId

  const selectedLine = normalized(query.line ?? query.sscode ?? query.lineCode)
  if (!selectedLine) return null
  const routeIds = lineRouteIdsByChain.get(boardTestStatusLineKey(query, selectedLine))
  return routeIds && routeIds.size === 1 ? [...routeIds][0] ?? null : null
}

export function resolveBoardTestStatusRouteId(query: Record<string, unknown> = {}): string | null {
  return getBoardTestStatusLineRouteId(query)
}

/**
 * Resolve the line route from the already authorized `BOARD_TEST_STATUS_MONITOR/routes` directory.
 *
 * `resolveBoardTestStatusRouteId()` first reads the module-level cascade catalog and then the
 * `/lines` routeId index. When neither can resolve (for example a line restored without a
 * `/lines` read in this session), confirm may fall back to this board's trusted, authorized
 * `/routes` directory. The confirm path only refreshes that directory when the selected line
 * has no known line-level routeId; when it does, `/routes` is skipped.
 *
 * Match by line (sscode) plus the account-set source code derived from the department label.
 * Legacy display-name departments fall back to the base prefix. Out-of-catalog routes (组包库 /
 * `_STANDBY`) are never candidates, and an ambiguous match stays unresolved.
 */
export function resolveBoardTestStatusRouteIdFromRoutes(
  query: Record<string, unknown> = {},
  routes: ReadonlyArray<Record<string, unknown>> = [],
): string | null {
  const line = normalized(query.line)
  if (!line || routes.length === 0) return null
  const base = normalized(query.base)
  const departmentCode = normalized(sourceSystemCodeForUnifiedAccountSetLabel(query.department)).toUpperCase()
  const matched = new Set<string>()
  for (const route of routes) {
    const routeId = text(route.routeId)
    if (!routeId || !isLineLevelKbn15Route(routeId)) continue
    if (normalized(route.sscode) !== line) continue
    if (isExcludedAccountSetRoute(route)) continue
    if (departmentCode) {
      if (routeSourceSystemCode(route).toUpperCase() !== departmentCode) continue
    } else {
      if (!base) continue
      const label = SOURCE_SYSTEM_CODE_LABELS[routeSourceSystemCode(route).toUpperCase()] || ''
      if (!normalized(label).startsWith(base) && normalized(route.factoryCode) !== base) continue
    }
    matched.add(routeId)
  }
  return matched.size === 1 ? [...matched][0]! : null
}

/**
 * Whether one level of the selected KBN-15 chain currently resolves in the cascade catalog.
 * Used when replaying a saved chain: a level that cannot resolve (stale value or a parent
 * directory still syncing) stops the replay instead of letting downstream no-ops look valid.
 */
export function isBoardTestStatusLevelResolved(
  query: Record<string, unknown> = {},
  level: 'base' | 'department' | 'majorLine' | 'workshop' | 'line',
): boolean {
  getAuthCacheNamespace()
  switch (level) {
    case 'base': return Boolean(resolveMode(query))
    case 'department': return Boolean(resolveFactory(query))
    case 'majorLine': return Boolean(resolveBigLine(query))
    case 'workshop': return Boolean(resolveWorkshop(query))
    case 'line': return Boolean(resolveLine(query))
  }
}

/**
 * Last observed publication state of the selected line's station-filter directory.
 * `null` means "not requested yet / unknown"; the panel shows no hint in that case.
 */
export function getBoardTestStatusStationFilterState(
  query: Record<string, unknown> = {},
): KanbanFilterState | null {
  getAuthCacheNamespace()
  const factory = resolveFactory(query)
  const line = resolveLine(query)
  if (!factory || !line) return null
  return stationFilterStates.get(catalogKey(factory.bigsscode, line.sscode))?.state ?? null
}
