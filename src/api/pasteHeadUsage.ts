import { request, isWarmingEnvelope } from '@/utils/request'
import { getAuthCacheNamespace, onAuthCacheSessionChange } from '@/security/authCacheSession'
import {
  matchPasteHeadRoute,
  resolvePasteHeadAccountSetCode,
  resolvePasteHeadDepartmentCode,
  resolvePasteHeadFactoryCode,
} from './kbn10UsageMapping'
import type { KanbanFilterState } from './filterSyncStatus'

export {
  PASTE_HEAD_BASES,
  PASTE_HEAD_PORTAL_FIELDS,
  SMT_PASTE_HEAD_ACCOUNT_SETS,
  applyPasteHeadFilterChange,
  cascadePasteHeadFilterOptions,
  isSupportedPasteHeadAccountSet,
  pasteHeadDashboardCodeForBackend,
  pasteHeadWorkshopsFromRoutes,
  mergePasteHeadWorkshopOptions,
  resolvePasteHeadAccountSetCode,
} from './kbn10UsageMapping'

/**
 * 贴片头/吸嘴看板的账套 label 用于 Portal 展示，code 用于后端 factoryCode。
 * 不要把中文 label 直接当作后端路径参数。
 */

export const SMT_PASTE_HEAD_DASHBOARD_TYPES = [
  {
    label: '贴片头看板',
    backendCode: 'SMT_PASTE_HEAD_USAGE',
    componentKey: 'smt-paste-head-usage',
    routePath: '/smt-paste-head-usage',
  },
  {
    label: '吸嘴看板',
    backendCode: 'SMT_SUCTION_NOZZLE_USAGE',
    componentKey: 'paste-head-usage',
    routePath: '/paste-head-usage',
  },
] as const

export type PasteHeadUsageBackendCode = 'SMT_PASTE_HEAD_USAGE' | 'SMT_SUCTION_NOZZLE_USAGE'

const backendCodeByDashboardType = new Map(
  SMT_PASTE_HEAD_DASHBOARD_TYPES.flatMap(({ label, backendCode }) => [
    [label.trim().toLowerCase(), backendCode],
    [backendCode.trim().toLowerCase(), backendCode],
  ]),
)

export function resolvePasteHeadDashboardTypeCode(value: unknown): PasteHeadUsageBackendCode | '' {
  const normalized = String(value ?? '').trim().toLowerCase()
  return backendCodeByDashboardType.get(normalized) ?? ''
}

export function getPasteHeadDashboardTypeConfig(value: unknown) {
  const normalized = String(value ?? '').trim().toLowerCase()
  return SMT_PASTE_HEAD_DASHBOARD_TYPES.find(({ label, backendCode }) =>
    label.trim().toLowerCase() === normalized || backendCode.trim().toLowerCase() === normalized,
  ) ?? null
}

export function getPasteHeadBackendCode(
  dashboardCode: string,
  dashboardType?: unknown,
): PasteHeadUsageBackendCode | null {
  const selectedType = resolvePasteHeadDashboardTypeCode(dashboardType)
  if (selectedType) return selectedType
  if (dashboardCode === 'paste_head_usage' || dashboardCode === 'SMT_SUCTION_NOZZLE_USAGE') {
    return 'SMT_SUCTION_NOZZLE_USAGE'
  }
  if (dashboardCode === 'smt_paste_head_usage' || dashboardCode === 'SMT_PASTE_HEAD_USAGE') {
    return 'SMT_PASTE_HEAD_USAGE'
  }
  return null
}

export function isSupportedPasteHeadDashboardType(value: unknown): boolean {
  return Boolean(resolvePasteHeadDashboardTypeCode(value))
}

interface DepartmentRecord {
  departmentCode?: unknown
  departmentName?: unknown
  [key: string]: unknown
}

const DEPARTMENTS_WARMING_BUDGET_MS = 20_000
const DEPARTMENTS_WARMING_RETRY_CAP_MS = 10_000
const DEPARTMENT_CACHE_MS = 30_000
const departmentCache = new Map<string, { values: string[]; expiresAt: number }>()

