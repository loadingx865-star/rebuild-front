/**
 * KBN-12 Portal 级联与严格唯一路由解析。
 *
 * 层级：基地 → 账套 → 制造部 → 线体 → 状态。
 * 大线/制造部/线体由 Oracle API 发现；状态使用固定选项，基地/账套由授权路由推导。
 */

import { accountSetValuesForRoute } from './accountSetCatalog.ts'
import { buildDashboardQuery } from './dashboardQuery.ts'
import { resolveWorkshopDesc } from './workshopSegLabels.ts'
import { displayKbn01BigLine } from './smtPortalFilters.ts'
import {
  fetchStencilStatusBigLines,
  fetchStencilStatusLines,
  // fetchStencilStatusStatuses, // 状态接口暂不启用，恢复时一并取消下方缓存与调用注释。
  fetchStencilStatusWorkshopLines,
  fetchStencilStatusWorkshops,
  type StencilStatusBigLineRecord,
} from './dashboardSnapshots.ts'
import type { LocationQuery } from 'vue-router'

import { DASHBOARD_SNAPSHOT_REFRESH_MS } from '@/config/dashboardRefresh'
import { getAuthCacheNamespace, onAuthCacheSessionChange } from '@/security/authCacheSession'

/** 钢网看板前端轮询间隔（10s）；右上角加载时间仍取后端 sourceUpdatedAt。 */
export const KBN12_SNAPSHOT_REFRESH_MS = DASHBOARD_SNAPSHOT_REFRESH_MS

export type StencilStatusRouteRecord = {
  routeId: string
  factoryCode?: unknown
  sscode?: unknown
  line?: unknown
  lineCode?: unknown
  lineName?: unknown
  workshopName?: unknown
  workshopDesc?: unknown
  [key: string]: unknown
}

export type StencilStatusFilterOptions = {
  base: string[]
  accountSet: string[]
  majorLine: string[]
  workshop: string[]
  workshopName: string[]
  line: string[]
  status: string[]
}

export type StencilField = 'base' | 'accountSet' | 'majorLine' | 'workshop' | 'workshopName' | 'line'

const STENCIL_BASES = ['惠州', '南昌'] as const

const STENCIL_BASE_LABELS: Record<string, string> = {
  lct_mes01: '惠州',
  lct_mesprod: '惠州',
  lct_mes05: '惠州',
  lct_messmt: '惠州',
  lct_mes3hsmt: '惠州',
  lct_mesae: '惠州',
  lct_mesnc: '南昌',
  lct_mesncshr: '南昌',
  lct_mesnchw: '南昌',
  lct_mesncsmt: '南昌',
  hz: '惠州',
  nc: '南昌',
}

/** C# FeederMonitor/Index.cshtml — 制造部账套，顺序与旧页一致。 */
export const STENCIL_FEEDER_MONITOR_FACTORY_ORDER = [
  'LCT_MES01',
  'LCT_MESProd',
  'LCT_MES05',
  'LCT_MESSMT',
  'LCT_MES3HSMT',
  'LCT_MESAE',
  'LCT_MESNC',
  'LCT_MESNCSHR',
  'LCT_MESNCHW',
  'LCT_MESNCSMT',
] as const

const ACCOUNT_SET_LABELS: Record<string, string> = {
  lct_mes01: '惠州-制造-制造一部【二期4楼】',
  lct_mesprod: '惠州-制造-制造一部【二期2&3楼】',
  lct_mes05: '惠州-制造-制造五部',
  lct_messmt: '惠州-制造-制造三部【二期】',
  lct_mes3hsmt: '惠州-制造-制造三部【三期】',
  lct_mesae: '惠州-制造-汽车电子【三期】',
  lct_mesnc: '南昌-制造-制造三部',
  lct_mesncshr: '南昌-制造-制造五部',
  lct_mesnchw: '南昌-制造-制造二部',
  lct_mesncsmt: '南昌-制造-制造一部',
}

/** Portal 历史/简写 → factoryCode（兼容旧链接与测试）。 */
const ACCOUNT_SET_FACTORY_ALIASES: Record<string, string> = {
  惠州smt: 'LCT_MESSMT',
  '惠州 smt': 'LCT_MESSMT',
  惠州3号楼smt: 'LCT_MES3HSMT',
  南昌smt: 'LCT_MESNCSMT',
  '惠州-制造一部': 'LCT_MES01',
  '惠州-制造三部': 'LCT_MESProd',
  '惠州-制造五部': 'LCT_MES05',
  汽车电子: 'LCT_MESAE',
  // 账套展示名统一为《筛选项统一.xlsx》后保留的旧展示名（历史链接/收藏解析）。
  '惠州-制造-制造一部': 'LCT_MES01',
  '惠州-制造-制造三部': 'LCT_MESProd',
  '惠州-制造-smt库': 'LCT_MESSMT',
  '南昌-制造-组包库': 'LCT_MESNC',
  '南昌-制造-荣耀库': 'LCT_MESNCSHR',
  '南昌-制造-华为库': 'LCT_MESNCHW',
  '南昌-制造-smt库': 'LCT_MESNCSMT',
}

/** 钢网固定状态选项；状态分布和默认选择使用同一聚合口径。 */
export const STENCIL_STATUS_FILTER_OPTIONS = [
  '待检测',
  '待清洗',
  '使用中',
  '出库',
  '入库',
  '退回',
  '报废',
] as const

export type StencilStatusFilterOption = typeof STENCIL_STATUS_FILTER_OPTIONS[number]

/**
 * Converts a raw detail status to its displayed distribution/filter bucket.
 * `null` deliberately hides the lifecycle status from these two views without changing detail data.
 */
export function stencilStatusDistributionBucket(status: unknown): StencilStatusFilterOption | null {
  switch (text(status)) {
    case '使用中': return '使用中'
    case '出库': return '出库'
    case '在库':
    case '入库':
    case '验收登记':
    // Compatibility with already-published snapshots from the prior detail-label contract.
    case '登记': return '入库'
    case '待清洗': return '待清洗'
    case '待钢网检测':
    case '待钢网检测登记':
    case '待检测':
    case '钢网检测':
    case '检测完成': return '待检测'
    case '退回':
    // Compatibility with already-persisted filter presets / links from before this
    // bucket was renamed 其它 → 退回. Display-only alias: the raw source value stays 退回.
    case '其它': return '退回'
    case '报废': return '报废'
    case '停用':
    case '禁用':
    case '启用':
    default: return null
  }
}

/** 固定选项不依赖账套、缓存或状态接口。 */
export function displayStencilStatusFilterOptions(): string[] {
  return [...STENCIL_STATUS_FILTER_OPTIONS]
}

export function defaultStencilStatusFilterOptions(): string[] {
  // 报废保留为可选项，首次进入不默认勾选。
  return STENCIL_STATUS_FILTER_OPTIONS.filter((status) => status !== '报废')
}

export function defaultStencilStatusFilterValue(): string {
  return defaultStencilStatusFilterOptions().join(',')
}

/** 恢复固定聚合状态，兼容旧别名；空选仍表示不按状态过滤。 */
export function sanitizeStencilStatusFilterValue(value: unknown): string {
  const valid = new Set<string>(STENCIL_STATUS_FILTER_OPTIONS)
  return unique(parseStencilStatusValues({ status: value })
    .map((item) => stencilStatusDistributionBucket(item) || item))
    .filter((item) => valid.has(item)).join(',')
}

