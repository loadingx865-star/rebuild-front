/**
 * KBN-10 贴片头 / 吸嘴快照映射与路由匹配。
 * 纯函数，不访问网络，禁止在失败时回填演示数据。
 */

import { DASHBOARD_SNAPSHOT_REFRESH_MS } from '@/config/dashboardRefresh'
import { copyRecord } from '@/utils/plainRecord'
import { routeSourceSystemCode, sourceSystemCodeForUnifiedAccountSetLabel } from './accountSetCatalog.ts'
import { accountSetLabelFromFactoryCode } from './smtPortalFilters.ts'

export const KBN10_SNAPSHOT_REFRESH_MS = DASHBOARD_SNAPSHOT_REFRESH_MS

export const PASTE_HEAD_BASES = ['惠州', '南昌'] as const

export const SMT_PASTE_HEAD_ACCOUNT_SETS = [
  { label: '惠州-制造-制造三部【二期】', code: 'LCT_MESSMT', base: '惠州' },
  { label: '南昌-制造-制造一部', code: 'LCT_MESNCSMT', base: '南昌' },
  { label: '惠州-制造-制造三部【三期】', code: 'LCT_MES3HSMT', base: '惠州' },
  { label: '惠州-制造-汽车电子【三期】', code: 'LCT_MESAE', base: '惠州' },
] as const

/** 展示名统一前的旧账套名，仅用于解析，不出现在下拉选项中。 */
const PASTE_HEAD_LEGACY_ACCOUNT_SET_LABELS: Array<[string, string]> = [
  ['惠州 SMT', 'LCT_MESSMT'],
  ['南昌SMT', 'LCT_MESNCSMT'],
  ['惠州3号楼SMT', 'LCT_MES3HSMT'],
  ['汽车电子', 'LCT_MESAE'],
]

const PASTE_HEAD_DASHBOARD_TYPE_LABELS = ['贴片头看板', '吸嘴看板'] as const
const PASTE_HEAD_BASE_NAMES = new Set(PASTE_HEAD_BASES.map((base) => base.toLowerCase()))

export type PasteHeadUsageBackendCode = 'SMT_PASTE_HEAD_USAGE' | 'SMT_SUCTION_NOZZLE_USAGE'
export type UsageStatus = 'normal' | 'warning' | 'overdue'

type RecordValue = Record<string, unknown>

const accountSetCodeByLabel = new Map(
  SMT_PASTE_HEAD_ACCOUNT_SETS.flatMap(({ label, code }) => {
    const entries: Array<[string, string]> = [
      [label.trim().toLowerCase(), code],
      [code.trim().toLowerCase(), code],
    ]
    const stripped = label.replace(/\s*SMT$/i, '').trim().toLowerCase()
    if (stripped && !PASTE_HEAD_BASE_NAMES.has(stripped)) {
      entries.push([stripped, code])
    }
    return entries
  }),
)

// 展示名统一后，旧展示名继续可解析（历史链接 / 后端旧值）。
for (const [legacyLabel, code] of PASTE_HEAD_LEGACY_ACCOUNT_SET_LABELS) {
  for (const key of [legacyLabel, legacyLabel.replace(/\s*SMT$/i, '')]) {
    const normalizedKey = key.trim().toLowerCase()
    if (normalizedKey && !PASTE_HEAD_BASE_NAMES.has(normalizedKey)) {
      accountSetCodeByLabel.set(normalizedKey, code)
    }
  }
}

export function resolvePasteHeadAccountSetCode(value: unknown): string {
  const raw = String(value ?? '').trim()
  const normalized = raw.toLowerCase()
  if (!normalized || PASTE_HEAD_BASE_NAMES.has(normalized)) return ''
  return accountSetCodeByLabel.get(normalized) ?? raw
}

export function isSupportedPasteHeadAccountSet(value: unknown): boolean {
  const normalized = String(value ?? '').trim().toLowerCase()
  return Boolean(normalized) && accountSetCodeByLabel.has(normalized)
}

