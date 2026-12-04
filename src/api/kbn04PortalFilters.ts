/**
 * KBN-04 Portal 级联与字段选项合并。纯函数，不访问网络。
 */

import { accountSetValuesForRoute, filterCanonicalAccountSetLabels, routeSourceSystemCode } from './accountSetCatalog.ts'

export type Kbn04RouteRecord = {
  routeId: string
  factoryCode?: unknown
  bigsscode?: unknown
  sscode?: unknown
  track?: unknown
  [key: string]: unknown
}

export type Kbn04FilterOptions = {
  base: string[]
  department: string[]
  lineCode: string[]
  track: string[]
}

/** 用户 2026-10-15 指定的 K04 四帐套，覆盖旧 C# 下拉；不影响其他看板。 */
export const SMT_MATERIAL_DEDUCTION_LEGACY_ACCOUNT_SETS = [
  { bigsscode: 'LCT_MESSMT', sourceSystemCode: 'MES_ORACLE_HZ_SMT', label: '惠州-制造-制造三部【二期】', base: '惠州' },
  { bigsscode: 'LCT_MES3HSMT', sourceSystemCode: 'MES_ORACLE_3H_SMT', label: '惠州-制造-制造三部【三期】', base: '惠州' },
  { bigsscode: 'LCT_MESAE', sourceSystemCode: 'MES_ORACLE_HZ_MESAE', label: '惠州-制造-汽车电子【三期】', base: '惠州' },
  { bigsscode: 'LCT_MESNCSMT', sourceSystemCode: 'MES_ORACLE_NC_SMT', label: '南昌-制造-制造一部', base: '南昌' },
] as const

/** 展示名统一后，旧展示名继续可解析（历史链接 / 后端旧值）。 */
const ACCOUNT_SET_LABEL_ALIASES: Record<string, string> = {
  '惠州-制造-SMT库': '惠州-制造-制造三部【二期】',
  惠州3号楼SMT: '惠州-制造-制造三部【三期】',
  '南昌-制造-SMT库': '南昌-制造-制造一部',
}

const FACTORY_LABELS: Record<string, string> = {
  hz: '惠州',
  nc: '南昌',
  ...Object.fromEntries(
    SMT_MATERIAL_DEDUCTION_LEGACY_ACCOUNT_SETS.flatMap(({ bigsscode, label }) => {
      const entries: Array<[string, string]> = [
        [bigsscode.toLowerCase(), label],
        [label.toLowerCase(), label],
      ]
      if (bigsscode === 'LCT_MESSMT') {
        entries.push(['惠州smt', label], ['惠州 smt', label])
      }
      if (bigsscode === 'LCT_MESNCSMT') {
        entries.push(['南昌smt', label])
      }
      if (bigsscode === 'LCT_MES3HSMT') {
        entries.push(['惠州3号楼smt', label])
      }
      return entries
    }),
  ),
  ...Object.fromEntries(
    Object.entries(ACCOUNT_SET_LABEL_ALIASES).map(([legacy, label]): [string, string] => [legacy.toLowerCase(), label]),
  ),
}

const FIELD_KEYS = {
  base: ['factoryCode'],
  department: ['bigsscode'],
  lineCode: ['sscode'],
  track: ['track'],
} as const

type Kbn04Field = keyof typeof FIELD_KEYS

function text(value: unknown): string {
  return typeof value === 'string' || typeof value === 'number' ? String(value).trim() : ''
}

function normalized(value: unknown): string {
  return text(value).toLowerCase()
}

function unique(values: string[]): string[] {
  return [...new Set(values.filter(Boolean))]
}

function displayFactoryValue(value: string): string {
  return FACTORY_LABELS[normalized(value)] || value
}

const DEPARTMENT_LEGACY_ALIASES: Record<string, string[]> = {
  LCT_MESSMT: ['惠州 SMT', '惠州SMT'],
  LCT_MESNCSMT: ['南昌SMT', '南昌 SMT'],
  LCT_MES3HSMT: ['三厂SMT'],
  LCT_MESAE: ['汽车电子'],
}

type Kbn04AccountSet = typeof SMT_MATERIAL_DEDUCTION_LEGACY_ACCOUNT_SETS[number]

