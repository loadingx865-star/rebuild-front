/**
 * KBN-02 在制工单 Portal 级联筛选。
 *
 * 层级：基地（惠州 / 南昌）→ 制造部（账套名称）。
 * factoryCode 是 MES 账套代号，不能当作基地选项展示。
 */

import { accountSetValuesForRoute, filterCanonicalAccountSetLabels } from './accountSetCatalog.ts'
import { accountSetLabelFromFactoryCode } from './smtPortalFilters.ts'
import type { DashboardFilterOptions } from '@/types/filterOptions'

export type WorkOrderRouteRecord = {
  routeId: string
  factoryCode?: unknown
  [key: string]: unknown
}

export type WorkOrderFilterField = 'base' | 'department'

const WORK_ORDER_BASES = ['惠州', '南昌'] as const

export const WORK_ORDER_ACCOUNT_SETS_BY_BASE: Record<typeof WORK_ORDER_BASES[number], readonly string[]> = {
  惠州: [
    '惠州-制造-制造三部【二期】',
    '惠州-制造-制造一部【二期4楼】',
    '惠州-制造-制造一部【二期2&3楼】',
    '惠州-制造-制造五部',
    '惠州PU3L组包',
    '惠州-制造-汽车电子【三期】',
  ],
  南昌: ['南昌-制造-制造一部', '南昌-制造-制造五部', '南昌-制造-制造三部', '南昌-制造-制造六部', '南昌-制造-制造二部'],
}

const WORK_ORDER_BASE_LABELS: Record<string, string> = {
  lct_messmt: '惠州',
  lct_mes3hsmt: '惠州',
  lct_mesae: '惠州',
  lct_mesprod: '惠州',
  lct_mes01: '惠州',
  lct_mes05: '惠州',
  lct_mesnchw: '南昌',
  lct_mesncsmt: '南昌',
  lct_mesnc: '南昌',
  lct_mesncshr: '南昌',
  lct_mesncksg: '南昌',
  hz: '惠州',
  nc: '南昌',
}

/** MES 账套代号 -> Portal 制造部展示名（展示名以客户《筛选项统一.xlsx》为准，表外代号保持原展示名）。 */
const WORK_ORDER_ACCOUNT_SET_LABELS: Record<string, string> = {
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
  lct_mes3hzb: '惠州PU3L组包',
  lct_mesncksg: '南昌-制造-制造六部',
}

/** 展示名统一后，旧展示名继续可解析为当前统称（历史链接 / 后端旧值）。 */
const WORK_ORDER_ACCOUNT_SET_LEGACY_ALIASES: Record<string, string> = {
  惠州SMT: '惠州-制造-制造三部【二期】',
  南昌SMT: '南昌-制造-制造一部',
  惠州3号楼SMT: '惠州-制造-制造三部【三期】',
  汽车电子: '惠州-制造-汽车电子【三期】',
  惠州制造三部: '惠州-制造-制造一部【二期2&3楼】',
  惠州制造一部: '惠州-制造-制造一部【二期4楼】',
  惠州制造五部: '惠州-制造-制造五部',
  南昌基地制造二部: '南昌-制造-制造二部',
  南昌组包: '南昌-制造-制造三部',
  南昌荣耀: '南昌-制造-制造五部',
  南昌制造六部: '南昌-制造-制造六部',
}

function text(value: unknown): string {
  return typeof value === 'string' || typeof value === 'number' ? String(value).trim() : ''
}

function normalized(value: unknown): string {
  return text(value).toLowerCase()
}

function unique(values: unknown[]): string[] {
  return [...new Set(values.map(text).filter(Boolean))]
}

/** 旧展示名归一为当前统称；非旧名原样返回。 */
function canonicalWorkOrderAccountSetLabel(value: unknown): string {
  const trimmed = text(value)
  if (!trimmed) return ''
  const key = normalized(trimmed)
  for (const [legacyLabel, displayName] of Object.entries(WORK_ORDER_ACCOUNT_SET_LEGACY_ALIASES)) {
    if (normalized(legacyLabel) === key) return displayName
  }
  return trimmed
}

function isWorkOrderBaseLabel(value: string): value is typeof WORK_ORDER_BASES[number] {
  return WORK_ORDER_BASES.some((base) => base === value)
}