export function hasPasteHeadDirectQuery(query: Record<string, unknown> | null | undefined): boolean {
  const record = query ?? {}
  if (text(record.routeId).trim()) return true
  const factoryCode = resolvePasteHeadFactoryCode(record)
  const department = resolvePasteHeadDepartmentCode(record)
  return Boolean(factoryCode && department)
}

export function resolvePasteHeadFactoryCode(query: Record<string, unknown>): string {
  const department = text(query.department)
  if (isSupportedPasteHeadAccountSet(department)) {
    return resolvePasteHeadAccountSetCode(department)
  }
  for (const candidate of [query.factoryCode, query.accountSet, query.factory, query.base]) {
    if (isSupportedPasteHeadAccountSet(candidate)) {
      return resolvePasteHeadAccountSetCode(candidate)
    }
  }
  return ''
}

export function resolvePasteHeadDepartmentCode(query: Record<string, unknown>): string {
  const department = text(query.department || query.departmentCode)
  const workshop = text(query.workshop)
  if (isSupportedPasteHeadAccountSet(department)) return workshop
  return department
}

/**
 * 账套候选来自目标子视图的授权路由。第三参数传 `null` 表示路由目录尚未加载（保留静态清单）；
 * 传数组（包括空数组）表示目录已返回，空就是权威空，不能再扩出静态可执行账套。
 */
export function cascadePasteHeadFilterOptions(
  query: Record<string, unknown> = {},
  workshops: string[] = [],
  routes: ReadonlyArray<Record<string, unknown>> | null = null,
): { base: string[]; department: string[]; workshop: string[]; dashboardType: string[] } {
  const base = text(query.base)
  const department = text(query.department)
  // 统一口径：账套选项以**后端真实路由**为准（`accountSet` / `factoryCode` → 客户表 12 统称），
  // 只放行本看板能反解回工厂代号的那些标签（保证「能选就能用」）。
  const fromRoutes = routes === null
    ? []
    : pasteHeadAccountSetLabelsFromRoutes(routes, base)
      .filter((label) => isSupportedPasteHeadAccountSet(label))
  const staticAccountSets = SMT_PASTE_HEAD_ACCOUNT_SETS
    .filter((item) => item.base === base)
    .map((item) => item.label)
  const accountSets = routes === null ? staticAccountSets : fromRoutes
  return {
    base: [...PASTE_HEAD_BASES],
    department: base ? accountSets : [],
    workshop: isSupportedPasteHeadAccountSet(department) ? workshops.filter(Boolean) : [],
    dashboardType: [...PASTE_HEAD_DASHBOARD_TYPE_LABELS],
  }
}

/** 后端看板代号 → 前端路由目录缓存使用的 dashboardCode。 */
export function pasteHeadDashboardCodeForBackend(
  backendCode: PasteHeadUsageBackendCode,
): 'smt_paste_head_usage' | 'paste_head_usage' {
  return backendCode === 'SMT_PASTE_HEAD_USAGE' ? 'smt_paste_head_usage' : 'paste_head_usage'
}

/** 统称前缀 → 基地（客户表 12 条统称均以「惠州-」/「南昌-」开头）。 */
function pasteHeadBaseFromLabel(label: string): string {
  const value = text(label)
  if (value.startsWith('惠州-')) return '惠州'
  if (value.startsWith('南昌-')) return '南昌'
  return ''
}

function pasteHeadBaseFromCode(code: string): string {
  const key = text(code).toLowerCase()
  if (!key) return ''
  const fromTable = SMT_PASTE_HEAD_ACCOUNT_SETS.find((item) => item.code.toLowerCase() === key)
  if (fromTable) return fromTable.base
  return pasteHeadBaseFromLabel(accountSetLabelFromFactoryCode(code))
}