function accountSetAliases(entry: Kbn04AccountSet): string[] {
  return [
    entry.label,
    entry.bigsscode,
    ...(DEPARTMENT_LEGACY_ALIASES[entry.bigsscode] ?? []),
    ...Object.keys(ACCOUNT_SET_LABEL_ALIASES).filter((legacy) => ACCOUNT_SET_LABEL_ALIASES[legacy] === entry.label),
  ]
}

function accountSetForValue(value: unknown): Kbn04AccountSet | undefined {
  const selected = normalized(value)
  return SMT_MATERIAL_DEDUCTION_LEGACY_ACCOUNT_SETS.find((entry) =>
    accountSetAliases(entry).some((alias) => normalized(alias) === selected))
}

/** 旧缓存/远端目录也必须通过白名单；有源标识时与旧帐套值须指向同一保留帐套。 */
function allowedAccountSetForRoute(route: Kbn04RouteRecord): Kbn04AccountSet | undefined {
  const bigsscode = routeFieldValue(route, FIELD_KEYS.department)
  const legacyEntry = accountSetForValue(bigsscode)
  const sourceCode = normalized(routeSourceSystemCode(route))
  if (!sourceCode) return legacyEntry
  const sourceEntry = SMT_MATERIAL_DEDUCTION_LEGACY_ACCOUNT_SETS.find((entry) =>
    normalized(entry.sourceSystemCode) === sourceCode)
  return sourceEntry && (!bigsscode || legacyEntry === sourceEntry) ? sourceEntry : undefined
}

function hasAllowedAccountSetSelection(query: Record<string, unknown>): boolean {
  return ['department', 'bigsscode', 'accountSet'].every((key) =>
    !text(query[key]) || Boolean(accountSetForValue(query[key])))
}

/** 统称置前，四个保留帐套的旧展示名/代号继续供下拉与路由匹配共用。 */
function departmentDimensionValues(route: Kbn04RouteRecord): string[] {
  const entry = allowedAccountSetForRoute(route)
  return entry ? accountSetValuesForRoute(route, accountSetAliases(entry)) : []
}

function routeFieldValue(route: Kbn04RouteRecord, keys: readonly string[]): string {
  for (const key of keys) {
    const value = text(route[key])
    if (value) return value
  }
  return ''
}

function dimensionValues(route: Kbn04RouteRecord, field: Kbn04Field): string[] {
  if (!allowedAccountSetForRoute(route)) return []
  if (field === 'track') {
    const label = parseKbn04TrackFromParamAlias(route.paramAlias)
    return label ? trackAliases(label) : []
  }
  if (field === 'department') return departmentDimensionValues(route)
  const raw = routeFieldValue(route, FIELD_KEYS[field])
  if (!raw) return []
  if (field === 'lineCode') return [raw]
  const display = displayFactoryValue(raw)
  return display === raw ? [raw] : [display, raw]
}

function formatKbn04TrackLabel(token: string): string {
  if (token === '1') return 'A轨'
  if (token === '2') return 'B轨'
  if (/^轨道/.test(token)) return token
  return `轨道 ${token}`
}

function parseKbn04TrackFromParamAlias(paramAlias: unknown): string | null {
  const raw = text(paramAlias)
  if (!raw) return null
  const withTrack = raw.match(/^TRACK_(.+)_WARN\d+$/i)
  if (withTrack) {
    const token = withTrack[1].trim()
    if (!token) return null
    return formatKbn04TrackLabel(token)
  }
  if (/^WARN\d+$/i.test(raw)) return null
  return null
}

export function canonicalKbn04TrackFromParamAlias(paramAlias: unknown): string {
  return parseKbn04TrackFromParamAlias(paramAlias) || ''
}

/** 从 routeId 后缀解析轨道（Java 路由 `-1`/`-2`，旧 fixture `-a`/`-b`） */
export function kbn04TrackFromRouteId(routeId: unknown): string {
  const id = text(routeId)
  if (!id) return ''
  if (/-1$/i.test(id)) return formatKbn04TrackLabel('1')
  if (/-2$/i.test(id)) return formatKbn04TrackLabel('2')
  if (/-a$/i.test(id)) return formatKbn04TrackLabel('A')
  if (/-b$/i.test(id)) return formatKbn04TrackLabel('B')
  return ''
}

