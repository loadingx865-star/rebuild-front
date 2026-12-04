/**
 * KBN-08 关键岗位人员看板 Portal 筛选。
 *
 * 层级：基地 → 账套（factoryCode）→ 制造部（Oracle TBLSS.BIGSSCODE 全部大线）→ 车间 / 制程段 → 日期
 */

import { accountSetValuesForRoute, routeMatchesAccountSetLabel } from './accountSetCatalog.ts'
import { fetchDashboardCatalogEntry } from './dashboardCatalog'
import { fetchDashboardRoutesResult, type DashboardRouteRecord } from './dashboardSnapshots'
import {
  displayWorkOrderAccountSetLabel,
  resolveWorkOrderFactoryCodeFromLabel,
} from './kbn02WorkOrderPortalFilters'
import type { DashboardFilterOptions } from '@/types/filterOptions'
import { isMockDataSource } from '@/api/mock/mode'

export const KEY_PERSONNEL_ATTENDANCE_BACKEND_CODE = 'KEY_POSITION_ATTENDANCE'
export const KEY_PERSONNEL_ATTENDANCE_PORTAL_CODE = 'key_personnel_attendance'

export const KBN08_CASCADE_FIELDS = [
  'base',
  'accountSet',
  'department',
  'workshop',
  'processSection',
] as const

/**
 * 南昌基地账套展示名（与客户《筛选项统一.xlsx》一致，不含组包库）。
 */
export const KBN08_NANCHANG_ACCOUNT_SET_ORDER = [
  '南昌-制造-制造一部',
  '南昌-制造-制造二部',
  '南昌-制造-制造三部',
  '南昌-制造-制造五部',
  '南昌-制造-制造六部',
] as const

/** factoryCode / C# 连接名 → Portal 账套展示名 */
export const KBN08_ACCOUNT_SET_LABELS: Record<string, string> = {
  lct_mes01: '惠州-制造-制造一部【二期4楼】',
  lct_mesprod: '惠州-制造-制造一部【二期2&3楼】',
  lct_mes05: '惠州-制造-制造五部',
  lct_messmt: '惠州-制造-制造三部【二期】',
  lct_mes3hsmt: '惠州-制造-制造三部【三期】',
  lct_mesncsmt: '南昌-制造-制造一部',
  lct_mesnchw: '南昌-制造-制造二部',
  'oracle-nc-xm-mesncmistb': '南昌-制造-制造三部',
  lct_mesncshr: '南昌-制造-制造五部',
  /**
   * ⚠️ 2026-09-29 修正：原先写的是旧仓名「南昌-制造-三星库」，与其它三处口径矛盾：
   *   · `smtPortalFilters.SMT_ACCOUNT_SET_LABELS.lct_mesncksg` = 南昌-制造-制造六部（全仓统一口径）
   *   · 本文件 `KBN08_ACCOUNT_SET_ALIASES['南昌制造六部']` = LCT_MESNCKSG（别名表自认就是六部）
   *   · `KBN08_KBN02_DEPARTMENT_BY_FACTORY.lct_mesncksg` = 南昌制造六部
   *   · `KBN08_NANCHANG_ACCOUNT_SET_ORDER`（本看板南昌下拉的期望值）含六部
   * 而且「三星库」**不在客户《筛选项统一.xlsx》的 12 条内** → 会被 Portal 账套可见性收口
   * （`key_personnel_attendance: 'accountSet'`）整条丢掉，现场表现为南昌下拉**根本没有六部**
   * （实测 KBN-08 路由目录不含 `sourceSystemCode`，所以统一口径不会前来救场）。
   * 旧名仍保留为别名（见 `KBN08_ACCOUNT_SET_ALIASES`），历史链接照旧解析。
   */
  lct_mesncksg: '南昌-制造-制造六部',
  'oracle-nc-ssx-mesnc': '南昌-制造-制造六部',
}

/** 旧后端仍登记 LCT_MESNC（组包 Oracle）时，Portal 统一展示为南昌-制造-制造三部。 */
const KBN08_LEGACY_FACTORY_ACCOUNT_SET: Record<string, string> = {
  lct_mesnc: '南昌-制造-制造三部',
}