export function resolveWorkOrderFactoryCode(route: WorkOrderRouteRecord): string {
  const fromField = text(route.factoryCode ?? route.factory ?? route.factory_code)
  if (fromField) return fromField
  const routeId = text(route.routeId ?? route.route_id ?? route.id)
  const match = routeId.match(/^KBN02[_-](.+)$/i)
  return match?.[1] || ''
}

/** Portal 账套展示名 / 中文标签 → MES factoryCode（如 惠州-制造-制造三部【二期】 → LCT_MESSMT）。 */
export function resolveWorkOrderFactoryCodeFromLabel(
  label: string,
  routes: WorkOrderRouteRecord[] = [],
): string {
  const trimmed = text(label)
  if (!trimmed) return ''
  const matched = routes.find((route) => matchesWorkOrderDimension(route, 'department', trimmed))
  if (matched) return resolveWorkOrderFactoryCode(matched)
  const selected = normalized(canonicalWorkOrderAccountSetLabel(trimmed))
  for (const [factoryCode, displayName] of Object.entries(WORK_ORDER_ACCOUNT_SET_LABELS)) {
    if (normalized(displayName) === selected || normalized(factoryCode) === selected) {
      return factoryCode.toUpperCase()
    }
  }
  return trimmed
}

function displayWorkOrderBaseValue(value: string): string {
  const key = normalized(value)
  if (!key) return ''
  if (isWorkOrderBaseLabel(value)) return value
  if (WORK_ORDER_BASE_LABELS[key]) return WORK_ORDER_BASE_LABELS[key]
  if (key === 'nc' || key.includes('mesnc') || key.includes('nanchang') || key.includes('南昌')) return '南昌'
  if (
    key === 'hz'
    || key.includes('lct_mes')
    || key.includes('huizhou')
    || key.includes('惠州')
    || key.includes('mesae')
    || key.includes('汽车电子')
  ) {
    return '惠州'
  }
  return value
}

function displayWorkOrderAccountSetValue(value: string): string {
  return WORK_ORDER_ACCOUNT_SET_LABELS[normalized(value)] || value
}

/** factoryCode → Portal 账套展示名（如 LCT_MESNC → 南昌-制造-制造三部）。 */
export function displayWorkOrderAccountSetLabel(factoryCode: string): string {
  return displayWorkOrderAccountSetValue(factoryCode)
}

/**
 * 「制造部」= **本看板自己的口径**（C# 旧 Login 选项），**不是客户表账套统称**。
 *
 * 依据 `docs/backend-api/通用-在制工单查询看板-前端联调接口文档.md` §五「旧 Login 选项」一列
 * （`KBN02_LCT_MESSMT` = 惠州SMT、`KBN02_LCT_MESProd` = 惠州制造三部 …），
 * 以及原型 `看板原型/06.通用-在制工单查询看板` 的筛选栏（制造部：惠州制造五部）。
 *
 * ⚠️ 为什么单独一张表：这两块看板（KBN-02 通用 / KBN-13 HMI）**没有账套维度**，
 * 用户 2026-09-27 报案：「这 2 个本来就没有账套，但是确统一了。你现在应该根据它们后端的实际返回，
 * 然后修正它们的筛选项」——统一账套把它们下拉里的值换成了客户表统称
 * （如 `惠州-制造-制造一部【二期2&3楼】`），现场看制造部时对不上。
 * 旧短名与统称的对应关系与 `WORK_ORDER_ACCOUNT_SET_LEGACY_ALIASES` 一致（互为反函数），
 * 因此**历史链接/已保存的统称仍能解析回同一条路由**。
 */
export const WORK_ORDER_MANUFACTURER_LABELS: Readonly<Record<string, string>> = {
  lct_messmt: '惠州SMT',
  lct_mes3hsmt: '惠州3号楼SMT',
  lct_mes01: '惠州制造一部',
  lct_mesprod: '惠州制造三部',
  lct_mes05: '惠州制造五部',
  lct_mesae: '汽车电子',
  lct_mesncsmt: '南昌SMT',
  lct_mesncshr: '南昌荣耀',
  lct_mesnc: '南昌组包',
  lct_mesnchw: '南昌制造二部',
}