export function resolveKbn04DisplayTrack(options: {
  snapshotTrack?: unknown
  route?: Kbn04RouteRecord | Record<string, unknown> | null
  resolvedRouteId?: unknown
  query?: Record<string, unknown>
}): string {
  const snapshotTrack = text(options.snapshotTrack)
  if (snapshotTrack) return snapshotTrack

  const route = options.route && typeof options.route === 'object'
    ? (options.route as Record<string, unknown>)
    : null
  if (route) {
    const paramAlias = route.paramAlias ?? route.param_alias
    const fromRoute = canonicalKbn04TrackFromParamAlias(paramAlias) || text(route.track)
    if (fromRoute) return fromRoute
  }

  const fromRouteId = kbn04TrackFromRouteId(options.resolvedRouteId)
  if (fromRouteId) return fromRouteId

  const selectedTrack = text(options.query?.track)
  if (!selectedTrack || !route) return ''

  const label = parseKbn04TrackFromParamAlias(route.paramAlias ?? route.param_alias)
  if (!label) return ''
  return trackAliases(label).some((alias) => normalized(alias) === normalized(selectedTrack))
    ? label
    : ''
}

/** Portal 筛选 track 参数 → 与 info-bar 展示一致的轨道文案 */
export function formatKbn04TrackFromQuery(track: unknown): string {
  const raw = text(track)
  if (!raw) return ''
  const norm = normalized(raw)
  if (norm === '1' || norm === 'a轨' || norm === '轨道1' || norm === '轨道 1' || norm === 'track_1') {
    return 'A轨'
  }
  if (norm === '2' || norm === 'b轨' || norm === '轨道2' || norm === '轨道 2' || norm === 'track_2') {
    return 'B轨'
  }
  if (/^轨道/.test(raw)) return raw
  if (/^\d+$/.test(raw)) return formatKbn04TrackLabel(raw)
  return raw
}

function trackAliases(label: string): string[] {
  if (label === 'A轨') {
    return unique([label, '1', '轨道 1', '轨道1', '轨道 A', 'TRACK_1'])
  }
  if (label === 'B轨') {
    return unique([label, '2', '轨道 2', '轨道2', '轨道 B', 'TRACK_2'])
  }
  const token = label.replace(/^轨道\s*/, '').trim()
  return unique([label, token, `轨道${token}`, `TRACK_${token}`])
}

function matchesDimension(route: Kbn04RouteRecord, field: Kbn04Field, selected: unknown): boolean {
  const selectedNorm = normalized(selected)
  if (!selectedNorm) return true
  return dimensionValues(route, field).some((value) => normalized(value) === selectedNorm)
}

function matchesTrack(route: Kbn04RouteRecord, selected: unknown): boolean {
  const label = parseKbn04TrackFromParamAlias(route.paramAlias)
  const selectedNorm = normalized(selected)
  if (!selectedNorm) return !label
  if (!label) return false
  return trackAliases(label).some((value) => normalized(value) === selectedNorm)
}

function selectedDimension(query: Record<string, unknown>, field: Kbn04Field): string {
  if (field === 'base') return text(query.base || query.factory || query.factoryCode)
  if (field === 'department') return text(query.department || query.bigsscode || query.accountSet)
  if (field === 'lineCode') return text(query.lineCode || query.line || query.sscode)
  return text(query.track)
}

function optionsFor(routes: Kbn04RouteRecord[], field: Kbn04Field, query: Record<string, unknown>, parents: readonly Kbn04Field[]): string[] {
  if (parents.some((parent) => !normalized(selectedDimension(query, parent)))) return []
  return unique(routes
    .filter((route) => parents.every((parent) => matchesDimension(route, parent, selectedDimension(query, parent))))
    .map((route) => dimensionValues(route, field)[0] || ''))
}

function filterMatchingRoutes(routes: Kbn04RouteRecord[], query: Record<string, unknown>): Kbn04RouteRecord[] {
  const base = selectedDimension(query, 'base')
  const department = selectedDimension(query, 'department')
  const lineCode = selectedDimension(query, 'lineCode')
  if (!base || !department || !lineCode) return []
  return routes.filter((route) =>
    matchesDimension(route, 'base', base)
    && matchesDimension(route, 'department', department)
    && matchesDimension(route, 'lineCode', lineCode)
    && matchesTrack(route, selectedDimension(query, 'track')))
}