const KBN08_CANONICAL_FACTORY_CODE: Record<string, string> = {
  lct_mesnc: 'oracle-nc-xm-mesncmistb',
}

function isPackagingAccountSetLabel(label: string): boolean {
  return label.includes('组包')
}

function displayKbn08AccountSetLabel(factoryCode: string): string {
  const key = normalized(factoryCode)
  if (KBN08_ACCOUNT_SET_LABELS[key]) return KBN08_ACCOUNT_SET_LABELS[key]
  if (KBN08_LEGACY_FACTORY_ACCOUNT_SET[key]) return KBN08_LEGACY_FACTORY_ACCOUNT_SET[key]
  const fallback = displayWorkOrderAccountSetLabel(factoryCode)
  return isPackagingAccountSetLabel(fallback) ? '南昌-制造-制造三部' : fallback
}

function canonicalKbn08FactoryCode(factoryCode: string): string {
  const key = normalized(factoryCode)
  if (KBN08_CANONICAL_FACTORY_CODE[key]) return KBN08_CANONICAL_FACTORY_CODE[key]
  if (key === 'oracle-nc-xm-mesncmistb') return 'oracle-nc-xm-mesncmistb'
  if (key === 'oracle-nc-ssx-mesnc') return 'oracle-nc-ssx-mesnc'
  if (key.startsWith('lct_')) return key.toUpperCase()
  return factoryCode
}

function factoryCodesForAccountSetLabel(label: string): string[] {
  const resolved = resolveKeyPersonnelAttendanceFactoryCodeFromLabel(label)
  if (!resolved) return []
  const codes = new Set<string>([
    normalized(resolved),
    normalized(canonicalKbn08FactoryCode(resolved)),
  ])
  /**
   * ⚠️ 同一制造部在不同环境可能返回**两套代号**（`LCT_*` 与 `oracle-*`），
   * 见 `smtPortalFilters.ts` 同名说明：如「南昌-制造-制造六部」同时是
   * `lct_mesncksg`（现场 C# 连接名）与 `oracle-nc-ssx-mesnc`（MES_ORACLE 源库名）的展示名。
   *
   * 只按 `resolved` 单代号匹配，会让**另一个代号的路由选不中** → 选中六部后级联/路由解析失败。
   * 所以把展示名相同的代号全部并入（2026-09-29 修：KBN-08 路由目录里六部就是 `LCT_MESNCKSG`，
   * 而别名表当时把它归给了 `oracle-nc-ssx-mesnc`）。
   */
  const target = normalized(label)
  for (const [factoryCode, displayName] of Object.entries(KBN08_ACCOUNT_SET_LABELS)) {
    if (normalized(displayName) === target) codes.add(normalized(factoryCode))
  }
  // 示例客户侧旧名（南昌-制造-示例客户库）已由别名表解析为 oracle-nc-xm-mesncmistb，展示名统一后
  // 下拉与路由展示名都不含「示例客户」，includes('示例客户') 分支恒为假，仅作历史手输兜底保留。
  if (normalized(resolved) === 'oracle-nc-xm-mesncmistb' || normalized(label).includes('示例客户')) {
    codes.add('lct_mesnc')
  }
  return [...codes]
}

