import { getAuthCacheNamespace, onAuthCacheSessionChange } from '@/security/authCacheSession'
/**
 * KBN-03 中控看板 Portal 级联筛选。
 *
 * KBN-03 通用中控层级：基地 → 账套（C# `bigsscode`）→ 车间（`tblsysparam.ParamCode`）。
 * Oracle 连接池只由受信任 route 在服务端选择，绝不作为用户可选的“账套”。
 */

import type { DashboardFilterOptions } from '@/types/filterOptions'
import { accountSetValuesForRoute } from './accountSetCatalog.ts'
import { accountSetLabelFromFactoryCode } from './smtPortalFilters.ts'

export type CentralControlRouteRecord = {
  routeId: string
  factoryCode?: unknown
  bigsscode?: unknown
  paramAlias?: unknown
  processName?: unknown
  paramGroupCode?: unknown
  oracleSourceSystemCode?: unknown
  [key: string]: unknown
}

export type CentralControlFilterField = 'base' | 'accountSet' | 'department' | 'workshop' | 'customer'

export type CentralControlWorkshopDiscoveryOption = {
  segcode: string
  paramCode?: string
  processName?: string
}

type CentralControlCatalogEntry = {
  /** TBLSS 大线 / AMS 制造部编号 */
  bigsscode: string
  /** C# 登录页展示名 */
  label: string
  base: typeof CENTRAL_CONTROL_BASES[number]
  /** 业务源 Oracle 连接池（账套） */
  oracleSourceSystemCode: string
}

const discoveredWorkshopCache = new Map<string, CentralControlWorkshopDiscoveryOption[]>()
let discoveredFactoryCache: CentralControlFactoryDiscoveryOption[] = []

onAuthCacheSessionChange(() => {
  discoveredWorkshopCache.clear()
  discoveredFactoryCache = []
})

export type CentralControlFactoryDiscoveryOption = {
  bigsscode: string
  displayName: string
}

const CENTRAL_CONTROL_BASES = ['惠州', '南昌'] as const

export const CENTRAL_CONTROL_BASE_OPTIONS = [...CENTRAL_CONTROL_BASES] as const

const ORACLE_SOURCE_ACCOUNT_SET_KEYS = [
  'oracleSourceSystemCode',
  'oracle-source-system-code',
  'sourceSystemCode',
  'source-system-code',
] as const

/**
 * C# XMZKKB 制造部 + KBN-12 Oracle 池对照（账套 = 业务源库，制造部 = bigsscode）。
 * 未在文档出现的条目按 bigsscode 独占 Oracle 池占位，待后端 routes 覆盖。
 */