function normalizeDepartmentList(value: unknown): string[] {
  const rows = Array.isArray(value)
    ? value
    : value && typeof value === 'object' && Array.isArray((value as { data?: unknown }).data)
      ? (value as { data: unknown[] }).data
      : []

  return [...new Set(rows.map((item) => {
    if (typeof item === 'string' || typeof item === 'number') return String(item).trim()
    const record = item && typeof item === 'object' ? item as DepartmentRecord : {}
    return String(record.departmentCode ?? record.deptCode ?? '').trim()
  }).filter(Boolean))]
}

/** GET .../{factoryCode}/departments; the backend owns the Oracle TBLSS values. */
export async function fetchPasteHeadDepartments(
  dashboardCode: PasteHeadUsageBackendCode,
  factoryCode: string,
  forceRefresh = false,
): Promise<string[]> {
  const normalizedFactoryCode = resolvePasteHeadAccountSetCode(factoryCode)
  const cacheKey = `${getAuthCacheNamespace()}:${dashboardCode}:${normalizedFactoryCode}`
  if (forceRefresh) departmentCache.delete(cacheKey)
  const cached = departmentCache.get(cacheKey)
  if (cached && cached.expiresAt > Date.now()) return cached.values
  if (cached) departmentCache.delete(cacheKey)

  const loadDepartments = async () => {
    const warmingStartedAt = Date.now()
    for (;;) {
      const response = await request<Array<Record<string, unknown>>>({
        url: `/v1/dashboards/${encodeURIComponent(dashboardCode)}/factories/${encodeURIComponent(normalizedFactoryCode)}/departments`,
        method: 'GET',
      })
      // 202 信封（success=true 但 data=null）：目录单元刚部署或刚过 5 分钟有效期时按服务端
      // 建议间隔有界重试，避免首次打开看板就停在「制造部」为空；预算耗尽后再显示诚实文案。
      const warming = isWarmingEnvelope(response)
        || (response.success && response.data == null
          && (response.code === 202 || response.errorCode === 'DATA_WARMING_UP'))
        // A cold local directory may answer 200 + empty while its background publication runs.
        // It is a warming state, not a legitimate empty account-set list.
        || (response.success && Array.isArray(response.data)
          && response.data.length === 0 && response.filterState === 'SYNCING')
      if (!warming) return response
      if (Date.now() - warmingStartedAt >= DEPARTMENTS_WARMING_BUDGET_MS) {
        throw new Error('数据准备中，请稍后重试')
      }
      const delayMs = Math.min(
        Math.max(response.retryAfterMillis ?? 2000, 1000), DEPARTMENTS_WARMING_RETRY_CAP_MS)
      await new Promise((resolve) => window.setTimeout(resolve, delayMs))
    }
  }
  const namespace = getAuthCacheNamespace()
  const response = await loadDepartments()
  if (getAuthCacheNamespace() !== namespace) {
    throw Object.assign(new Error('请求所属会话已变更'), { code: 'LOAD_CANCELLED' })
  }
  if (!response.success) {
    throw new Error(`${response.message || '获取制造部失败'}${response.code ? ` (${response.code})` : ''}`)
  }

  const departments = normalizeDepartmentList(response.data)
  if (departments.length === 0) {
    // 200 + 空 = 合法空态：返回空数组，由面板展示「未获取到制造部，请稍后重试」
    // 或回退路由级车间选项，不再抛「未返回可用制造部」。
    return []
  }
  departmentCache.set(cacheKey, { values: departments, expiresAt: Date.now() + DEPARTMENT_CACHE_MS })
  return departments
}
export function clearPasteHeadDepartmentCache(): void {
  nozzleCacheGeneration += 1
  departmentCache.clear()
  nozzleDepartmentCache = null
  nozzleDepartmentState = undefined
  nozzleDepartmentRouteCache.clear()
}