/** 历史/简写账套名 → factoryCode */
const KBN08_ACCOUNT_SET_ALIASES: Record<string, string> = {
  南昌smt: 'LCT_MESNCSMT',
  '南昌 smt': 'LCT_MESNCSMT',
  南昌荣耀: 'LCT_MESNCSHR',
  南昌基地制造一部: 'LCT_MESNCSMT',
  南昌基地制造二部: 'LCT_MESNCHW',
  南昌基地制造三部: 'ORACLE-NC-XM-MESNCMISTB',
  南昌基地制造五部: 'LCT_MESNCSHR',
  南昌制造六部: 'LCT_MESNCKSG',
  // ⚠️ 2026-09-29：KBN-08 路由目录里六部的 factoryCode 就是 LCT_MESNCKSG
  // （现场 C# 连接名；`oracle-nc-ssx-mesnc` 是同账套的 MES_ORACLE 源库名，两套并存）。
  // 这里以现场代号为主，另一个代号由 `factoryCodesForAccountSetLabel` 并入匹配集。
  '南昌-制造-制造六部': 'LCT_MESNCKSG',
  // 旧仓名（LCT_MESNCKSG 的历史展示名）：2026-09-29 起展示名统一为「南昌-制造-制造六部」，
  // 这里保留别名，让历史链接 / 已保存筛选值照旧解析回同一 factoryCode。
  '南昌-制造-三星库': 'LCT_MESNCKSG',
  南昌组包: 'ORACLE-NC-XM-MESNCMISTB',
  '南昌-制造-组包库': 'ORACLE-NC-XM-MESNCMISTB',
  // 旧「库」名保留为别名（键须小写，查询侧已 normalized），旧链接仍解析回同一 factoryCode。
  '南昌-制造-smt库': 'LCT_MESNCSMT',
  '南昌-制造-华为库': 'LCT_MESNCHW',
  '南昌-制造-示例客户库': 'ORACLE-NC-XM-MESNCMISTB',
  '南昌-制造-荣耀库': 'LCT_MESNCSHR',
  // 惠州侧展示名统一为《筛选项统一.xlsx》后保留的旧展示名（键须小写，查询侧已 normalized）。
  '惠州-制造-制造一部': 'LCT_MES01',
  '惠州-制造-制造三部': 'LCT_MESProd',
  '惠州-制造-smt库': 'LCT_MESSMT',
  '惠州3号楼smt': 'LCT_MES3HSMT',
}

/** KBN-02 车间发现：factoryCode → KBN-02 路由「制造部/账套」维度（与 WORK_ORDER_WIP_GENERAL 路由目录一致）。 */
const KBN08_KBN02_DEPARTMENT_BY_FACTORY: Record<string, string> = {
  lct_mesncsmt: '南昌SMT',
  lct_mesnchw: '南昌基地制造二部',
  lct_mesncshr: '南昌荣耀',
  lct_mesncksg: '南昌制造六部',
  'oracle-nc-xm-mesncmistb': '南昌组包',
  lct_mesnc: '南昌组包',
}

/**
 * 与后端 kanban.kbn08.routes 配置保持一致。当运行中的 JVM 尚未部署
 * GET /routes 时，在 catalog 确认 KBN-08 已启用后作为路由发现回退。
 */
export const KBN08_REGISTERED_ROUTES: KeyPersonnelAttendanceRouteRecord[] = [
  { routeId: 'KBN08_HZ_MD1', factoryCode: 'LCT_MES01', mfgDeptName: '制造一部', businessDateInt: 20260813 },
  { routeId: 'KBN08_HZ_MD3', factoryCode: 'LCT_MESProd', mfgDeptName: '制造一部', businessDateInt: 20260813 },
  { routeId: 'KBN08_HZ_MD5', factoryCode: 'LCT_MES05', mfgDeptName: '制造五部', businessDateInt: 20260813 },
  { routeId: 'KBN08_HZ_SMT', factoryCode: 'LCT_MESSMT', mfgDeptName: '制造六部', businessDateInt: 20260813 },
  { routeId: 'KBN08_HZ_3H_SMT', factoryCode: 'LCT_MES3HSMT', mfgDeptName: '制造三部', businessDateInt: 20260813 },
  { routeId: 'KBN08_NC_MFG3', factoryCode: 'oracle-nc-xm-mesncmistb', mfgDeptName: '制造三部', businessDateInt: 20260813 },
  { routeId: 'KBN08_NC_MFG4', factoryCode: 'oracle-nc-xm-mesncmistb', mfgDeptName: '制造四部', businessDateInt: 20260813 },
  { routeId: 'KBN08_NC_PKG', factoryCode: 'oracle-nc-xm-mesncmistb', mfgDeptName: '包装部', businessDateInt: 20260813 },
  { routeId: 'KBN08_NC_SHR', factoryCode: 'LCT_MESNCSHR', mfgDeptName: '制造五部', businessDateInt: 20260813 },
  { routeId: 'KBN08_NC_SMT', factoryCode: 'LCT_MESNCSMT', mfgDeptName: '制造六部', businessDateInt: 20260813 },
  { routeId: 'KBN08_NC_SMT_M1', factoryCode: 'LCT_MESNCSMT', mfgDeptName: '制造一部', businessDateInt: 20260813 },
  { routeId: 'KBN08_NC_SMT_M1B2', factoryCode: 'LCT_MESNCSMT', mfgDeptName: '制造一部二科', businessDateInt: 20260813 },
  { routeId: 'KBN08_NC_SMT_M2', factoryCode: 'LCT_MESNCSMT', mfgDeptName: '制造二部', businessDateInt: 20260813 },
  { routeId: 'KBN08_NC_HW', factoryCode: 'LCT_MESNCHW', mfgDeptName: '制造二部', businessDateInt: 20260813 },
  { routeId: 'KBN08_NC_KSG', factoryCode: 'LCT_MESNCKSG', mfgDeptName: '制造六部', businessDateInt: 20260813 },
]

