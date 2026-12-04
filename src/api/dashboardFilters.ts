import { getAuthCacheNamespace, onAuthCacheSessionChange } from '@/security/authCacheSession'
import {
  clearDashboardRouteCache,
  fetchDashboardRoutesResult,
  getHttpCachedDashboardRoutes,
  type DashboardRouteRecord,
  type DashboardRoutesFetchOptions,
} from './dashboardSnapshots'
import type { KanbanFilterState } from './filterSyncStatus'
import type { DashboardFilterOptions } from '@/types/filterOptions'
import { accountSetValuesForRoute } from './accountSetCatalog.ts'
import { cascadeSmtMaterialDeductionOptions } from './kbn04PortalFilters'
import { matchDashboardRouteId } from './dashboardRouteResolve'
import {
  cascadeFeederFilterOptions,
  feederDimensionValues,
  resolveFeederRouteId,
  type FeederField,
} from './kbn11FeederPortal'
import {
  cascadeStencilStatusOptions,
  matchStencilStatusRouteId,
} from './kbn12StencilPortal'
import {
  cascadeBoardTestStatusFilterOptions,
  fetchBoardTestStatusFilterOptions,
  resolveBoardTestStatusRouteId,
  resolveBoardTestStatusRouteIdFromRoutes,
} from './kbn15BoardTestPortal'
import {
  cascadeWorkOrderFilterOptions,
  resolveWorkOrderRouteId,
  type WorkOrderFilterField,
  workOrderDimensionValues,
} from './kbn02WorkOrderPortalFilters'
import {
  cascadeCentralControlFilterOptions,
  resolveCentralControlRouteId,
  resolveCentralControlBigsscode,
  resolveCentralControlCustomerMode,
  setCentralControlDiscoveredFactories,
  setCentralControlDiscoveredWorkshops,
  normalizeCentralControlQuery,
} from './kbn03CentralControlPortalFilters'
import {
  cascadeEquipmentMaintenanceFilterOptions,
  resolveEquipmentMaintenanceRouteId,
} from './kbn09EquipmentMaintenancePortal'
import {
  cascadeProductionProcessWipFilterOptions,
  fetchProductionProcessWipFilterOptions,
  resolveProductionProcessWipRouteId,
} from './kbn05ProductionProcessWipPortal'
import {
  cascadeMainboardRepairFilterOptions,
  resolveMainboardRepairRouteId,
} from './kbn16MainboardRepairPortal'
import {
  cascadeHmiWorkOrderFilterOptions,
  isHmiWorkOrderPortalCode,
  resolveHmiWorkOrderRouteId,
} from './kbn13HmiWorkOrderPortal'
import {
  cascadeSmtRepairWorkOrderFilterOptions,
  resolveSmtRepairWorkOrderRouteId,
} from './kbn17SmtRepairWorkOrderPortal'

import {
  ASSEMBLY_LINE_ROUTE_BACKEND_CODE,
  isAssemblyLineDashboard,
} from './assemblyLinePortalFilters'
import {
  cascadeZeroDefectFilterOptions,
  enrichZeroDefectRoutes,
  resolveZeroDefectRouteId,
  type ZeroDefectRouteRecord,
} from './kbn06ZeroDefectPortalFilters.ts'
import {
  cascadeKeyPersonnelAttendanceFilterOptions,
  fetchKeyPersonnelAttendanceRoutes,
  KEY_PERSONNEL_ATTENDANCE_BACKEND_CODE,
  resolveKeyPersonnelAttendanceRouteId,
} from './kbn08KeyPersonnelAttendancePortal'
import {
  cascadePersonnelQualificationFilterOptions,
  PERSONNEL_QUALIFICATION_BACKEND_CODE,
  resolvePersonnelQualificationRouteId,
} from './kbn07StaffQualificationPortal'
import {
  PASTE_HEAD_BASES,
  SMT_PASTE_HEAD_DASHBOARD_TYPES,
  cascadePasteHeadFilterOptions,
  fetchSmtSuctionNozzleDepartments,
  getCachedSmtSuctionNozzleDepartments,
  pasteHeadWorkshopsFromRoutes,
} from './pasteHeadUsage'

export function resolveRouteFilterDashboardCode(dashboardCode: string): string {
  if (isHmiWorkOrderPortalCode(dashboardCode)) return 'assembly_work_order'
  return dashboardCode
}

const DASHBOARD_ROUTE_CODES: Record<string, string> = {
  production_process_wip: 'PRODUCTION_PROCESS_WIP',
  feeder_maintenance: 'FEEDER_MAINTENANCE_WARNING',
  paste_head_usage: 'SMT_SUCTION_NOZZLE_USAGE',
  smt_paste_head_usage: 'SMT_PASTE_HEAD_USAGE',
  stencil_status: 'STENCIL_STATUS',
  board_test_status: 'BOARD_TEST_STATUS_MONITOR',
  smt_material_deduction: 'SMT_MATERIAL_DEDUCTION',
  central_control: 'CONTROL_CENTER_GENERAL',
  packaging_production: 'CONTROL_CENTER_HMI',
  work_order_query: 'WORK_ORDER_WIP_GENERAL',
  assembly_work_order: 'HMI_WORK_ORDER_WIP',
  zero_defect: 'ZERO_DEFECT',
  personnel_qualification: PERSONNEL_QUALIFICATION_BACKEND_CODE,
  key_personnel_attendance: 'KEY_POSITION_ATTENDANCE',
  equipment_maintenance: 'EQUIPMENT_MAINTENANCE',
  smt_repair_workorder: 'SMT_REPAIR_WORK_ORDER',
  motherboard_repair: 'SMT_MAINBOARD_REPAIR',
}

