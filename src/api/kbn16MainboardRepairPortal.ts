/**
 * KBN-16 SMT 主板维修看板 Portal 级联。
 *
 * 对齐旧 C# MainboardRepair/Index：账套 → 车间（GetSegData），客户类型与车间同级。
 * /routes 公开字段：routeId / factoryCode / segcode / customType。
 * 项目从快照 projectOptions 级联；选中后随 Portal query 进入看板。
 */

import { accountSetValuesForRoute } from './accountSetCatalog.ts'
import { accountSetLabelFromFactoryCode } from './smtPortalFilters.ts'
import { isMockDataSource } from './mock/mode.ts'
import {
  getCachedMainboardRepairWorkshops,
  getMainboardRepairWorkshopDirectoryState,
} from './kbn16MainboardRepairWorkshopCache.ts'

export type MainboardRepairRouteRecord = {
  routeId: string
  factoryCode?: unknown
  segcode?: unknown
  customType?: unknown
  kanbanType?: unknown
  [key: string]: unknown
}

export type MainboardRepairFilterOptions = {
  base: string[]
  department: string[]
  workshop: string[]
  customerType: string[]
}

export type MainboardRepairField = 'base' | 'department' | 'workshop' | 'customerType'

const MAINBOARD_BASES = ['惠州', '南昌'] as const

/** 旧 Index.cshtml 账套下拉顺序与文案 */
const CSHARP_ACCOUNT_SETS = [
  { factoryCode: 'LCT_MESSMT', base: '惠州', label: '惠州-制造-制造三部【二期】' },
  { factoryCode: 'LCT_MESNCSMT', base: '南昌', label: '南昌-制造-制造一部' },
  { factoryCode: 'LCT_MES01', base: '惠州', label: '惠州-制造-制造一部【二期4楼】' },
  { factoryCode: 'LCT_MESProd', base: '惠州', label: '惠州-制造-制造一部【二期2&3楼】' },
  { factoryCode: 'LCT_MES05', base: '惠州', label: '惠州-制造-制造五部' },
  { factoryCode: 'LCT_MES3HSMT', base: '惠州', label: '惠州-制造-制造三部【三期】' },
  { factoryCode: 'LCT_MESNCSHR', base: '南昌', label: '南昌-制造-制造五部' },
  // ⚠️ `LCT_MESNC` 的展示名：统一表（`SMT_ACCOUNT_SET_LABELS`）与后端 KBN-03 `/factories`
  // 都写「南昌-制造-制造三部」，故与 KBN-03/06/07 保持一致；旧 C# 文案「南昌组包」降级为历史别名
  //（见 `ACCOUNT_SET_LABEL_ALIASES`）。客户表口径下它另有一个 `MES_ORACLE_NC_ZB`（组包库）说法 ——
  // 该歧义待用户裁定（见 memory.md 本轮记录）。
  { factoryCode: 'LCT_MESNC', base: '南昌', label: '南昌-制造-制造三部' },
] as const

export const MAINBOARD_CSHARP_FACTORY_CODES = CSHARP_ACCOUNT_SETS.map((item) => item.factoryCode)

const BASE_LABELS: Record<string, string> = {
  lct_messmt: '惠州',
  lct_mes3hsmt: '惠州',
  lct_mesae: '惠州',
  lct_mesprod: '惠州',
  lct_mes01: '惠州',
  lct_mes05: '惠州',
  lct_mesncsmt: '南昌',
  lct_mesnchw: '南昌',
  lct_mesnc: '南昌',
  lct_mesncshr: '南昌',
  hz: '惠州',
  nc: '南昌',
}

const ACCOUNT_SET_LABELS: Record<string, string> = Object.fromEntries(
  CSHARP_ACCOUNT_SETS.map((item) => [item.factoryCode.toLowerCase(), item.label]),
)