export type KeyPersonnelAttendanceRouteRecord = {
  routeId: string
  factoryCode?: unknown
  mfgDeptName?: unknown
  bigsscode?: unknown
  businessDateInt?: unknown
  businessDate?: unknown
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

const BASE_LABELS: Record<string, string> = {
  lct_mesncsmt: '南昌',
  lct_mesnchw: '南昌',
  lct_mesncshr: '南昌',
  lct_mesncksg: '南昌',
  'oracle-nc-xm-mesncmistb': '南昌',
  'oracle-nc-ssx-mesnc': '南昌',
  lct_messmt: '惠州',
  lct_mes3hsmt: '惠州',
  lct_mesprod: '惠州',
  lct_mes01: '惠州',
  lct_mes05: '惠州',
  hz: '惠州',
  nc: '南昌',
}

function displayBase(factoryCode: string): string {
  const key = normalized(factoryCode)
  if (!key) return ''
  if (BASE_LABELS[key]) return BASE_LABELS[key]
  if (key.includes('mesnc') || key === 'nc') return '南昌'
  if (key.includes('lct_mes') || key === 'hz') return '惠州'
  return factoryCode
}

function routeDepartment(route: KeyPersonnelAttendanceRouteRecord): string {
  return text(route.bigsscode ?? route.mfgDeptName ?? route.departmentName ?? route.department)
}

/**
 * 账套维度值函数（第 0 位 = 客户《筛选项统一.xlsx》统称）。
 *
 * 选项产出（`orderedAccountSetOptions` / `cascadeKeyPersonnelAttendanceFilterOptions`
 * 的 `accountSet`）与路由匹配（`matchesAccountSet`）都走这里 —— 一处即两端一致。
 * 统称由后端 `sourceSystemCode` 解析（表外 code 返回 `''`，`unique()` 会把空值丢掉，
 * 「表外不显示」由此自动成立）；`KBN08_ACCOUNT_SET_LABELS` 等历史映射仍留作别名，
 * 保证历史链接、旧后端值与已渲染数据照旧解析（见 `accountSetCatalog.ts` 文件头）。
 */
function routeAccountSetValues(route: KeyPersonnelAttendanceRouteRecord): string[] {
  const legacyValues = [displayKbn08AccountSetLabel(text(route.factoryCode))]
  // 表外 code（组包库 / `_STANDBY`）整条不下发，不回落旧展示名（见 accountSetCatalog.ts）。
  return accountSetValuesForRoute(route, legacyValues)
}

function routeAccountSet(route: KeyPersonnelAttendanceRouteRecord): string {
  return routeAccountSetValues(route)[0] || ''
}

/** 账套展示名 → MES factoryCode（供 KBN-08 路由匹配与 KBN-02 车间级联）。 */
export function resolveKeyPersonnelAttendanceFactoryCodeFromLabel(label: string): string {
  const trimmed = text(label)
  if (!trimmed) return ''
  const alias = KBN08_ACCOUNT_SET_ALIASES[normalized(trimmed)]
  if (alias) return canonicalKbn08FactoryCode(alias)
  for (const [factoryCode, displayName] of Object.entries(KBN08_ACCOUNT_SET_LABELS)) {
    if (normalized(displayName) === normalized(trimmed)) {
      return canonicalKbn08FactoryCode(factoryCode)
    }
  }
  for (const [factoryCode, displayName] of Object.entries(KBN08_LEGACY_FACTORY_ACCOUNT_SET)) {
    if (normalized(displayName) === normalized(trimmed)) {
      return canonicalKbn08FactoryCode(factoryCode)
    }
  }
  const fromWorkOrder = resolveWorkOrderFactoryCodeFromLabel(trimmed)
  return canonicalKbn08FactoryCode(fromWorkOrder)
}

function orderedAccountSetOptions(
  routes: KeyPersonnelAttendanceRouteRecord[],
  base: string,
): string[] {
  const available = unique(
    routes
      .filter((route) => matchesBase(route, base))
      .map((route) => routeAccountSet(route))
      .filter((label) => !isPackagingAccountSetLabel(label)),
  )
  if (normalized(base) !== '南昌') {
    return available.sort((left, right) => left.localeCompare(right, 'zh-CN'))
  }
  const canonical = KBN08_NANCHANG_ACCOUNT_SET_ORDER.filter((label) => available.includes(label))
  const extras = available.filter((label) => !KBN08_NANCHANG_ACCOUNT_SET_ORDER.includes(label as typeof KBN08_NANCHANG_ACCOUNT_SET_ORDER[number]))
  return [...canonical, ...extras]
}

function matchesBase(route: KeyPersonnelAttendanceRouteRecord, selectedBase: unknown): boolean {
  const selected = normalized(selectedBase)
  if (!selected) return true
  return normalized(displayBase(text(route.factoryCode))) === selected
}

function matchesAccountSet(
  routes: KeyPersonnelAttendanceRouteRecord[],
  route: KeyPersonnelAttendanceRouteRecord,
  selectedAccountSet: unknown,
): boolean {
  const selected = text(selectedAccountSet)
  if (!selected) return true
  // 先按统称整串比对（与 routeAccountSetValues 第 0 位同源，口径一致）。
  if (routeMatchesAccountSetLabel(route, selected)) return true
  const factoryCodes = factoryCodesForAccountSetLabel(selected)
  if (factoryCodes.length === 0) {
    return routeAccountSetValues(route).some((value) => normalized(value) === normalized(selected))
  }
  return factoryCodes.includes(normalized(text(route.factoryCode)))
}

function matchesDepartment(route: KeyPersonnelAttendanceRouteRecord, selectedDepartment: unknown): boolean {
  const selected = normalized(selectedDepartment)
  if (!selected) return true
  return normalized(routeDepartment(route)) === selected
}

function filterRoutes(
  routes: KeyPersonnelAttendanceRouteRecord[],
  query: Record<string, unknown>,
): KeyPersonnelAttendanceRouteRecord[] {
  return routes.filter((route) =>
    matchesBase(route, query.base)
    && matchesAccountSet(routes, route, query.accountSet)
    && matchesDepartment(route, query.department),
  )
}

/** KBN-02 车间级联仍使用 KBN-02 账套别名匹配 WORK_ORDER 路由。 */
export function toKeyPersonnelAttendanceWorkOrderQuery(
  values: Record<string, string>,
): Record<string, string> {
  const accountSet = values.accountSet?.trim() || values.department?.trim() || ''
  const factoryCode = resolveKeyPersonnelAttendanceFactoryCodeFromLabel(accountSet)
  const kbn02Department = KBN08_KBN02_DEPARTMENT_BY_FACTORY[normalized(factoryCode)]
    || (factoryCode ? displayWorkOrderAccountSetLabel(factoryCode) : accountSet)
  return {
    ...values,
    department: kbn02Department || accountSet,
  }
}

export function cascadeKeyPersonnelAttendanceFilterOptions(
  routes: KeyPersonnelAttendanceRouteRecord[],
  query: Record<string, unknown> = {},
): DashboardFilterOptions {
  const afterBase = routes.filter((route) => matchesBase(route, query.base))
  const base = text(query.base)
  return {
    base: unique(routes.map((route) => displayBase(text(route.factoryCode)))),
    accountSet: base ? orderedAccountSetOptions(routes, base) : unique(afterBase.map((route) => routeAccountSet(route))),
    /** 制造部候选项仅来自 Oracle TBLSS；路由目录中的 mfgDeptName 不参与下拉。 */
    department: [],
  }
}

export type KeyPersonnelAttendanceOracleCascadeOptions = {
  department?: string[]
  /** 为 true 时表示 Oracle 发现已失败，制造部下拉留空（不用路由兜底）。 */
  discoveryFailed?: boolean
}

/** 当前基地/账套在后端 KBN-08 路由目录中已登记的制造部（BIGSSCODE 或 mfgDeptName）。 */
export function listKeyPersonnelAttendanceRoutableDepartments(
  routes: KeyPersonnelAttendanceRouteRecord[],
  query: Record<string, unknown> = {},
): string[] {
  return unique(
    filterRoutes(routes, { ...query, department: '' }).map(routeDepartment),
  ).sort((left, right) => left.localeCompare(right, 'zh-CN'))
}

/** Oracle TBLSS 中非制造部的大线编码（无 KBN-08 路由，不应出现在下拉）。 */
const KBN08_EXCLUDED_ORACLE_BIGSSCODE = new Set(['ncline'])

function isExcludedOracleBigsscode(value: string): boolean {
  return KBN08_EXCLUDED_ORACLE_BIGSSCODE.has(normalized(value))
}

/** Oracle 大线与 KBN-08 路由取交集；若无交集则回退 Oracle（排除 NCLINE），避免华为/荣耀等账套下拉被清空。 */
export function filterKeyPersonnelAttendanceOracleDepartments(
  routes: KeyPersonnelAttendanceRouteRecord[],
  query: Record<string, unknown>,
  oracleDepartments: string[],
): string[] {
  const oracle = unique(oracleDepartments.filter((department) => !isExcludedOracleBigsscode(department)))
  if (!oracle.length) return []
  const routable = listKeyPersonnelAttendanceRoutableDepartments(routes, query)
  if (!routable.length) return oracle
  const routableKeys = new Set(routable.map(normalized))
  const intersect = oracle.filter((department) => routableKeys.has(normalized(department)))
  if (intersect.length > 0) return intersect
  return oracle
}

/** Oracle TBLSS.BIGSSCODE 发现结果作为制造部下拉唯一来源（不用路由 mfgDeptName 兜底）。 */
export function mergeKeyPersonnelAttendanceOracleCascade(
  routes: KeyPersonnelAttendanceRouteRecord[],
  query: Record<string, unknown> = {},
  oracle: KeyPersonnelAttendanceOracleCascadeOptions = {},
): DashboardFilterOptions {
  const routeOptions = cascadeKeyPersonnelAttendanceFilterOptions(routes, query)
  const department = oracle.discoveryFailed || !oracle.department?.length
    ? []
    : filterKeyPersonnelAttendanceOracleDepartments(routes, query, unique(oracle.department))
  return {
    ...routeOptions,
    department,
  }
}

function pickFirstOption(options: string[] | undefined, preferred: string, fallback?: string): string {
  if (preferred && options?.includes(preferred)) return preferred
  if (options?.length === 1) return options[0]
  if (fallback && options?.includes(fallback)) return fallback
  return options?.[0] || preferred || fallback || ''
}

export function syncKeyPersonnelAttendanceFilterValues(
  routes: KeyPersonnelAttendanceRouteRecord[],
  query: Record<string, unknown> = {},
  /**
   * 「只允许清下游」白名单：这些键上已有的非空值不得被替换或清空。
   *
   * 本函数原来会把 base / accountSet **重新挑选**一遍（`pickFirstOption`）：
   * 当前值不在候选集里时回退到首项或 `惠州`。候选集是路由目录算出来的，
   * 而路由目录可能是在上一级条件下算好的 ⇒ 用户刚选完账套，基地就被换成别的值
   *（现场 v2 记的「选完帐套，基地回退为空」就是这个形状）。
   * 语义边界：白名单只保护**非空值**，空值仍按原逻辑填充。
   */
  preserveKeys: readonly string[] = [],
): Record<string, string> {
  const preserved = new Set(preserveKeys)
  const keepExisting = (key: string, current: string) => preserved.has(key) && Boolean(current)

  const next: Record<string, string> = {}
  const baseOptions = cascadeKeyPersonnelAttendanceFilterOptions(routes, query).base || []
  const currentBase = text(query.base)
  next.base = keepExisting('base', currentBase)
    ? currentBase
    : pickFirstOption(baseOptions, currentBase, baseOptions.includes('惠州') ? '惠州' : baseOptions[0])

  const accountSetOptions = cascadeKeyPersonnelAttendanceFilterOptions(routes, { ...query, base: next.base }).accountSet || []
  const currentAccountSet = text(query.accountSet)
  next.accountSet = keepExisting('accountSet', currentAccountSet)
    ? currentAccountSet
    : pickFirstOption(accountSetOptions, currentAccountSet)

  const preferredDepartment = text(query.department)
  next.department = preferredDepartment

  return next
}

/** 同一账套下匹配到的 KBN-08 路由（不区分制造部）。 */
export function listKeyPersonnelAttendanceRoutesForAccountSet(
  routes: KeyPersonnelAttendanceRouteRecord[],
  query: Record<string, unknown> = {},
): KeyPersonnelAttendanceRouteRecord[] {
  return filterRoutes(routes, { ...query, department: '' })
}

/** Read-only business-date label of the route the current filters resolve to. */
export function resolveKeyPersonnelAttendanceBusinessDateLabel(
  routes: KeyPersonnelAttendanceRouteRecord[],
  query: Record<string, unknown> = {},
): string {
  const routeId = resolveKeyPersonnelAttendanceRouteId(routes, query)
  if (!routeId) return ''
  const route = routes.find((item) => text(item.routeId) === routeId)
  const raw = text(route?.businessDateInt ?? route?.businessDate)
  const digits = raw.replace(/\D/g, '')
  if (digits.length === 8) {
    return `${digits.slice(0, 4)}-${digits.slice(4, 6)}-${digits.slice(6, 8)}`
  }
  return raw
}

export function resolveKeyPersonnelAttendanceRouteId(
  routes: KeyPersonnelAttendanceRouteRecord[],
  query: Record<string, unknown> = {},
): string | null {
  const requestedRouteId = text(query.routeId)
  if (requestedRouteId) {
    const exact = routes.find((route) => text(route.routeId) === requestedRouteId)
    if (exact) return text(exact.routeId)
  }

  const candidates = filterRoutes(routes, query)
  if (candidates.length === 0) return null
  if (candidates.length === 1) return text(candidates[0].routeId)

  const ranked = [...candidates].sort((left, right) => {
    const leftDate = Number(left.businessDateInt ?? left.businessDate ?? 0)
    const rightDate = Number(right.businessDateInt ?? right.businessDate ?? 0)
    if (rightDate !== leftDate) return rightDate - leftDate
    return text(left.routeId).localeCompare(text(right.routeId))
  })
  return text(ranked[0]?.routeId) || null
}

/**
 * Process-section candidates of the current workshop from the snapshot's complete line rows.
 * Older facts without a workshop dimension keep the whole-department list instead of emptying.
 */
export function scopedKeyPersonnelAttendanceProcessSections(
  lines: ReadonlyArray<{ processSection?: string; workshop?: string }>,
  workshop: unknown,
): string[] {
  const selected = text(workshop)
  const supportsWorkshop = lines.some((line) => Boolean(text(line.workshop)))
  const scoped = selected && supportsWorkshop
    ? lines.filter((line) => text(line.workshop) === selected)
    : lines
  return unique(scoped.map((line) => text(line.processSection)))
    .sort((a, b) => a.localeCompare(b, 'zh-CN'))
}

/**
 * Publish the snapshot-derived process sections for one workshop scope. A complete response
 * replaces the previous list; it is never unioned with the previous scope's candidates.
 */
export function mergeKeyPersonnelAttendanceSnapshotOptions(
  routeOptions: DashboardFilterOptions,
  workOrderSnapshotOptions: DashboardFilterOptions = {},
  kbn08ProcessSections: string[] | null = null,
): DashboardFilterOptions {
  const processSection = kbn08ProcessSections === null
    ? routeOptions.processSection
    : unique(kbn08ProcessSections).sort((a, b) => a.localeCompare(b, 'zh-CN'))
  return {
    ...routeOptions,
    workshop: workOrderSnapshotOptions.workshop?.length
      ? workOrderSnapshotOptions.workshop
      : routeOptions.workshop,
    processSection,
  }
}

function isRoutesEndpointMissing(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error ?? '')
  return message.includes('HTTP 404')
    || message.includes('未启用或不可用')
    || message.includes('/routes 接口未部署')
}