export const CENTRAL_CONTROL_LEGACY_ACCOUNT_SETS: readonly CentralControlCatalogEntry[] = [
  { bigsscode: 'LCT_MES01', label: '惠州-制造-制造一部【二期4楼】', base: '惠州', oracleSourceSystemCode: 'MES_ORACLE_HZ_MD1_STANDBY' },
  { bigsscode: 'LCT_MESProd', label: '惠州-制造-制造一部【二期2&3楼】', base: '惠州', oracleSourceSystemCode: 'MES_ORACLE_HZ_MD3_STANDBY' },
  { bigsscode: 'LCT_MES05', label: '惠州-制造-制造五部', base: '惠州', oracleSourceSystemCode: 'MES_ORACLE_HZ_MD5_STANDBY' },
  { bigsscode: 'LCT_MESSMT', label: '惠州-制造-制造三部【二期】', base: '惠州', oracleSourceSystemCode: 'MES_ORACLE_HZ_SMT_STANDBY' },
  { bigsscode: 'LCT_MES3HSMT', label: '惠州-制造-制造三部【三期】', base: '惠州', oracleSourceSystemCode: 'MES_ORACLE_3H_SMT_STANDBY' },
  { bigsscode: 'LCT_MES3HZB', label: '惠州-制造-制造一部【三期】', base: '惠州', oracleSourceSystemCode: 'MES_ORACLE_3H_ZB_STANDBY' },
  { bigsscode: 'LCT_MESIQC', label: '惠州-制造-IQC', base: '惠州', oracleSourceSystemCode: 'MES_ORACLE_HZ_IQC_STANDBY' },
  { bigsscode: 'LCT_MESTest', label: '惠州-制造-测试库', base: '惠州', oracleSourceSystemCode: 'MES_ORACLE_HZ_TEST_STANDBY' },
  { bigsscode: 'LCT_MESCW', label: '惠州-创维', base: '惠州', oracleSourceSystemCode: 'MES_ORACLE_HZ_CW_STANDBY' },
  { bigsscode: 'LCT_MESGH', label: '惠州-光弘', base: '惠州', oracleSourceSystemCode: 'MES_ORACLE_HZ_GH_STANDBY' },
  { bigsscode: 'LCT_MESZY', label: '深圳-卓翼', base: '惠州', oracleSourceSystemCode: 'MES_ORACLE_SZ_ZY_STANDBY' },
  { bigsscode: 'LCT_MESYX', label: '深圳-龙华溢旭', base: '惠州', oracleSourceSystemCode: 'MES_ORACLE_SZ_YX_STANDBY' },
  { bigsscode: 'LCT_PSYX', label: '深圳-坪山溢旭', base: '惠州', oracleSourceSystemCode: 'MES_ORACLE_SZ_PSYX_STANDBY' },
  { bigsscode: 'LCT_MESNCSMT', label: '南昌-制造-制造一部', base: '南昌', oracleSourceSystemCode: 'MES_ORACLE_NC_SMT' },
  { bigsscode: 'LCT_MESNCHW', label: '南昌-制造-制造二部', base: '南昌', oracleSourceSystemCode: 'MES_ORACLE_NC_HWPU' },
  { bigsscode: 'LCT_MESNC', label: '南昌-制造-制造三部', base: '南昌', oracleSourceSystemCode: 'MES_ORACLE_NC_ZB' },
  { bigsscode: 'LCT_MESNCSHR', label: '南昌-制造-制造五部', base: '南昌', oracleSourceSystemCode: 'MES_ORACLE_NC_RY' },
  { bigsscode: 'LCT_MESNCKSG', label: '南昌-制造-制造六部', base: '南昌', oracleSourceSystemCode: 'MES_ORACLE_NC_KSG' },
  // 客户《筛选项统一.xlsx》第三列：同一制造部在另一套环境下返回 oracle-* 代号与源库，两套并存。
  { bigsscode: 'oracle-hz-pu3l-meszb', label: '惠州-制造-制造一部【三期】', base: '惠州', oracleSourceSystemCode: 'MES_ORACLE_HZ_PU3L_MESZB' },
  { bigsscode: 'oracle-hz-mesae', label: '惠州-制造-汽车电子【三期】', base: '惠州', oracleSourceSystemCode: 'MES_ORACLE_HZ_MESAE' },
  { bigsscode: 'oracle-nc-xm-mesncmistb', label: '南昌-制造-制造三部', base: '南昌', oracleSourceSystemCode: 'MES_ORACLE_NC_XM' },
  { bigsscode: 'oracle-nc-sSx-mesnc', label: '南昌-制造-制造六部', base: '南昌', oracleSourceSystemCode: 'MES_ORACLE_NC_SSX' },
] as const

/**
 * Oracle 业务源库（中控看板「账套」）-> 展示名，以客户《筛选项统一.xlsx》第三列为准。
 * 表外源库（含 `_STANDBY` 变体）保持原展示名不变。
 */
const ORACLE_SOURCE_LABELS: Record<string, string> = {
  mes_oracle_hz_md1_standby: '惠州制造一部库',
  mes_oracle_hz_md1: '惠州-制造-制造一部【二期4楼】',
  mes_oracle_hz_md3_standby: '惠州制造三部库',
  mes_oracle_hz_md3: '惠州-制造-制造一部【二期2&3楼】',
  mes_oracle_hz_md5_standby: '惠州制造五部库',
  mes_oracle_hz_md5: '惠州-制造-制造五部',
  mes_oracle_hz_smt_standby: '惠州 SMT 库',
  mes_oracle_hz_smt: '惠州-制造-制造三部【二期】',
  mes_oracle_3h_smt_standby: '惠州 3 号楼 SMT 库',
  mes_oracle_3h_smt: '惠州-制造-制造三部【三期】',
  mes_oracle_3h_zb_standby: '惠州 3 号楼组包库',
  mes_oracle_nc_smt: '南昌-制造-制造一部',
  mes_oracle_nc_hwpu: '南昌-制造-制造二部',
  mes_oracle_nc_zb: '南昌组包库',
  mes_oracle_nc_ry: '南昌-制造-制造五部',
  mes_oracle_nc_ksg: '南昌三星库',
  mes_oracle_hz_pu3l_meszb: '惠州-制造-制造一部【三期】',
  mes_oracle_hz_mesae: '惠州-制造-汽车电子【三期】',
  mes_oracle_nc_xm: '南昌-制造-制造三部',
  mes_oracle_nc_ssx: '南昌-制造-制造六部',
}

function uniqueOracleSources(entries: readonly CentralControlCatalogEntry[]): string[] {
  return [...new Set(entries.map((item) => item.oracleSourceSystemCode))]
}

/** 基地下可选账套（Oracle 业务源）展示名 */
export const CENTRAL_CONTROL_ACCOUNT_SETS_BY_BASE: Record<typeof CENTRAL_CONTROL_BASES[number], readonly string[]> = {
  惠州: uniqueOracleSources(CENTRAL_CONTROL_LEGACY_ACCOUNT_SETS.filter((item) => item.base === '惠州'))
    .map(displayOracleSourceLabel),
  南昌: uniqueOracleSources(CENTRAL_CONTROL_LEGACY_ACCOUNT_SETS.filter((item) => item.base === '南昌'))
    .map(displayOracleSourceLabel),
}