/** 本看板「制造部」下拉应走的口径（`work_order_query` / `assembly_work_order`）。 */
export const WORK_ORDER_MANUFACTURER_DASHBOARD_CODES: readonly string[] = [
  'work_order_query',
  'assembly_work_order',
]

export function isWorkOrderManufacturerDashboard(code?: string | null): boolean {
  return Boolean(code && WORK_ORDER_MANUFACTURER_DASHBOARD_CODES.includes(code))
}

/**
 * 单条路由的「账套」展示名。
 *
 * 2026-09-28（用户新要求）：在制工单两块看板 + 生产工序WIP + SMT维修工单的第二级筛选
 * **就是「账套」**，展示名必须走全仓统一口径 `accountSetLabelFromFactoryCode(factoryCode)`
 * → 客户表 12 统称（`LCT_MESSMT → 惠州-制造-制造三部【二期】` …），与线体族/扣料/中控等一致。
 *
 * 后端这几块看板的 routes 只下发 `factoryCode`（真 MES 账套代号，无 `sourceSystemCode`），
 * 所以只能走 factoryCode 口径；`accountSetLabelFromFactoryCode` 对表外代号返回 `''`，
 * 此时才回落到旧 Login 短名表（保留历史解析，不改现状）。
 */
export function workOrderManufacturerLabel(route: WorkOrderRouteRecord): string {
  const factoryCode = resolveWorkOrderFactoryCode(route)
  const unified = factoryCode ? accountSetLabelFromFactoryCode(factoryCode) : ''
  if (unified) return unified
  const fromRoute = text(
    route.manufacturerName ?? route.departmentName ?? route.departmentDesc ?? route.displayName,
  )
  if (fromRoute) return fromRoute
  if (!factoryCode) return ''
  return WORK_ORDER_MANUFACTURER_LABELS[normalized(factoryCode)]
    || displayWorkOrderAccountSetValue(factoryCode)
}

/**
 * 这两块看板的「账套」候选 = **该基地在本看板路由目录里的全部工厂**
 * （`base` 为空时返回全部），展示名走统一口径（见 `workOrderManufacturerLabel`）。
 */
export function workOrderManufacturerOptions(
  routes: WorkOrderRouteRecord[],
  base = '',
): string[] {
  const selected = text(base)
  return unique(routes
    .filter((route) => !selected || matchesWorkOrderDimension(route, 'base', selected))
    .map((route) => workOrderManufacturerLabel(route)))
    .sort((a, b) => a.localeCompare(b, 'zh-CN'))
}

/** 账套展示名所属基地（对齐 C# 基地分区，不依赖路由缓存是否完整）。 */
export function resolveWorkOrderBaseFromAccountSet(
  label: string,
  routes: WorkOrderRouteRecord[] = [],
): string {
  const trimmed = text(label)
  if (!trimmed) return ''
  for (const base of WORK_ORDER_BASES) {
    if ((WORK_ORDER_ACCOUNT_SETS_BY_BASE[base] as readonly string[]).includes(trimmed)) return base
  }
  const factoryCode = resolveWorkOrderFactoryCodeFromLabel(trimmed, routes)
  if (!factoryCode) return ''
  return displayWorkOrderBaseValue(factoryCode)
}

export function filterWorkOrderDepartmentsForBase(
  labels: string[],
  base: string,
  routes: WorkOrderRouteRecord[] = [],
): string[] {
  if (!isWorkOrderBaseLabel(base)) return labels
  return unique(labels.filter((label) => resolveWorkOrderBaseFromAccountSet(label, routes) === base))
}

export function workOrderDimensionValues(
  route: WorkOrderRouteRecord,
  field: WorkOrderFilterField,
): string[] {
  const factoryValue = resolveWorkOrderFactoryCode(route)
  if (!factoryValue) return []
  if (field === 'base') {
    const baseValue = displayWorkOrderBaseValue(factoryValue)
    return unique(baseValue && baseValue !== factoryValue ? [baseValue, factoryValue] : [baseValue])
  }
  const accountSetValue = displayWorkOrderAccountSetValue(factoryValue)
  const legacyValues = accountSetValue && accountSetValue !== factoryValue
    ? [accountSetValue, factoryValue]
    : [accountSetValue]
  // 统一统称放第 0 位 —— 本函数同时被 optionsFor（产出下拉）与 matchesWorkOrderDimension
  // （把选中值匹配回路由）调用，一处即双向生效。旧展示名与裸代号留在后面当别名，
  // 保证历史链接仍可解析。见 accountSetCatalog.ts 文件头。
  // 表外 code（组包库 / `_STANDBY`）整条不下发 —— 注意**不能**回落旧展示名：
  // 旧表把 `MES_ORACLE_NC_ZB` 错写成「南昌-制造-制造三部」，回落会让一个指向**错误部门**的
  // 假统称出现在下拉里。详见 `accountSetCatalog.ts`。
  return accountSetValuesForRoute(route, legacyValues)
}