function buildKeyPersonnelAttendanceRoutesError(
  catalog: Awaited<ReturnType<typeof fetchDashboardCatalogEntry>>,
): string {
  const backendCode = catalog?.dashboardCode?.trim()
  if (backendCode === 'ZERO_DEFECT_STAFF_QUALIFICATION') {
    return '测试环境看板目录仍将 key_personnel_attendance 映射到 KBN-07（ZERO_DEFECT_STAFF_QUALIFICATION）。请部署含 KBN-08 catalog 映射的后端版本。'
  }
  if (backendCode && backendCode !== KEY_PERSONNEL_ATTENDANCE_BACKEND_CODE) {
    return `看板目录将 key_personnel_attendance 映射到 ${backendCode}，与 KBN-08（KEY_POSITION_ATTENDANCE）不一致。请升级后端 catalog。`
  }
  if (catalog && catalog.moduleActive === false) {
    return '后端未注册 KBN-08 关键岗位人员模块，请核对运行版本与模块装载日志。'
  }
  return `${KEY_PERSONNEL_ATTENDANCE_BACKEND_CODE} 路由接口不可用，且无法从看板目录确认 KBN-08 已启用（moduleActive=${catalog?.moduleActive ?? false}）。请重启后端并确认已注册 listRoutes。`
}