/**
 * Real route catalog -> Portal field mapping.
 *
 * Portal values may be human-readable labels, but the snapshot contract still
 * uses the opaque routeId returned by `/routes`. Keep this mapping beside the
 * route adapter so field names cannot drift from the backend contract.
 */
export const REAL_ROUTE_DIMENSION_MAP = {
  feeder_maintenance: {
    // factoryCode 是账套代号，由 kbn11FeederPortal 映射为惠州/南昌；制造部展示账套中文名。
    base: ['base', 'baseName', 'site', 'siteName'],
    department: ['displayName', 'department', 'departmentName', 'accountSet', 'accountSetName', 'factoryCode', 'factoryName'],
    workshop: ['workshop', 'workshopName', 'workshopCode', 'segName', 'segCode'],
    line: ['line', 'lineCode', 'sscode', 'lineName'],
  },
  stencil_status: {
    // factoryCode 是账套代号，由 kbn12StencilPortal 映射为惠州/南昌；accountSet 展示账套中文名。
    base: ['factoryCode', 'base', 'baseName', 'site', 'siteName'],
    accountSet: ['accountSet', 'accountSetName', 'factoryCode', 'factoryName'],
    department: ['department', 'departmentName', 'plant', 'plantName'],
    floor: ['floor', 'floorName'],
    workshopName: ['workshopName', 'workshop', 'workshopCode', 'segName', 'segCode'],
    workshop: ['workshop', 'workshopName', 'workshopCode', 'segName', 'segCode'],
    line: ['sscode', 'line', 'lineCode', 'lineName'],
  },
  board_test_status: {
    // The KBN-15 contract names the factory as a trusted route dimension,
    // but does not publish JSON keys for majorLine/workshop/line/etc.
    base: ['factoryCode'],
  },
  smt_material_deduction: {
    // KBN-04 uses factoryCode for the base, bigsscode for the manufacturing
    // department and sscode for the line. Keep the three dimensions separate.
    base: ['factoryCode'],
    department: ['bigsscode'],
    lineCode: ['sscode'],
    track: ['track'],
  },
  central_control: {
    // KBN-03：Portal 账套是 C# bigsscode；车间是 tblsysparam.ParamCode。
    accountSet: ['bigsscode'],
    workshop: ['paramCode', 'paramAlias', 'workshopName', 'workshop', 'processName', 'segcode', 'segCode'],
    customer: ['paramGroupCode'],
  },
  packaging_production: {
    base: ['factoryCode'],
    accountSet: ['oracleSourceSystemCode', 'oracle-source-system-code', 'sourceSystemCode', 'source-system-code'],
    department: ['bigsscode'],
    workshop: ['paramCode', 'paramAlias', 'workshopName', 'workshop', 'processName', 'segcode', 'segCode'],
    customer: ['paramGroupCode'],
  },
  work_order_query: {
    // KBN-02 routes are factory routes; workshop/line are snapshot fields.
    base: ['factoryCode'],
    department: ['factoryCode'],
  },
  equipment_maintenance: {
    base: ['factoryCode'],
    department: ['departmentName', 'displayName', 'bigsscodeDesc', 'bigsscode'],
    workshop: [],
    processSection: [],
  },
} as const

const REAL_FACTORY_LABELS: Record<string, string> = {
  lct_messmt: '惠州 SMT',
  lct_mesncsmt: '南昌SMT',
  lct_mes3hsmt: '惠州3号楼SMT',
  lct_mesae: '惠州-制造-汽车电子【三期】',
  lct_mesprod: '惠州-制造三部',
  lct_mes01: '惠州-制造一部',
  lct_mes05: '惠州-制造五部',
  lct_mesnchw: '南昌基地制造二部',
  lct_mesnc: '南昌-组包库',
  lct_mesncshr: '南昌基地制造五部',
  hz: '惠州',
  nc: '南昌',
}

const REAL_PARAM_GROUP_LABELS: Record<string, string> = {
  zkkbsscode: '示例客户定制看板',
  zkkbsscode_longcheer: '制造通用看板',
}

/**
 * KBN-02/KBN-03 bigsscode → 账套展示名。
 *
 * 展示名以客户《筛选项统一.xlsx》为准；同一制造部在不同环境可能返回两套代号
 * （`LCT_*` 与 `oracle-*`），两套并存且指向同一展示名。表外代号保持原样。
 */
const CENTRAL_CONTROL_ACCOUNT_SET_LABELS: Record<string, string> = {
  lct_messmt: '惠州-制造-制造三部【二期】',
  lct_mesncsmt: '南昌-制造-制造一部',
  lct_mes3hsmt: '惠州-制造-制造三部【三期】',
  lct_mesae: '惠州-制造-汽车电子【三期】',
  lct_mesprod: '惠州-制造-制造一部【二期2&3楼】',
  lct_mes01: '惠州-制造-制造一部【二期4楼】',
  lct_mes05: '惠州-制造-制造五部',
  lct_mesnchw: '南昌-制造-制造二部',
  lct_mesnc: '南昌-制造-制造三部',
  lct_mesncshr: '南昌-制造-制造五部',
  'oracle-hz-pu3l-meszb': '惠州-制造-制造一部【三期】',
  'oracle-hz-mesae': '惠州-制造-汽车电子【三期】',
  'oracle-nc-xm-mesncmistb': '南昌-制造-制造三部',
  'oracle-nc-ssx-mesnc': '南昌-制造-制造六部',
}