function isPasteHeadRouteSourceCompatible(route: Record<string, unknown>): boolean {
  const source = routeSourceSystemCode(route).toUpperCase()
  if (!source) return true // Legacy directories did not publish the physical source.
  const factory = resolvePasteHeadAccountSetCode(route.factoryCode || route.accountSet)
  if (!isSupportedPasteHeadAccountSet(factory)) return false
  const accountSet = text(route.accountSet)
  if (accountSet && normalize(resolvePasteHeadAccountSetCode(accountSet)) !== normalize(factory)) return false
  const label = accountSetLabelFromFactoryCode(factory)
  const primary = sourceSystemCodeForUnifiedAccountSetLabel(label)
  // C# DalBase.GetConn selects the standby of the same logical account by default.
  // A physical standby is never a fifth account, and must agree with this factory's source.
  return Boolean(primary) && (source === primary || source === `${primary}_STANDBY`)
}

/**
 * 后端路由 → 账套统称（去重、按基地过滤）。
 *
 * 逻辑帐套以 `accountSet` / `factoryCode` 的 `LCT_*` 代号显示。
 * 物理 `sourceSystemCode` 仅用于核对同一帐套的主/备用来源，不作为额外帐套；旧目录可缺省。
 */
export function pasteHeadAccountSetLabelsFromRoutes(
  routes: ReadonlyArray<Record<string, unknown>>,
  base = '',
): string[] {
  const labels: string[] = []
  const seen = new Set<string>()
  for (const route of routes) {
    if (!isPasteHeadRouteSourceCompatible(route)) continue
    const code = resolvePasteHeadAccountSetCode(route.accountSet || route.factoryCode)
    if (!code) continue
    if (base && pasteHeadBaseFromCode(code) !== base) continue
    const label = accountSetLabelFromFactoryCode(code)
    if (!label) continue
    const key = label.trim().toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    labels.push(label)
  }
  return labels
}

export function pasteHeadWorkshopsFromRoutes(
  routes: Array<Record<string, unknown>>,
  query: Record<string, unknown> = {},
): string[] {
  // C# SMTSuctionNozzle login: PARAMALIAS = TBLSS.BIGSSCODE（大线），不是 TBLSYSPARAM.PARAMALIAS 展示名。
  const factoryCode = resolvePasteHeadFactoryCode(query)
  if (!factoryCode) return []
  const workshops: string[] = []
  const seen = new Set<string>()
  const push = (value: unknown) => {
    const workshop = text(value).trim()
    if (!workshop || seen.has(workshop)) return
    if (isSupportedPasteHeadAccountSet(workshop)) return
    if (normalize(workshop) === normalize(factoryCode)) return
    seen.add(workshop)
    workshops.push(workshop)
  }
  for (const route of routes) {
    if (!isPasteHeadRouteSourceCompatible(route)) continue
    if (!routeFactoryMatches(route, factoryCode)) continue
    push(route.departmentCode)
    push(route.department)
    push(route.deptCode)
  }
  return workshops
}

export function mergePasteHeadWorkshopOptions(...lists: Array<string[] | undefined | null>): string[] {
  const merged: string[] = []
  const seen = new Set<string>()
  for (const list of lists) {
    for (const item of list ?? []) {
      const value = text(item).trim()
      if (!value || seen.has(value)) continue
      seen.add(value)
      merged.push(value)
    }
  }
  return merged
}

export const PASTE_HEAD_PORTAL_FIELDS = [
  { key: 'base', label: '基地', required: true, allowInput: false },
  { key: 'department', label: '账套', required: true, allowInput: false, dependsOn: 'base' },
  { key: 'workshop', label: '制造部', required: true, allowInput: false, dependsOn: 'department' },
  { key: 'dashboardType', label: '看板类型', required: true, allowInput: false },
] as const

export function applyPasteHeadFilterChange(
  query: Record<string, string>,
  key: string,
  value: string,
): Record<string, string> {
  // query 由 Portal 的 filterValues.value 直接传入；先显式复制，避免设备端丢失上级已选值。
  const next = { ...copyRecord(query), [key]: value }
  if (key === 'base') {
    next.department = ''
    next.workshop = ''
  } else if (key === 'department') {
    next.workshop = ''
  } else if (key === 'dashboardType') {
    // Validate the existing organization only after the target type's directory is ready.
    next.routeId = ''
  }
  return next
}

