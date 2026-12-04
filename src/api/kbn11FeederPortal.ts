/**
 * KBN-11 Feeder 保养预警 Portal 级联。纯函数，不访问网络。
 *
 * 层级：基地（仅惠州/南昌）→ 账套（factoryCode 中文名）→ 车间 → 线体。
 * factoryCode 是 MES 账套代号，不能当作基地选项展示。
 * 同一账套下 SEGNAME 重复时，车间选项追加线体或 viewSetId 后缀以便区分。
 */

import { accountSetValuesForRoute } from './accountSetCatalog.ts'
import { accountSetLabelFromFactoryCode } from './smtPortalFilters.ts'

export type FeederRouteRecord = {
  routeId: string
  factoryCode?: unknown
  displayName?: unknown
  segName?: unknown
  viewSetId?: unknown
  sscode?: unknown
  sscodes?: unknown
  [key: string]: unknown
}

export type FeederFilterOptions = {
  base: string[]
  department: string[]
  workshop: string[]
  line: string[]
}

export type FeederField = 'base' | 'department' | 'workshop' | 'line'

type FeederDimensionContext = {
  routes?: FeederRouteRecord[]
  workshopLabelMap?: Map<string, string>
}

function createFeederDimensionContext(routes: FeederRouteRecord[]): FeederDimensionContext {
  return {
    routes,
    workshopLabelMap: buildWorkshopLabelMap(routes),
  }
}

function workshopLabelMapForContext(context: FeederDimensionContext): Map<string, string> {
  const routes = context.routes ?? []
  if (routes.length === 0) return new Map()
  if (context.workshopLabelMap) return context.workshopLabelMap
  const map = buildWorkshopLabelMap(routes)
  context.workshopLabelMap = map
  return map
}

const FEEDER_BASES = ['惠州', '南昌'] as const

const FEEDER_BASE_LABELS: Record<string, string> = {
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
  // 客户《筛选项统一.xlsx》里制造部同时存在 oracle 侧代号，基地归属显式登记，不依赖代号子串推断。
  'oracle-hz-pu3l-meszb': '惠州',
  'oracle-hz-mesae': '惠州',
  'oracle-nc-xm-mesncmistb': '南昌',
  'oracle-nc-ssx-mesnc': '南昌',
  hz: '惠州',
  nc: '南昌',
}

/**
 * MES 账套代号 -> Portal 制造部展示名。展示名以客户《筛选项统一.xlsx》为准，逐字照抄。
 *
 * 同一制造部在不同环境可能返回两套代号（`LCT_*` 与 `oracle-*`），两套并存且指向同一展示名；
 * 下拉选项按展示名取唯一值，两套代号不会各成一项。
 */