export const CENTRAL_CONTROL_DEPARTMENTS_BY_ACCOUNT_SET: Record<string, readonly string[]> = Object.fromEntries(
  uniqueOracleSources(CENTRAL_CONTROL_LEGACY_ACCOUNT_SETS).map((oracleSource) => [
    displayOracleSourceLabel(oracleSource),
    CENTRAL_CONTROL_LEGACY_ACCOUNT_SETS
      .filter((item) => normalized(item.oracleSourceSystemCode) === normalized(oracleSource))
      .map((item) => item.label),
  ]),
)

const CENTRAL_CONTROL_ACCOUNT_SET_LABELS = Object.fromEntries(
  CENTRAL_CONTROL_LEGACY_ACCOUNT_SETS.map((item) => [item.bigsscode.toLowerCase(), item.label]),
) as Record<string, string>

const CENTRAL_CONTROL_BASE_LABELS: Record<string, string> = {
  hz: '惠州',
  nc: '南昌',
  local_factory: '惠州',
  ...Object.fromEntries(
    CENTRAL_CONTROL_LEGACY_ACCOUNT_SETS.map((item) => [item.bigsscode.toLowerCase(), item.base]),
  ),
}

const CENTRAL_CONTROL_LABEL_ALIASES: Record<string, string> = {
  惠州制造一部: '惠州-制造-制造一部【二期4楼】',
  '惠州-制造一部': '惠州-制造-制造一部【二期4楼】',
  惠州制造三部: '惠州-制造-制造一部【二期2&3楼】',
  '惠州-制造三部': '惠州-制造-制造一部【二期2&3楼】',
  惠州制造五部: '惠州-制造-制造五部',
  '惠州-制造五部': '惠州-制造-制造五部',
  惠州smt: '惠州-制造-制造三部【二期】',
  '惠州-SMT': '惠州-制造-制造三部【二期】',
  南昌smt: '南昌-制造-制造一部',
  南昌组包: '南昌-制造-制造三部',
  '南昌-组包库': '南昌-制造-制造三部',
  南昌基地制造二部: '南昌-制造-制造二部',
  南昌基地制造五部: '南昌-制造-制造五部',
  制造通用看板: '通用',
  // 展示名统一后，旧展示名继续可解析（历史链接 / 后端旧值）。
  '惠州-制造-制造一部': '惠州-制造-制造一部【二期4楼】',
  '惠州-制造-制造三部': '惠州-制造-制造一部【二期2&3楼】',
  '惠州-制造-SMT库': '惠州-制造-制造三部【二期】',
  惠州3号楼SMT: '惠州-制造-制造三部【三期】',
  惠州3号楼组包: '惠州-制造-制造一部【三期】',
  惠州制造一部三期: '惠州-制造-制造一部【三期】',
  '惠州-制造一部三期': '惠州-制造-制造一部【三期】',
  惠州pu3l组包: '惠州-制造-制造一部【三期】',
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

function canonicalLabel(value: unknown): string {
  const raw = text(value)
  if (!raw) return ''
  return CENTRAL_CONTROL_LABEL_ALIASES[raw] || raw
}

function displayOracleSourceLabel(value: string): string {
  const key = normalized(value)
  if (!key) return ''
  return ORACLE_SOURCE_LABELS[key] || value
}

function canonicalOracleSource(value: unknown): string {
  const raw = text(value)
  if (!raw) return ''
  const byLabel = CENTRAL_CONTROL_LEGACY_ACCOUNT_SETS.find(
    (item) => normalized(displayOracleSourceLabel(item.oracleSourceSystemCode)) === normalized(raw),
  )
  if (byLabel) return byLabel.oracleSourceSystemCode
  const byCode = CENTRAL_CONTROL_LEGACY_ACCOUNT_SETS.find(
    (item) => normalized(item.oracleSourceSystemCode) === normalized(raw),
  )
  return byCode?.oracleSourceSystemCode || raw
}

function matchesOracleSource(entry: CentralControlCatalogEntry, accountSet: unknown): boolean {
  const selected = normalized(canonicalOracleSource(accountSet))
  if (!selected) return true
  return normalized(entry.oracleSourceSystemCode) === selected
    || normalized(displayOracleSourceLabel(entry.oracleSourceSystemCode)) === selected
}

function findCentralControlEntryByLabel(label: unknown): CentralControlCatalogEntry | null {
  const canonical = canonicalLabel(label) || text(label)
  if (!canonical) return null
  return CENTRAL_CONTROL_LEGACY_ACCOUNT_SETS.find((item) => item.label === canonical) ?? null
}

function findCentralControlEntry(
  accountSet: unknown,
  department: unknown,
): CentralControlCatalogEntry | null {
  const accountSetValue = text(accountSet)
  const departmentValue = text(department)
  if (!accountSetValue || !departmentValue) return null
  const departmentCanonical = canonicalLabel(departmentValue) || departmentValue
  return CENTRAL_CONTROL_LEGACY_ACCOUNT_SETS.find(
    (item) => matchesOracleSource(item, accountSetValue)
      && (
        item.label === departmentCanonical
        || normalized(item.bigsscode) === normalized(departmentValue)
      ),
  ) ?? null
}

function findCentralControlEntryByBigsscode(bigsscode: unknown): CentralControlCatalogEntry | null {
  const key = normalized(bigsscode)
  if (!key) return null
  return CENTRAL_CONTROL_LEGACY_ACCOUNT_SETS.find((item) => normalized(item.bigsscode) === key) ?? null
}

export function resolveCentralControlBigsscode(
  accountSetOrLegacyLabel: unknown,
  department?: unknown,
): string | null {
  const accountSet = text(accountSetOrLegacyLabel)
  if (accountSet) {
    const accountEntry = findCentralControlEntryByLabel(accountSet)
    if (accountEntry) return accountEntry.bigsscode
    if (accountSet.toUpperCase().startsWith('LCT_')) return accountSet
  }
  if (department !== undefined && text(department)) {
    const matched = findCentralControlEntry(accountSetOrLegacyLabel, department)
    if (matched) return matched.bigsscode
    if (normalized(department) === normalized(accountSetOrLegacyLabel)) return null
    const departmentText = text(department)
    if (departmentText.toUpperCase().startsWith('LCT_')) return departmentText
    return null
  }
  const legacyEntry = findCentralControlEntryByLabel(accountSetOrLegacyLabel)
  return legacyEntry?.bigsscode ?? null
}

export function normalizeCentralControlQuery(
  query: Record<string, unknown>,
): Record<string, unknown> {
  const accountSet = text(query.accountSet)
  const department = text(query.department)
  const base = text(query.base)
  // 新合同只有账套 → 车间。兼容旧链接时把原“制造部”转为账套，
  // 但不再合成、暴露或依赖 Oracle 连接池。
  if (!accountSet && department) {
    const legacyEntry = findCentralControlEntryByLabel(department)
    if (legacyEntry) {
      const { department: ignoredDepartment, ...remaining } = query
      return {
        ...remaining,
        accountSet: legacyEntry.label,
        base: base || legacyEntry.base,
      }
    }
  }
  // 展示名统一后，旧展示名（别名命中）归一为当前展示名，保证仍能匹配路由/车间。
  if (accountSet) {
    const canonicalEntry = findCentralControlEntryByLabel(accountSet)
    if (canonicalEntry && canonicalEntry.label !== accountSet) {
      return { ...query, accountSet: canonicalEntry.label, base: base || canonicalEntry.base }
    }
  }
  if (accountSet && !base) {
    const entry = findCentralControlEntryByLabel(accountSet)
    if (entry) return { ...query, base: entry.base }
  }
  if (accountSet) return query
  const legacyEntry = findCentralControlEntryByLabel(query.department || query.accountSet)
  if (!legacyEntry) return query
  return {
    ...query,
    base: base || legacyEntry.base,
    accountSet: displayOracleSourceLabel(legacyEntry.oracleSourceSystemCode),
    department: legacyEntry.label,
  }
}

function isCentralControlBaseLabel(value: string): value is typeof CENTRAL_CONTROL_BASES[number] {
  return CENTRAL_CONTROL_BASES.some((base) => base === value)
}

function routeFieldValues(route: CentralControlRouteRecord, keys: readonly string[]): string[] {
  return unique(keys.map((key) => text(route[key])))
}

function routeFieldValue(route: CentralControlRouteRecord, keys: readonly string[]): string {
  return routeFieldValues(route, keys)[0] || ''
}

function routeOracleSource(route: CentralControlRouteRecord): string {
  const fromRoute = routeFieldValue(route, ORACLE_SOURCE_ACCOUNT_SET_KEYS)
  if (fromRoute) return fromRoute
  return findCentralControlEntryByBigsscode(routeFieldValue(route, ['bigsscode']))?.oracleSourceSystemCode ?? ''
}

function discoveryCacheKey(
  bigsscode: string,
  paramGroupCode: string,
  portalCode: string,
): string {
  return `${normalized(portalCode)}:${normalized(paramGroupCode)}:${normalized(bigsscode)}`
}

function portalCodeForCustomer(customer: unknown): 'CONTROL_CENTER_GENERAL' | 'CONTROL_CENTER_HMI' {
  return normalized(resolveCentralControlCustomerMode(undefined, customer)) === normalized('示例客户')
    ? 'CONTROL_CENTER_HMI'
    : 'CONTROL_CENTER_GENERAL'
}

/** The zkkbsscode parameter group is the HMI portal; the longcheer group is the general one. */
function portalCodeForParamGroup(paramGroupCode: unknown, customer: unknown): 'CONTROL_CENTER_GENERAL' | 'CONTROL_CENTER_HMI' {
  return normalized(paramGroupCode) === 'zkkbsscode'
    ? 'CONTROL_CENTER_HMI'
    : portalCodeForCustomer(customer)
}

export function setCentralControlDiscoveredFactories(
  factories: readonly CentralControlFactoryDiscoveryOption[],
): void {
  discoveredFactoryCache = [...factories]
}

export function getCentralControlDiscoveredFactories(): CentralControlFactoryDiscoveryOption[] {
  getAuthCacheNamespace()
  return [...discoveredFactoryCache]
}

export function setCentralControlDiscoveredWorkshops(
  bigsscode: string,
  paramGroupCode: string,
  workshops: readonly CentralControlWorkshopDiscoveryOption[],
  portalCode: 'CONTROL_CENTER_GENERAL' | 'CONTROL_CENTER_HMI' = 'CONTROL_CENTER_GENERAL',
): void {
  discoveredWorkshopCache.set(
    discoveryCacheKey(bigsscode, paramGroupCode, portalCode), [...workshops])
}

export function getCentralControlDiscoveredWorkshops(
  bigsscode: string,
  paramGroupCode: string,
  portalCode: 'CONTROL_CENTER_GENERAL' | 'CONTROL_CENTER_HMI' = 'CONTROL_CENTER_GENERAL',
): CentralControlWorkshopDiscoveryOption[] {
  getAuthCacheNamespace()
  return discoveredWorkshopCache.get(
    discoveryCacheKey(bigsscode, paramGroupCode, portalCode)) ?? []
}

function discoveryBySegcode(
  bigsscode: string,
  paramGroupCode: string,
  portalCode: 'CONTROL_CENTER_GENERAL' | 'CONTROL_CENTER_HMI',
): Map<string, CentralControlWorkshopDiscoveryOption> {
  return new Map(
    getCentralControlDiscoveredWorkshops(bigsscode, paramGroupCode, portalCode)
      .map((item) => [normalized(item.segcode), item] as const),
  )
}

function resolveWorkshopDiscoveryContext(
  route: CentralControlRouteRecord,
  query: Record<string, unknown>,
): CentralControlWorkshopDiscoveryOption | null {
  const scopedQuery = normalizeCentralControlQuery(query)
  const bigsscode = routeFieldValue(route, ['bigsscode'])
    || resolveCentralControlBigsscode(scopedQuery.accountSet, scopedQuery.department)
  const paramGroupCode = routeFieldValue(route, ['paramGroupCode'])
    || (normalized(resolveCentralControlCustomerMode(undefined, query.customer)) === normalized('示例客户')
      ? 'zkkbsscode'
      : 'zkkbsscode_longcheer')
  if (!bigsscode) return null
  const segcode = routeFieldValue(route, ['segcode', 'segCode'])
  if (!segcode) return null
  return discoveryBySegcode(
    bigsscode, paramGroupCode, portalCodeForParamGroup(paramGroupCode, query.customer))
    .get(normalized(segcode)) ?? null
}

function displayBaseValue(value: string): string {
  const key = normalized(value)
  if (!key) return ''
  if (isCentralControlBaseLabel(value)) return value
  if (CENTRAL_CONTROL_BASE_LABELS[key]) return CENTRAL_CONTROL_BASE_LABELS[key]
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

function displayDepartmentValue(value: string): string {
  return CENTRAL_CONTROL_ACCOUNT_SET_LABELS[normalized(value)] || value
}

function customerValues(route: CentralControlRouteRecord): string[] {
  const rawValue = routeFieldValue(route, ['paramGroupCode'])
  if (!rawValue) return []
  const mode = normalized(rawValue)
  if (mode === 'zkkbsscode_longcheer') return ['通用', '制造通用看板', rawValue]
  if (mode === 'zkkbsscode') return ['示例客户', '示例客户定制看板', rawValue]
  return [rawValue]
}

export function resolveCentralControlCustomerMode(
  dashboardCode?: string | null,
  queryCustomer?: unknown,
): string {
  const requested = canonicalLabel(queryCustomer) || text(queryCustomer)
  if (requested) return requested
  return dashboardCode === 'packaging_production' ? '示例客户' : '通用'
}

export function centralControlAvailableRoutes(
  routes: CentralControlRouteRecord[],
  customer: string = '通用',
): CentralControlRouteRecord[] {
  const normalizedCustomer = normalized(canonicalLabel(customer) || customer)
  const matchedRoutes = routes.filter((route) =>
    customerValues(route).some((value) => normalized(canonicalLabel(value) || value) === normalizedCustomer),
  )
  if (matchedRoutes.length > 0) return matchedRoutes
  return normalizedCustomer === normalized('通用') ? routes : []
}

/**
 * 账套候选值（统称放第 0 位）。
 *
 * 本函数既产出下拉选项，也被 `matchesCentralControlDimension` 的 accountSet 分支
 * 用来把选中值匹配回路由，故一处即双向生效（见 accountSetCatalog.ts）。
 *
 * 统一口径：先把路由自己的代号（`bigsscode` / `accountSet` / `factoryCode`）经
 * `accountSetLabelFromFactoryCode()` 翻成**客户表 12 统称**；路由带 `sourceSystemCode`
 * 时由 `accountSetValuesForRoute()` 优先采用它。后端短名与 Oracle 源库 legacy 名
 *（`惠州制造一部库` / `MES_ORACLE_HZ_MD1_STANDBY` 等）**只作历史链接别名**，不再当展示名 ——
 * 实测 KBN-03 惠州 7 项里 6 项因展示名不是统称被可见性收口整条挡下。
 * 表外 code（`MES_ORACLE_NC_ZB` / `*_STANDBY`）仍由 `accountSetValuesForRoute` 返回 `[]` 整条隐藏。
 */
function routeAccountSetValues(route: CentralControlRouteRecord): string[] {
  const factoryCode = routeFieldValue(route, ['bigsscode', 'accountSet', 'factoryCode'])
  const canonical = accountSetLabelFromFactoryCode(factoryCode)
  const oracle = routeOracleSource(route)
  const legacy = oracle ? [displayOracleSourceLabel(oracle), oracle] : []
  return accountSetValuesForRoute(route, unique([canonical, ...legacy]))
}

/** C# 登录页的制造部就是 KBN-03 Portal 的账套选择值（bigsscode）。 */
function routeBigsscodeAccountValues(route: CentralControlRouteRecord): string[] {
  return routeDepartmentValues(route)
}

function routeDepartmentValues(route: CentralControlRouteRecord): string[] {
  const bigsscode = routeFieldValue(route, ['bigsscode'])
  const entry = findCentralControlEntryByBigsscode(bigsscode)
  if (entry) return unique([entry.label, entry.bigsscode])
  return unique([displayDepartmentValue(bigsscode), bigsscode].filter(Boolean))
}

export function centralControlDimensionValues(
  route: CentralControlRouteRecord,
  field: CentralControlFilterField,
  query: Record<string, unknown> = {},
): string[] {
  if (field === 'customer') return customerValues(route)
  if (field === 'base') {
    const entry = findCentralControlEntryByBigsscode(routeFieldValue(route, ['bigsscode']))
    if (entry) return [entry.base]
    const rawValue = routeFieldValue(route, ['factoryCode', 'bigsscode'])
    const displayValue = displayBaseValue(rawValue)
    if (!displayValue) return []
    return unique(displayValue !== rawValue ? [displayValue, rawValue] : [displayValue])
  }
  if (field === 'accountSet') return routeAccountSetValues(route)
  if (field === 'department') return routeDepartmentValues(route)
  const discovery = resolveWorkshopDiscoveryContext(route, query)
  const routeParamCode = routeFieldValue(route, ['paramCode'])
  return unique([
    routeParamCode,
    text(discovery?.paramCode),
    routeFieldValue(route, ['paramAlias']),
    routeFieldValue(route, ['processName']),
    routeFieldValue(route, ['paramCode']),
    text(discovery?.processName),
    routeFieldValue(route, ['workshopName', 'workshop']),
    routeFieldValue(route, ['segcode', 'segCode']),
    text(route.routeId),
  ])
}

export function matchesCentralControlDimension(
  route: CentralControlRouteRecord,
  field: CentralControlFilterField,
  selectedValue: unknown,
  query: Record<string, unknown> = {},
): boolean {
  const selected = normalized(canonicalLabel(selectedValue) || selectedValue)
  if (!selected) return true
  if (field === 'accountSet') {
    const canonical = normalized(canonicalOracleSource(selectedValue))
    return routeAccountSetValues(route).some((value) =>
      normalized(value) === selected || normalized(canonicalOracleSource(value)) === canonical,
    )
  }
  return centralControlDimensionValues(route, field, query).some(
    (value) => normalized(canonicalLabel(value) || value) === selected,
  )
}

function workshopOptionValue(
  route: CentralControlRouteRecord,
  query: Record<string, unknown>,
): string {
  const routeParamCode = routeFieldValue(route, ['paramCode'])
  if (routeParamCode) return routeParamCode
  const discovery = resolveWorkshopDiscoveryContext(route, query)
  if (discovery?.paramCode?.trim()) return discovery.paramCode.trim()
  return routeFieldValue(route, ['paramAlias', 'processName', 'segcode', 'segCode'])
}

function optionValue(
  route: CentralControlRouteRecord,
  field: CentralControlFilterField,
  query: Record<string, unknown> = {},
): string {
  if (field === 'workshop') return workshopOptionValue(route, query)
  return centralControlDimensionValues(route, field, query)[0] || ''
}

function optionsFor(
  routes: CentralControlRouteRecord[],
  field: CentralControlFilterField,
  query: Record<string, unknown>,
  parentFields: readonly CentralControlFilterField[],
): string[] {
  if (parentFields.some((parent) => !normalized(query[parent]))) return []
  return unique(routes
    .filter((route) => parentFields.every((parent) => matchesCentralControlDimension(route, parent, query[parent], query)))
    .map((route) => optionValue(route, field, query)))
}

function shouldRestrictCentralControlOptionsToRegisteredRoutes(
  dashboardCode?: string | null,
  customer?: string,
): boolean {
  return dashboardCode === 'packaging_production' || normalized(customer) === normalized('示例客户')
}

function routeBackedCentralControlOptions(
  routes: CentralControlRouteRecord[],
  field: CentralControlFilterField,
  query: Record<string, unknown>,
  parentFields: readonly CentralControlFilterField[],
): string[] {
  if (parentFields.some((parent) => !normalized(query[parent]))) {
    return optionsFor(routes, field, {}, [])
  }
  return optionsFor(routes, field, query, parentFields)
}

function staticAccountSetOptions(base: string): string[] {
  if (!isCentralControlBaseLabel(base)) return []
  return [...CENTRAL_CONTROL_ACCOUNT_SETS_BY_BASE[base]]
}

function staticDepartmentOptions(base: string, accountSet: string): string[] {
  if (!isCentralControlBaseLabel(base) || !accountSet) return []
  const fromMap = CENTRAL_CONTROL_DEPARTMENTS_BY_ACCOUNT_SET[accountSet]
  if (fromMap?.length) return [...fromMap]
  return CENTRAL_CONTROL_LEGACY_ACCOUNT_SETS
    .filter((item) => item.base === base && matchesOracleSource(item, accountSet))
    .map((item) => item.label)
}

function mergeRouteAndStaticOptions(
  routeOptions: string[],
  staticOptions: string[],
  restrictToRegisteredRoutes: boolean,
): string[] {
  if (restrictToRegisteredRoutes) return routeOptions.length > 0 ? routeOptions : []
  return unique([...routeOptions, ...staticOptions])
}

function accountSetBaseLabel(
  accountSetDisplayName: string,
  bigsscode?: string,
): typeof CENTRAL_CONTROL_BASES[number] | null {
  const fromLabel = findCentralControlEntryByLabel(accountSetDisplayName)
  if (fromLabel) return fromLabel.base
  if (bigsscode) {
    const fromCode = findCentralControlEntryByBigsscode(bigsscode)
    if (fromCode) return fromCode.base
  }
  const inferred = displayBaseValue(accountSetDisplayName)
  return isCentralControlBaseLabel(inferred) ? inferred : null
}

function filterAccountSetsByBase(
  accountSets: string[],
  base: string,
): string[] {
  if (!isCentralControlBaseLabel(base)) return []
  return accountSets.filter((accountSet) => accountSetBaseLabel(accountSet) === base)
}

function accountSetOptionsForGeneralMode(
  availableRoutes: CentralControlRouteRecord[],
  base?: string,
): string[] {
  // 后端 `/factories` 只给 `bigsscode` + 短名 `displayName`（实测 12/12 条无 sourceSystemCode）。
  // 展示名必须过统一口径翻成客户表 12 统称；短名只作兜底（表内代号永远命中，兜底不会生效）。
  const fromFactories = getCentralControlDiscoveredFactories()
    .map((item) => accountSetLabelFromFactoryCode(item.bigsscode) || item.displayName.trim())
    .filter(Boolean)
  const allAccountSets = fromFactories.length > 0
    ? unique(fromFactories)
    : unique(availableRoutes.map(route => routeBigsscodeAccountValues(route)[0]))
  if (!base?.trim()) return []
  return filterAccountSetsByBase(allAccountSets, base)
}

function workshopOptionsForGeneralMode(
  availableRoutes: CentralControlRouteRecord[],
  scopedQuery: Record<string, unknown>,
  customer: string,
): string[] {
  const accountSet = text(scopedQuery.accountSet)
  if (!accountSet) return []
  const bigsscode = resolveCentralControlBigsscode(accountSet)
  if (!bigsscode) return []
  const paramGroupCode = normalized(customer) === normalized('示例客户') ? 'zkkbsscode' : 'zkkbsscode_longcheer'
  const discovered = getCentralControlDiscoveredWorkshops(
    bigsscode, paramGroupCode, portalCodeForParamGroup(paramGroupCode, customer))
  if (discovered.length > 0) {
    return unique(discovered.map((item) => text(item.paramCode)).filter(Boolean))
  }
  const accountRoutes = availableRoutes.filter(route => routeBigsscodeAccountValues(route).some(
    value => normalized(value) === normalized(accountSet),
  ))
  return unique(accountRoutes.map(route => workshopOptionValue(route, { ...scopedQuery, customer })))
}

export function cascadeCentralControlFilterOptions(
  routes: CentralControlRouteRecord[],
  query: Record<string, unknown> = {},
  discoveredWorkshops: readonly string[] = [],
  dashboardCode?: string | null,
): Pick<DashboardFilterOptions, 'base' | 'accountSet' | 'department' | 'workshop' | 'customer'> {
  const scopedQuery = normalizeCentralControlQuery(query)
  const customer = resolveCentralControlCustomerMode(dashboardCode, scopedQuery.customer)
  const availableRoutes = centralControlAvailableRoutes(routes, customer)
  const isGeneralCentralControl = dashboardCode !== 'packaging_production'
  if (isGeneralCentralControl) {
    const base = text(scopedQuery.base)
    return {
      base: [...CENTRAL_CONTROL_BASES],
      accountSet: accountSetOptionsForGeneralMode(availableRoutes, base),
      workshop: workshopOptionsForGeneralMode(availableRoutes, scopedQuery, customer),
      customer: [customer],
    }
  }
  const restrictToRegisteredRoutes = shouldRestrictCentralControlOptionsToRegisteredRoutes(dashboardCode, customer)
  const mergedQuery = { ...scopedQuery, customer }
  const base = text(scopedQuery.base)
  const accountSet = text(scopedQuery.accountSet)
  const routeWorkshops = optionsFor(availableRoutes, 'workshop', mergedQuery, ['base', 'accountSet', /* 'department', */])
  const workshops = routeWorkshops.length > 0
    ? routeWorkshops
    : restrictToRegisteredRoutes
      ? []
      : unique([...discoveredWorkshops])
  const routeAccountSets = routeBackedCentralControlOptions(availableRoutes, 'accountSet', mergedQuery, ['base'])
  const routeDepartments = routeBackedCentralControlOptions(availableRoutes, 'department', mergedQuery, ['base', 'accountSet'])
  return {
    base: restrictToRegisteredRoutes
      ? routeBackedCentralControlOptions(availableRoutes, 'base', mergedQuery, [])
      : mergeRouteAndStaticOptions(
        routeBackedCentralControlOptions(availableRoutes, 'base', mergedQuery, []),
        [...CENTRAL_CONTROL_BASES],
        false,
      ),
    accountSet: mergeRouteAndStaticOptions(routeAccountSets, staticAccountSetOptions(base), restrictToRegisteredRoutes),
    department: mergeRouteAndStaticOptions(
      routeDepartments,
      staticDepartmentOptions(base, accountSet),
      restrictToRegisteredRoutes,
    ),
    workshop: workshops,
    customer: [customer],
  }
}

export function resolveCentralControlRouteId(
  routes: CentralControlRouteRecord[],
  query: Record<string, unknown> = {},
  dashboardCode?: string | null,
): string | null {
  const scopedQuery = normalizeCentralControlQuery(query)
  const requestedRouteId = normalized(scopedQuery.routeId)
  if (requestedRouteId) {
    const route = routes.find((item) => normalized(item.routeId) === requestedRouteId)
    return route ? text(route.routeId) || null : null
  }

  const accountSet = text(scopedQuery.accountSet)
  // const department = text(scopedQuery.department)
  const hasAccountSet = Boolean(normalized(accountSet))

  const customer = resolveCentralControlCustomerMode(dashboardCode, scopedQuery.customer)
  const availableRoutes = centralControlAvailableRoutes(routes, customer)
  if (dashboardCode !== 'packaging_production') {
    if (!hasAccountSet) return null
    const accountMatches = availableRoutes.filter(route =>
      routeBigsscodeAccountValues(route).some(value => normalized(value) === normalized(accountSet)),
    )
    const workshop = text(scopedQuery.workshop)
    if (workshop) {
      const workshopMatches = accountMatches.filter(route =>
        matchesCentralControlDimension(route, 'workshop', workshop, scopedQuery),
      )
      return workshopMatches.length === 1 ? text(workshopMatches[0].routeId) || null : null
    }
    return accountMatches.length === 1 ? text(accountMatches[0].routeId) || null : null
  }

  const hasBase = Boolean(normalized(scopedQuery.base))
  // 中控看板-HMI 暂停独立制造部条件，按基地 + 账套 + 车间解析。
  // const hasDepartment = Boolean(normalized(department))
  // if (!hasBase || !hasAccountSet || !hasDepartment) return null
  if (!hasBase || !hasAccountSet) return null
  const baseMatches = availableRoutes.filter((route) =>
    matchesCentralControlDimension(route, 'base', scopedQuery.base, scopedQuery)
    && matchesCentralControlDimension(route, 'accountSet', accountSet, scopedQuery)
    /* && matchesCentralControlDimension(route, 'department', department, scopedQuery) */,
  )
  if (baseMatches.length === 0) return null

  const workshop = text(scopedQuery.workshop)
  if (workshop) {
    const workshopMatches = baseMatches.filter((route) =>
      matchesCentralControlDimension(route, 'workshop', workshop, scopedQuery),
    )
    if (workshopMatches.length === 1) return text(workshopMatches[0].routeId) || null
    if (workshopMatches.length > 1) return null
  }

  return baseMatches.length === 1 ? text(baseMatches[0].routeId) || null : null
}