export function matchPasteHeadRoute(
  routes: Array<Record<string, unknown>>,
  query: Record<string, unknown> = {},
): string {
  const requestedRouteId = text(query.routeId).trim()
  if (requestedRouteId) {
    const route = routes.find((item) => normalize(item.routeId) === normalize(requestedRouteId))
    if (!route || typeof route.routeId !== 'string' || !isPasteHeadRouteSourceCompatible(route)) {
      throw new Error(`ROUTE_NOT_FOUND：未找到请求的路由${requestedRouteId}`)
    }
    return route.routeId
  }

  const factoryCode = resolvePasteHeadFactoryCode(query)
  const department = resolvePasteHeadDepartmentCode(query)
  if (!factoryCode || !department) {
    throw new Error('ROUTE_NOT_FOUND: SMT 贴片头/吸嘴看板需要账套（department）和制造部（workshop）')
  }

  const matched = routes.filter((route) => (
    typeof route.routeId === 'string'
    && isPasteHeadRouteSourceCompatible(route)
    && routeFactoryMatches(route, factoryCode)
    && routeDepartmentMatches(route, department)
  ))
  if (matched.length === 0) {
    throw new Error(`ROUTE_NOT_FOUND：未找到匹配 ${factoryCode} / ${department} 的路由`)
  }
  if (matched.length > 1) {
    throw new Error(`ROUTE_NOT_FOUND：${factoryCode} / ${department} 匹配到多条路由`)
  }
  return String(matched[0].routeId)
}

export interface OnlineNozzleLineView {
  line: string
  slots: Partial<Record<number, UsageStatus>>
  slotLabels: Partial<Record<number, string>>
}

export interface PasteHeadUsageViewModel {
  sourceUpdatedAt?: string
  departmentCode: string
  departmentName: string
  statusSummary: { normal: number; warning: number; overdue: number }
  nozzleSpecSummary: Array<{
    model: string
    total: number
    online: number
    offline: number
    warning: number
    overdue: number
  }>
  onlineNozzleLines: OnlineNozzleLineView[]
  usageDetails: Array<{
    line: string
    module: string
    model: string
    headCode: string
    maintenanceDate: string
    maintainer: string
    nextMaintenanceDate: string
    remainingDays: number | null
  }>
}

export interface SuctionNozzleSpecTable {
  specNames: string[]
  metrics: Array<{ label: string; values: number[]; status?: UsageStatus }>
}

export interface SuctionNozzleViewModel {
  sourceUpdatedAt?: string
  departmentCode: string
  departmentName: string
  statusSummary: { normal: number; warning: number; overdue: number }
  specTable: SuctionNozzleSpecTable
  onlineNozzleLines: OnlineNozzleLineView[]
  usageDetails: Array<{
    line: string
    module: string
    nozzleSpec: string
    cleanTime: string
    nextCleanTime: string
    remainingHours: number | null
  }>
}

export type MappingResult<T> =
  | { ok: true; data: T }
  | { ok: false; message: string }

const DEMO_MARKERS = ['N4SMT01', '冯显培', 'HE2C2 050943', '24S01']

export function containsDemoFallback(value: unknown): boolean {
  const serialized = JSON.stringify(value ?? '')
  return DEMO_MARKERS.some((marker) => serialized.includes(marker))
}

export function onlineNozzleSlotLabel(
  line: Pick<OnlineNozzleLineView, 'slots' | 'slotLabels'> | null | undefined,
  position: number,
): string {
  if (!line?.slots[position]) return ''
  return line.slotLabels[position] ?? String(position).padStart(2, '0')
}