const ROUTE_CATALOG_MS = 60_000
const routeCatalogs = new Map<string, DashboardRouteRecord[]>()
const routeCatalogMeta = new Map<string, { state: KanbanFilterState | null; expiresAt: number }>()
/** Last observed completeness of each route directory, including the non-cacheable SYNCING state. */
const routeCatalogObservedState = new Map<string, KanbanFilterState | null>()
onAuthCacheSessionChange(() => {
  routeCatalogs.clear()
  routeCatalogMeta.clear()
  routeCatalogObservedState.clear()
})

/** Normalize a Portal dashboard code or an already-resolved backend code to the catalog key. */
function routeCatalogBackendCode(dashboardCode: string): string {
  const filterCode = resolveRouteFilterDashboardCode(dashboardCode)
  return DASHBOARD_ROUTE_CODES[filterCode as keyof typeof DASHBOARD_ROUTE_CODES] || dashboardCode
}

export function getDashboardRouteCatalogState(
  dashboardCode: string,
): KanbanFilterState | null | undefined {
  return routeCatalogObservedState.get(routeCatalogBackendCode(dashboardCode))
}

/**
 * True when the last complete catalog is due for refresh (or was never loaded). Expiry is a
 * refresh hint, not a reason to erase the last complete directory: synchronous route resolution
 * still serves it until a replacement arrives.
 */
export function isDashboardRouteCatalogExpired(dashboardCode: string): boolean {
  const backendCode = routeCatalogBackendCode(dashboardCode)
  const meta = routeCatalogMeta.get(backendCode)
  return !meta || meta.expiresAt <= Date.now()
}

/** Last complete route catalog for this session; may be stale while an async refresh runs. */
function catalogRoutes(backendCode: string): DashboardRouteRecord[] {
  return routeCatalogs.get(backendCode) || []
}

function isCentralControlFamilyDashboard(dashboardCode: string): boolean {
  return dashboardCode === 'central_control' || dashboardCode === 'packaging_production'
}

function text(value: unknown): string {
  return typeof value === 'string' || typeof value === 'number' ? String(value).trim() : ''
}

function unique(values: unknown[]): string[] {
  return [...new Set(values.map(text).filter(Boolean))]
}

function normalized(value: unknown): string {
  return text(value).toLowerCase()
}

function routeFieldValue(route: DashboardRouteRecord, keys: readonly string[]): string {
  for (const key of keys) {
    const value = text(route[key])
    if (value) return value
  }
  return ''
}

function displayFactoryValue(value: string): string {
  return REAL_FACTORY_LABELS[normalized(value)] || value
}

function displayCentralControlDepartmentValue(value: string): string {
  return CENTRAL_CONTROL_ACCOUNT_SET_LABELS[normalized(value)] || displayFactoryValue(value)
}

function routeDimensionKeys(
  dashboardCode: keyof typeof REAL_ROUTE_DIMENSION_MAP,
  field: string,
): readonly string[] {
  return ((REAL_ROUTE_DIMENSION_MAP[dashboardCode] as Record<string, readonly string[]>)[field]) || []
}

/**
 * 通用路由维度里哪些「看板.字段」是**账套维度** —— 与 `Portal.vue` 的
 * `ACCOUNT_SET_FIELD_KEY_BY_DASHBOARD` 同口径，两处必须一起改。
 *
 * 设备保养直接展示 AMS 动态部门，不参与 MES 帐套映射或名单过滤。
 * 本表仅列走通用路由维度的帐套字段；委派给各板模块的字段由各模块处理。
 */
const ACCOUNT_SET_DIMENSION_BY_DASHBOARD: Readonly<Record<string, string>> = {
  smt_material_deduction: 'department',
  central_control: 'accountSet',
  packaging_production: 'accountSet',
  work_order_query: 'department',
}

function displayRouteDimensionValue(
  dashboardCode: keyof typeof REAL_ROUTE_DIMENSION_MAP,
  field: string,
  value: string,
): string {
  const keys = routeDimensionKeys(dashboardCode, field)
  if (keys?.some((key) => key === 'factoryCode' || key === 'bigsscode')) {
    return displayFactoryValue(value)
  }
  if (field === 'customer' && keys?.includes('paramGroupCode')) {
    return REAL_PARAM_GROUP_LABELS[normalized(value)] || value
  }
  return value
}

function routeDimensionValues(
  dashboardCode: keyof typeof REAL_ROUTE_DIMENSION_MAP,
  route: DashboardRouteRecord,
  field: string,
): string[] {
  if (dashboardCode === 'feeder_maintenance') {
    return feederDimensionValues(route, field as FeederField)
  }
  if (dashboardCode === 'work_order_query' && (field === 'base' || field === 'department')) {
    return workOrderDimensionValues(route, field as WorkOrderFilterField)
  }
  if (isCentralControlFamilyDashboard(dashboardCode) && (field === 'base' || field === 'department')) {
    const rawValue = routeFieldValue(route, routeDimensionKeys(dashboardCode, field))
    if (!rawValue) return []
    return workOrderDimensionValues({ routeId: '', factoryCode: rawValue }, field as WorkOrderFilterField)
  }
  if (isCentralControlFamilyDashboard(dashboardCode) && field === 'customer') {
    const rawValue = routeFieldValue(route, routeDimensionKeys(dashboardCode, field))
    if (!rawValue) return []
    const mode = normalized(rawValue)
    if (mode === 'zkkbsscode_longcheer') return ['通用', '制造通用看板', rawValue]
    if (mode === 'zkkbsscode') return ['示例客户', '示例客户定制看板', rawValue]
  }
  const keys = routeDimensionKeys(dashboardCode, field)
  if (!keys) return []
  const value = routeFieldValue(route, keys)
  if (!value) return []
  const displayValue = displayRouteDimensionValue(dashboardCode, field, value)
  const legacyValues = displayValue === value ? [value] : [displayValue, value]
  // 账套维度：统一统称放第 0 位。`unique` 会把表外路由返回的 `''` 丢掉，
  // 所以「客户表外的 code 不显示」在这里自动成立（见 accountSetCatalog.ts）。
  if (ACCOUNT_SET_DIMENSION_BY_DASHBOARD[dashboardCode] === field) {
    return accountSetValuesForRoute(route, legacyValues)
  }
  return legacyValues
}

