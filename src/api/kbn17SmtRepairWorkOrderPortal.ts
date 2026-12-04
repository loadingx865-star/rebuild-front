/**

 * KBN-17 SMT 维修工单看板 Portal 级联。

 *

 * 对齐 C# `SmtRepairMo/Index`：账套（factoryCode）→ 车间（segcode，GetSegData）。

 * Portal 展示层：基地 → 制造部（账套中文名）→ 车间（路由级联）；项目/客户/工单为看板内可选筛选，彼此独立、非必填。

 */



import type { DashboardFilterOptions } from '@/types/filterOptions'
import { accountSetValuesForRoute, filterCanonicalAccountSetLabels } from './accountSetCatalog.ts'
import { resolveWorkshopDesc } from './workshopSegLabels.ts'
import {
  getCachedSmtRepairWorkOrderWorkshops,
  getSmtRepairWorkOrderWorkshopDirectoryState,

  type SmtRepairWorkOrderWorkshopOption,

} from './kbn17SmtRepairWorkOrderWorkshopCache.ts'



export type SmtRepairWorkOrderRouteRecord = {

  routeId: string

  factoryCode?: unknown

  segcode?: unknown

  kanbanType?: unknown

  [key: string]: unknown

}



export type SmtRepairWorkOrderField = 'base' | 'department' | 'workshop'



/**
 * KBN-17 账套清单 = C# `SmtRepairMo/Index.cshtml` 当前启用的账套（注释项不纳入一期）
 * **加用户 2026-10 明确要求新增的汽车电子【三期】（LCT_MESAE）**。
 *
 * 后端 `SmtRepairWorkOrderFactories` 按同一口径维护（C# 启用 3 套 + 用户新增 AE），
 * 且 `/routes` 已为 LCT_MESAE 下发惠州 5 个车间路由；两边清单必须保持一致。
 * 顺序沿用客户《筛选项统一.xlsx》「顺序」列：三部【二期】4 → 三部【三期】5 → 汽车电子【三期】7。
 */

export const SMT_REPAIR_ACCOUNT_SETS_BY_BASE = {
  惠州: ['惠州-制造-制造三部【二期】', '惠州-制造-制造三部【三期】', '惠州-制造-汽车电子【三期】'],
  南昌: ['南昌-制造-制造一部'],
} as const

export const SMT_REPAIR_CSHARP_FACTORY_CODES = ['LCT_MESSMT', 'LCT_MES3HSMT', 'LCT_MESNCSMT'] as const



const SMT_REPAIR_BASES = ['惠州', '南昌'] as const



const SMT_REPAIR_FACTORY_BASE: Record<string, string> = {

  lct_messmt: '惠州',

  lct_mes3hsmt: '惠州',

  lct_mesae: '惠州',

  lct_mesncsmt: '南昌',

}



const SMT_REPAIR_FACTORY_DEPARTMENT: Record<string, string> = {

  lct_messmt: '惠州SMT',

  lct_mes3hsmt: '惠州3号楼SMT',

  lct_mesae: '汽车电子',

  lct_mesncsmt: '南昌SMT',

}

/**
 * 客户表统称 → KBN-17 factoryCode。
 *
 * 后端 2026-09 统一 `sourceSystemCode` 后，账套下拉的**值**就是客户表统称，而
 * `SMT_REPAIR_FACTORY_DEPARTMENT` 只认改名前的旧展示名 —— 少了这张表，选中统称后
 * 车间级联会**直接断链**（`resolveSmtRepairWorkOrderFactoryCode` 返回空）。
 *
 * 四条对应关系取自后端 `/routes` 的 `bigsscode` ↔ `sourceSystemCode` 实测（1:1）：
 * `MES_ORACLE_HZ_SMT ↔ LCT_MESSMT`、`MES_ORACLE_3H_SMT ↔ LCT_MES3HSMT`、
 * `MES_ORACLE_HZ_MESAE ↔ LCT_MESAE`、`MES_ORACLE_NC_SMT ↔ LCT_MESNCSMT`。
 */