/**
 * 吸嘴看板 `GET /v1/dashboards/SMT_SUCTION_NOZZLE_USAGE/routes`（2026-10-17 改约）
 * 只返回部门级摘要；路由明细走 `/departments/{departmentCode}/routes`。
 */
export type SmtSuctionNozzleDepartmentOption = {
  factoryCode: string
  displayName: string
  departmentCode: string
  workshopName: string
}

/** 部门路由明细（原 `/routes` 的 9 字段结构）。 */
export type SmtSuctionNozzleUsageRouteOption = {
  routeId: string
  factoryCode: string
  accountSet: string
  factoryName: string
  department: string
  departmentCode: string
  workshopName: string
  kanbanType: string
  sourceSystemCode: string
  [key: string]: unknown
}

const NOZZLE_ROUTES_WARMING_BUDGET_MS = 20_000
const NOZZLE_DEPARTMENT_CACHE_MS = 30_000
const NOZZLE_DEPARTMENT_ROUTE_CACHE_MS = 30_000
let nozzleDepartmentCache: {
  namespace: string
  rows: SmtSuctionNozzleDepartmentOption[]
  expiresAt: number
} | null = null
let nozzleDepartmentState: KanbanFilterState | null | undefined
const nozzleDepartmentRouteCache = new Map<string, {
  routes: SmtSuctionNozzleUsageRouteOption[]
  expiresAt: number
}>()
/** Monotonic invalidation for the shared SN summary and department-route caches. */
let nozzleCacheGeneration = 0

onAuthCacheSessionChange(() => {
  nozzleCacheGeneration += 1
  departmentCache.clear()
  nozzleDepartmentCache = null
  nozzleDepartmentState = undefined
  nozzleDepartmentRouteCache.clear()
})

function readText(value: unknown): string {
  return typeof value === 'string' || typeof value === 'number' ? String(value).trim() : ''
}

/** 与通用路由目录一致：202 DATA_WARMING_UP 按服务端建议间隔有界轮询。 */
async function requestSmtSuctionNozzleRows(url: string): Promise<{
  rows: Array<Record<string, unknown>>
  state: KanbanFilterState | null
}> {
  const namespace = getAuthCacheNamespace()
  const generation = nozzleCacheGeneration
  const startedAtMs = Date.now()
  const cancelled = () => Object.assign(
    new Error('请求所属缓存代次已失效'), { code: 'LOAD_CANCELLED' })
  for (;;) {
    if (getAuthCacheNamespace() !== namespace || generation !== nozzleCacheGeneration) {
      throw cancelled()
    }
    const response = await request<Array<Record<string, unknown>>>({ url, method: 'GET' })
    // A concurrent 403 clears the shared caches and increments the generation. This request
    // must stop before processing its own response, including on the 403 side-effect path.
    if (getAuthCacheNamespace() !== namespace || generation !== nozzleCacheGeneration) {
      throw cancelled()
    }
    if (response.success && Array.isArray(response.data)) {
      // SYNCING + empty is a warming state, not an authoritative empty directory.
      if (response.data.length > 0 || response.filterState !== 'SYNCING') {
        return { rows: response.data, state: response.filterState ?? null }
      }
    }
    // 与 `fetchDashboardRoutesOnce` 同口径：202 / DATA_WARMING_UP 都按预热处理。
    const isWarming = isWarmingEnvelope(response)
      || response.code === 202
      || response.errorCode === 'DATA_WARMING_UP'
      || (response.success && Array.isArray(response.data) && response.filterState === 'SYNCING')
    if (!isWarming) {
      const status = response.code
      if (status === 401 || status === 403) {
        // A revoked SN permission invalidates the summary and its department routes; keeping
        // them would let the confirmation helper treat the old scope as usable. The generation
        // bump also fences older in-flight 200 responses from repopulating either layer.
        nozzleCacheGeneration += 1
        departmentCache.clear()
        nozzleDepartmentCache = null
        nozzleDepartmentState = undefined
        nozzleDepartmentRouteCache.clear()
      }
      throw Object.assign(
        new Error(`${response.message || '获取吸嘴看板路由失败'}${status ? ` (${status})` : ''}`),
        { status, code: response.errorCode || (status ? String(status) : '') },
      )
    }
    if (Date.now() - startedAtMs >= NOZZLE_ROUTES_WARMING_BUDGET_MS) {
      throw Object.assign(new Error('数据准备中，请稍后重试'), {
        code: 'DATA_WARMING_UP',
        state: 'SYNCING',
      })
    }
    const delayMs = Math.min(Math.max(response.retryAfterMillis ?? 2000, 1000), 10_000)
    await new Promise<void>((resolve) => { window.setTimeout(resolve, delayMs) })
  }
}