const ACCOUNT_SET_LABELS: Record<string, string> = {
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

/**
 * 旧展示名 -> 账套代号。
 *
 * 展示名统一后，按旧展示名保存的历史链接 / 旧后端值仍要能解析回同一账套，否则筛选会落空。
 */
const ACCOUNT_SET_DISPLAY_ALIASES: Record<string, string> = {
  惠州SMT: 'lct_messmt',
  南昌SMT: 'lct_mesncsmt',
  惠州3号楼SMT: 'lct_mes3hsmt',
  汽车电子: 'lct_mesae',
  '惠州-制造三部': 'lct_mesprod',
  '惠州-制造一部': 'lct_mes01',
  '惠州-制造五部': 'lct_mes05',
  南昌基地制造二部: 'lct_mesnchw',
  '南昌-组包库': 'lct_mesnc',
  南昌基地制造五部: 'lct_mesncshr',
}

const FIELD_KEYS: Record<FeederField, readonly string[]> = {
  base: ['factoryCode', 'factory', 'base', 'baseName', 'site', 'siteName'],
  department: ['displayName', 'accountSetName', 'factoryName', 'department', 'departmentName', 'accountSet', 'factoryCode'],
  workshop: ['workshop', 'workshopName', 'workshopCode', 'segName', 'segCode'],
  line: ['line', 'lineCode', 'sscode', 'lineName'],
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

function routeFieldValue(route: FeederRouteRecord, keys: readonly string[]): string {
  for (const key of keys) {
    const value = text(route[key])
    if (value) return value
  }
  return ''
}

function isFeederBaseLabel(value: string): boolean {
  return FEEDER_BASES.some((base) => base === value)
}

function isNanchangAccountSet(key: string): boolean {
  return key === 'nc' || key.includes('mesnc') || key.includes('nanchang') || key.includes('南昌')
}

function displayFeederBaseValue(value: string): string {
  const key = normalized(value)
  if (!key) return ''
  if (isFeederBaseLabel(text(value))) return text(value)
  if (FEEDER_BASE_LABELS[key]) return FEEDER_BASE_LABELS[key]
  if (isNanchangAccountSet(key)) return '南昌'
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

function displayAccountSetValue(value: string): string {
  return ACCOUNT_SET_LABELS[normalized(value)] || value
}

function accountSetDisplayAliases(factoryValue: string): string[] {
  const code = normalized(factoryValue)
  if (!code) return []
  return Object.entries(ACCOUNT_SET_DISPLAY_ALIASES)
    .filter(([, canonical]) => normalized(canonical) === code)
    .map(([alias]) => alias)
}

function workshopSegName(route: FeederRouteRecord): string {
  return routeFieldValue(route, ['segName', 'workshop', 'workshopName', 'workshopCode'])
}

function lineCodesForRoute(route: FeederRouteRecord): string[] {
  if (Array.isArray(route.sscodes)) return unique(route.sscodes)
  const value = routeFieldValue(route, FIELD_KEYS.line)
  return value ? [value] : []
}

function viewSetIdFromRoute(route: FeederRouteRecord): string {
  const explicit = text(route.viewSetId)
  if (explicit) return explicit
  const routeId = text(route.routeId)
  const separator = routeId.indexOf('~')
  if (separator >= 0) return routeId.slice(separator + 1)
  return routeFieldValue(route, ['segCode'])
}

function shortenViewSetId(viewSetId: string): string {
  const id = text(viewSetId)
  if (!id) return ''
  return id.length > 8 ? `${id.slice(0, 8)}…` : id
}

function departmentScopeKey(route: FeederRouteRecord): string {
  const factoryValue = routeFieldValue(route, ['factoryCode', 'factory', 'accountSet'])
  const namedValue = routeFieldValue(route, ['displayName', 'accountSetName', 'factoryName', 'department', 'departmentName'])
  return normalized(namedValue || displayAccountSetValue(factoryValue) || factoryValue)
}

function workshopDisambiguationSuffix(route: FeederRouteRecord): string {
  const lines = lineCodesForRoute(route)
  if (lines.length > 0) return lines.join(',')
  return shortenViewSetId(viewSetIdFromRoute(route))
}

function buildWorkshopLabelMap(routes: FeederRouteRecord[]): Map<string, string> {
  const duplicateKeys = new Set<string>()
  const counts = new Map<string, number>()

  for (const route of routes) {
    const segName = workshopSegName(route)
    if (!segName) continue
    const scopeKey = `${departmentScopeKey(route)}::${normalized(segName)}`
    counts.set(scopeKey, (counts.get(scopeKey) ?? 0) + 1)
  }
  for (const [scopeKey, count] of counts) {
    if (count > 1) duplicateKeys.add(scopeKey)
  }

  const labels = new Map<string, string>()
  for (const route of routes) {
    const segName = workshopSegName(route)
    if (!segName) continue
    const routeId = text(route.routeId)
    const scopeKey = `${departmentScopeKey(route)}::${normalized(segName)}`
    labels.set(
      routeId,
      duplicateKeys.has(scopeKey) ? `${segName} (${workshopDisambiguationSuffix(route)})` : segName,
    )
  }
  return labels
}

function workshopLabel(route: FeederRouteRecord, context: FeederDimensionContext): string {
  const segName = workshopSegName(route)
  if (!segName) return ''
  const routes = context.routes ?? []
  if (routes.length === 0) return segName
  return workshopLabelMapForContext(context).get(text(route.routeId)) ?? segName
}

export function feederDimensionValues(
  route: FeederRouteRecord,
  field: FeederField,
  context: FeederDimensionContext = {},
): string[] {
  if (field === 'base') {
    const factoryValue = routeFieldValue(route, FIELD_KEYS.base)
    const baseValue = displayFeederBaseValue(factoryValue)
    return unique(baseValue && baseValue !== factoryValue ? [baseValue, factoryValue] : [baseValue])
  }
  if (field === 'department') {
    const factoryValue = routeFieldValue(route, ['factoryCode', 'factory', 'accountSet'])
    const namedValue = routeFieldValue(route, FIELD_KEYS.department.filter((key) => key !== 'factoryCode' && key !== 'accountSet'))
    // 统一口径：展示名由后端 `factoryCode`（MES 代号）经 `accountSetLabelFromFactoryCode()`
    // 翻成**客户表 12 统称**；路由带 `sourceSystemCode` 时由 `accountSetValuesForRoute()` 优先用它。
    // 后端短名（`惠州SMT` / `南昌SMT` / `惠州三号楼SMT` / `汽车电子`）**只作历史别名** ——
    // 实测：把它们当展示名（原先 `namedValue` 优先）会让本看板账套**惠州/南昌都一条不显示**
    //（可见性收口只放行统称）。table 标签（`ACCOUNT_SET_LABELS`）作表外代号的兜底。
    const canonical = accountSetLabelFromFactoryCode(factoryValue)
    const legacyValues = unique([
      canonical,
      displayAccountSetValue(factoryValue),
      namedValue,
      factoryValue,
      ...accountSetDisplayAliases(factoryValue),
    ])
    // 统一统称放第 0 位 —— 本函数同时被 `optionsFor`（产出下拉选项）与 `matchesFeederDimension`
    // （把选中值匹配回路由）调用，一处即双向生效。原展示名 / 裸代号 / 旧展示名继续留在后面
    // 当历史别名，保证历史链接仍可解析（`ACCOUNT_SET_LABELS` 等映射表一律保留）。
    // 表外代号（`MES_ORACLE_NC_ZB`、`*_STANDBY`）返回 `''`，被 `unique` 丢掉后自动回落到历史别名。
    return accountSetValuesForRoute(route, legacyValues)
  }
  if (field === 'workshop') {
    const segName = workshopSegName(route)
    if (!segName) return []
    const label = workshopLabel(route, context)
    return unique([label, segName, viewSetIdFromRoute(route)])
  }
  if (field === 'line') {
    return lineCodesForRoute(route)
  }
  const value = routeFieldValue(route, FIELD_KEYS[field])
  return value ? [value] : []
}

export function matchesFeederDimension(
  route: FeederRouteRecord,
  field: FeederField,
  selectedValue: unknown,
  context: FeederDimensionContext = {},
): boolean {
  const selected = normalized(selectedValue)
  if (!selected) return true
  return feederDimensionValues(route, field, context).some((value) => normalized(value) === selected)
}

function optionValue(
  route: FeederRouteRecord,
  field: FeederField,
  context: FeederDimensionContext,
): string {
  return feederDimensionValues(route, field, context)[0] || ''
}

function optionsFor(
  routes: FeederRouteRecord[],
  field: FeederField,
  query: Record<string, unknown>,
  parentFields: readonly FeederField[],
  context: FeederDimensionContext,
): string[] {
  if (parentFields.some((parent) => !normalized(query[parent]))) return []
  return unique(routes
    .filter((route) => parentFields.every((parent) => matchesFeederDimension(route, parent, query[parent], context)))
    .flatMap((route) => (field === 'line'
      ? feederDimensionValues(route, 'line', context)
      : [optionValue(route, field, context)])))
}

export function cascadeFeederFilterOptions(
  routes: FeederRouteRecord[],
  query: Record<string, unknown> = {},
): FeederFilterOptions {
  const context = createFeederDimensionContext(routes)
  const workshop = optionsFor(routes, 'workshop', query, ['base', 'department'], context)
  return {
    base: optionsFor(routes, 'base', query, [], context).filter(isFeederBaseLabel),
    department: optionsFor(routes, 'department', query, ['base'], context),
    workshop: [...workshop].sort((left, right) => left.localeCompare(right, 'zh-CN')),
    line: optionsFor(routes, 'line', query, ['base', 'department', 'workshop'], context),
  }
}

export function resolveFeederRouteId(
  routes: FeederRouteRecord[],
  query: Record<string, unknown> = {},
): string | null {
  const requestedRouteId = normalized(query.routeId)
  if (requestedRouteId) {
    const route = routes.find((item) => normalized(item.routeId) === requestedRouteId)
    return route ? text(route.routeId) || null : null
  }

  const context = createFeederDimensionContext(routes)
  const hasBase = Boolean(normalized(query.base))
  const department = query.department || query.accountSet || query.factoryCode || query.factory
  const workshop = query.workshop || query.workshopName
  const hasDepartment = Boolean(normalized(department))
  const hasWorkshop = Boolean(normalized(workshop))

  if (!hasDepartment && !hasWorkshop) return null

  const matched = routes.filter((route) => {
    if (hasBase && !matchesFeederDimension(route, 'base', query.base, context)) return false
    if (hasDepartment && !matchesFeederDimension(route, 'department', department, context)) return false
    if (hasWorkshop && !matchesFeederDimension(route, 'workshop', workshop, context)) return false
    return true
  })

  return matched.length === 1 ? text(matched[0].routeId) || null : null
}