/** 展示名统一前的旧账套展示名 → 当前展示名，仅用于解析历史链接 / 后端旧值。 */
const ACCOUNT_SET_LABEL_ALIASES: Record<string, string> = {
  惠州制造一部: '惠州-制造-制造一部【二期4楼】',
  惠州制造三部: '惠州-制造-制造一部【二期2&3楼】',
  惠州制造五部: '惠州-制造-制造五部',
  // 旧 C# 登录页文案；含 ASCII 的键写小写，查询侧会再按小写回退一次。
  惠州smt: '惠州-制造-制造三部【二期】',
  南昌smt: '南昌-制造-制造一部',
  惠州3号楼smt: '惠州-制造-制造三部【三期】',
  南昌荣耀: '南昌-制造-制造五部',
  // 旧 C# 登录页文案；LCT_MESNC 现按统一表展示为「南昌-制造-制造三部」，旧值继续可解析。
  南昌组包: '南昌-制造-制造三部',
}

const CUSTOM_TYPE_LABELS: Record<string, string> = {
  normal: '所有客户',
  '': '所有客户',
  hmi: '示例客户客户',
  hmiwip: '示例客户WIP',
}

/** 旧 Index.cshtml：客户类型静态下拉，与车间同级、不随车间变化 */
const CSHARP_CUSTOM_TYPES = ['所有客户', '示例客户客户', '示例客户WIP'] as const

function text(value: unknown): string {
  return typeof value === 'string' || typeof value === 'number' ? String(value).trim() : ''
}

function normalized(value: unknown): string {
  return text(value).toLowerCase()
}

function canonicalAccountSetLabel(value: unknown): string {
  const raw = text(value)
  if (!raw) return ''
  return ACCOUNT_SET_LABEL_ALIASES[raw] || ACCOUNT_SET_LABEL_ALIASES[raw.toLowerCase()] || raw
}

function unique(values: unknown[]): string[] {
  return [...new Set(values.map(text).filter(Boolean))]
}

function isBaseLabel(value: string): value is typeof MAINBOARD_BASES[number] {
  return MAINBOARD_BASES.some((base) => base === value)
}

function displayBaseValue(factoryCode: string): string {
  const key = normalized(factoryCode)
  if (!key) return ''
  if (isBaseLabel(factoryCode)) return factoryCode
  const known = CSHARP_ACCOUNT_SETS.find((item) => item.factoryCode.toLowerCase() === key)
  return known?.base || BASE_LABELS[key] || ''
}

function displayDepartmentValue(factoryCode: string): string {
  const key = normalized(factoryCode)
  if (!key) return ''
  return ACCOUNT_SET_LABELS[key] || factoryCode
}

export function resolveMainboardRepairFactoryCode(query: Record<string, unknown>): string {
  const fromDepartment = text(query.department)
  if (fromDepartment) {
    const selected = normalized(canonicalAccountSetLabel(fromDepartment))
    const known = CSHARP_ACCOUNT_SETS.find((item) => (
      normalized(item.label) === selected || normalized(item.factoryCode) === selected
    ))
    if (known) return known.factoryCode
    if (/^lct_mes/i.test(fromDepartment)) return fromDepartment
  }
  return ''
}

function workshopOptionLabels(segcode: string, segDesc = ''): string[] {
  return unique([segDesc || segcode, segcode].filter(Boolean))
}

/** Portal 车间展示名（SEGDESC）→ Oracle segcode，供快照查询参数使用。 */
export function resolveMainboardRepairSegcode(query: Record<string, unknown>): string {
  const workshop = text(query.workshop)
  if (!workshop) return ''
  const factoryCode = resolveMainboardRepairFactoryCode(query)
  for (const item of getCachedMainboardRepairWorkshops(factoryCode)) {
    const labels = workshopOptionLabels(item.segcode, item.segDesc || '')
    if (labels.some((label) => normalized(label) === normalized(workshop))) {
      return item.segcode
    }
  }
  return workshop
}

function discoveredWorkshopLabels(factoryCode: string): string[] {
  if (!factoryCode) return []
  return getCachedMainboardRepairWorkshops(factoryCode).flatMap((item) => (
    workshopOptionLabels(item.segcode, item.segDesc || '')
  ))
}