function normalizeSmtSuctionNozzleDepartment(
  row: Record<string, unknown>,
): SmtSuctionNozzleDepartmentOption | null {
  const factoryCode = readText(row.factoryCode ?? row.factory_code ?? row.accountSet)
  const departmentCode = readText(row.departmentCode ?? row.department_code ?? row.department ?? row.deptCode)
  if (!factoryCode || !departmentCode) return null
  return {
    factoryCode,
    displayName: readText(row.displayName ?? row.display_name ?? row.factoryName ?? factoryCode),
    departmentCode,
    workshopName: readText(row.workshopName ?? row.workshop_name ?? row.workshop) || departmentCode,
  }
}

function normalizeSmtSuctionNozzleRoute(
  row: Record<string, unknown>,
): SmtSuctionNozzleUsageRouteOption | null {
  const routeId = readText(row.routeId ?? row.route_id ?? row.id)
  if (!routeId) return null
  const departmentCode = readText(row.departmentCode ?? row.department_code ?? row.department)
  return {
    ...row,
    routeId,
    factoryCode: readText(row.factoryCode ?? row.factory_code ?? row.accountSet),
    accountSet: readText(row.accountSet ?? row.account_set ?? row.factoryCode),
    factoryName: readText(row.factoryName ?? row.factory_name ?? row.displayName),
    department: readText(row.department ?? departmentCode),
    departmentCode,
    workshopName: readText(row.workshopName ?? row.workshop_name ?? row.workshop) || departmentCode,
    kanbanType: readText(row.kanbanType ?? row.kanban_type),
    sourceSystemCode: readText(row.sourceSystemCode ?? row.source_system_code ?? row.oracleSourceSystemCode),
  }
}

/** 部门级摘要（账套 + 制造部）；筛选面板的部门列表来源。 */
export async function fetchSmtSuctionNozzleDepartments(
  forceRefresh = false,
): Promise<SmtSuctionNozzleDepartmentOption[]> {
  const namespace = getAuthCacheNamespace()
  const generation = nozzleCacheGeneration
  if (!forceRefresh) {
    const cached = nozzleDepartmentCache
    if (cached?.namespace === namespace && cached.expiresAt > Date.now()) return cached.rows
    // Keep the last complete summary while refreshing; a failed refresh must not blank the
    // already valid account-set/workshop cascade.
  }
  const result = await requestSmtSuctionNozzleRows('/v1/dashboards/SMT_SUCTION_NOZZLE_USAGE/routes')
  if (generation !== nozzleCacheGeneration || getAuthCacheNamespace() !== namespace) {
    throw Object.assign(new Error('请求所属目录已失效'), { code: 'LOAD_CANCELLED' })
  }
  nozzleDepartmentState = result.state
  const departments = result.rows
    .map((row) => normalizeSmtSuctionNozzleDepartment(row))
    .filter((row): row is SmtSuctionNozzleDepartmentOption => row !== null)
  // A SYNCING summary may be partial; reuse it for this request but never cache it as complete.
  if (result.state !== 'SYNCING') {
    nozzleDepartmentCache = {
      namespace,
      rows: departments,
      expiresAt: Date.now() + NOZZLE_DEPARTMENT_CACHE_MS,
    }
  }
  return departments
}