export function mapPasteHeadUsage(raw: unknown): MappingResult<PasteHeadUsageViewModel> {
  const value = extractComponent(raw, 'pasteHeadUsage')
  if (!value) {
    return { ok: false, message: 'SMT_PASTE_HEAD_USAGE 快照缺少 components.pasteHeadUsage' }
  }
  if (!Array.isArray(value.summaries) || !Array.isArray(value.stationStatuses) || !Array.isArray(value.details)) {
    return { ok: false, message: 'SMT_PASTE_HEAD_USAGE 快照缺少 summaries/stationStatuses/details' }
  }

  const data: PasteHeadUsageViewModel = {
    sourceUpdatedAt: sourceUpdatedAt(raw, value),
    departmentCode: firstText(value, 'departmentCode'),
    departmentName: firstText(value, 'departmentName'),
    statusSummary: {
      normal: firstNumber(value, 'normalUsingQty') ?? 0,
      warning: firstNumber(value, 'warningMaintainQty') ?? 0,
      overdue: firstNumber(value, 'toMaintainQty') ?? 0,
    },
    nozzleSpecSummary: asArray(value.summaries).map((row) => ({
      model: firstText(row, 'modelCode'),
      total: firstNumber(row, 'totalCount') ?? 0,
      online: firstNumber(row, 'onlineCount') ?? 0,
      offline: firstNumber(row, 'offlineCount') ?? 0,
      warning: firstNumber(row, 'warningCount') ?? 0,
      overdue: firstNumber(row, 'overdueCount') ?? 0,
    })),
    onlineNozzleLines: buildStationSlots(asArray(value.stationStatuses)),
    usageDetails: asArray(value.details).map((row) => ({
      line: firstText(row, 'sscode'),
      module: firstText(row, 'moduleCode'),
      model: firstText(row, 'modelCode'),
      headCode: firstText(row, 'pasteCode'),
      maintenanceDate: firstText(row, 'maintainDate'),
      maintainer: firstText(row, 'maintainer'),
      nextMaintenanceDate: firstText(row, 'nextMaintainDate'),
      remainingDays: firstNumber(row, 'remainingDays'),
    })),
  }
  return { ok: true, data }
}

export function createEmptyPasteHeadUsageViewModel(
  query: Record<string, unknown> = {},
): PasteHeadUsageViewModel {
  const departmentCode = resolvePasteHeadDepartmentCode(query)
  return {
    departmentCode,
    departmentName: text(query.workshop) || text(query.department) || departmentCode,
    statusSummary: { normal: 0, warning: 0, overdue: 0 },
    nozzleSpecSummary: [],
    onlineNozzleLines: [],
    usageDetails: [],
  }
}

export function createEmptySuctionNozzleViewModel(
  query: Record<string, unknown> = {},
): SuctionNozzleViewModel {
  const departmentCode = resolvePasteHeadDepartmentCode(query)
  return {
    departmentCode,
    departmentName: text(query.workshop) || text(query.department) || departmentCode,
    statusSummary: { normal: 0, warning: 0, overdue: 0 },
    specTable: { specNames: [], metrics: [] },
    onlineNozzleLines: [],
    usageDetails: [],
  }
}

export function isKbn10RouteResolutionError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error ?? '')
  return message.includes('ROUTE_NOT_FOUND') && !message.includes('匹配到多条')
}

export function mapSuctionNozzleUsage(raw: unknown): MappingResult<SuctionNozzleViewModel> {
  const value = extractComponent(raw, 'suctionNozzleUsage')
  if (!value) {
    return { ok: false, message: 'SMT_SUCTION_NOZZLE_USAGE 快照缺少 components.suctionNozzleUsage' }
  }
  if (!Array.isArray(value.specSummaries) || !Array.isArray(value.stationStatuses) || !Array.isArray(value.details)) {
    return { ok: false, message: 'SMT_SUCTION_NOZZLE_USAGE 快照缺少 specSummaries/stationStatuses/details' }
  }

  const specs = asArray(value.specSummaries)
  const data: SuctionNozzleViewModel = {
    sourceUpdatedAt: sourceUpdatedAt(raw, value),
    departmentCode: firstText(value, 'departmentCode'),
    departmentName: firstText(value, 'departmentName'),
    statusSummary: {
      normal: firstNumber(value, 'normalUsingQty') ?? 0,
      warning: firstNumber(value, 'warningMaintainQty') ?? 0,
      overdue: firstNumber(value, 'toMaintainQty') ?? 0,
    },
    specTable: {
      specNames: specs.map((row) => firstText(row, 'suctionSpecs') || '-'),
      metrics: [
        { label: '在线汇总', values: specs.map((row) => firstNumber(row, 'onlineTotal') ?? 0) },
        { label: '正常状态', values: specs.map((row) => firstNumber(row, 'normalUsingQty') ?? 0), status: 'normal' },
        { label: '预警状态', values: specs.map((row) => firstNumber(row, 'warningQty') ?? 0), status: 'warning' },
        { label: '超期状态', values: specs.map((row) => firstNumber(row, 'overdueQty') ?? 0), status: 'overdue' },
      ],
    },
    onlineNozzleLines: buildStationSlots(asArray(value.stationStatuses)),
    usageDetails: asArray(value.details).map((row) => ({
      line: firstText(row, 'sscode'),
      module: firstText(row, 'moduleCode', 'module'),
      nozzleSpec: firstText(row, 'suctionSpecs'),
      cleanTime: firstText(row, 'uptime'),
      nextCleanTime: firstText(row, 'nextUptime'),
      remainingHours: firstNumber(row, 'remainingHours'),
    })),
  }
  return { ok: true, data }
}