function routeOptionValue(
  dashboardCode: keyof typeof REAL_ROUTE_DIMENSION_MAP,
  route: DashboardRouteRecord,
  field: string,
): string {
  const values = routeDimensionValues(dashboardCode, route, field)
  return field === 'accountSet' || field === 'base' ? values[0] || '' : values[0] || ''
}

function matchesDimension(
  dashboardCode: keyof typeof REAL_ROUTE_DIMENSION_MAP,
  route: DashboardRouteRecord,
  field: string,
  selectedValue: unknown,
): boolean {
  const selected = normalized(selectedValue)
  if (!selected) return true
  return routeDimensionValues(dashboardCode, route, field).some((value) => normalized(value) === selected)
}

function optionsForDimension(
  dashboardCode: keyof typeof REAL_ROUTE_DIMENSION_MAP,
  routes: DashboardRouteRecord[],
  field: string,
  query: Record<string, unknown>,
  parentFields: readonly string[],
): string[] {
  if (parentFields.some((parent) => !normalized(query[parent]))) return []
  return unique(routes
    .filter((route) => parentFields.every((parent) => matchesDimension(dashboardCode, route, parent, query[parent])))
    .map((route) => routeOptionValue(dashboardCode, route, field)))
}

function rememberRouteCatalog(
  backendCode: string,
  routes: DashboardRouteRecord[],
  state: KanbanFilterState | null = null,
): void {
  routeCatalogObservedState.set(backendCode, state)
  // A SYNCING directory can be partial. Keep an existing complete catalog for its remaining TTL,
  // but never replace it with a transient subset or extend it.
  if (state === 'SYNCING') return
  routeCatalogs.set(
    backendCode,
    backendCode === 'ZERO_DEFECT' && routes.length > 0
      ? enrichZeroDefectRoutes(routes as ZeroDefectRouteRecord[])
      : routes,
  )
  routeCatalogMeta.set(backendCode, { state, expiresAt: Date.now() + ROUTE_CATALOG_MS })
}

/**
 * KBN-07 只消费自身已授权的路由目录。
 *
 * 与 KBN-06 共享业务来源不等于共享公开权限：把 KBN06_ 路由 id 改写成 KBN07_ 猜出来的
 * 候选可能未登记或不在当前账号的数据范围内，点击后才失败。目录为空或 404 时保留真实
 * 状态，由筛选面板提示，不再改接 KBN-06 目录。
 */
async function loadPersonnelQualificationRouteCatalog(
  forceRefresh = false,
): Promise<DashboardRouteRecord[]> {
  const namespace = getAuthCacheNamespace()
  const remembered = catalogRoutes(PERSONNEL_QUALIFICATION_BACKEND_CODE)
  const expired = isDashboardRouteCatalogExpired(PERSONNEL_QUALIFICATION_BACKEND_CODE)
  if (!forceRefresh && remembered.length && !expired) return remembered

  let result: Awaited<ReturnType<typeof fetchDashboardRoutesResult>>
  try {
    result = await fetchDashboardRoutesResult(
      PERSONNEL_QUALIFICATION_BACKEND_CODE, forceRefresh || expired)
  } catch (error) {
    if (getAuthCacheNamespace() !== namespace) {
      throw Object.assign(new Error('请求所属会话已变更'), { code: 'LOAD_CANCELLED' })
    }
    const status = (error as { status?: number }).status
    if (status === 401 || status === 403) {
      clearDashboardRouteCatalog(PERSONNEL_QUALIFICATION_BACKEND_CODE)
      throw error
    }
    if (forceRefresh) throw error
    if (remembered.length) {
      console.warn('[KBN-07] 路由目录刷新失败，沿用上次完整目录', error)
      return remembered
    }
    const detail = error instanceof Error ? error.message : String(error ?? '')
    throw new Error(`${PERSONNEL_QUALIFICATION_BACKEND_CODE} 路由目录请求失败：${detail}`)
  }
  const ownRoutes = result.routes
  routeCatalogObservedState.set(PERSONNEL_QUALIFICATION_BACKEND_CODE, result.state)
  if (ownRoutes.length === 0) {
    if (result.state === 'SYNCING') {
      if (remembered.length) return remembered
      throw Object.assign(
        new Error(`${PERSONNEL_QUALIFICATION_BACKEND_CODE} 路由目录正在同步，请稍后重试`),
        { code: 'DATA_WARMING_UP', state: 'SYNCING' },
      )
    }
    if (result.state === 'FRESH' || result.state === null) {
      // An authoritative complete empty replaces the previous catalog (routes were removed).
      rememberRouteCatalog(PERSONNEL_QUALIFICATION_BACKEND_CODE, [], result.state)
      throw new Error(`${PERSONNEL_QUALIFICATION_BACKEND_CODE} returned no usable routes`)
    }
    if (remembered.length) return remembered
    throw new Error(`${PERSONNEL_QUALIFICATION_BACKEND_CODE} returned no usable routes`)
  }
  rememberRouteCatalog(PERSONNEL_QUALIFICATION_BACKEND_CODE, ownRoutes, result.state)
  return ownRoutes
}