export function matchesWorkOrderDimension(
  route: WorkOrderRouteRecord,
  field: WorkOrderFilterField,
  selectedValue: unknown,
): boolean {
  const selected = normalized(canonicalWorkOrderAccountSetLabel(selectedValue))
  if (!selected) return true
  return workOrderDimensionValues(route, field).some((value) => normalized(value) === selected)
}

function optionValue(route: WorkOrderRouteRecord, field: WorkOrderFilterField): string {
  return workOrderDimensionValues(route, field)[0] || ''
}

function optionsFor(
  routes: WorkOrderRouteRecord[],
  field: WorkOrderFilterField,
  query: Record<string, unknown>,
  parentFields: readonly WorkOrderFilterField[],
): string[] {
  if (parentFields.some((parent) => !normalized(query[parent]))) return []
  return unique(routes
    .filter((route) => parentFields.every((parent) => matchesWorkOrderDimension(route, parent, query[parent])))
    .map((route) => optionValue(route, field)))
}

function departmentOptionsForBase(
  routes: WorkOrderRouteRecord[],
  query: Record<string, unknown>,
): string[] {
  const base = text(query.base)
  if (!isWorkOrderBaseLabel(base)) {
    return []
  }
  const fromRoutes = optionsFor(routes, 'department', query, ['base'])
  // 账套下拉只保留客户表 12 个制造部；表外条目仍留在映射表里解析历史值。
  const canonical = filterCanonicalAccountSetLabels([...WORK_ORDER_ACCOUNT_SETS_BY_BASE[base]])
  if (fromRoutes.length === 0) return canonical
  const routeSet = new Set(fromRoutes)
  const ordered = canonical.filter((label) => routeSet.has(label))
  const routeExtras = fromRoutes.filter((label) => resolveWorkOrderBaseFromAccountSet(label, routes) === base)
  const merged = unique([...ordered, ...routeExtras])
  if (merged.length > 0) {
    return filterCanonicalAccountSetLabels(filterWorkOrderDepartmentsForBase(merged, base, routes))
      .sort((a, b) => a.localeCompare(b, 'zh-CN'))
  }
  return canonical
}

function baseOptions(routes: WorkOrderRouteRecord[]): string[] {
  const fromRoutes = unique(routes.map((route) => optionValue(route, 'base')))
    .filter(isWorkOrderBaseLabel)
  if (fromRoutes.length === 0) return []
  const ordered = WORK_ORDER_BASES.filter((base) => fromRoutes.includes(base))
  return ordered.length > 0 ? [...ordered] : fromRoutes
}

export function cascadeWorkOrderFilterOptions(
  routes: WorkOrderRouteRecord[],
  query: Record<string, unknown> = {},
): Pick<DashboardFilterOptions, 'base' | 'department'> {
  return {
    base: baseOptions(routes),
    department: departmentOptionsForBase(routes, query),
  }
}

export function resolveWorkOrderRouteId(
  routes: WorkOrderRouteRecord[],
  query: Record<string, unknown> = {},
): string | null {
  const requestedRouteId = normalized(query.routeId)
  if (requestedRouteId) {
    const route = routes.find((item) => normalized(item.routeId) === requestedRouteId)
    return route ? text(route.routeId) || null : null
  }

  const hasBase = Boolean(normalized(query.base))
  const hasDepartment = Boolean(normalized(query.department))
  if (!hasBase || !hasDepartment) return null

  const matched = routes.filter((route) =>
    matchesWorkOrderDimension(route, 'base', query.base)
    && matchesWorkOrderDimension(route, 'department', query.department),
  )
  return matched.length === 1 ? text(matched[0].routeId) || null : null
}