export function usageStatus(value: unknown): UsageStatus | undefined {
  const status = number(value)
  if (status === 2) return 'overdue'
  if (status === 1) return 'warning'
  if (status === 0) return 'normal'
  return undefined
}

export function modulePosition(value: unknown): number | null {
  const match = text(value).match(/(\d+)(?!.*\d)/)
  if (!match) return null
  const position = Number(match[1])
  if (!Number.isInteger(position) || position < 1 || position > 34) return null
  return position
}

export interface OnlineNozzleDisplayCell {
  state: UsageStatus
  label: string
}

/** 仅压缩展示：有数据的格子下沉到底部且彼此紧邻，模组号自底向上升序排列。 */
export function compactOnlineLineSlots(
  line: Pick<OnlineNozzleLineView, 'slots' | 'slotLabels'> | null | undefined,
  slotCount = 34,
): Array<OnlineNozzleDisplayCell | null> {
  const column: Array<OnlineNozzleDisplayCell | null> = Array.from({ length: slotCount }, () => null)
  if (!line) return column

  // 槽位来自响应式快照；沿用设备上已验证的 keys + 下标读取。
  const filled = Object.keys(line.slots)
    .map((position) => {
      const slot = Number(position)
      return {
        position: slot,
        state: line.slots[slot] as UsageStatus,
        label: line.slotLabels[slot] ?? String(slot).padStart(2, '0'),
      }
    })
    .filter((item) => (
      Number.isInteger(item.position)
      && item.position >= 1
      && item.position <= slotCount
      && item.state !== undefined
    ))
    .sort((left, right) => left.position - right.position)

  const startIndex = Math.max(0, slotCount - filled.length)
  filled.forEach((item, index) => {
    const rowIndex = startIndex + (filled.length - 1 - index)
    column[rowIndex] = { state: item.state, label: item.label }
  })
  return column
}

/** 在线线体矩阵轮播：每屏固定 pageSize 列，步长 pageSize，末屏贴尾。 */
export function computeMatrixPageOffsets(lineCount: number, pageSize = 8): number[] {
  if (lineCount <= 0) return [0]
  if (lineCount <= pageSize) return [0]

  const lastStart = lineCount - pageSize
  const offsets: number[] = [0]
  let current = 0

  while (current + pageSize < lastStart) {
    current += pageSize
    offsets.push(current)
  }

  if (offsets[offsets.length - 1] !== lastStart) {
    offsets.push(lastStart)
  }

  return offsets
}

export function summarizeOnlineLineSlots(
  lines: Array<Pick<OnlineNozzleLineView, 'slots'>>,
): { normal: number; warning: number; overdue: number } {
  const summary = { normal: 0, warning: 0, overdue: 0 }
  for (const line of lines) {
    for (const position of Object.keys(line.slots)) {
      const state = line.slots[Number(position)]
      if (state === 'normal') summary.normal += 1
      else if (state === 'warning') summary.warning += 1
      else if (state === 'overdue') summary.overdue += 1
    }
  }
  return summary
}

