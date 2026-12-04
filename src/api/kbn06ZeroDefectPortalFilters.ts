/**
 * KBN-06 零缺陷看板 Portal 筛选。
 *
 * 层级（对齐 C# ZEROKANBAN）：基地 → 账套 → 制造部（TBLSS.BIGSSCODE）→ 生产车间（SEGCODE）→ 线体（SSCODE）→ 班别 → 节拍
 * 制造部/车间/线体优先来自 Oracle discovery；班别与 routeId 仍由 KBN-06 路由目录解析。
 */

import {
  cascadeWorkOrderFilterOptions,
  matchesWorkOrderDimension,
  resolveWorkOrderFactoryCodeFromLabel,
  workOrderDimensionValues,
  type WorkOrderRouteRecord,
} from './kbn02WorkOrderPortalFilters.ts'
import { filterCanonicalAccountSetLabels } from './accountSetCatalog.ts'
import { accountSetLabelFromFactoryCode } from './smtPortalFilters.ts'
import type { DashboardFilterOptions } from '@/types/filterOptions'
import { copyRecord } from '@/utils/plainRecord'

export type ZeroDefectRouteRecord = {
  routeId: string
  factoryCode?: unknown
  bigsscode?: unknown
  segcode?: unknown
  sscode?: unknown
  shiftCode?: unknown
  [key: string]: unknown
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

function isAllSegments(value: string): boolean {
  return normalized(value) === 'all_segments'
}

const ZERO_DEFECT_BASE_LABELS: Record<string, string> = {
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
  hz: '惠州',
  nc: '南昌',
}

function displayZeroDefectBase(factoryCode: string): string {
  const key = normalized(factoryCode)
  if (!key) return ''
  if (ZERO_DEFECT_BASE_LABELS[key]) return ZERO_DEFECT_BASE_LABELS[key]
  if (key.includes('mesnc') || key.includes('nc')) return '南昌'
  if (key.includes('lct_mes') || key.includes('hz')) return '惠州'
  return factoryCode
}

/**
 * KBN-06 / KBN-07 路由 → KBN-02 维度记录（`department` 就是「账套」，见
 * `ZERO_DEFECT_REQUIRED_FILTER_LABELS` / `Portal.vue` 的 `ZERO_DEFECT_FAMILY_FILTER_FIELDS`）。
 *
 * ⚠️ **必须整条透传**：账套展示名由 `workOrderDimensionValues()` 调
 * `accountSetLabelFromRoute(route)` 从 `sourceSystemCode` 解析（选项产出与匹配共用同一函数，
 * 一处改两端生效）。这里若只挑 `routeId`/`factoryCode`，看板就永远拿不到客户统称、
 * 只能退回旧展示名。见 `accountSetCatalog.ts` 文件头。
 */
function asWorkOrderRoute(route: ZeroDefectRouteRecord): WorkOrderRouteRecord {
  return { ...copyRecord(route), routeId: text(route.routeId), factoryCode: route.factoryCode }
}

/** 从 KBN06_{factory}_{sscode}_{DAY|NIGHT} 解析 identity（factory 可含下划线如 LCT_MES01）。
 *  KBN-07 人员资质看板沿用同一命名，仅前缀为 KBN07，故两个前缀都识别。 */
export function parseZeroDefectRouteId(routeId: string): {
  factoryCode?: string
  sscode?: string
  shiftCode?: string
} {
  const parts = text(routeId).split('_')
  if (parts.length < 4 || !/^KBN0[67]$/i.test(parts[0] ?? '')) return {}
  const shiftCode = parts[parts.length - 1]?.toUpperCase()
  if (shiftCode !== 'DAY' && shiftCode !== 'NIGHT') return {}
  const sscode = text(parts[parts.length - 2])
  const factoryCode = parts.slice(1, -2).join('_')
  if (!factoryCode || !sscode) return {}
  return { factoryCode, sscode, shiftCode }
}

/** 补全 /routes 响应里缺失的 sscode/shiftCode（仅 routeId + factoryCode 时仍能匹配）。 */
export function enrichZeroDefectRouteRecord(route: ZeroDefectRouteRecord): ZeroDefectRouteRecord {
  const parsed = parseZeroDefectRouteId(text(route.routeId))
  return {
    ...copyRecord(route),
    factoryCode: text(route.factoryCode) || parsed.factoryCode || route.factoryCode,
    sscode: text(route.sscode ?? route.line ?? route.lineCode) || parsed.sscode,
    shiftCode: text(route.shiftCode ?? route.shift) || parsed.shiftCode,
    bigsscode: text(route.bigsscode) || route.bigsscode,
    segcode: text(route.segcode) || route.segcode,
  }
}

export function enrichZeroDefectRoutes(routes: ZeroDefectRouteRecord[]): ZeroDefectRouteRecord[] {
  return routes.map(enrichZeroDefectRouteRecord)
}

/** 账套在 KBN-06 路由目录中已注册的全部线体（sscode）。 */
export function listRegisteredZeroDefectLines(
  routes: ZeroDefectRouteRecord[],
  department: string,
): string[] {
  if (!department) return []
  routes = enrichZeroDefectRoutes(routes)
  const factoryCode = resolveWorkOrderFactoryCodeFromLabel(department, routes.map(asWorkOrderRoute))
  if (!factoryCode) return []
  const factoryNorm = normalized(factoryCode)
  return unique(
    routes
      .filter((route) => normalized(text(route.factoryCode)) === factoryNorm)
      .map((route) => text(route.sscode))
      .filter((value) => value && !isAllSegments(value)),
  )
}

/** 账套 + 线体是否在后端 KBN-06 路由目录中注册（不依赖 Oracle 缓存）。 */
export function isRegisteredZeroDefectLine(
  routes: ZeroDefectRouteRecord[],
  department: string,
  line: string,
): boolean {
  if (!department || !line) return false
  const registered = listRegisteredZeroDefectLines(routes, department)
  return registered.some((item) => normalized(item) === normalized(line))
}

/**
 * C# ViewBoard 主键：MES factoryCode（账套）+ sscode + 班别。
 * 不依赖基地/制造部/生产车间是否与路由 bigsscode/segcode 字面一致。
 */
function resolveZeroDefectRouteIdByFactoryLine(
  routes: ZeroDefectRouteRecord[],
  query: Record<string, unknown>,
): string | null {
  const department = text(query.department)
  const line = text(query.line)
  if (!department || !line) return null

  const factoryCode = resolveWorkOrderFactoryCodeFromLabel(department, routes.map(asWorkOrderRoute))
  if (!factoryCode) return null

  const factoryNorm = normalized(factoryCode)
  const pool = routes.filter(
    (route) => normalized(text(route.factoryCode)) === factoryNorm && matchesLine(route, line),
  )
  return pickZeroDefectRouteFromPool(pool, query)
}

/** 按 KBN-06 路由命名约定直接命中（不依赖 sscode 字段是否出现在 /routes JSON）。 */
function resolveZeroDefectRouteIdByConvention(
  routes: ZeroDefectRouteRecord[],
  query: Record<string, unknown>,
): string | null {
  const department = text(query.department)
  const line = text(query.line)
  const shift = ZERO_DEFECT_ROUTE_SHIFT
  if (!department || !line) return null

  const factoryCode = resolveWorkOrderFactoryCodeFromLabel(department, routes.map(asWorkOrderRoute))
  if (!factoryCode) return null

  const expectedIds = [
    `KBN06_${factoryCode}_${line}_${shift}`,
    `KBN06_${factoryCode.toUpperCase()}_${line}_${shift}`,
    // KBN-07 人员资质看板路由（KBN06 前缀的镜像）。
    `KBN07_${factoryCode}_${line}_${shift}`,
    `KBN07_${factoryCode.toUpperCase()}_${line}_${shift}`,
  ].map(normalized)

  const matched = routes.find((route) => expectedIds.includes(normalized(text(route.routeId))))
  return matched ? text(matched.routeId) : null
}

function matchesBase(route: ZeroDefectRouteRecord, selectedBase: unknown): boolean {
  const selected = normalized(selectedBase)
  if (!selected) return true
  return normalized(displayZeroDefectBase(text(route.factoryCode))) === selected
}

/** 制造部 = KBN-02 账套展示名（factoryCode 映射），不含 bigsscode。 */
function matchesDepartment(route: ZeroDefectRouteRecord, selectedDepartment: unknown): boolean {
  return matchesWorkOrderDimension(asWorkOrderRoute(route), 'department', selectedDepartment)
}

/** 车间候选：KBN-06 用 bigsscode；KBN-07 路由目录常把 dept 填在 bigsscode 字段。 */
function routeWorkshopValues(route: ZeroDefectRouteRecord): string[] {
  return unique([
    route.bigsscode,
    route.dept,
    route.mfgDeptName,
    route.departmentName,
    route.department,
  ]).filter((value) => !isAllSegments(value))
}

/** 车间 = 路由 bigsscode / dept；与 KBN-02 快照车间名不一致时不阻断下级级联。 */
function matchesWorkshop(route: ZeroDefectRouteRecord, selectedWorkshop: unknown): boolean {
  const selected = normalized(selectedWorkshop)
  if (!selected) return true
  const workshops = routeWorkshopValues(route)
  if (workshops.length === 0) return true
  return workshops.some((workshop) => normalized(workshop) === selected)
}

/**
 * KBN-02 快照车间（如「南昌包装车间」）与 KBN-07 路由 dept/bigsscode（如「制造三部」）常不一致；
 * 若当前车间无法匹配任何路由，则忽略车间维度，仍展示制程段 / 线体。
 */
function resolveEffectiveWorkshopFilter(
  routes: ZeroDefectRouteRecord[],
  query: Record<string, unknown>,
): string {
  const workshop = text(query.workshop)
  if (!workshop) return ''
  const scoped = filterRoutes(routes, {
    ...copyRecord(query),
    workshop: '',
    process: '',
    processSection: '',
    line: '',
  })
  const matched = scoped.filter((route) => matchesWorkshop(route, workshop))
  return matched.length > 0 ? workshop : ''
}

/** 制程段 = 路由 segcode。 */
function matchesProcess(route: ZeroDefectRouteRecord, selectedProcess: unknown): boolean {
  const selected = normalized(selectedProcess)
  if (!selected) return true
  const process = text(route.segcode)
  if (!process || isAllSegments(process)) return true
  return normalized(process) === selected
}

function matchesLine(route: ZeroDefectRouteRecord, selectedLine: unknown): boolean {
  const selected = normalized(selectedLine)
  if (!selected) return true
  const routeLine = text(route.sscode ?? route.line ?? route.lineCode)
  if (!routeLine || isAllSegments(routeLine)) return true
  return normalized(routeLine) === selected
}

/** UI「白班/晚班」或 DAY/NIGHT → 路由 shiftCode。 */
export function normalizeZeroDefectShiftCode(value: unknown): 'DAY' | 'NIGHT' | '' {
  const raw = text(value)
  const key = normalized(raw)
  if (key === '白班' || key === 'day') return 'DAY'
  if (key === '晚班' || key === 'night') return 'NIGHT'
  return ''
}

export function zeroDefectShiftLabel(value: unknown): string {
  const code = normalizeZeroDefectShiftCode(value) || normalizeZeroDefectShiftCode(text(value).toUpperCase())
  if (code === 'DAY') return '白班'
  if (code === 'NIGHT') return '晚班'
  return text(value)
}

function matchesShift(route: ZeroDefectRouteRecord, selectedShift: unknown): boolean {
  const selected = normalizeZeroDefectShiftCode(selectedShift)
  if (!selected) return true
  return normalized(route.shiftCode) === normalized(selected)
}

function filterRoutes(
  routes: ZeroDefectRouteRecord[],
  query: Record<string, unknown>,
  options: { includeLine?: boolean; includeShift?: boolean; workshop?: string } = {},
): ZeroDefectRouteRecord[] {
  const includeLine = options.includeLine !== false
  const includeShift = options.includeShift !== false
  const workshop = options.workshop ?? resolveEffectiveWorkshopFilter(routes, query)
  return routes.filter((route) =>
    matchesBase(route, query.base)
    && matchesDepartment(route, query.department)
    && matchesWorkshop(route, workshop)
    && matchesProcess(route, query.process ?? query.processSection)
    && (includeLine ? matchesLine(route, query.line) : true)
    && (includeShift ? matchesShift(route, query.shiftCode ?? query.shift) : true),
  )
}

/** 零缺陷看板不按白/晚班拆分数据；路由与 C# ShowChart 一致固定使用 DAY。 */
export const ZERO_DEFECT_ROUTE_SHIFT = 'DAY' as const

/** @deprecated 零缺陷已取消按当前时段切换班别，始终返回 {@link ZERO_DEFECT_ROUTE_SHIFT}。 */
export function resolveZeroDefectDisplayShift(_now = new Date()): 'DAY' | 'NIGHT' {
  return ZERO_DEFECT_ROUTE_SHIFT
}

export function intersectZeroDefectLineOptions(
  registeredLines: string[],
  snapshotLines: string[],
): string[] {
  if (!snapshotLines.length) return unique(registeredLines)
  const registered = new Set(registeredLines.map(normalized))
  const intersected = unique(snapshotLines.filter((line) => registered.has(normalized(line))))
  return intersected.length > 0 ? intersected : unique(registeredLines)
}

export type ZeroDefectOracleCascadeOptions = {
  workshop?: string[]
  process?: string[]
  line?: string[]
  /**
   * KBN-06 自己的账套列表（`GET /ZERO_DEFECT/factories`）。
   *
   * ⚠️ 基地/账套必须用**本看板自己的返回**，不能借 KBN-02 的
   * `WORK_ORDER_ACCOUNT_SETS_BY_BASE`：那是另一看板的账套口径，两个看板的
   * 路由集合/权限范围不同，会互相污染（用户 2026-09-27 指正）。
   * 传空数组/不传时保留路由派生兜底（旧行为）。
   */
  factories?: ReadonlyArray<{ factoryCode: string; displayName: string }>
}

/**
 * KBN-06 自己的账套列表 → 基地 / 账套选项。
 *
 * ⚠️ **账套展示名必须用全仓统一口径**（`accountSetLabelFromFactoryCode`：`factoryCode → 客户表统称`，
 * 与线体族/扣料/中控等看板一致），**不能直接显示后端 `displayName`** ——
 * 后端那是现场短名（`惠州SMT` / `南昌组包` / `南昌荣耀`），与其它看板不一致（用户 2026-09-27 指正）。
 * 表外代号（组包库等）`accountSetLabelFromFactoryCode` 返回 `''` → 自动不下发，与账套可见性收口一致。
 * 基地由 `factoryCode` 派生（`displayZeroDefectBase`）。
 */
function nativeAccountOptions(
  factories: ReadonlyArray<{ factoryCode: string; displayName: string }>,
  query: Record<string, unknown>,
): Pick<DashboardFilterOptions, 'base' | 'department'> {
  const usable = factories
    .map((item) => ({
      factoryCode: text(item.factoryCode),
      label: accountSetLabelFromFactoryCode(text(item.factoryCode)),
    }))
    .filter((item) => item.factoryCode && item.label)
  const bases = unique(usable.map((item) => displayZeroDefectBase(item.factoryCode)))
  const base = text(query.base)
  const department = base
    ? unique(
        usable
          .filter((item) => normalized(displayZeroDefectBase(item.factoryCode)) === normalized(base))
          .map((item) => item.label),
      )
    : []
  return { base: bases, department }
}

function intersectRegisteredZeroDefectLines(registered: string[], candidates: string[]): string[] {
  const candidateLines = unique(candidates)
  if (!candidateLines.length) return []
  if (!registered.length) return candidateLines
  const registeredSet = new Set(registered.map(normalized))
  return candidateLines.filter((line) => registeredSet.has(normalized(line)))
}

function resolveZeroDefectLineOptions(
  routes: ZeroDefectRouteRecord[],
  query: Record<string, unknown>,
  oracle: ZeroDefectOracleCascadeOptions,
): string[] {
  const process = text(query.process)
  if (!process) return []

  const department = text(query.department)
  const registered = department ? listRegisteredZeroDefectLines(routes, department) : []
  const oracleLines = unique(oracle.line || [])
  if (oracleLines.length > 0) {
    return intersectRegisteredZeroDefectLines(registered, oracleLines)
  }

  const routeLines = unique(cascadeZeroDefectFilterOptions(routes, query, oracle.factories).line || [])
  return registered.length > 0
    ? intersectZeroDefectLineOptions(registered, routeLines)
    : routeLines
}

/** Merge Oracle TBLSS discovery (C# GetDept/GetFac/GetLine) over route-catalog fallbacks. */
export function mergeZeroDefectOracleCascade(
  routes: ZeroDefectRouteRecord[],
  query: Record<string, unknown> = {},
  oracle: ZeroDefectOracleCascadeOptions = {},
): DashboardFilterOptions {
  const routeOptions = cascadeZeroDefectFilterOptions(routes, query, oracle.factories)
  const workshop = oracle.workshop?.length ? unique(oracle.workshop) : routeOptions.workshop
  const process = oracle.process?.length ? unique(oracle.process) : routeOptions.process
  return {
    ...routeOptions,
    workshop,
    process,
    line: resolveZeroDefectLineOptions(routes, query, oracle),
  }
}

export function cascadeZeroDefectFilterOptions(
  routes: ZeroDefectRouteRecord[],
  query: Record<string, unknown> = {},
  factories: ReadonlyArray<{ factoryCode: string; displayName: string }> = [],
): DashboardFilterOptions {
  const native = factories.length > 0 ? nativeAccountOptions(factories, query) : null
  const workOrderRoutes = routes.map(asWorkOrderRoute)
  const accountOptions = cascadeWorkOrderFilterOptions(workOrderRoutes, query)
  const afterBase = filterRoutes(routes, { base: query.base, department: '', workshop: '', process: '' })
  const afterDepartment = filterRoutes(routes, { ...copyRecord(query), workshop: '', process: '', line: '' })
  const afterWorkshop = filterRoutes(routes, { ...copyRecord(query), process: '', line: '', shiftCode: '' })
  const lineRoutes = filterRoutes(routes, { ...copyRecord(query), line: '', shiftCode: '' }, { includeShift: false })
  const routeBases = unique(routes.map((route) => displayZeroDefectBase(text(route.factoryCode))))

  return {
    // 有本看板自己的账套列表时优先用它（基地由 factoryCode 派生）；否则退回路由派生。
    base: native?.base?.length
      ? native.base
      : accountOptions.base?.length ? accountOptions.base : routeBases,
    department: native
      ? native.department
      : accountOptions.department?.length
        ? accountOptions.department
        : filterCanonicalAccountSetLabels(
            unique(
              afterBase.map((route) => workOrderDimensionValues(asWorkOrderRoute(route), 'department')[0]),
            ),
          ),
    workshop: unique(afterDepartment.flatMap((route) => routeWorkshopValues(route))),
    process: unique(afterWorkshop.map((route) => text(route.segcode)))
      .filter((value) => !isAllSegments(value)),
    line: unique(lineRoutes.map((route) => text(route.sscode)))
      .filter((value) => !isAllSegments(value)),
  }
}

/** Portal / 看板未指定节拍时的默认时长（分钟）。 */
export const DEFAULT_ZERO_DEFECT_TAKT_MINUTES = '10'

/** @deprecated 零缺陷 Portal 不再展示或切换班别。 */
export const ZERO_DEFECT_SHIFT_OPTIONS = [] as const

export function resolveZeroDefectShiftOptions(
  _routes: ZeroDefectRouteRecord[],
  _query: Record<string, unknown> = {},
): string[] {
  return []
}

export function defaultZeroDefectTaktMinutes(value: unknown): string {
  const trimmed = String(value ?? '').trim()
  return trimmed === '5' || trimmed === '10' ? trimmed : DEFAULT_ZERO_DEFECT_TAKT_MINUTES
}

export type ZeroDefectFilterSyncOptions = {
  /** 为 true 时在缺省情况下自动选中首项（仅测试/兼容旧行为）；Portal 面板应设为 false。 */
  autoFill?: boolean
  /** Oracle TBLSS 级联选项；校验 workshop/process/line 时与路由目录合并。 */
  oracle?: ZeroDefectOracleCascadeOptions
  /**
   * 「只允许清下游」白名单：这些键上**已经有的非空值不得被清掉或改掉**。
   *
   * ── 为什么需要它（现场缺陷）──────────────────────────────────────────
   * 本函数原来的语义是「拿当前候选集校验每个已选值，对不上就清空」。
   * 但候选集是**异步**来的：Oracle 级联选项（`oracle`）与路由目录都可能还在刷新中，
   * 此刻拿到的可能是**上一级**算出来的候选。于是用户明明刚点中的上级，
   * 因为不在“当下的候选集”里就被静默清空 —— 表现为「选完第 N 行，上面几行被清回占位文本、
   * 确认按钮永远灰着」，而界面不报任何错。
   *
   * 慢设备（现场 Chromium 70/73）上异步响应相对点击更晚，命中概率高；
   * 快设备上候选恰好已就位 ⇒ 不复现。这与现场「同一份包在 Chrome 153 上不犯」的观察吐合。
   *
   * ⇒ Portal 在**用户主动改值**的路径上传入「changedKey + 它在级联链上的全部祖先」：
   *   这些值只能由用户自己改，或由 clear*Descendants（清下游）清掉，
   *   **不能由一个可能过期的候选集间接决定**。
   *
   * 语义边界：白名单只保护**非空值**。空值仍会按 autoFill / 正常逻辑填充 ——
   * 即「不许拿走用户已有的东西」，不是「不许填」。
   */
  preserveKeys?: readonly string[]
}

function isOracleCascadeValue(
  oracle: ZeroDefectOracleCascadeOptions | undefined,
  field: 'workshop' | 'process' | 'line',
  value: string,
): boolean {
  if (!oracle) return false
  const list = oracle[field]
  if (!list?.length || !value) return false
  return list.some((item) => normalized(item) === normalized(value))
}

function mergedCascadeOptions(
  routes: ZeroDefectRouteRecord[],
  query: Record<string, unknown>,
  oracle?: ZeroDefectOracleCascadeOptions,
): DashboardFilterOptions {
  return mergeZeroDefectOracleCascade(routes, query, oracle ?? {})
}

/** 校验并清理无效级联值，不自动帮用户预选。 */
export function sanitizeZeroDefectFilterValues(
  routes: ZeroDefectRouteRecord[],
  values: Record<string, string>,
  oracle: ZeroDefectOracleCascadeOptions = {},
  /** 见 ZeroDefectFilterSyncOptions.preserveKeys —— 「只允许清下游」。 */
  preserveKeys: readonly string[] = [],
): Record<string, string> {
  return syncZeroDefectFilterValues(routes, values, { autoFill: false, oracle, preserveKeys })
}

export function syncZeroDefectFilterValues(
  routes: ZeroDefectRouteRecord[],
  values: Record<string, string>,
  options: ZeroDefectFilterSyncOptions = {},
): Record<string, string> {
  if (!routes.length) return values

  routes = enrichZeroDefectRoutes(routes)

  const autoFill = options.autoFill === true
  const oracle = options.oracle
  // 「只允许清下游」：这些键上已有的非空值一律保留（见 preserveKeys 的注释）。
  const preserved = new Set(options.preserveKeys ?? [])
  const canBlank = (key: string) => !preserved.has(key)
  const factories = oracle?.factories ?? []
  const bases = cascadeZeroDefectFilterOptions(routes, {}, factories).base || []
  let base = values.base?.trim() || ''
  if (base && canBlank('base') && !bases.some((item) => normalized(item) === normalized(base))) {
    base = ''
  }
  if (!base && autoFill) {
    base = bases[0] || ''
  }

  const afterBase = { ...copyRecord(values), base }
  const departments = cascadeZeroDefectFilterOptions(routes, afterBase, factories).department || []
  let department = values.department?.trim() || ''
  if (
    department
    && canBlank('department')
    && !departments.some((item) => normalized(item) === normalized(department))
  ) {
    department = ''
  }
  if (!department && autoFill) {
    department = departments[0] || ''
  }

  const afterDepartment = { ...afterBase, department }
  const workshopOptions = mergedCascadeOptions(routes, afterDepartment, oracle).workshop || []
  let workshop = values.workshop?.trim() || ''
  if (
    workshop
    && canBlank('workshop')
    && !workshopOptions.some((item) => normalized(item) === normalized(workshop))
    && !isOracleCascadeValue(oracle, 'workshop', workshop)
  ) {
    workshop = ''
  }
  if (!workshop && autoFill && workshopOptions.length === 1) {
    workshop = workshopOptions[0]
  }

  const afterWorkshop = { ...afterDepartment, workshop }
  const processOptions = mergedCascadeOptions(routes, afterWorkshop, oracle).process || []
  let process = values.process?.trim() || ''
  if (
    process
    && canBlank('process')
    && !processOptions.some((item) => normalized(item) === normalized(process))
    && !isOracleCascadeValue(oracle, 'process', process)
  ) {
    process = ''
  }
  if (!process && autoFill && processOptions.length === 1) {
    process = processOptions[0]
  }

  const afterProcess = { ...afterWorkshop, process }
  const lineOptions = mergedCascadeOptions(routes, afterProcess, oracle).line || []
  let line = values.line?.trim() || ''
  if (
    line
    && canBlank('line')
    && !lineOptions.some((item) => normalized(item) === normalized(line))
    && !isRegisteredZeroDefectLine(routes, department, line)
  ) {
    line = ''
  }
  if (!line && autoFill && lineOptions.length > 0) {
    line = lineOptions[0]
  }

  const afterLine = { ...afterProcess, line }

  const taktMinutes = values.taktMinutes?.trim()
    ? defaultZeroDefectTaktMinutes(values.taktMinutes)
    : ''

  return {
    ...afterLine,
    base,
    department,
    line,
    workshop,
    process,
    taktMinutes,
    processSectionDisplay: resolveZeroDefectProcessSectionDisplay({ ...afterLine, line, process }),
  }
}

/** Portal 只读「制程段」展示：线体选定后回显当前生产车间 (segcode)。 */
export function resolveZeroDefectProcessSectionDisplay(values: Record<string, string>): string {
  if (!text(values.line)) return ''
  return text(values.process)
}

/** Portal 级联顺序（与 C# 登录链 factory→dept→fac→sscode 对应）。 */
export const ZERO_DEFECT_FILTER_CASCADE = [
  'base',
  'department',
  'workshop',
  'process',
  'line',
  'taktMinutes',
] as const

/** 零缺陷看板进入预览/全屏前必须完整选择的五级筛选（节拍 optional）。 */
export const ZERO_DEFECT_REQUIRED_FILTER_KEYS = [
  'base',
  'department',
  'workshop',
  'process',
  'line',
] as const

const ZERO_DEFECT_REQUIRED_FILTER_LABELS: Record<(typeof ZERO_DEFECT_REQUIRED_FILTER_KEYS)[number], string> = {
  base: '基地',
  department: '账套',
  workshop: '制造部',
  process: '生产车间',
  line: '线体',
}

export function listMissingZeroDefectRequiredFilters(
  values: Record<string, string | undefined>,
): string[] {
  return ZERO_DEFECT_REQUIRED_FILTER_KEYS
    .filter((key) => !text(values[key]))
    .map((key) => ZERO_DEFECT_REQUIRED_FILTER_LABELS[key])
}

function pickZeroDefectRouteFromPool(
  routePool: ZeroDefectRouteRecord[],
  query: Record<string, unknown>,
): string | null {
  if (routePool.length === 0) return null

  // 不按白/晚班拆分：同一线体固定命中 DAY 路由（对齐 C# shiftdes=DAY）。
  let pool = routePool.filter(
    (route) => normalized(route.shiftCode) === normalized(ZERO_DEFECT_ROUTE_SHIFT),
  )
  if (pool.length === 0) pool = routePool

  const selectedLine = text(query.line)
  if (selectedLine) {
    pool = pool.filter((route) => matchesLine(route, selectedLine))
    if (pool.length === 0) return null
  } else {
    const distinctLines = unique(pool.map((route) => text(route.sscode)))
      .filter((line) => line && !isAllSegments(line))
    if (distinctLines.length > 1) {
      const pick = distinctLines[0]
      pool = pool.filter((route) => normalized(text(route.sscode)) === normalized(pick))
    }
  }

  if (pool.length === 1) return text(pool[0].routeId) || null

  const dayRoute = pool.find(
    (route) => normalized(route.shiftCode) === normalized(ZERO_DEFECT_ROUTE_SHIFT),
  )
  if (dayRoute) return text(dayRoute.routeId) || null

  return text(pool[0]?.routeId) || null
}

/**
 * 组装零缺陷 Portal → 看板 query（含 routeId、默认节拍）。
 * 班别不参与筛选；routeId 固定解析为 DAY 路由。
 */
export function buildZeroDefectPortalQuery(
  routes: ZeroDefectRouteRecord[],
  values: Record<string, string>,
  oracle: ZeroDefectOracleCascadeOptions = {},
): Record<string, string> {
  const synced = sanitizeZeroDefectFilterValues(routes, values, oracle)
  const routeId = resolveZeroDefectRouteId(routes, synced)
  const { processSectionDisplay: _display, ...queryFields } = synced
  return {
    ...queryFields,
    ...(routeId ? { routeId } : {}),
    taktMinutes: defaultZeroDefectTaktMinutes(synced.taktMinutes),
  }
}

export function resolveZeroDefectRouteId(
  routes: ZeroDefectRouteRecord[],
  query: Record<string, unknown> = {},
): string | null {
  if (!routes.length) return null
  routes = enrichZeroDefectRoutes(routes)

  const requestedRouteId = text(query.routeId)
  const selectedLine = text(query.line)
  const selectedDepartment = text(query.department)
  if (requestedRouteId) {
    const exact = routes.find((route) => text(route.routeId) === requestedRouteId)
    if (exact) {
      const lineMatches = !selectedLine || matchesLine(exact, selectedLine)
      const departmentMatches = !selectedDepartment || matchesDepartment(exact, selectedDepartment)
      if (lineMatches && departmentMatches) {
        return text(exact.routeId)
      }
    }
  }

  const conventionMatch = resolveZeroDefectRouteIdByConvention(routes, query)
  if (conventionMatch) return conventionMatch

  const factoryMatch = resolveZeroDefectRouteIdByFactoryLine(routes, query)
  if (factoryMatch) return factoryMatch

  const strictCandidates = filterRoutes(routes, {
    base: query.base,
    department: query.department,
    workshop: query.workshop,
    process: query.process ?? query.processSection,
    line: query.line,
  })
  const strictMatch = pickZeroDefectRouteFromPool(strictCandidates, query)
  if (strictMatch) return strictMatch

  const relaxedCandidates = filterRoutes(routes, {
    base: query.base,
    department: query.department,
    line: query.line,
  })
  return pickZeroDefectRouteFromPool(relaxedCandidates, query)
}