function discoveredWorkshopDisplayValues(factoryCode: string): string[] {
  if (!factoryCode) return []
  return unique(getCachedMainboardRepairWorkshops(factoryCode).map((item) => (
    item.segDesc?.trim() || item.segcode
  )))
}

function customTypeCode(route: MainboardRepairRouteRecord): string {
  return text(route.customType ?? route.kanbanType)
}

function displayCustomerType(route: MainboardRepairRouteRecord): string {
  const code = customTypeCode(route)
  return CUSTOM_TYPE_LABELS[normalized(code)] || code
}

export function mainboardRepairDimensionValues(
  route: MainboardRepairRouteRecord,
  field: MainboardRepairField,
): string[] {
  const factoryCode = text(route.factoryCode)
  if (field === 'base') {
    const display = displayBaseValue(factoryCode)
    return unique(display ? [display, factoryCode] : [factoryCode])
  }
  if (field === 'department') {
    // 统一口径：展示名由后端 `factoryCode`（MES 代号）经 `accountSetLabelFromFactoryCode()`
    // 翻成**客户表 12 统称**；路由带 `sourceSystemCode` 时由 `accountSetValuesForRoute()` 优先用它。
    // 本看板 `/routes` 只有 `routeId / factoryCode / segcode / customType`（实测 2026-09-27），
    // 所以 `displayDepartmentValue()` 的旧表（如 `LCT_MESNC → 南昌组包`）只能当历史别名 ——
    // 当展示名时会被可见性收口挡下（实测南昌因此少一项，只剩 2/3）。
    const canonical = accountSetLabelFromFactoryCode(factoryCode)
    const display = displayDepartmentValue(factoryCode)
    const legacyValues = unique([canonical, display, factoryCode].filter(Boolean))
    // 统一统称放第 0 位 —— 本函数同时被 optionsFor（产出下拉）与
    // matchesMainboardRepairDimension（把选中值匹配回路由）调用，一处即双向生效。
    // 旧展示名与裸代号留在后面当别名，保证历史链接仍可解析。见 accountSetCatalog.ts 文件头。
    // 表外 code（组包库 / `_STANDBY`）整条不下发，不回落旧展示名（见 accountSetCatalog.ts）。
    return accountSetValuesForRoute(route, legacyValues)
  }
  if (field === 'workshop') {
    const segdesc = text(route.segName ?? route.segdesc ?? route.workshopName ?? route.workshop)
    const segcode = text(route.segcode ?? route.segCode)
    const factoryCode = text(route.factoryCode)
    return unique([
      ...workshopOptionLabels(segcode, segdesc),
      ...discoveredWorkshopLabels(factoryCode),
    ])
  }
  const code = customTypeCode(route)
  const label = displayCustomerType(route)
  const aliases = normalized(code) === 'normal' || !code ? ['所有客户', '普通'] : []
  if (normalized(code) === 'hmi') aliases.push('示例客户')
  return unique([label, code, ...aliases].filter(Boolean))
}

export function matchesMainboardRepairDimension(
  route: MainboardRepairRouteRecord,
  field: MainboardRepairField,
  selectedValue: unknown,
): boolean {
  const selected = normalized(field === 'department' ? canonicalAccountSetLabel(selectedValue) : selectedValue)
  if (!selected) return true
  if (field === 'workshop') {
    const factoryCode = text(route.factoryCode)
    if (discoveredWorkshopLabels(factoryCode).some((value) => normalized(value) === selected)) {
      return true
    }
  }
  return mainboardRepairDimensionValues(route, field).some((value) => normalized(value) === selected)
}

function optionValue(route: MainboardRepairRouteRecord, field: MainboardRepairField): string {
  return mainboardRepairDimensionValues(route, field)[0] || ''
}