function buildStationSlots(rows: RecordValue[]): OnlineNozzleLineView[] {
  return rows.map((row) => {
    const slots: Partial<Record<number, UsageStatus>> = {}
    const slotLabels: Partial<Record<number, string>> = {}
    asArray(row.modules).forEach((module) => {
      const moduleCode = firstText(module, 'moduleCode')
      const position = modulePosition(moduleCode)
      const status = usageStatus(module.status)
      if (position !== null && status) {
        slots[position] = status
        slotLabels[position] = moduleCode
      }
    })
    return { line: firstText(row, 'sscode'), slots, slotLabels }
  })
}

function extractComponent(raw: unknown, name: string): RecordValue | null {
  const root = unwrapSnapshot(raw)
  const components = asRecord(root.components)
  if (Object.prototype.hasOwnProperty.call(components, name)) {
    return asRecord(components[name])
  }
  if (name === 'pasteHeadUsage' && Array.isArray(root.summaries)) return root
  if (name === 'suctionNozzleUsage' && Array.isArray(root.specSummaries)) return root
  return null
}

function unwrapSnapshot(value: unknown): RecordValue {
  const root = asRecord(value)
  const payload = asRecord(root.payload)
  if (Object.keys(payload).length > 0) return payload
  const nested = asRecord(root.data)
  if (Object.keys(asRecord(nested.components)).length > 0 || Array.isArray(nested.summaries) || Array.isArray(nested.specSummaries)) {
    return nested
  }
  return root
}

function sourceUpdatedAt(raw: unknown, value: RecordValue): string | undefined {
  const root = unwrapSnapshot(raw)
  const candidate = firstText(value, 'sourceUpdatedAt') || firstText(root, 'sourceUpdatedAt', 'generatedAt')
  return candidate || undefined
}

function routeFactoryMatches(route: Record<string, unknown>, factoryCode: string): boolean {
  const factoryNorm = normalize(factoryCode)
  const explicit = ['factoryCode', 'factory', 'accountSet']
    .map((key) => normalize(route[key]))
    .filter(Boolean)
  if (explicit.includes(factoryNorm)) return true

  const routeId = normalize(route.routeId)
  if (factoryNorm === 'lct_mesncsmt' || factoryNorm.endsWith('_mesncsmt')) {
    return /kbn10_(ph|sn)_nc/.test(routeId)
  }
  if (factoryNorm === 'lct_mes3hsmt' || factoryNorm.endsWith('_mes3hsmt')) {
    return /kbn10_(ph|sn)_3h/.test(routeId)
  }
  if (factoryNorm === 'lct_mesae' || factoryNorm.endsWith('_mesae')) {
    return /kbn10_(ph|sn)_hz_ae/.test(routeId)
  }
  if (factoryNorm === 'lct_messmt') {
    if (/kbn10_(ph|sn)_hz_ae/.test(routeId)) return false
    return /kbn10_(ph|sn)_hz(_smt)?$/.test(routeId)
  }
  return false
}

function routeDepartmentMatches(route: Record<string, unknown>, department: string): boolean {
  const departmentNorm = normalize(department)
  return ['departmentCode', 'department', 'departmentName', 'deptCode']
    .map((key) => normalize(route[key]))
    .filter(Boolean)
    .includes(departmentNorm)
}

function asRecord(value: unknown): RecordValue {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as RecordValue : {}
}

function asArray(value: unknown): RecordValue[] {
  return Array.isArray(value) ? value.filter((item): item is RecordValue => Boolean(item && typeof item === 'object')) : []
}

function text(value: unknown): string {
  return typeof value === 'string' || typeof value === 'number' ? String(value) : ''
}

function normalize(value: unknown): string {
  return text(value).trim().toLowerCase()
}

function number(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string' && value.trim() && Number.isFinite(Number(value))) return Number(value)
  return null
}

function firstNumber(record: RecordValue, ...keys: string[]): number | null {
  for (const key of keys) {
    const value = number(record[key])
    if (value !== null) return value
  }
  return null
}

function firstText(record: RecordValue, ...keys: string[]): string {
  for (const key of keys) {
    const value = text(record[key]).trim()
    if (value) return value
  }
  return ''
}