export function getCachedSmtSuctionNozzleDepartments(): SmtSuctionNozzleDepartmentOption[] {
  const namespace = getAuthCacheNamespace()
  const cached = nozzleDepartmentCache
  if (!cached || cached.namespace !== namespace) return []
  // Expiry marks the summary due for refresh, not a reason to blank an already valid cascade.
  return cached.rows
}

export function getSmtSuctionNozzleDepartmentCatalogState(): KanbanFilterState | null | undefined {
  getAuthCacheNamespace()
  return nozzleDepartmentState
}

/** True when the summary is last-known (expired) or absent and needs an async refresh. */
export function isSmtSuctionNozzleDepartmentCacheExpired(): boolean {
  const namespace = getAuthCacheNamespace()
  const cached = nozzleDepartmentCache
  return !cached || cached.namespace !== namespace || cached.expiresAt <= Date.now()
}

/**
 * 选中部门（制造部 departmentCode）后取该部门的路由明细。
 * 同一部门名可能属于多个帐套；带 factoryCode 时后端只读取该帐套，避免被其他帐套的预热状态阻塞。
 */
export async function fetchSmtSuctionNozzleDepartmentRoutes(
  departmentCode: string,
  factoryCode = '',
  forceRefresh = false,
): Promise<SmtSuctionNozzleUsageRouteOption[]> {
  const department = String(departmentCode ?? '').trim()
  if (!department) return []
  const factory = String(factoryCode ?? '').trim()
  const namespace = getAuthCacheNamespace()
  const generation = nozzleCacheGeneration
  const cacheKey = `${namespace}:${department}:${factory}`
  if (forceRefresh) {
    nozzleDepartmentRouteCache.delete(cacheKey)
  } else {
    const cached = nozzleDepartmentRouteCache.get(cacheKey)
    if (cached && cached.expiresAt > Date.now()) return cached.routes
    // Expired entries stay as last-known until a successful response replaces them.
  }
  const factoryQuery = factory ? `?factoryCode=${encodeURIComponent(factory)}` : ''
  const result = await requestSmtSuctionNozzleRows(
    `/v1/dashboards/SMT_SUCTION_NOZZLE_USAGE/departments/${encodeURIComponent(department)}/routes${factoryQuery}`,
  )
  if (generation !== nozzleCacheGeneration || getAuthCacheNamespace() !== namespace) {
    throw Object.assign(new Error('请求所属目录已失效'), { code: 'LOAD_CANCELLED' })
  }
  const routes = result.rows
    .map((row) => normalizeSmtSuctionNozzleRoute(row))
    .filter((row): row is SmtSuctionNozzleUsageRouteOption => row !== null)
  if (result.state !== 'SYNCING') {
    nozzleDepartmentRouteCache.set(cacheKey, {
      routes,
      expiresAt: Date.now() + NOZZLE_DEPARTMENT_ROUTE_CACHE_MS,
    })
  }
  return routes
}

/**
 * 吸嘴看板快照的 routeId 解析：先按筛选值定位部门，再匹配该部门的路由明细。
 * 显式 routeId（分享链接）沿用原行为直接使用。
 */
export async function resolveSmtSuctionNozzleRouteId(query: Record<string, unknown>): Promise<string> {
  const requestedRouteId = readText(query.routeId)
  if (requestedRouteId) return requestedRouteId
  const departmentCode = resolvePasteHeadDepartmentCode(query)
  if (!departmentCode) {
    throw new Error('ROUTE_NOT_FOUND: SMT 吸嘴看板需要账套（department）和制造部（workshop）')
  }
  const factoryCode = resolvePasteHeadFactoryCode(query)
  const routes = await fetchSmtSuctionNozzleDepartmentRoutes(departmentCode, factoryCode)
  return matchPasteHeadRoute(routes, query)
}