function optionsFor(
  routes: MainboardRepairRouteRecord[],
  field: MainboardRepairField,
  query: Record<string, unknown>,
  parentFields: readonly MainboardRepairField[],
): string[] {
  if (parentFields.some((parent) => !normalized(query[parent]))) return []
  return unique(routes
    .filter((route) => parentFields.every((parent) => matchesMainboardRepairDimension(route, parent, query[parent])))
    .map((route) => optionValue(route, field))
    .filter(Boolean))
}

export function cascadeMainboardRepairFilterOptions(
  routes: MainboardRepairRouteRecord[],
  query: Record<string, unknown> = {},
): MainboardRepairFilterOptions {
  if (isMockDataSource()) {
    const factoryCode = resolveMainboardRepairFactoryCode(query)
    const discoveredWorkshops = discoveredWorkshopDisplayValues(factoryCode)
    return {
      base: optionsFor(routes, 'base', query, []),
      department: optionsFor(routes, 'department', query, ['base']),
      workshop: factoryCode && discoveredWorkshops.length > 0
        ? discoveredWorkshops
        : optionsFor(routes, 'workshop', query, ['base', 'department']),
      customerType: optionsFor(routes, 'customerType', query, ['base', 'department']),
    }
  }
  const selectedBase = text(query.base)
  const csharpDepartments = selectedBase
    ? CSHARP_ACCOUNT_SETS.filter((item) => item.base === selectedBase).map((item) => item.label)
    : []
  const extraDepartments = optionsFor(routes, 'department', query, ['base'])
    .filter((label) => !csharpDepartments.some((item) => item === label))
  const factoryCode = resolveMainboardRepairFactoryCode(query)
  const directoryState = getMainboardRepairWorkshopDirectoryState(factoryCode)
  const discoveredWorkshops = discoveredWorkshopDisplayValues(factoryCode)
  const routeWorkshops = optionsFor(routes, 'workshop', query, ['base', 'department'])

  return {
    base: [...MAINBOARD_BASES],
    department: [...csharpDepartments, ...extraDepartments],
    // A complete directory (including a legitimate empty one) is authoritative. Routes are a
    // fallback only before the first complete directory or after a failure with no last-good.
    workshop: directoryState !== null ? discoveredWorkshops : routeWorkshops,
    customerType: normalized(query.base) && normalized(query.department)
      ? [...CSHARP_CUSTOM_TYPES]
      : [],
  }
}

export function resolveMainboardRepairRouteId(
  routes: MainboardRepairRouteRecord[],
  query: Record<string, unknown> = {},
): string | null {
  const requestedRouteId = text(query.routeId)
  if (requestedRouteId) {
    const route = routes.find((item) => normalized(item.routeId) === normalized(requestedRouteId))
    return route ? text(route.routeId) || null : null
  }

  const hasBase = Boolean(normalized(query.base))
  const hasDepartment = Boolean(normalized(query.department))
  const hasWorkshop = Boolean(normalized(query.workshop))
  const hasCustomerType = Boolean(normalized(query.customerType))
  if (!hasBase || !hasDepartment || !hasWorkshop || !hasCustomerType) return null

  const factoryCode = resolveMainboardRepairFactoryCode(query)
  const directoryState = getMainboardRepairWorkshopDirectoryState(factoryCode)
  const discovered = discoveredWorkshopLabels(factoryCode)
  const workshopKnown = discovered.some((value) => normalized(value) === normalized(query.workshop))
  // Once a complete directory exists, a removed workshop must not be resurrected by a stale
  // route row. Routes remain the fallback only before the first complete directory.
  if (directoryState !== null && !workshopKnown) return null

  const matched = routes.filter((route) => {
    if (!matchesMainboardRepairDimension(route, 'base', query.base)) return false
    if (!matchesMainboardRepairDimension(route, 'department', query.department)) return false
    if (normalized(query.customerType) && !matchesMainboardRepairDimension(route, 'customerType', query.customerType)) {
      return false
    }
    if (!workshopKnown && !matchesMainboardRepairDimension(route, 'workshop', query.workshop)) return false
    return true
  })

  return matched.length === 1 ? text(matched[0].routeId) || null : null
}