/**
 * 确保路由目录已加载（筛选面板可先用 Oracle 级联，路由在后台预取）。
 *
 * `options.fields` 只供已证明字段足够的调用方使用（例如 KBN-15 只需线体解析字段）。
 * 省略时保持全量目录与原缓存身份，不会让投影结果满足全量读取者。
 */
export async function ensureDashboardRouteCatalog(
  dashboardCode: string,
  forceRefresh = false,
  options: DashboardRoutesFetchOptions = {},
): Promise<DashboardRouteRecord[]> {
  const namespace = getAuthCacheNamespace()
  const sessionError = () => Object.assign(
    new Error('请求所属会话已变更'), { code: 'LOAD_CANCELLED' })
  const filterCode = resolveRouteFilterDashboardCode(dashboardCode)
  const backendCode = DASHBOARD_ROUTE_CODES[filterCode as keyof typeof DASHBOARD_ROUTE_CODES]
  if (!backendCode) return []
  if (backendCode === PERSONNEL_QUALIFICATION_BACKEND_CODE) {
    return loadPersonnelQualificationRouteCatalog(forceRefresh)
  }
  // 吸嘴看板 `/routes` 自 2026-10-17 起只返回部门级摘要（无 routeId），
  // 不再进入通用路由目录；摘要由 pasteHeadUsage 自己的缓存承载。
  if (backendCode === 'SMT_SUCTION_NOZZLE_USAGE') {
    await fetchSmtSuctionNozzleDepartments(forceRefresh)
    return []
  }
  const remembered = catalogRoutes(backendCode)
  const expired = isDashboardRouteCatalogExpired(backendCode)
  if (!forceRefresh && remembered.length && !expired) return remembered

  let result: Awaited<ReturnType<typeof fetchDashboardRoutesResult>>
  try {
    try {
      result = await fetchDashboardRoutesResult(backendCode, forceRefresh || expired, options)
    } catch (error) {
      // An older deployment may reject the optional `fields` parameter. Degrade to the
      // full directory instead of blocking the confirm path; the full body is a superset.
      const status = (error as { status?: number }).status
      if (!options.fields?.length || (status !== 400 && status !== 422)) throw error
      result = await fetchDashboardRoutesResult(backendCode, forceRefresh || expired)
    }
  } catch (error) {
    if (getAuthCacheNamespace() !== namespace) throw sessionError()
    const status = (error as { status?: number }).status
    if (status === 401 || status === 403) {
      // Permission was revoked or the session is invalid. Drop the old directory so it cannot
      // remain selectable/confirmable after the refresh that discovered the denial.
      clearDashboardRouteCatalog(backendCode)
      throw error
    }
    // An explicit force refresh (manual retry or K10 reread) must report its terminal failure;
    // only an implicit expiry refresh may silently retain the last complete directory.
    if (forceRefresh) throw error
    if (remembered.length) {
      // Keep the last complete directory when its background refresh is unavailable. Expiry
      // only marks it due for refresh; it must not invalidate an already valid selection.
      routeCatalogObservedState.set(
        backendCode,
        (error as { code?: string }).code === 'DATA_WARMING_UP' ? 'SYNCING' : 'STALE',
      )
      console.warn(`[${backendCode}] 路由目录刷新失败，沿用上次完整目录`, error)
      return remembered
    }
    throw error
  }
  if (getAuthCacheNamespace() !== namespace) throw sessionError()
  // Always publish what this response observed, even when the complete rows are retained only
  // as last-known data. Otherwise a new SYNCING state is masked by the previous FRESH state.
  routeCatalogObservedState.set(backendCode, result.state)
  if (result.routes.length === 0) {
    if (result.state === 'SYNCING') {
      if (remembered.length) return remembered
      throw Object.assign(new Error(`${backendCode} 路由目录正在同步，请稍后重试`), {
        code: 'DATA_WARMING_UP',
        state: 'SYNCING',
      })
    }
    if (result.state === 'FRESH' || result.state === null) {
      // Authoritative empty (routes removed) replaces the old catalog.
      rememberRouteCatalog(backendCode, [], result.state)
      throw new Error(`${backendCode} returned no usable routes`)
    }
    if (remembered.length) return remembered
    throw new Error(`${backendCode} returned no usable routes`)
  }
  if (result.state === 'SYNCING' && remembered.length) return remembered
  rememberRouteCatalog(backendCode, result.routes, result.state)
  return result.routes
}

export function clearDashboardRouteCatalog(backendCode: string): void {
  routeCatalogs.delete(backendCode)
  routeCatalogMeta.delete(backendCode)
  routeCatalogObservedState.delete(backendCode)
  clearDashboardRouteCache(backendCode)
}

/** @deprecated Use cascadeCentralControlFilterOptions */
export const buildCentralControlFilterOptions = cascadeCentralControlFilterOptions