const SMT_REPAIR_CANONICAL_LABEL_FACTORY: Record<string, string> = {
  '惠州-制造-制造三部【二期】': 'LCT_MESSMT',
  '惠州-制造-制造三部【三期】': 'LCT_MES3HSMT',
  '惠州-制造-汽车电子【三期】': 'LCT_MESAE',
  '南昌-制造-制造一部': 'LCT_MESNCSMT',
}



const FIELD_KEYS: Record<SmtRepairWorkOrderField, readonly string[]> = {

  base: ['factoryCode', 'factory', 'base', 'baseName'],

  department: ['factoryCode', 'factory', 'department', 'departmentName', 'displayName'],

  workshop: ['segcode', 'segCode', 'workshop', 'workshopName', 'workshopCode'],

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



function isSmtRepairBaseLabel(value: string): value is typeof SMT_REPAIR_BASES[number] {

  return SMT_REPAIR_BASES.some((base) => base === value)

}



export function encodeSmtRepairWorkOrderRouteId(factoryCode: string, segcode: string): string {

  return `KBN17_${text(factoryCode)}_${text(segcode)}`

}



export function resolveFactoryCode(route: SmtRepairWorkOrderRouteRecord): string {

  return text(route.factoryCode ?? route.factory ?? route.factory_code)

}



export function resolveSmtRepairWorkOrderFactoryCode(query: Record<string, unknown>): string {

  const fromDepartment = text(query.department)

  if (fromDepartment) {

    const selected = normalized(fromDepartment)

    for (const [factoryKey, label] of Object.entries(SMT_REPAIR_FACTORY_DEPARTMENT)) {

      if (normalized(label) === selected || factoryKey === selected) {

        return factoryKey.toUpperCase()

      }

    }

    // 统称（当前下拉值）也认，否则选中统称后车间级联断链。
    const canonicalFactory = SMT_REPAIR_CANONICAL_LABEL_FACTORY[fromDepartment.trim()]

    if (canonicalFactory) return canonicalFactory

    if (/^lct_mes/i.test(fromDepartment)) return fromDepartment.toUpperCase()

  }



  const fromRouteId = text(query.routeId)

  const routeMatch = fromRouteId.match(/^KBN17_([^_]+)_(.+)$/i)

  if (routeMatch?.[1]) return routeMatch[1].toUpperCase()



  return ''

}



function displayBaseValue(factoryCode: string): string {

  const key = normalized(factoryCode)

  if (!key) return ''

  if (isSmtRepairBaseLabel(factoryCode)) return factoryCode

  return SMT_REPAIR_FACTORY_BASE[key] || factoryCode

}



function displayDepartmentValue(factoryCode: string): string {

  const key = normalized(factoryCode)

  return SMT_REPAIR_FACTORY_DEPARTMENT[key] || factoryCode

}



function workshopOptionLabels(segcode: string, segDesc = ''): string[] {

  const display = resolveWorkshopDesc(segcode, segDesc)

  return unique([display, segcode].filter(Boolean))

}



function workshopDisplayValue(segcode: string, segDesc = ''): string {

  return resolveWorkshopDesc(segcode, segDesc)

}



function discoveredWorkshopLabels(factoryCode: string): string[] {

  if (!factoryCode) return []

  return getCachedSmtRepairWorkOrderWorkshops(factoryCode).flatMap((item) => (

    workshopOptionLabels(item.segcode, item.segDesc || '')

  ))

}



function discoveredWorkshopDisplayValues(factoryCode: string): string[] {

  if (!factoryCode) return []

  return unique(getCachedSmtRepairWorkOrderWorkshops(factoryCode).map((item) => (

    workshopDisplayValue(item.segcode, item.segDesc || '')

  )))

}



function segcodeLabelsForFactory(
  factoryCode: string,
  segcode: string,
): string[] {
  const cached = getCachedSmtRepairWorkOrderWorkshops(factoryCode)
    .find((item) => normalized(item.segcode) === normalized(segcode))
  return workshopOptionLabels(segcode, text(cached?.segDesc))
}

/** Portal 车间展示名（SEGDESC）→ Oracle segcode，供路由解析使用。 */

export function resolveSmtRepairWorkOrderSegcode(
  query: Record<string, unknown>,
  routes: SmtRepairWorkOrderRouteRecord[] = [],
): string {

  const workshop = text(query.workshop)

  if (!workshop) return ''

  const factoryCode = resolveSmtRepairWorkOrderFactoryCode(query)
  const selected = normalized(workshop)

  for (const item of getCachedSmtRepairWorkOrderWorkshops(factoryCode)) {

    const labels = workshopOptionLabels(item.segcode, item.segDesc || '')

    if (labels.some((label) => normalized(label) === selected)) {

      return item.segcode

    }

  }

  // A complete directory is authoritative: an absent workshop is removed, not resolvable from
  // an older route row that still carries its segcode.
  if (getSmtRepairWorkOrderWorkshopDirectoryState(factoryCode) !== null) return ''

  for (const route of routes) {
    if (normalized(resolveFactoryCode(route)) !== normalized(factoryCode)) continue
    const segcode = routeFieldValue(route, FIELD_KEYS.workshop)
    if (!segcode) continue
    if (segcodeLabelsForFactory(factoryCode, segcode).some((label) => normalized(label) === selected)) {
      return segcode
    }
    if (normalized(segcode) === selected) return segcode
  }

  return workshop

}

/**
 * Distinguish "no workshop requested" from "an explicitly requested workshop that the
 * authoritative directory has removed". Only the latter must block the snapshot; omitting the
 * segcode parameter would silently fall back to the route's default workshop.
 */
export function isSmtRepairWorkOrderWorkshopInvalid(
  query: Record<string, unknown>,
): boolean {
  if (!text(query.workshop)) return false
  const factoryCode = resolveSmtRepairWorkOrderFactoryCode(query)
  if (getSmtRepairWorkOrderWorkshopDirectoryState(factoryCode) === null) return false
  return resolveSmtRepairWorkOrderSegcode(query) === ''
}



function routeFieldValue(route: SmtRepairWorkOrderRouteRecord, keys: readonly string[]): string {

  for (const key of keys) {

    const value = text(route[key])

    if (value) return value

  }

  return ''

}



function routeIdentity(route: SmtRepairWorkOrderRouteRecord): string {

  const factoryCode = resolveFactoryCode(route)

  const segcode = routeFieldValue(route, FIELD_KEYS.workshop)

  return `${normalized(factoryCode)}|${normalized(segcode)}`

}



function synthesizeCatalogFactoryRoutes(

  routes: SmtRepairWorkOrderRouteRecord[],

): SmtRepairWorkOrderRouteRecord[] {

  const expanded = [...routes]

  const seenFactories = new Set(

    expanded.map((route) => normalized(resolveFactoryCode(route))).filter(Boolean),

  )



  for (const departments of Object.values(SMT_REPAIR_ACCOUNT_SETS_BY_BASE)) {

    for (const departmentLabel of departments) {

      const factoryCode = resolveSmtRepairWorkOrderFactoryCode({ department: departmentLabel })

      if (!factoryCode || seenFactories.has(normalized(factoryCode))) continue

      seenFactories.add(normalized(factoryCode))

      expanded.push({

        routeId: encodeSmtRepairWorkOrderRouteId(factoryCode, ''),

        factoryCode,

        segcode: '',

      })

    }

  }



  return expanded

}



function synthesizeDiscoveredWorkshopRoutes(

  routes: SmtRepairWorkOrderRouteRecord[],

): SmtRepairWorkOrderRouteRecord[] {

  const expanded = [...routes]

  const seen = new Set(expanded.map(routeIdentity))



  for (const [factoryKey, workshops] of collectWorkshopsByFactory(expanded).entries()) {

    const factoryCode = text(factoryKey).toUpperCase()

    for (const workshop of workshops) {

      const segcode = text(workshop.segcode)

      if (!segcode) continue

      const identity = `${normalized(factoryCode)}|${normalized(segcode)}`

      if (seen.has(identity)) continue

      seen.add(identity)

      expanded.push({

        routeId: encodeSmtRepairWorkOrderRouteId(factoryCode, segcode),

        factoryCode,

        segcode,

      })

    }

  }



  return expanded

}



function collectWorkshopsByFactory(

  routes: SmtRepairWorkOrderRouteRecord[],

): Map<string, SmtRepairWorkOrderWorkshopOption[]> {

  const workshopsByFactory = new Map<string, SmtRepairWorkOrderWorkshopOption[]>()



  for (const route of routes) {

    const factoryCode = resolveFactoryCode(route)

    const segcode = routeFieldValue(route, FIELD_KEYS.workshop)

    if (!factoryCode || !segcode) continue

    const key = normalized(factoryCode)

    const current = workshopsByFactory.get(key) || []

    current.push({ segcode })

    workshopsByFactory.set(key, current)

  }



  for (const factoryCode of unique([

    ...routes.map((route) => resolveFactoryCode(route)),

    ...Object.keys(SMT_REPAIR_FACTORY_DEPARTMENT).map((key) => key.toUpperCase()),

  ])) {

    if (!factoryCode) continue

    const key = normalized(factoryCode)

    const discovered = getCachedSmtRepairWorkOrderWorkshops(factoryCode)

    if (discovered.length === 0) continue

    const current = workshopsByFactory.get(key) || []

    workshopsByFactory.set(key, [...current, ...discovered])

  }



  return workshopsByFactory

}



export function expandSmtRepairWorkOrderRoutes(

  routes: SmtRepairWorkOrderRouteRecord[],

): SmtRepairWorkOrderRouteRecord[] {

  return synthesizeDiscoveredWorkshopRoutes(synthesizeCatalogFactoryRoutes(routes))

}



export function smtRepairWorkOrderDimensionValues(

  route: SmtRepairWorkOrderRouteRecord,

  field: SmtRepairWorkOrderField,

): string[] {

  const factoryCode = resolveFactoryCode(route)

  if (!factoryCode) return []

  if (field === 'base') {

    const baseValue = displayBaseValue(factoryCode)

    return unique(baseValue && baseValue !== factoryCode ? [baseValue, factoryCode] : [baseValue])

  }

  if (field === 'department') {

    const departmentValue = displayDepartmentValue(factoryCode)

    const legacyValues = departmentValue && departmentValue !== factoryCode
      ? [departmentValue, factoryCode]
      : [departmentValue]
    // 统一统称放第 0 位 —— 本函数同时被 optionsFor（产出下拉）与
    // matchesSmtRepairWorkOrderDimension（把选中值匹配回路由）调用，一处即双向生效。
    // 旧展示名与裸代号留在后面当别名，保证历史链接仍可解析。见 accountSetCatalog.ts 文件头。
    // 表外 code（组包库 / `_STANDBY`）整条不下发，不回落旧展示名（见 accountSetCatalog.ts）。
    return accountSetValuesForRoute(route, legacyValues)

  }

  const segcode = routeFieldValue(route, FIELD_KEYS.workshop)

  const cached = getCachedSmtRepairWorkOrderWorkshops(factoryCode)

    .find((item) => normalized(item.segcode) === normalized(segcode))

  const segDesc = text(cached?.segDesc)

  return workshopOptionLabels(segcode, segDesc)

}



export function matchesSmtRepairWorkOrderDimension(

  route: SmtRepairWorkOrderRouteRecord,

  field: SmtRepairWorkOrderField,

  selectedValue: unknown,

): boolean {

  const selected = normalized(selectedValue)

  if (!selected) return true

  return smtRepairWorkOrderDimensionValues(route, field).some((value) => normalized(value) === selected)

}



function optionValue(route: SmtRepairWorkOrderRouteRecord, field: SmtRepairWorkOrderField): string {

  return smtRepairWorkOrderDimensionValues(route, field)[0] || ''

}



function optionsFor(

  routes: SmtRepairWorkOrderRouteRecord[],

  field: SmtRepairWorkOrderField,

  query: Record<string, unknown>,

  parentFields: readonly SmtRepairWorkOrderField[],

): string[] {

  if (parentFields.some((parent) => !normalized(query[parent]))) return []

  return unique(routes

    .filter((route) => parentFields.every((parent) => matchesSmtRepairWorkOrderDimension(route, parent, query[parent])))

    .map((route) => optionValue(route, field))

    .filter(Boolean))

}



function baseOptions(routes: SmtRepairWorkOrderRouteRecord[]): string[] {

  const fromRoutes = unique(routes.map((route) => optionValue(route, 'base')))

    .filter(isSmtRepairBaseLabel)

  if (fromRoutes.length === 0) return [...SMT_REPAIR_BASES]

  const ordered = SMT_REPAIR_BASES.filter((base) => fromRoutes.includes(base))

  return ordered.length > 0 ? [...ordered] : fromRoutes

}



function departmentOptionsForBase(

  routes: SmtRepairWorkOrderRouteRecord[],

  query: Record<string, unknown>,

): string[] {

  const fromRoutes = normalized(query.base)

    ? optionsFor(routes, 'department', query, ['base'])

    : unique(routes.map((route) => optionValue(route, 'department')))

  const base = text(query.base)

  if (!isSmtRepairBaseLabel(base)) {

    return fromRoutes.length > 0

      ? fromRoutes.sort((left, right) => left.localeCompare(right, 'zh-CN'))

      : unique(Object.values(SMT_REPAIR_ACCOUNT_SETS_BY_BASE).flat())

        .sort((left, right) => left.localeCompare(right, 'zh-CN'))

  }

  // C# 系看板的既定口径（与 KBN-16 `CSHARP_ACCOUNT_SETS` 一致）：**即使后端只配了部分路由，
  // 也要展示本基地的全量账套** —— 这是照搬 C# 登录页的业务决定，不要改成「只显示路由里有的」。
  //
  // ⚠️ 表值必须是**客户表统称**。此前这里是改名前的旧展示名（`惠州SMT`/`惠州3号楼SMT`），
  // 经 Portal 的可见性收口（只留客户表 12 条）后会被**全部挡下** → 本下拉一条都不显示。
  // 统称同时是 `smtRepairWorkOrderDimensionValues` 的第 0 位，选中后能匹配回路由；
  // 旧展示名与裸代号由 `SMT_REPAIR_CANONICAL_LABEL_FACTORY` / `SMT_REPAIR_FACTORY_DEPARTMENT`
  // 继续解析，历史链接不受影响。
  return filterCanonicalAccountSetLabels([...SMT_REPAIR_ACCOUNT_SETS_BY_BASE[base]])
}



function registeredWorkshopSegcodes(
  routes: SmtRepairWorkOrderRouteRecord[],
  factoryCode: string,
): string[] {
  return unique(
    routes
      .filter((route) => normalized(resolveFactoryCode(route)) === normalized(factoryCode))
      .map((route) => routeFieldValue(route, FIELD_KEYS.workshop))
      .filter(Boolean),
  )
}

function workshopOptionsForDepartment(

  routes: SmtRepairWorkOrderRouteRecord[],

  query: Record<string, unknown>,

): string[] {

  const factoryCode = resolveSmtRepairWorkOrderFactoryCode(query)
  const directoryState = getSmtRepairWorkOrderWorkshopDirectoryState(factoryCode)

  const discoveredDisplay = discoveredWorkshopDisplayValues(factoryCode)

  const fromRoutes = optionsFor(routes, 'workshop', query, ['base', 'department'])

  const routeDisplays = fromRoutes.map((segcode) => {

    const cached = getCachedSmtRepairWorkOrderWorkshops(factoryCode)

      .find((item) => normalized(item.segcode) === normalized(segcode))

    return workshopDisplayValue(segcode, text(cached?.segDesc))

  })

  // A complete directory (including an empty one) is authoritative. Never union it with route
  // rows: a workshop removed by the backend would otherwise reappear from the old route catalog.
  const workshops = directoryState !== null
    ? discoveredDisplay
    : unique(routeDisplays.length > 0 ? routeDisplays : fromRoutes)

  return sortSmtRepairWorkshopDisplays(workshops, routes, query)

}



function sortSmtRepairWorkshopDisplays(

  workshops: string[],

  routes: SmtRepairWorkOrderRouteRecord[],

  query: Record<string, unknown>,

): string[] {

  const factoryCode = resolveSmtRepairWorkOrderFactoryCode(query)

  const registered = new Set(registeredWorkshopSegcodes(routes, factoryCode).map((code) => normalized(code)))

  const rank = (label: string): number => {

    const segcode = resolveSmtRepairWorkOrderSegcode({ ...query, workshop: label }, routes)

    const isRegistered = registered.has(normalized(segcode))

    if (isRegistered && label.includes('维修')) return 0

    if (isRegistered) return 1

    if (label.includes('维修')) return 2

    return 3

  }

  return [...workshops].sort((left, right) => {

    const rankDiff = rank(left) - rank(right)

    return rankDiff !== 0 ? rankDiff : left.localeCompare(right, 'zh-CN')

  })

}



export function cascadeSmtRepairWorkOrderFilterOptions(

  routes: SmtRepairWorkOrderRouteRecord[],

  query: Record<string, unknown> = {},

): DashboardFilterOptions {

  const expandedRoutes = expandSmtRepairWorkOrderRoutes(routes)

  return {

    base: baseOptions(expandedRoutes),

    department: departmentOptionsForBase(expandedRoutes, query),

    workshop: workshopOptionsForDepartment(routes, query),

    project: [],

    customer: [],

    workOrder: [],

  }

}



export function resolveSmtRepairWorkOrderRouteId(

  routes: SmtRepairWorkOrderRouteRecord[],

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

  if (!hasBase || !hasDepartment || !hasWorkshop) return null



  const matched = routes.filter((route) => {

    if (!matchesSmtRepairWorkOrderDimension(route, 'base', query.base)) return false

    if (!matchesSmtRepairWorkOrderDimension(route, 'department', query.department)) return false

    return Boolean(routeFieldValue(route, FIELD_KEYS.workshop))

  })



  if (matched.length === 1) return text(matched[0].routeId) || null



  const factoryCode = resolveSmtRepairWorkOrderFactoryCode(query)

  if (factoryCode) {

    const factoryRoute = routes.find(

      (route) => normalized(resolveFactoryCode(route)) === normalized(factoryCode),

    )

    if (factoryRoute) return text(factoryRoute.routeId) || null

  }



  return null

}

/** 当前账套已注册、且名称含「维修」的默认车间展示名（对齐 C# GetSegData 排序）。 */

export function preferredSmtRepairWorkOrderWorkshopDisplay(

  routes: SmtRepairWorkOrderRouteRecord[],

  query: Record<string, unknown> = {},

): string {

  const factoryCode = resolveSmtRepairWorkOrderFactoryCode(query)

  if (!factoryCode) return ''

  const registered = registeredWorkshopSegcodes(routes, factoryCode)

  const displays = registered.map((segcode) => {

    const cached = getCachedSmtRepairWorkOrderWorkshops(factoryCode)

      .find((item) => normalized(item.segcode) === normalized(segcode))

    return workshopDisplayValue(segcode, text(cached?.segDesc))

  }).filter(Boolean)

  const repairDisplay = displays.find((label) => label.includes('维修'))

  if (repairDisplay) return repairDisplay

  return displays[0] || registered[0] || ''

}



/** @deprecated 车间不再要求单独注册路由，保留兼容导出。 */

export function coerceSmtRepairWorkOrderWorkshopSelection(

  routes: SmtRepairWorkOrderRouteRecord[],

  query: Record<string, unknown> = {},

): { query: Record<string, unknown>; changed: boolean; workshopLabel: string } {

  return { query, changed: false, workshopLabel: text(query.workshop) }

}



export function formatSmtRepairWorkOrderRouteMismatch(

  routes: SmtRepairWorkOrderRouteRecord[],

  query: Record<string, unknown> = {},

): string {

  const base = text(query.base)

  const department = text(query.department)

  const workshop = text(query.workshop)

  if (!base || !department || !workshop) {

    // 界面不展示后端路由代号。
    return '请补全上级筛选条件'

  }

  if (routes.length === 0) {

    // 界面不展示接口路径；重试入口在筛选面板上。
    return '看板暂不可用，请稍后重试'

  }

  const factoryCode = resolveSmtRepairWorkOrderFactoryCode(query)

  const hasFactoryRoute = routes.some(

    (route) => normalized(resolveFactoryCode(route)) === normalized(factoryCode),

  )

  if (!hasFactoryRoute) {

    return `当前制造部「${department}」在后端尚未开通 KBN-17 看板，请联系管理员配置路由。`

  }

  return `当前「${base} / ${department} / ${workshop}」无法匹配 KBN-17 路由，请重新选择筛选条件。`

}