/** 空选（query 含 status 且值为空）= 不按状态过滤，未传 status = 默认勾选除报废外的六项。 */
export function resolveStencilStatusSelection(query: Record<string, unknown>): string[] {
  if (!Object.prototype.hasOwnProperty.call(query, 'status')) {
    return defaultStencilStatusFilterOptions()
  }
  return parseStencilStatusValues(query)
}

const FIELD_KEYS: Record<StencilField, readonly string[]> = {
  base: ['factoryCode', 'factory', 'base', 'baseName', 'site', 'siteName'],
  accountSet: [
    'displayName',
    'accountSetName',
    'factoryName',
    'accountSet',
    'department',
    'departmentName',
    'factoryCode',
  ],
  majorLine: ['majorLine', 'paramAlias', 'bigLine', 'bigsscode'],
  workshop: ['workshopDesc', 'workshopName', 'workshop', 'workshopCode', 'segName', 'segCode'],
  workshopName: ['workshopDesc', 'workshopName', 'workshop', 'workshopCode', 'segName', 'segCode'],
  line: ['sscode', 'line', 'lineCode', 'lineName'],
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

function routeFieldValue(route: StencilStatusRouteRecord, keys: readonly string[]): string {
  for (const key of keys) {
    const value = text(route[key])
    if (value) return value
  }
  return ''
}

function isStencilBaseLabel(value: string): boolean {
  return STENCIL_BASES.some((base) => base === value)
}

function isNanchangAccountSet(key: string): boolean {
  return key === 'nc' || key.includes('mesnc') || key.includes('nanchang') || key.includes('南昌')
}

function displayStencilBaseValue(value: string): string {
  const key = normalized(value)
  if (!key) return ''
  if (isStencilBaseLabel(text(value))) return text(value)
  if (STENCIL_BASE_LABELS[key]) return STENCIL_BASE_LABELS[key]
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

/** Map backend factoryCode to Portal 基地/制造部 labels for snapshot display filters. */
export function stencilPortalScopeFromFactoryCode(factoryCode: string): { base: string; accountSet: string } {
  const code = text(factoryCode)
  if (!code) return { base: '', accountSet: '' }
  return {
    base: displayStencilBaseValue(code),
    accountSet: displayAccountSetValue(code),
  }
}

/** Resolve Portal 制造部 label to backend factoryCode (e.g. 惠州SMT → LCT_MESSMT). */
export function stencilFactoryCodeFromAccountSet(accountSet: unknown): string {
  const selected = normalized(accountSet)
  if (!selected) return ''
  const aliased = ACCOUNT_SET_FACTORY_ALIASES[selected]
  if (aliased) return aliased
  for (const [code, label] of Object.entries(ACCOUNT_SET_LABELS)) {
    if (normalized(label) === selected) return code.toUpperCase()
  }
  return text(accountSet).toUpperCase()
}

function sortStencilAccountSetLabels(labels: string[]): string[] {
  const rank = new Map<string, number>()
  STENCIL_FEEDER_MONITOR_FACTORY_ORDER.forEach((code, index) => {
    rank.set(normalized(displayAccountSetValue(code)), index)
  })
  return [...labels].sort((left, right) => {
    const leftRank = rank.get(normalized(left)) ?? 999
    const rightRank = rank.get(normalized(right)) ?? 999
    if (leftRank !== rightRank) return leftRank - rightRank
    return left.localeCompare(right, 'zh-CN')
  })
}

/** 按所选基地过滤 C# FeederMonitor 制造部列表。 */
function buildStencilAccountSetOptionsForBase(query: Record<string, unknown>): string[] {
  const base = selectedDimension(query, 'base')
  if (!base) return []
  return sortStencilAccountSetLabels(
    STENCIL_FEEDER_MONITOR_FACTORY_ORDER
      .filter((factoryCode) => displayStencilBaseValue(factoryCode) === base)
      .map((factoryCode) => displayAccountSetValue(factoryCode)),
  )
}

function stencilBootstrapRouteId(factoryCode: string): string {
  const code = text(factoryCode)
  if (!code) return ''
  const canonical = STENCIL_FEEDER_MONITOR_FACTORY_ORDER.find(
    (item) => normalized(item) === normalized(code),
  )
  return `KBN12_${canonical || code}`
}

export function parseStencilLineValues(query: Record<string, unknown>): string[] {
  const raw = query.line ?? query.lineCode ?? query.sscode
  if (Array.isArray(raw)) {
    return unique(raw)
  }
  const scalar = text(raw)
  if (!scalar) return []
  return unique(scalar.split(','))
}

/** Resolve Portal 制造部 label to MES bigsscode（如 惠州SMT → LCT_MESSMT）。 */
export function stencilBigsscodeFromAccountSet(accountSet: unknown): string {
  return stencilFactoryCodeFromAccountSet(accountSet)
}

/**
 * KBN-12 账套 → Oracle 大线 PARAMALIAS。
 * 与后端 {@code StencilStatusAccountScope.MAJOR_LINE_BY_FACTORY} 对齐；
 * 仅列出与 KBN-01 {@code displayKbn01BigLine} 不同的账套（如 3号楼 SMT 履历 BIGSSCODE 为账套码）。
 */
export const STENCIL_MAJOR_LINE_BY_FACTORY: Record<string, string> = {
  lct_mes01: '制造一部',
  lct_mesprod: '制造三部',
  lct_mes05: '制造五部',
  lct_messmt: '制造六部',
  lct_mes3hsmt: '制造三部',
  lct_mesae: '汽车电子',
  lct_mesnc: '制造三部',
  lct_mesncshr: '制造五部',
  lct_mesnchw: '制造六部',
  lct_mesncsmt: '制造一部',
}

/** Portal 制造部 → Oracle 大线 PARAMALIAS（优先 KBN-12 映射，回退 KBN-01）。 */
export function stencilMajorLineFromAccountSet(accountSet: unknown): string {
  const factoryCode = stencilFactoryCodeFromAccountSet(accountSet)
  return stencilMajorLineFromFactoryCode(factoryCode)
}

/** MES factoryCode → Oracle 大线 PARAMALIAS。 */
export function stencilMajorLineFromFactoryCode(factoryCode: unknown): string {
  const code = text(factoryCode)
  if (!code) return ''
  const mapped = STENCIL_MAJOR_LINE_BY_FACTORY[normalized(code)]
  if (mapped) return mapped
  return displayKbn01BigLine(code)
}

export function resolveStencilMajorLineParam(values: Record<string, unknown>): string {
  return text(values.majorLine)
}

export type StencilWorkshopRecord = {
  segcode: string
  segdesc: string
}

/** 3 号楼 SMT 线体前缀（与后端 StencilStatusAccountScope.linePrefixForFactory 一致）。 */
export const STENCIL_LINE_PREFIX_BY_FACTORY: Record<string, string> = {
  lct_mes3hsmt: '34S',
}

export function stencilLinePrefixFromFactoryCode(factoryCode: unknown): string {
  const code = text(factoryCode)
  if (!code) return ''
  return STENCIL_LINE_PREFIX_BY_FACTORY[normalized(code)] || ''
}

export function filterStencilLinesForFactory(
  factoryCode: unknown,
  lines: readonly string[],
  options: { workshopSelected?: boolean } = {},
): string[] {
  const normalizedLines = unique(lines.map((line) => text(line)).filter(Boolean))
  if (options.workshopSelected) return normalizedLines
  const prefix = stencilLinePrefixFromFactoryCode(factoryCode)
  return normalizedLines.filter((line) => !prefix || normalized(line).startsWith(normalized(prefix)))
}

/** Oracle 履历 BIGSSCODE 为空时的 Portal 车间展示名（与报表空车间一致）。 */
export const STENCIL_EMPTY_WORKSHOP_LABEL = '空'

/** 快照明细行 workshopCode/workshopDesc → Portal 展示名（禁止用 query 回填，避免筛选计数串线）。 */
export function resolveStencilDetailWorkshop(workshopCode: unknown, workshopDesc: unknown): string {
  const code = text(workshopCode)
  const desc = text(workshopDesc)
  if (!code && !desc) return STENCIL_EMPTY_WORKSHOP_LABEL
  const resolved = resolveWorkshopDesc(code, desc)
  return resolved || STENCIL_EMPTY_WORKSHOP_LABEL
}

/** Oracle 履历表 BIGSSCODE → Portal 车间选项（空 BIGSSCODE 不进下拉，不选车间时仍含空车间明细）。 */
export function formatStencilWorkshopOptionsFromOracle(
  workshops: readonly StencilWorkshopRecord[],
): string[] {
  return workshops
    .filter((workshop) => text(workshop.segcode))
    .map((workshop) => text(workshop.segdesc) || text(workshop.segcode))
    .filter(Boolean)
    .sort((left, right) => left.localeCompare(right, 'zh-CN'))
}

export function resolveStencilWorkshopSegcode(
  workshops: readonly StencilWorkshopRecord[],
  selectedLabel: unknown,
): string {
  const selected = normalized(selectedLabel)
  if (!selected) return ''
  if (selected === normalized(STENCIL_EMPTY_WORKSHOP_LABEL)) return ''
  for (const workshop of workshops) {
    const code = text(workshop.segcode)
    const label = code ? (text(workshop.segdesc) || code) : STENCIL_EMPTY_WORKSHOP_LABEL
    if (normalized(label) === selected || normalized(code) === selected) return code
  }
  return ''
}

/** 线体仅来自 Oracle 履历 SSCODE（不 ∪ 授权路由，避免其它账套线体混入）。 */
export function mergeStencilWorkshopLineOptions(
  oracleLines: readonly string[],
  _routes: readonly StencilStatusRouteRecord[],
  query: Record<string, unknown>,
  _workshopLabel: unknown,
  queryPrefix = '',
): string[] {
  const factoryCode = stencilFactoryCodeFromAccountSet(selectedDimension(query, 'accountSet'))
  const workshopSelected = Boolean(text(selectedDimension(query, 'workshop')))
  const fromOracle = filterStencilLinesForFactory(factoryCode, oracleLines, { workshopSelected })
  const prefix = normalized(queryPrefix)
  return fromOracle
    .filter((line) => !prefix || normalized(line).includes(prefix))
    .sort((left, right) => left.localeCompare(right, 'zh-CN'))
}

/** @deprecated 使用 mergeStencilWorkshopLineOptions */
export function intersectStencilAuthorizedLines(
  oracleLines: readonly string[],
  routes: readonly StencilStatusRouteRecord[],
  query: Record<string, unknown>,
  workshopLabel: unknown,
  queryPrefix = '',
): string[] {
  return mergeStencilWorkshopLineOptions(oracleLines, routes, query, workshopLabel, queryPrefix)
}

export type StencilLineWorkshopRecord = {
  workshopName?: string
  workshopDesc?: string
  sscode?: string
}

/** 从 Oracle /lines 提取 segCode → segDesc，用于补全授权路由上的车间中文名。 */
export function buildStencilSegDescMapFromLines(
  lines: readonly StencilLineWorkshopRecord[],
): Map<string, string> {
  const map = new Map<string, string>()
  for (const line of lines) {
    const code = text(line.workshopName)
    if (!code || map.has(code)) continue
    map.set(code, text(line.workshopDesc))
  }
  return map
}

/** 当前基地 + 制造部下已授权的钢网路由。 */
export function filterStencilRoutesByScope(
  routes: readonly StencilStatusRouteRecord[],
  query: Record<string, unknown>,
): StencilStatusRouteRecord[] {
  const accountSet = selectedDimension(query, 'accountSet')
  if (!accountSet) return []
  return routes.filter((route) => {
    const base = selectedDimension(query, 'base')
    if (base && !matchesStencilDimension(route, 'base', base)) return false
    return matchesStencilDimension(route, 'accountSet', accountSet)
  })
}

export function buildStencilWorkshopLabelsBySegcode(
  routes: readonly StencilStatusRouteRecord[],
  query: Record<string, unknown>,
  segDescByCode: ReadonlyMap<string, string> = new Map(),
): Map<string, string> {
  const labels = new Map<string, string>()
  for (const route of filterStencilRoutesByScope(routes, query)) {
    const code = stencilWorkshopSegCode(route)
    if (!code || labels.has(code)) continue
    const desc = segDescByCode.get(code) || text(route.workshopDesc)
    labels.set(code, formatStencilWorkshopLabel({ workshopName: code, workshopDesc: desc } as StencilStatusRouteRecord))
  }
  return labels
}

/** 车间选项 = 已选制造部下授权路由的 segCode（Oracle 仅补中文名）。 */
export function buildStencilWorkshopOptionsFromRoutes(
  routes: readonly StencilStatusRouteRecord[],
  query: Record<string, unknown>,
  segDescByCode: ReadonlyMap<string, string> = new Map(),
): string[] {
  return [...buildStencilWorkshopLabelsBySegcode(routes, query, segDescByCode).values()]
    .sort((left, right) => left.localeCompare(right, 'zh-CN'))
}

/** 已选制造部下授权路由对应的车间（segDesc 中文展示）。 */
export function buildStencilWorkshopOptionsFromScope(
  routes: readonly StencilStatusRouteRecord[],
  query: Record<string, unknown>,
): string[] {
  return unique(
    filterStencilRoutesByScope(routes, query)
      .map((route) => formatStencilWorkshopLabel(route))
      .filter(Boolean),
  ).sort((left, right) => left.localeCompare(right, 'zh-CN'))
}

/** 已选制造部（及可选车间）下授权线体。 */
export function buildStencilLineOptionsFromAccountSet(
  routes: readonly StencilStatusRouteRecord[],
  query: Record<string, unknown>,
  queryPrefix = '',
): string[] {
  const prefix = normalized(queryPrefix)
  let scoped = filterStencilRoutesByScope(routes, query)
  const workshop = selectedDimension(query, 'workshop')
  if (workshop) {
    scoped = scoped.filter((route) => matchesStencilDimension(route, 'workshop', workshop))
  }
  return unique(
    scoped
      .map((route) => routeFieldValue(route, FIELD_KEYS.line))
      .filter((sscode) => sscode && (!prefix || normalized(sscode).includes(prefix))),
  ).sort((left, right) => left.localeCompare(right, 'zh-CN'))
}

/** @deprecated 仅测试/回退；生产环境请用 buildStencilWorkshopOptionsFromRoutes */
export function buildStencilWorkshopOptionsFromLines(lines: readonly StencilLineWorkshopRecord[]): string[] {
  const labels = new Map<string, string>()
  for (const line of lines) {
    const code = text(line.workshopName)
    if (!code || labels.has(code)) continue
    labels.set(
      code,
      formatStencilWorkshopLabel({
        workshopName: code,
        workshopDesc: line.workshopDesc,
      } as StencilStatusRouteRecord),
    )
  }
  return [...labels.values()].sort((left, right) => left.localeCompare(right, 'zh-CN'))
}

/** 选中车间后列出该 SEGCODE+bigsscode 下全部线体（对齐 C# GetSSCODE）。 */
export function listStencilLineOptionsForWorkshop(
  lines: readonly StencilLineWorkshopRecord[],
  workshopSelection: unknown,
): string[] {
  const selected = normalized(workshopSelection)
  if (!selected) return []
  const matched = lines.filter((line) => matchesStencilWorkshopSelection(
    {
      workshopName: line.workshopName,
      workshopDesc: line.workshopDesc,
    } as StencilStatusRouteRecord,
    workshopSelection,
  ))
  return unique(matched.map((line) => text(line.sscode)).filter(Boolean))
      .sort((left, right) => left.localeCompare(right, 'zh-CN'))
}

export function stencilWorkshopSegCode(route: StencilStatusRouteRecord): string {
  return text(route.workshopName) || routeFieldValue(route, ['segCode', 'workshopCode'])
}

/** Portal 车间展示：segDesc 优先；缺失或与 segCode 相同时走共享中文映射。 */
export function formatStencilWorkshopLabel(route: StencilStatusRouteRecord): string {
  const code = stencilWorkshopSegCode(route)
  const rawDesc = text(route.workshopDesc)
  const desc = rawDesc && normalized(rawDesc) !== normalized(code) ? rawDesc : ''
  return resolveWorkshopDesc(code, desc)
}

export function matchesStencilWorkshopSelection(
  route: StencilStatusRouteRecord,
  selectedValue: unknown,
  labelsBySegcode: ReadonlyMap<string, string> = new Map(),
): boolean {
  const selected = normalized(selectedValue)
  if (!selected) return true
  const code = stencilWorkshopSegCode(route)
  const normalizedCode = normalized(code)
  if (selected === normalizedCode) return true
  const sharedLabel = labelsBySegcode.get(code)
  if (sharedLabel && normalized(sharedLabel) === selected) return true
  const label = normalized(formatStencilWorkshopLabel(route))
  const desc = normalized(route.workshopDesc)
  return selected === label || (desc.length > 0 && selected === desc)
}

export function stencilDimensionValues(route: StencilStatusRouteRecord, field: StencilField): string[] {
  if (field === 'base') {
    const factoryValue = routeFieldValue(route, FIELD_KEYS.base)
    const baseValue = displayStencilBaseValue(factoryValue)
    return unique(baseValue && baseValue !== factoryValue ? [baseValue, factoryValue] : [baseValue])
  }
  if (field === 'accountSet') {
    const factoryValue = routeFieldValue(route, ['factoryCode', 'factory', 'accountSet'])
    const namedValue = routeFieldValue(
      route,
      FIELD_KEYS.accountSet.filter((key) => key !== 'factoryCode' && key !== 'accountSet'),
    )
    const displayValue = namedValue || displayAccountSetValue(factoryValue)
    const legacyValues = [displayValue, factoryValue]
    // 统一统称放第 0 位 —— 本函数被 `matchesStencilDimension`（把选中值匹配回路由）调用，
    // 下拉选项另有 `buildStencilAccountSetOptionsForBase` 的静态 C# 列表来源（本次不动）。
    // 原展示名 / 裸代号继续留在后面当历史别名，保证历史链接仍可解析
    // （`ACCOUNT_SET_LABELS` / `ACCOUNT_SET_FACTORY_ALIASES` 一律保留）。
    // 表外代号（`MES_ORACLE_NC_ZB`、`*_STANDBY`）返回 `''`，被 `unique` 丢掉后自动回落到历史别名。
    // 表外 code（`MES_ORACLE_NC_ZB`、`*_STANDBY`）整条不下发，不回落旧展示名。
    return accountSetValuesForRoute(route, legacyValues)
  }
  if (field === 'line') {
    const value = routeFieldValue(route, FIELD_KEYS.line)
    return value ? [value] : []
  }
  if (field === 'workshop' || field === 'workshopName') {
    const label = formatStencilWorkshopLabel(route)
    const code = stencilWorkshopSegCode(route)
    return unique([label, code])
  }
  return []
}

function matchesStencilDimension(
  route: StencilStatusRouteRecord,
  field: StencilField,
  selectedValue: unknown,
): boolean {
  const selected = normalized(selectedValue)
  if (!selected) return true
  if (field === 'workshop' || field === 'workshopName') {
    return matchesStencilWorkshopSelection(route, selectedValue)
  }
  if (field === 'accountSet') {
    const selectedFactory = stencilFactoryCodeFromAccountSet(selectedValue)
    const routeFactory = routeFieldValue(route, ['factoryCode', 'factory', 'accountSet'])
    if (selectedFactory && routeFactory && normalized(selectedFactory) === normalized(routeFactory)) {
      return true
    }
  }
  return stencilDimensionValues(route, field).some((value) => normalized(value) === selected)
}

function optionValue(route: StencilStatusRouteRecord, field: StencilField): string {
  return stencilDimensionValues(route, field)[0] || ''
}

function selectedDimension(query: Record<string, unknown>, field: StencilField): string {
  if (field === 'base') return text(query.base)
  if (field === 'accountSet') return text(query.accountSet || query.department || query.factoryCode)
  if (field === 'majorLine') return text(query.majorLine)
  if (field === 'workshop' || field === 'workshopName') {
    return text(query.workshop || query.workshopName)
  }
  return text(query.line || query.lineCode || query.sscode)
}

function optionsFor(
  routes: readonly StencilStatusRouteRecord[],
  field: StencilField,
  query: Record<string, unknown>,
  parents: readonly StencilField[],
): string[] {
  if (parents.some((parent) => !normalized(selectedDimension(query, parent)))) return []
  return unique(routes
    .filter((route) => parents.every((parent) => matchesStencilDimension(route, parent, selectedDimension(query, parent))))
    .map((route) => optionValue(route, field)))
}

function stencilFactoryBaseRouteId(
  routes: readonly StencilStatusRouteRecord[],
  query: Record<string, unknown>,
): string {
  const scoped = filterStencilRoutesByScope(routes, query)
  const sample = scoped[0]
  if (sample) {
    const routeId = text(sample.routeId)
    const separator = routeId.indexOf('~')
    return separator >= 0 ? routeId.slice(0, separator) : routeId
  }
  return stencilBootstrapRouteId(stencilFactoryCodeFromAccountSet(selectedDimension(query, 'accountSet')))
}

function encodeStencilStatusRouteId(baseRouteId: string, sscode: string): string {
  const base = text(baseRouteId)
  const line = text(sscode)
  if (!base || !line) return ''
  return `${base}~${encodeURIComponent(line)}`
}

function resolveStencilMultiLineRouteIds(
  baseRouteId: string,
  selectedLines: readonly string[],
  allLinesSelected: boolean,
): { routeIds: string[]; truncated: boolean } {
  const lines = unique(selectedLines.map((line) => text(line)).filter(Boolean))
  if (lines.length === 0 || allLinesSelected) {
    return { routeIds: [baseRouteId], truncated: false }
  }
  const routeIds = lines
    .map((line) => encodeStencilStatusRouteId(baseRouteId, line))
    .filter(Boolean)
  return { routeIds: routeIds.length > 0 ? routeIds : [baseRouteId], truncated: false }
}

function canonicalizeStencilLineCsv(lines: readonly string[]): string {
  return unique(lines.map((line) => text(line)).filter(Boolean))
    .sort((left, right) => left.localeCompare(right))
    .join(',')
}

export function expandStencilCompositeRouteToSingleRouteIds(compositeRouteId: string): string[] {
  const routeId = text(compositeRouteId)
  const separator = routeId.indexOf('~')
  if (separator < 0) return routeId ? [routeId] : []
  const base = routeId.slice(0, separator)
  let sscodePart = routeId.slice(separator + 1)
  try {
    sscodePart = decodeURIComponent(sscodePart)
  } catch {
    // keep raw suffix
  }
  const lines = unique(sscodePart.split(',').map((line) => text(line)).filter(Boolean))
  if (lines.length <= 1) return [routeId]
  return lines.map((line) => encodeStencilStatusRouteId(base, line)).filter(Boolean)
}

function augmentStencilRoutesForSelectedLines(
  routes: readonly StencilStatusRouteRecord[],
  matched: StencilStatusRouteRecord[],
  query: Record<string, unknown>,
): StencilStatusRouteRecord[] {
  const selectedLines = parseStencilLineValues(query)
  if (selectedLines.length === 0) return matched
  const baseRouteId = stencilFactoryBaseRouteId(routes, query)
  if (!baseRouteId) return matched
  const byLine = new Map<string, StencilStatusRouteRecord>()
  for (const route of matched) {
    const line = text(optionValue(route, 'line'))
    if (line) byLine.set(normalized(line), route)
  }
  for (const line of selectedLines) {
    const key = normalized(line)
    if (byLine.has(key)) continue
    const routeId = encodeStencilStatusRouteId(baseRouteId, line)
    if (!routeId) continue
    byLine.set(key, {
      routeId,
      factoryCode: stencilFactoryCodeFromAccountSet(selectedDimension(query, 'accountSet')),
      sscode: line,
      line,
    })
  }
  return [...byLine.values()]
}

function filterMatchingRoutes(
  routes: readonly StencilStatusRouteRecord[],
  query: Record<string, unknown>,
): StencilStatusRouteRecord[] {
  const accountSet = selectedDimension(query, 'accountSet')
  if (!accountSet) return []
  const selectedLines = parseStencilLineValues(query)
  const matched = routes.filter((route) => {
    if (!matchesStencilDimension(route, 'accountSet', accountSet)) return false
    const base = selectedDimension(query, 'base')
    if (base && !matchesStencilDimension(route, 'base', base)) return false
    const workshop = selectedDimension(query, 'workshop')
    if (workshop && !matchesStencilDimension(route, 'workshop', workshop)) return false
    if (selectedLines.length === 0) return true
    const routeLine = normalized(optionValue(route, 'line'))
    return selectedLines.some((line) => normalized(line) === routeLine)
  })
  return augmentStencilRoutesForSelectedLines(routes, matched, query)
}

function providedSelectorsMatchRoute(route: StencilStatusRouteRecord, query: Record<string, unknown>): boolean {
  const base = selectedDimension(query, 'base')
  const accountSet = selectedDimension(query, 'accountSet')
  const selectedLines = parseStencilLineValues(query)
  if (base && !matchesStencilDimension(route, 'base', base)) return false
  if (accountSet && !matchesStencilDimension(route, 'accountSet', accountSet)) return false
  if (selectedLines.length > 0) {
    const routeLine = normalized(optionValue(route, 'line'))
    if (!selectedLines.some((line) => normalized(line) === routeLine)) return false
  }
  return true
}

export function cascadeStencilStatusOptions(
  routes: readonly StencilStatusRouteRecord[],
  query: Record<string, unknown> = {},
): StencilStatusFilterOptions {
  const accountSet = selectedDimension(query, 'accountSet')
  return {
    base: [...STENCIL_BASES],
    accountSet: buildStencilAccountSetOptionsForBase(query),
    majorLine: [],
    workshop: [],
    workshopName: [],
    line: [],
    status: displayStencilStatusFilterOptions(),
  }
}

/** 解析快照 routeId；未选线体时不读面板缓存（走 ALL_LINES）；已选线体时用缓存判定是否全选。 */
export function resolveStencilStatusRouteIdsForQuery(
  routes: readonly StencilStatusRouteRecord[],
  query: Record<string, unknown> = {},
  options: ResolveStencilStatusRouteIdsOptions = {},
): { routeIds: string[]; truncated: boolean } {
  const selectedLines = parseStencilLineValues(query)
  const panelLineOptions = options.panelLineOptions ?? (
    selectedLines.length > 0 ? resolveStencilPanelLineOptions(query) : undefined
  )
  return resolveStencilStatusRouteIds(routes, query, {
    ...options,
    panelLineOptions,
  })
}

export function resolveStencilStatusRouteIds(
  routes: readonly StencilStatusRouteRecord[],
  query: Record<string, unknown> = {},
  options: ResolveStencilStatusRouteIdsOptions = {},
): { routeIds: string[]; truncated: boolean } {
  const accountSet = selectedDimension(query, 'accountSet')
  if (!accountSet) {
    return { routeIds: [], truncated: false }
  }
  const baseRouteId = stencilFactoryBaseRouteId(routes, query)
  if (!baseRouteId) {
    return { routeIds: [], truncated: false }
  }

  const selectedLines = parseStencilLineValues(query)
  const panelLines = unique((options.panelLineOptions ?? []).map((line) => text(line)).filter(Boolean))
  const selectedLineSet = new Set(selectedLines.map((line) => normalized(line)))
  const allLinesSelected = panelLines.length > 0
    && selectedLineSet.size === panelLines.length
    && panelLines.every((line) => selectedLineSet.has(normalized(line)))

  // 选中部分线体时逐条请求已有的精确路由，避免下载 ALL_LINES 后再在浏览器丢弃。
  // 用户显式全选时仍复用工厂 ALL_LINES 快照，保持原全范围合同且不创建 composite refresh。
  return resolveStencilMultiLineRouteIds(baseRouteId, selectedLines, allLinesSelected)
}

export function matchStencilStatusRouteId(
  routes: readonly StencilStatusRouteRecord[],
  query: Record<string, unknown> = {},
): string | null {
  const requested = text(query.routeId)
  if (requested) {
    const matched = routes.filter((route) => normalized(route.routeId) === normalized(requested))
    if (matched.length !== 1) return null
    return providedSelectorsMatchRoute(matched[0], query) ? text(matched[0].routeId) : null
  }
  const matched = filterMatchingRoutes(routes, query)
  const selectedLines = parseStencilLineValues(query)
  if (selectedLines.length > 0) {
    if (selectedLines.length === 1) {
      return encodeStencilStatusRouteId(stencilFactoryBaseRouteId(routes, query), selectedLines[0]) || null
    }
    const baseRouteId = stencilFactoryBaseRouteId(routes, query)
    return baseRouteId || null
  }
  if (matched.length === 1) return text(matched[0].routeId)
  if (matched.length === 0) return null
  return null
}

export function resolveStencilStatusRouteId(
  routes: readonly StencilStatusRouteRecord[],
  query: Record<string, unknown> = {},
): string {
  const requested = text(query.routeId)
  if (requested) {
    const matched = routes.filter((route) => normalized(route.routeId) === normalized(requested))
    if (matched.length === 0) throw new Error('ROUTE_NOT_FOUND：未找到请求的路由' + requested)
    if (matched.length > 1) throw new Error('AMBIGUOUS_ROUTE：匹配到多条 STENCIL_STATUS 路由')
    if (!providedSelectorsMatchRoute(matched[0], query)) {
      throw new Error('ROUTE_MISMATCH：筛选条件与 routeId 不一致')
    }
    return text(matched[0].routeId)
  }
  const baseRouteId = stencilFactoryBaseRouteId(routes, query)
  const selectedLines = parseStencilLineValues(query)
  if (baseRouteId && selectedLines.length === 1) {
    return encodeStencilStatusRouteId(baseRouteId, selectedLines[0])
  }
  if (baseRouteId && selectedLines.length > 1) {
    return baseRouteId
  }
  const matched = filterMatchingRoutes(routes, query)
  if (matched.length === 0) throw new Error('ROUTE_NOT_FOUND：未找到匹配筛选条件的 STENCIL_STATUS 路由')
  if (matched.length === 1) return text(matched[0].routeId)
  throw new Error('AMBIGUOUS_ROUTE：匹配到多条 STENCIL_STATUS 路由，请指定线体或使用合并查询')
}

function firstQueryValue(query: Record<string, unknown>, ...keys: string[]): string | undefined {
  for (const key of keys) {
    const value = query[key]
    if (Array.isArray(value)) {
      const first = text(value.find((item) => text(item)))
      if (first) return first
      continue
    }
    const scalar = text(value)
    if (scalar) return scalar
  }
  return undefined
}

function queryLineValue(query: Record<string, unknown>): string | undefined {
  const raw = query.line ?? query.lineCode ?? query.sscode ?? query.SSCODE
  if (Array.isArray(raw)) {
    const joined = canonicalizeStencilLineCsv(raw.map((value) => text(value)).filter(Boolean))
    return joined || undefined
  }
  const scalar = text(raw)
  if (!scalar) return undefined
  if (scalar.includes(',')) {
    return canonicalizeStencilLineCsv(scalar.split(','))
  }
  return scalar
}

export type ResolveStencilStatusRouteIdsOptions = {
  /** 筛选面板下拉中的线体选项（Oracle 级联）；全选判定应与 UI 一致，而非仅授权路由目录。 */
  panelLineOptions?: readonly string[]
}

/** 读取 Portal 级联缓存中的线体下拉选项，供全选判定与快照路由解析使用。 */
export function resolveStencilPanelLineOptions(
  query: Record<string, unknown>,
  override?: readonly string[],
): string[] | undefined {
  const panel = unique(
    (override ?? readStencilFilterOptionsCache(query)?.line ?? [])
      .map((line) => text(line))
      .filter(Boolean),
  )
  return panel.length > 0 ? panel : undefined
}

export function buildStencilStatusSnapshotQuery(
  routeQuery: LocationQuery | Record<string, unknown> = {},
  previewQuery: Record<string, string> = {},
): Record<string, unknown> {
  const query = buildDashboardQuery(routeQuery, previewQuery)
  const snapshot: Record<string, unknown> = {
    routeId: firstQueryValue(query, 'routeId'),
    base: firstQueryValue(query, 'base'),
    accountSet: firstQueryValue(query, 'accountSet', 'factory', 'factoryCode'),
    line: queryLineValue(query),
    model: firstQueryValue(query, 'model'),
    workshop: firstQueryValue(query, 'workshop', 'workshopName'),
    sortBy1: firstQueryValue(query, 'sortBy1'),
    sortBy2: firstQueryValue(query, 'sortBy2'),
    sortBy3: firstQueryValue(query, 'sortBy3'),
  }
  if (Object.prototype.hasOwnProperty.call(query, 'status')) {
    snapshot.status = text(query.status)
  }
  return snapshot
}

export function parseStencilStatusValues(query: Record<string, unknown>): string[] {
  const raw = query.status
  if (Array.isArray(raw)) {
    return unique(raw.map((value) => text(value)).filter(Boolean))
  }
  const scalar = text(raw)
  if (!scalar) return []
  return unique(scalar.split(',').map((value) => value.trim()).filter(Boolean))
}

export function allowsStencilStatusDirectNavigation(
  query: LocationQuery | Record<string, unknown> | null | undefined,
): boolean {
  const record = query ?? {}
  if (firstQueryValue(record, 'routeId')) return true
  return Boolean(firstQueryValue(record, 'accountSet', 'factory', 'factoryCode'))
}

export function canConfirmStencilStatusFilters(
  routes: readonly StencilStatusRouteRecord[] | null | undefined,
  query: Record<string, unknown>,
  catalogReady: boolean,
): boolean {
  if (!catalogReady) return false
  if (!selectedDimension(query, 'accountSet')) return false
  return resolveStencilStatusRouteIdsForQuery(routes || [], query).routeIds.length > 0
}

type StencilOracleCacheEntry<T> = {
  data: T
  namespace: string
  expiresAt: number
}

const STENCIL_ORACLE_CACHE_MS = 30_000

type StencilOracleCatalog = {
  bigLinesByFactory: Map<string, StencilOracleCacheEntry<StencilStatusBigLineRecord[]>>
  workshopsByScope: Map<string, StencilOracleCacheEntry<StencilWorkshopRecord[]>>
  // statusesByFactory: Map<string, string[]>
}

let stencilOracleCatalog: StencilOracleCatalog = createEmptyStencilOracleCatalog()

function createEmptyStencilOracleCatalog(): StencilOracleCatalog {
  return {
    bigLinesByFactory: new Map(),
    workshopsByScope: new Map(),
    // statusesByFactory: new Map(),
  }
}

function readStencilOracleCache<T>(
  cache: Map<string, StencilOracleCacheEntry<T>>,
  key: string,
): T | undefined {
  const entry = cache.get(key)
  if (!entry) return undefined
  if (entry.namespace !== getAuthCacheNamespace() || entry.expiresAt <= Date.now()) {
    cache.delete(key)
    return undefined
  }
  return entry.data
}

function writeStencilOracleCache<T>(
  cache: Map<string, StencilOracleCacheEntry<T>>,
  key: string,
  namespace: string,
  data: T,
): void {
  if (namespace !== getAuthCacheNamespace()) return
  cache.set(key, { data, namespace, expiresAt: Date.now() + STENCIL_ORACLE_CACHE_MS })
}

onAuthCacheSessionChange(() => {
  stencilOracleCatalog = createEmptyStencilOracleCatalog()
})

function stencilCatalogKey(...parts: string[]): string {
  return parts.map((part) => normalized(part)).join('|')
}

function formatStencilBigLineOptions(bigLines: readonly StencilStatusBigLineRecord[]): string[] {
  return unique(bigLines.map((line) => text(line.paramAlias) || text(line.paramCode)))
    .sort((left, right) => left.localeCompare(right, 'zh-CN'))
}

/** 账套 → 默认大线；有映射时只展示该大线（对齐业务：惠州SMT=制造六部），避免误选其它大线导致无数据。 */
function filterBigLinesForAccountSet(
  factoryCode: string,
  bigLines: readonly StencilStatusBigLineRecord[],
): StencilStatusBigLineRecord[] {
  const mapped = stencilMajorLineFromFactoryCode(factoryCode)
  if (!mapped) return [...bigLines]
  const hits = bigLines.filter((line) =>
    text(line.paramAlias) === mapped || text(line.paramCode) === mapped)
  return hits.length > 0 ? hits : [...bigLines]
}

export function resolveStencilWorkshopsForCascade(
  oracleWorkshops: readonly StencilWorkshopRecord[],
  _routes: readonly StencilStatusRouteRecord[],
  _query: Record<string, unknown>,
): StencilWorkshopRecord[] {
  return oracleWorkshops
    .filter((workshop) => text(workshop.segcode))
    .sort((left, right) => {
      const leftLabel = text(left.segdesc) || text(left.segcode)
      const rightLabel = text(right.segdesc) || text(right.segcode)
      return leftLabel.localeCompare(rightLabel, 'zh-CN')
    })
}

function resolveStencilBigLineRecord(
  bigLines: readonly StencilStatusBigLineRecord[],
  selected: unknown,
): StencilStatusBigLineRecord | undefined {
  const value = normalized(selected)
  if (!value) return undefined
  return bigLines.find((line) =>
    normalized(line.paramAlias) === value || normalized(line.paramCode) === value)
}

function suggestStencilMajorLine(
  factoryCode: string,
  bigLines: readonly StencilStatusBigLineRecord[],
): string {
  const suggested = stencilMajorLineFromFactoryCode(factoryCode)
  if (!suggested) return ''
  const match = bigLines.find((line) =>
    text(line.paramAlias) === suggested || text(line.paramCode) === suggested)
  if (!match) return ''
  return text(match.paramAlias) || text(match.paramCode)
}

export function clearStencilStatusOracleCatalog(): void {
  stencilOracleCatalog = createEmptyStencilOracleCatalog()
  clearStencilFilterOptionsCache()
}

/** 丢弃旧版 TBLSEG/TBLSS 级联缓存（页面加载时调用一次）。 */
export function invalidateLegacyStencilFilterCaches(): void {
  clearStencilStatusOracleCatalog()
}

/** 车间列表缓存归属：基地 + 制造部（不含已选车间，避免选车间后列表回退到路由快照）。 */
/** 级联缓存版本：变更车间/线体来源逻辑时递增，使旧 sessionStorage 失效。 */
const STENCIL_CASCADE_CACHE_VERSION = 'resume-bigsscode-v3'

export function buildStencilAccountScopeKey(values: Record<string, unknown>): string {
  return [
    STENCIL_CASCADE_CACHE_VERSION,
    selectedDimension(values, 'base'),
    selectedDimension(values, 'accountSet'),
  ].join('|')
}

/** 比较基地+制造部（忽略级联缓存版本号，避免热更新后 UI 丢弃已加载车间）。 */
export function stencilAccountScopeMatches(
  storedScope: unknown,
  values: Record<string, unknown>,
): boolean {
  const stored = text(storedScope)
  const current = buildStencilAccountScopeKey(values)
  if (!stored || !current) return false
  if (stored === current) return true
  const storedTail = stored.split('|').slice(-2).join('|')
  const currentTail = current.split('|').slice(-2).join('|')
  return storedTail.length > 0 && storedTail === currentTail
}

/** 线体列表缓存归属：基地 + 制造部 + 车间。 */
export function buildStencilFilterScopeKey(values: Record<string, unknown>): string {
  return [
    selectedDimension(values, 'base'),
    selectedDimension(values, 'accountSet'),
    selectedDimension(values, 'workshop'),
  ].join('|')
}

/** 钢网筛选 Oracle 级联在内存中保留时长（默认 5 分钟）。 */
export const STENCIL_FILTER_OPTIONS_TTL_MS = 5 * 60 * 1000

export type StencilFilterOptionsCacheEntry = {
  fetchedAt: number
  accountScopeKey: string
  lineScopeKey: string
  workshop: string[]
  line: string[]
  status: string[]
}

const stencilFilterOptionsCache = new Map<string, StencilFilterOptionsCacheEntry>()

function stencilFilterCacheLookupKey(values: Record<string, unknown>): string {
  return text(values.workshop)
    ? buildStencilFilterScopeKey(values)
    : buildStencilAccountScopeKey(values)
}

function isStencilFilterCacheEntryValid(
  entry: StencilFilterOptionsCacheEntry,
  values: Record<string, unknown>,
): boolean {
  if (Date.now() - entry.fetchedAt > STENCIL_FILTER_OPTIONS_TTL_MS) return false
  if (!stencilAccountScopeMatches(entry.accountScopeKey, values)) return false
  if (entry.lineScopeKey !== buildStencilFilterScopeKey(values)) return false
  if (entry.workshop.length === 0) return false
  if (text(values.workshop) && entry.line.length === 0) return false
  return true
}

export function readStencilFilterOptionsCache(
  values: Record<string, unknown>,
): StencilFilterOptionsCacheEntry | null {
  const key = stencilFilterCacheLookupKey(values)
  const entry = stencilFilterOptionsCache.get(key)
  if (!entry) return null
  if (!isStencilFilterCacheEntryValid(entry, values)) {
    stencilFilterOptionsCache.delete(key)
    return null
  }
  return entry
}

export function writeStencilFilterOptionsCache(
  values: Record<string, unknown>,
  workshop: readonly string[],
  line: readonly string[],
  status: readonly string[] = [],
): void {
  const entry: StencilFilterOptionsCacheEntry = {
    fetchedAt: Date.now(),
    accountScopeKey: buildStencilAccountScopeKey(values),
    lineScopeKey: buildStencilFilterScopeKey(values),
    workshop: unique([...workshop]),
    line: unique([...line]),
    status: unique([...status]),
  }
  stencilFilterOptionsCache.set(buildStencilAccountScopeKey(values), entry)
  if (text(values.workshop)) {
    stencilFilterOptionsCache.set(buildStencilFilterScopeKey(values), entry)
  }
}

export function clearStencilFilterOptionsCache(): void {
  stencilFilterOptionsCache.clear()
}

onAuthCacheSessionChange(() => {
  stencilFilterOptionsCache.clear()
})

export function getCachedStencilWorkshops(
  factoryCode: string,
  accountSet = '',
): StencilWorkshopRecord[] {
  return readStencilOracleCache(
    stencilOracleCatalog.workshopsByScope,
    stencilCatalogKey(factoryCode, accountSet || factoryCode),
  ) || []
}

async function loadStencilBigLines(factoryCode: string): Promise<StencilStatusBigLineRecord[]> {
  const namespace = getAuthCacheNamespace()
  const catalog = stencilOracleCatalog
  const key = normalized(factoryCode)
  const cached = readStencilOracleCache(catalog.bigLinesByFactory, key)
  if (cached) return cached
  const bigLines = filterBigLinesForAccountSet(factoryCode, await fetchStencilStatusBigLines(factoryCode))
  // A manual retry replaces the catalog instance. A late response from the old request must not
  // publish into the new catalog, even when the auth session itself did not change.
  if (namespace !== getAuthCacheNamespace() || stencilOracleCatalog !== catalog) {
    throw Object.assign(new Error('请求所属目录已失效'), { code: 'LOAD_CANCELLED' })
  }
  // A successful complete empty list is cached; the ready reader already retries SYNCING empty.
  writeStencilOracleCache(catalog.bigLinesByFactory, key, namespace, bigLines)
  return bigLines
}

// 暂停动态状态缓存加载，保留原调用链供恢复。
// async function loadStencilStatuses(factoryCode: string): Promise<string[]> {
//   const key = normalized(factoryCode)
//   const cached = stencilOracleCatalog.statusesByFactory.get(key)
//   if (cached) return cached
//   const statuses = await fetchStencilStatusStatuses(factoryCode)
//   stencilOracleCatalog.statusesByFactory.set(key, statuses)
//   return statuses
// }

async function loadStencilWorkshops(
  factoryCode: string,
  accountSet = '',
): Promise<StencilWorkshopRecord[]> {
  const namespace = getAuthCacheNamespace()
  const catalog = stencilOracleCatalog
  const key = stencilCatalogKey(factoryCode, accountSet || factoryCode)
  const cached = readStencilOracleCache(catalog.workshopsByScope, key)
  if (cached) return cached
  const workshops = await fetchStencilStatusWorkshops(
    factoryCode,
    stencilMajorLineFromAccountSet(accountSet || factoryCode) || '制造一部',
  )
  if (namespace !== getAuthCacheNamespace() || stencilOracleCatalog !== catalog) {
    throw Object.assign(new Error('请求所属目录已失效'), { code: 'LOAD_CANCELLED' })
  }
  writeStencilOracleCache(catalog.workshopsByScope, key, namespace, workshops)
  return workshops
}

function formatStencilLineOptions(
  oracleLines: readonly string[],
  factoryCode: string,
  queryPrefix = '',
  options: { workshopSelected?: boolean } = {},
): string[] {
  const prefix = normalized(queryPrefix)
  return filterStencilLinesForFactory(factoryCode, oracleLines, options)
    .filter((entry) => !prefix || normalized(entry).includes(prefix))
    .sort((left, right) => left.localeCompare(right, 'zh-CN'))
}

export type StencilCascadeLoadResult = {
  options: Partial<StencilStatusFilterOptions>
  /** 线体列表被延后加载（仅账套变更、未选制造部时）。 */
  deferredLines?: boolean
}

type StencilCascadeLoadRequestOptions = {
  /** 默认：已选制造部或线体搜索时为 true；仅选账套时为 false。 */
  includeLines?: boolean
}

async function fetchStencilLineOptionsForValues(
  factoryCode: string,
  accountSet: string,
  values: Record<string, string>,
  mergedWorkshops: StencilWorkshopRecord[],
): Promise<string[]> {
  const workshopLabel = text(values.workshop)

  if (workshopLabel) {
    const segcode = resolveStencilWorkshopSegcode(mergedWorkshops, workshopLabel)
    const majorLine = stencilMajorLineFromAccountSet(accountSet) || '制造一部'
    return fetchStencilStatusWorkshopLines(
      factoryCode,
      majorLine,
      segcode,
    )
  }

  // 后端 q 只匹配前缀；取当前组织范围的完整候选，再在前端做包含匹配。
  const lineRecords = await fetchStencilStatusLines(factoryCode)
  return lineRecords.map((row) => text(row.sscode)).filter(Boolean)
}

/** 仅加载线体筛选项（制造部 Oracle 结果走内存缓存，避免重复请求）。 */
export async function loadStencilStatusLineCascadeOptions(
  values: Record<string, string>,
  routes: readonly StencilStatusRouteRecord[],
  queryPrefix = '',
): Promise<string[]> {
  const accountSet = values.accountSet?.trim()
  if (!accountSet) return []

  const factoryCode = stencilFactoryCodeFromAccountSet(accountSet)
  if (!factoryCode) return []

  try {
    const oracleWorkshops = await loadStencilWorkshops(factoryCode, accountSet)
    const mergedWorkshops = resolveStencilWorkshopsForCascade(oracleWorkshops, routes, values)
    const oracleLines = await fetchStencilLineOptionsForValues(
      factoryCode,
      accountSet,
      values,
      mergedWorkshops,
    )
    return formatStencilLineOptions(oracleLines, factoryCode, queryPrefix, {
      workshopSelected: Boolean(text(values.workshop)),
    })
  } catch (error) {
    console.warn('[KBN-12] Oracle 线体级联失败', error)
    // Keep the failure visible to the caller: an empty array here would be reported as a
    // successful empty line directory and clear the previous error state.
    throw error instanceof Error ? error : new Error('KBN-12 线体级联失败')
  }
}

function buildStencilStatusRoutesFallbackOptions(
  routes: readonly StencilStatusRouteRecord[],
  values: Record<string, string>,
  queryPrefix: string,
  cascade: StencilStatusFilterOptions,
): Partial<StencilStatusFilterOptions> {
  return {
    base: cascade.base,
    accountSet: cascade.accountSet,
    workshop: [],
    line: [],
    status: cascade.status,
  }
}

/** 基地 → 制造部 → 车间 → 线体（Oracle 履历 BIGSSCODE/SSCODE，不混入授权路由）。 */
export async function loadStencilStatusCascadeOptions(
  _changedKey: string,
  values: Record<string, string>,
  routes: readonly StencilStatusRouteRecord[],
  queryPrefix = '',
  requestOptions: StencilCascadeLoadRequestOptions = {},
): Promise<StencilCascadeLoadResult> {
  const cascade = cascadeStencilStatusOptions(routes, values)
  const baseOptions = {
    base: cascade.base,
    accountSet: cascade.accountSet,
    status: cascade.status,
  }

  const accountSet = values.accountSet?.trim()
  if (!accountSet) {
    return { options: { ...baseOptions, workshop: [], line: [] } }
  }

  const factoryCode = stencilFactoryCodeFromAccountSet(accountSet)
  if (!factoryCode) {
    return {
      options: buildStencilStatusRoutesFallbackOptions(routes, values, queryPrefix, cascade),
    }
  }

  try {
    // 动态状态发现暂不启用；需要恢复时同时启用接口、导入和缓存加载函数。
    // baseOptions.status = unique(await loadStencilStatuses(factoryCode))
    const oracleWorkshops = await loadStencilWorkshops(factoryCode, accountSet)
    const mergedWorkshops = resolveStencilWorkshopsForCascade(oracleWorkshops, routes, values)
    const workshop = formatStencilWorkshopOptionsFromOracle(mergedWorkshops)
    if (workshop.length === 0) {
      return {
        options: {
          ...baseOptions,
          workshop: [],
          line: [],
        },
      }
    }

    const workshopLabel = text(values.workshop)
    const includeLines = requestOptions.includeLines ?? (
      Boolean(workshopLabel) || Boolean(queryPrefix.trim())
    )

    if (!includeLines) {
      return {
        options: {
          ...baseOptions,
          workshop,
          line: [],
        },
        deferredLines: true,
      }
    }

    const oracleLines = await fetchStencilLineOptionsForValues(
      factoryCode,
      accountSet,
      values,
      mergedWorkshops,
    )

    const line = formatStencilLineOptions(oracleLines, factoryCode, queryPrefix, {
      workshopSelected: Boolean(workshopLabel),
    })

    return {
      options: {
        ...baseOptions,
        workshop,
        line,
      },
    }
  } catch (error) {
    console.warn('[KBN-12] Oracle 车间/线体级联失败', error)
    // A 403/500/timeout is not a successful empty directory. Let the Portal branch on the
    // real failure so it can keep the previous candidates and show a retryable state.
    throw error instanceof Error ? error : new Error('KBN-12 车间/线体级联失败')
  }
}