/** Build Portal options from the backend route catalog. */
export async function fetchRealDashboardFilterOptions(
  dashboardCode: string,
): Promise<DashboardFilterOptions> {
  const namespace = getAuthCacheNamespace()
  const filterCode = resolveRouteFilterDashboardCode(dashboardCode)

  async function loadRoutes(backendCode: string): Promise<DashboardRouteRecord[]> {
    const remembered = catalogRoutes(backendCode)
    const expired = isDashboardRouteCatalogExpired(backendCode)
    // Public routes are filtered by current grants. A smaller authorized list
    // is complete for that reader; never compare it with a global factory count.
    let result: Awaited<ReturnType<typeof fetchDashboardRoutesResult>>
    try {
      result = await fetchDashboardRoutesResult(backendCode, expired)
    } catch (error) {
      if (getAuthCacheNamespace() !== namespace) {
        throw Object.assign(new Error('请求所属会话已变更'), { code: 'LOAD_CANCELLED' })
      }
      const status = (error as { status?: number }).status
      if (status === 401 || status === 403) {
        clearDashboardRouteCatalog(backendCode)
        throw error
      }
      if (remembered.length) {
        routeCatalogObservedState.set(backendCode, 'STALE')
        console.warn(`[${backendCode}] 路由目录刷新失败，沿用上次完整目录`, error)
        return remembered
      }
      throw error
    }
    if (getAuthCacheNamespace() !== namespace) {
      throw Object.assign(new Error('请求所属会话已变更'), { code: 'LOAD_CANCELLED' })
    }
    routeCatalogObservedState.set(backendCode, result.state)
    if (result.routes.length === 0) {
      if (result.state === 'SYNCING') {
        if (remembered.length) return remembered
        throw Object.assign(new Error(`${backendCode} 路由目录正在同步，请稍后重试`), {
          code: 'DATA_WARMING_UP',
          state: 'SYNCING',
        })
      }
      if (result.state === 'FRESH' || result.state === null) {
        rememberRouteCatalog(backendCode, [], result.state)
        throw new Error(`${backendCode} returned no usable routes`)
      }
      if (remembered.length) return remembered
      throw new Error(`${backendCode} returned no usable routes`)
    }
    if (result.state === 'SYNCING' && remembered.length) return remembered
    rememberRouteCatalog(backendCode, result.routes, result.state)
    return result.routes
  }

  if (filterCode === 'board_test_status') {
    return fetchBoardTestStatusFilterOptions()
  }
  if (filterCode === 'production_process_wip') {
    return fetchProductionProcessWipFilterOptions()
  }
  if (isHmiWorkOrderPortalCode(filterCode)) {
    const routes = await loadRoutes('HMI_WORK_ORDER_WIP')
    return cascadeHmiWorkOrderFilterOptions(routes)
  }
  if (filterCode === 'zero_defect') {
    const routes = await loadRoutes('ZERO_DEFECT')
    return cascadeZeroDefectFilterOptions(routes)
  }
  if (filterCode === 'personnel_qualification') {
    // KBN-07 的基地/账套/车间/制程段/线体只由本看板自己的路由目录（KBN-06 回退见
    // `loadPersonnelQualificationRouteCatalog`）派生；KBN-02 目录在本看板的级联里
    // 没有消费者（`getWorkOrderWipRouteId` 只服务 KBN-08）。这里原先 await 了整份
    // `WORK_ORDER_WIP_GENERAL/routes` 仅为打一条 console 提示，属「一次性拉全量」，
    // 已去掉；看板切换到 KBN-02 族时各自会加载自己的目录。
    const routes = await loadPersonnelQualificationRouteCatalog()
    return cascadePersonnelQualificationFilterOptions(routes as ZeroDefectRouteRecord[])
  }
  if (filterCode === 'key_personnel_attendance') {
    // KBN-08 owns its departments, workshops and route scope; do not preload KBN-02 just to
    // warn about a cross-board catalog. A subject with only KBN-08 must not need KBN-02.
    const routes = await fetchKeyPersonnelAttendanceRoutes()
    rememberRouteCatalog(KEY_PERSONNEL_ATTENDANCE_BACKEND_CODE, routes)
    return cascadeKeyPersonnelAttendanceFilterOptions(routes)
  }
  if (isAssemblyLineDashboard(filterCode)) {
    const routes = await loadRoutes(ASSEMBLY_LINE_ROUTE_BACKEND_CODE)
    return cascadeWorkOrderFilterOptions(routes)
  }

  if (filterCode === 'paste_head_usage') {
    // 吸嘴看板：筛选面板的部门列表来自新的部门级摘要，路由明细按部门另行解析。
    await fetchSmtSuctionNozzleDepartments()
    return {
      base: [...PASTE_HEAD_BASES],
      department: [],
      workshop: [],
      dashboardType: SMT_PASTE_HEAD_DASHBOARD_TYPES.map(({ label }) => label),
    }
  }

  const backendCode = DASHBOARD_ROUTE_CODES[filterCode]
  if (!backendCode) return {}

  const routes = await loadRoutes(backendCode)

  switch (filterCode) {
    case 'feeder_maintenance':
      return cascadeFeederFilterOptions(routes)
    case 'smt_paste_head_usage':
      return {
        // Chinese labels are the only values exposed in the Portal. The
        // route resolver maps them back to the factoryCode before matching.
        base: [...PASTE_HEAD_BASES],
        department: [],
        workshop: [],
        dashboardType: SMT_PASTE_HEAD_DASHBOARD_TYPES.map(({ label }) => label),
      }
    case 'stencil_status':
      return cascadeStencilStatusOptions(routes)
    case 'smt_material_deduction':
      return cascadeSmtMaterialDeductionOptions(routes)
    case 'central_control':
      return cascadeCentralControlFilterOptions(routes, {}, [], 'central_control')
    case 'packaging_production':
      return cascadeCentralControlFilterOptions(routes, {}, [], 'packaging_production')
    case 'work_order_query':
      return cascadeWorkOrderFilterOptions(routes)
    case 'equipment_maintenance':
      return cascadeEquipmentMaintenanceFilterOptions(routes)
    case 'key_personnel_attendance':
      return cascadeKeyPersonnelAttendanceFilterOptions(routes)
    case 'smt_repair_workorder':
      return cascadeSmtRepairWorkOrderFilterOptions(routes)
    case 'motherboard_repair':
      return cascadeMainboardRepairFilterOptions(routes)
    default:
      return {}
  }
}