export async function fetchKeyPersonnelAttendanceRoutes(
  forceRefresh = false,
): Promise<DashboardRouteRecord[]> {
  let routesEndpointMissing = false
  try {
    const result = await fetchDashboardRoutesResult(
      KEY_PERSONNEL_ATTENDANCE_BACKEND_CODE, forceRefresh)
    if (result.routes.length > 0) return result.routes
    // This endpoint publishes a complete synchronous catalog. FRESH/empty is authoritative;
    // a legacy backend that does not send the state header is also a complete empty catalog,
    // not a missing deployment or a cold background publication.
    if (result.state === 'FRESH' || result.state === null) return []
    routesEndpointMissing = true
  } catch (error) {
    const detail = error as { status?: number; code?: string }
    // Permission and session states stay as returned; only a missing/undelivered route
    // endpoint is explained with deployment/catalog hints.
    if (detail.status === 401 || detail.status === 403) throw error
    if (!isRoutesEndpointMissing(error) && detail.status !== 404) throw error
    routesEndpointMissing = true
  }

  const catalog = await fetchDashboardCatalogEntry(KEY_PERSONNEL_ATTENDANCE_PORTAL_CODE)

  if (isMockDataSource()) {
    // Explicit mock path only; real mode never invents a route that the server did not publish.
    console.warn('[KBN-08] mock 数据源使用内置样例路由')
    return KBN08_REGISTERED_ROUTES
  }

  // A 404/empty authoritative directory is an unavailable deployment/authorization state.
  // It must stay visible instead of being replaced by hard-coded routes (possibly unregistered
  // or outside the current subject's scope).
  throw new Error(buildKeyPersonnelAttendanceRoutesError(catalog))
}