export function cascadeSmtMaterialDeductionOptions(
  routes: Kbn04RouteRecord[],
  query: Record<string, unknown> = {},
): Kbn04FilterOptions {
  return {
    base: optionsFor(routes, 'base', query, []),
    // 全部维度已按 K04 四帐套白名单收口，共享模块只负责统一展示名。
    department: filterCanonicalAccountSetLabels(optionsFor(routes, 'department', query, ['base'])),
    lineCode: optionsFor(routes, 'lineCode', query, ['base', 'department']),
    track: optionsFor(routes, 'track', query, ['base', 'department', 'lineCode']),
  }
}

export function matchSmtMaterialDeductionRouteId(
  routes: Kbn04RouteRecord[],
  query: Record<string, unknown> = {},
): string | null {
  if (!hasAllowedAccountSetSelection(query)) return null
  const requested = text(query.routeId)
  if (requested) {
    const matched = routes.filter((route) => allowedAccountSetForRoute(route)
      && normalized(route.routeId) === normalized(requested))
    if (matched.length !== 1) return null
    return text(matched[0].routeId)
  }
  const matched = filterMatchingRoutes(routes, query)
  return matched.length === 1 ? text(matched[0].routeId) : null
}

export function resolveSmtMaterialDeductionRouteId(
  routes: Kbn04RouteRecord[],
  query: Record<string, unknown> = {},
): string {
  if (!hasAllowedAccountSetSelection(query)) {
    throw new Error('ROUTE_NOT_FOUND：筛选帐套不在 SMT_MATERIAL_DEDUCTION 四帐套范围内')
  }
  const requested = text(query.routeId)
  if (requested) {
    const matched = routes.filter((route) => allowedAccountSetForRoute(route)
      && normalized(route.routeId) === normalized(requested))
    if (matched.length === 0) throw new Error('ROUTE_NOT_FOUND：未找到请求的路由' + requested)
    if (matched.length > 1) throw new Error('AMBIGUOUS_ROUTE：匹配到多条 SMT_MATERIAL_DEDUCTION 路由')
    return text(matched[0].routeId)
  }
  const matched = filterMatchingRoutes(routes, query)
  if (matched.length === 0) throw new Error('ROUTE_NOT_FOUND：未找到匹配筛选条件的 SMT_MATERIAL_DEDUCTION 路由')
  if (matched.length > 1) throw new Error('AMBIGUOUS_ROUTE：匹配到多条 SMT_MATERIAL_DEDUCTION 路由')
  return text(matched[0].routeId)
}

const KBN04_CASCADE_FIELDS = ['base', 'department', 'lineCode', 'track'] as const

export function applyKbn04ParentChange(
  values: Record<string, string>,
  changedKey: string,
  nextValue: string,
): Record<string, string> {
  const index = (KBN04_CASCADE_FIELDS as readonly string[]).indexOf(changedKey)
  if (index < 0) return { ...values, [changedKey]: nextValue }
  if (text(values[changedKey]) === text(nextValue)) {
    return { ...values }
  }
  const next = { ...values, [changedKey]: nextValue }
  for (const key of KBN04_CASCADE_FIELDS.slice(index + 1)) {
    next[key] = ''
  }
  return next
}

export function canConfirmKbn04Filters(
  routes: Kbn04RouteRecord[],
  query: Record<string, unknown>,
  catalogReady: boolean,
): boolean {
  if (!catalogReady) return false
  if (!selectedDimension(query, 'base') || !selectedDimension(query, 'department') || !selectedDimension(query, 'lineCode')) {
    return false
  }
  const selectedTrack = selectedDimension(query, 'track')
  if (selectedTrack) {
    const options = cascadeSmtMaterialDeductionOptions(routes, query).track
    const allowed = options.some((option) => trackAliases(option).some((alias) => normalized(alias) === normalized(selectedTrack)))
    if (!allowed) return false
  }
  return matchSmtMaterialDeductionRouteId(routes, query) !== null
}

export function kbn04TrackAllowInput(): boolean {
  return false
}

export function resolveKbn04FieldOptions(
  cascaded: string[] | undefined,
  loaded: string[] | undefined,
  catalogReady: boolean,
): string[] {
  if (catalogReady) return Array.isArray(cascaded) ? [...cascaded] : []
  return Array.isArray(loaded) ? [...loaded] : []
}