/** Return route-catalog options filtered by the selected parent dimensions. */
export function getRealDashboardFilterOptions(
  dashboardCode: string,
  query: Record<string, unknown> = {},
): DashboardFilterOptions {
  getAuthCacheNamespace()
  const filterCode = resolveRouteFilterDashboardCode(dashboardCode)
  if (filterCode === 'feeder_maintenance') {
    const routes = catalogRoutes(DASHBOARD_ROUTE_CODES.feeder_maintenance)
    return cascadeFeederFilterOptions(routes, query)
  }

  if (filterCode === 'stencil_status') {
    const routes = catalogRoutes(DASHBOARD_ROUTE_CODES.stencil_status)
    return cascadeStencilStatusOptions(routes, query)
  }

  if (filterCode === 'board_test_status') {
    return cascadeBoardTestStatusFilterOptions(query)
  }

  if (filterCode === 'smt_material_deduction') {
    const routes = catalogRoutes(DASHBOARD_ROUTE_CODES.smt_material_deduction)
    return cascadeSmtMaterialDeductionOptions(routes, query)
  }

  if (filterCode === 'central_control' || filterCode === 'packaging_production') {
    const routes = catalogRoutes(DASHBOARD_ROUTE_CODES[filterCode])
    return cascadeCentralControlFilterOptions(routes, query, [], filterCode)
  }

  if (filterCode === 'work_order_query') {
    const routes = catalogRoutes(DASHBOARD_ROUTE_CODES.work_order_query)
    return cascadeWorkOrderFilterOptions(routes, query)
  }

  if (filterCode === 'paste_head_usage') {
    // 吸嘴看板：账套/制造部选项从部门级摘要（factoryCode + departmentCode）派生。
    const departments = getCachedSmtSuctionNozzleDepartments()
    return cascadePasteHeadFilterOptions(query, pasteHeadWorkshopsFromRoutes(departments, query), departments)
  }

  if (filterCode === 'smt_paste_head_usage') {
    const backendCode = DASHBOARD_ROUTE_CODES[filterCode]
    const routes = catalogRoutes(backendCode)
    // 账套选项从真实路由派生（`accountSet`/`factoryCode` → 客户表统称，见 kbn10UsageMapping）。
    return cascadePasteHeadFilterOptions(query, pasteHeadWorkshopsFromRoutes(routes, query), routes)
  }

  if (filterCode === 'equipment_maintenance') {
    const routes = catalogRoutes(DASHBOARD_ROUTE_CODES.equipment_maintenance)
    return cascadeEquipmentMaintenanceFilterOptions(routes, query)
  }

  if (filterCode === 'smt_repair_workorder') {
    const routes = catalogRoutes(DASHBOARD_ROUTE_CODES.smt_repair_workorder)
    return cascadeSmtRepairWorkOrderFilterOptions(routes, query)
  }

  if (filterCode === 'motherboard_repair') {
    const routes = catalogRoutes(DASHBOARD_ROUTE_CODES.motherboard_repair)
    return cascadeMainboardRepairFilterOptions(routes, query)
  }

  if (filterCode === 'production_process_wip') {
    return cascadeProductionProcessWipFilterOptions(query)
  }

  if (isHmiWorkOrderPortalCode(filterCode)) {
    const routes = catalogRoutes('HMI_WORK_ORDER_WIP')
    return cascadeHmiWorkOrderFilterOptions(routes, query)
  }

  if (filterCode === 'zero_defect') {
    const routes = catalogRoutes('ZERO_DEFECT')
    return cascadeZeroDefectFilterOptions(routes, query)
  }

  if (filterCode === 'personnel_qualification') {
    const routes = catalogRoutes(PERSONNEL_QUALIFICATION_BACKEND_CODE)
    return cascadePersonnelQualificationFilterOptions(routes, query)
  }

  if (filterCode === 'key_personnel_attendance') {
    const routes = catalogRoutes(KEY_PERSONNEL_ATTENDANCE_BACKEND_CODE)
    return cascadeKeyPersonnelAttendanceFilterOptions(routes, query)
  }

  if (isAssemblyLineDashboard(filterCode)) {
    const routes = catalogRoutes(ASSEMBLY_LINE_ROUTE_BACKEND_CODE)
    return cascadeWorkOrderFilterOptions(routes, query)
  }

  return {}
}

/** Resolve the selected display dimensions to the trusted backend routeId. */
export function getRealDashboardRouteId(
  dashboardCode: string,
  query: Record<string, unknown> = {},
): string | null {
  getAuthCacheNamespace()
  const filterCode = resolveRouteFilterDashboardCode(dashboardCode)
  if (filterCode === 'zero_defect') {
    const routes = catalogRoutes('ZERO_DEFECT')
    return resolveZeroDefectRouteId(routes, query)
  }
  if (filterCode === 'key_personnel_attendance') {
    const routes = catalogRoutes(KEY_PERSONNEL_ATTENDANCE_BACKEND_CODE)
    return resolveKeyPersonnelAttendanceRouteId(routes, query)
  }
  if (filterCode === 'personnel_qualification') {
    const routes = catalogRoutes(PERSONNEL_QUALIFICATION_BACKEND_CODE)
    return resolvePersonnelQualificationRouteId(routes, query)
  }
  if (isAssemblyLineDashboard(filterCode)) {
    const routes = catalogRoutes(ASSEMBLY_LINE_ROUTE_BACKEND_CODE)
    return resolveWorkOrderRouteId(routes, query)
  }

  const backendCode = DASHBOARD_ROUTE_CODES[filterCode]
  if (!backendCode) return null
  const routes = catalogRoutes(backendCode)
  if (filterCode === 'smt_material_deduction') {
    return matchDashboardRouteId(filterCode, routes, query)
  }
  if (filterCode === 'stencil_status') {
    return matchStencilStatusRouteId(routes, query)
  }
  const requestedRouteId = text(query.routeId)
  if (requestedRouteId) {
    const requestedRoute = routes.find((item) => normalized(item.routeId) === normalized(requestedRouteId))
    return text(requestedRoute?.routeId) || null
  }

  if (filterCode === 'central_control' || filterCode === 'packaging_production') {
    const customer = resolveCentralControlCustomerMode(filterCode, query.customer)
    return resolveCentralControlRouteId(routes, { ...query, customer }, filterCode)
  }

  if (filterCode === 'feeder_maintenance') {
    return resolveFeederRouteId(routes, query)
  }
  if (filterCode === 'board_test_status') {
    // The cascade catalog is in-memory and can be cleared after the line was selected
    // (auth cache session change / panel retry). The authorized /routes directory is
    // refreshed before confirm, so fall back to it instead of rejecting a valid selection.
    return resolveBoardTestStatusRouteId(query)
      || resolveBoardTestStatusRouteIdFromRoutes(query, routes)
  }
  if (filterCode === 'work_order_query') {
    return resolveWorkOrderRouteId(routes, query)
  }
  if (filterCode === 'equipment_maintenance') {
    return resolveEquipmentMaintenanceRouteId(routes, query)
  }
  if (filterCode === 'smt_repair_workorder') {
    return resolveSmtRepairWorkOrderRouteId(routes, query)
  }
  if (filterCode === 'motherboard_repair') {
    return resolveMainboardRepairRouteId(routes, query)
  }
  if (filterCode === 'production_process_wip') {
    return resolveProductionProcessWipRouteId(query)
  }
  if (isHmiWorkOrderPortalCode(filterCode)) {
    const routes = catalogRoutes('HMI_WORK_ORDER_WIP')
    return resolveHmiWorkOrderRouteId(routes, query)
  }

  const dimensions: readonly string[] = []
  if (dimensions.length === 0 || dimensions.some((field) => !normalized(query[field]))) return null

  const matchedRoutes = routes.filter((item) => dimensions.every((field) => {
    const map = REAL_ROUTE_DIMENSION_MAP[filterCode as keyof typeof REAL_ROUTE_DIMENSION_MAP]
    const keys = map[field as keyof typeof map]
    return keys ? matchesDimension(filterCode as keyof typeof REAL_ROUTE_DIMENSION_MAP, item, field, query[field]) : true
  }))
  // Never choose the first route when the selected dimensions are ambiguous.
  return matchedRoutes.length === 1 ? text(matchedRoutes[0].routeId) || null : null
}

export function isRouteFilterDashboard(dashboardCode: string): boolean {
  const filterCode = resolveRouteFilterDashboardCode(dashboardCode)
  if (filterCode === 'zero_defect') return true
  if (isAssemblyLineDashboard(filterCode)) return true
  return Boolean(DASHBOARD_ROUTE_CODES[filterCode])
}

export function getCachedDashboardRoutes(dashboardCode: string): DashboardRouteRecord[] {
  getAuthCacheNamespace()
  const filterCode = resolveRouteFilterDashboardCode(dashboardCode)
  /**
   * 这几个家族以前只读 `routeCatalogs`，而该缓存只由 `ensureDashboardRouteCatalog()` 写入；
   * 仅靠 `fetchDashboardRoutes()`（HTTP 缓存）取路由时 `routeCatalogs` 仍为空 → 返回 []，
   * 级联选项被算成空（零缺陷基地/账套变空即此因）。与下面通用分支一致，补上 HTTP 缓存兜底。
   */
  const specialBackendCode = filterCode === 'zero_defect'
    ? 'ZERO_DEFECT'
    : filterCode === 'key_personnel_attendance'
      ? KEY_PERSONNEL_ATTENDANCE_BACKEND_CODE
      : filterCode === 'personnel_qualification'
        ? PERSONNEL_QUALIFICATION_BACKEND_CODE
        : isAssemblyLineDashboard(filterCode)
          ? ASSEMBLY_LINE_ROUTE_BACKEND_CODE
          : ''
  if (specialBackendCode) {
    const remembered = catalogRoutes(specialBackendCode)
    return remembered.length > 0 ? remembered : getHttpCachedDashboardRoutes(specialBackendCode)
  }
  const backendCode = DASHBOARD_ROUTE_CODES[filterCode]
  if (!backendCode) return []
  const remembered = catalogRoutes(backendCode)
  if (remembered.length > 0) return remembered
  return getHttpCachedDashboardRoutes(backendCode)
}

export { resolveCentralControlBigsscode, resolveCentralControlCustomerMode, setCentralControlDiscoveredFactories, setCentralControlDiscoveredWorkshops, normalizeCentralControlQuery }

/** KBN-02 在制工单路由：用于人员资质 / 零缺陷看板的车间 / 制程段快照级联。 */
export function getWorkOrderWipRouteId(query: Record<string, unknown> = {}): string | null {
  getAuthCacheNamespace()
  const routes = catalogRoutes(ASSEMBLY_LINE_ROUTE_BACKEND_CODE)
  return resolveWorkOrderRouteId(routes, query)
}
