/**
 * KBN-01 线体看板 Portal 级联筛选。
 *
 * 车间展示 `segDesc`（Oracle TBLSEG.SEGDESC，如「二期三楼组装车间」）；
 * 筛选仍按 `segcode`（FA/FA2/1Q1F）匹配路由。
 */
import { SMT_PROCESS_BACKEND_ROUTE_MAP, SMT_DEFAULT_DISPLAY_VALUES, SMT_A6_VARIANT_DISPLAY, getSmtDefaultDate, resolveProcessSectionForLine, resolveSmtA6Variant } from '@/config/smtProduction'
import type { SmtProductionQuery } from '@/types/smtProduction'
import {
  DASHBOARD_CUSTOMERS,
  DASHBOARD_PROFILE_RULES,
  resolveDashboardContext,
  type DashboardContext,
  type DashboardCustomer,
} from '@/config/smtLayoutProfiles'
import type { Kbn01RouteOption } from '@/types/kbn01'
import { normalizeKbn01RouteValue } from '@/utils/smtRouteMetadata'
import { accountSetValuesForRoute, isCanonicalAccountSetLabel, toUnifiedAccountSetLabel } from './accountSetCatalog.ts'
import { resolveWorkshopDesc, SMT_SEGCODE_FALLBACK_LABELS } from './workshopSegLabels.ts'
import { normalizeKbn01RoutesBigsscode } from './kbn01RoutesScope'
import { legacyKbn01ProcessSection, readKbn01ProcessSection, sameKbn01ProcessSection } from './kbn01ProcessSections.ts'

export interface SmtCascadeFilterValues {
  base?: string
  /** Portal 制造部（MES 账套 / KanBanD5 登录项，如「惠州制造一部【三期】」）。 */
  department?: string
  /** Portal 大线（TBLSYSPARAM BIGLINEGROUP，如「制造一部」）。 */
  majorLine?: string
  workshop?: string
  processSection?: string
  line?: string
}

export type SmtOrgField = 'base' | 'department' | 'majorLine' | 'workshop'

const SMT_BASE_LABELS: Record<string, string> = {
  hz: '惠州',
  nc: '南昌',
}

/**
 * MES 账套代号 -> Portal 制造部展示名（与 KBN-11 Feeder 一致）。
 *
 * 展示名以客户《筛选项统一.xlsx》为准；同一制造部在不同环境可能返回两套代号
 * （`LCT_*` 与 `oracle-*`），两套并存且指向同一展示名。表外代号保持原样。
 */
const SMT_ACCOUNT_SET_LABELS: Record<string, string> = {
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
  lct_mes3hzb: '惠州-制造-制造一部【三期】',
  lct_mesncksg: '南昌-制造-制造六部',
  'oracle-hz-pu3l-meszb': '惠州-制造-制造一部【三期】',
  'oracle-hz-mesae': '惠州-制造-汽车电子【三期】',
  'oracle-nc-xm-mesncmistb': '南昌-制造-制造三部',
  'oracle-nc-ssx-mesnc': '南昌-制造-制造六部',
}

/** 制造部展示名别名（无括号/简写 → 标准账套标签）。 */
const SMT_DEPARTMENT_DISPLAY_ALIASES: Record<string, string> = {
  惠州制造一部三期: 'LCT_MES3HZB',
  '惠州-制造一部三期': 'LCT_MES3HZB',
  惠州pu3l组包: 'LCT_MES3HZB',
  // 展示名统一后，旧展示名继续可作为筛选值解析（历史链接 / 旧后端值）。
  '惠州制造一部【三期】': 'LCT_MES3HZB',
  惠州SMT: 'LCT_MESSMT',
  南昌SMT: 'LCT_MESNCSMT',
  惠州3号楼SMT: 'LCT_MES3HSMT',
  汽车电子: 'LCT_MESAE',
  '惠州-制造三部': 'LCT_MESProd',
  '惠州-制造一部': 'LCT_MES01',
  '惠州-制造五部': 'LCT_MES05',
  南昌基地制造二部: 'LCT_MESNCHW',
  '南昌-组包库': 'LCT_MESNC',
  南昌基地制造五部: 'LCT_MESNCSHR',
}

/**
 * MES 账套 -> 大线（C# TBLSYSPARAM BIGLINEGROUP / PARAMALIAS，如「制造一部」）。
 * 与制造部（账套登录名）是不同层级。
 */
const SMT_BIGLINE_BY_BIGSSCODE: Record<string, string> = {
  lct_mes01: '制造一部',
  lct_mes3hzb: '制造一部',
  lct_mesprod: '制造三部',
  lct_mes05: '制造五部',
  lct_messmt: '制造六部',
  lct_mes3hsmt: '制造六部',
  lct_mesae: '汽车电子',
  lct_mesncsmt: '制造一部',
  lct_mesnchw: '制造六部',
  lct_mesnc: '制造三部',
  lct_mesncshr: '制造五部',
  lct_mesncksg: '制造六部',
  dep1: '制造一部',
  dep3: '制造三部',
  dep5: '制造五部',
  dep6: '制造六部',
  apke: '制造五部',
  lcnc: '制造三部',
}

/** KBN-01 legacy bigsscode -> 制造部中文名。 */
const SMT_DEPARTMENT_LABELS: Record<string, string> = {
  dep3: '制造三部',
  dep1: '制造一部',
  dep5: '制造五部',
  dep6: '制造六部',
  apke: '制造五部',
  lcnc: '制造三部',
}

/**
 * ⚠️ legacy 代号（`dep1/dep3/dep5/dep6/apke/lcnc`）**不出现在账套筛选下拉里** ——
 * 用户 2026-09-23 裁定账套字段只显示客户《筛选项统一.xlsx》的 12 个制造部；
 * 这些 legacy 代号走本表的旧短名兜底（「制造一部」等），既不是统称、也在表外。
 * 过滤落在 `smtRouteCascadeIndex.ts` 的选项构建处，共享口径见 `accountSetCatalog.ts`。
 *
 * ⚠️ 本表本身**不得删除**这些条目 —— 它们仍负责把已渲染数据与历史链接解析回正确代号。
 */

function text(value: unknown): string {
  return typeof value === 'string' || typeof value === 'number' ? String(value).trim() : ''
}

function normalized(value: unknown): string {
  return text(value).toLowerCase()
}

function unique(values: string[]): string[] {
  return [...new Set(values.filter(Boolean))]
}

function uniqueSorted(values: string[]): string[] {
  return unique(values).sort((left, right) => left.localeCompare(right, 'zh-CN'))
}

function canonicalRouteOrgValue(route: Kbn01RouteOption, field: SmtOrgField): string {
  if (field === 'base') return text(route.factoryCode)
  if (field === 'department') return text(route.bigsscode)
  if (field === 'majorLine') return resolveRouteMajorLine(route)
  return text(route.segcode)
}

/** 路由大线：优先 Oracle TBLSS.BIGSSCODE（API paramAlias），旧后端误填线体码时回退账套静态映射。 */
export function resolveRouteMajorLine(route: Kbn01RouteOption): string {
  const alias = text(route.paramAlias)
  const sscode = text(route.sscode)
  if (alias && normalized(alias) !== normalized(sscode)) {
    return alias
  }
  return displayKbn01BigLine(text(route.bigsscode)) || alias
}

/** 大线（制造一部 / 制造五部…），对应 C# BIGLINEGROUP。 */
export function displayKbn01BigLine(bigsscode: string): string {
  const key = normalized(bigsscode)
  if (!key) return ''
  return (
    SMT_BIGLINE_BY_BIGSSCODE[key]
    || SMT_DEPARTMENT_LABELS[key]
    || ''
  )
}

/** @deprecated 使用 displayKbn01BigLine */
export function resolveOrgDepartment(bigsscode: string): string {
  return displayKbn01BigLine(bigsscode)
}

export function displaySmtBaseValue(value: string): string {
  const key = normalized(value)
  if (!key) return ''
  return SMT_BASE_LABELS[key] || value
}

export function displaySmtDepartmentValue(value: string): string {
  const key = normalized(value)
  if (!key) return ''
  return SMT_ACCOUNT_SET_LABELS[key] || SMT_DEPARTMENT_LABELS[key] || value
}

/**
 * 工厂/账套代号 → **客户表 12 统称**（`LCT_*` / `oracle-*` / `MES_ORACLE_*`）；查不到返回 `''`。
 *
 * 为什么需要它：部分 Discovery 接口只给 `factoryCode` 不给 `sourceSystemCode`
 *（实测 KBN-05 `/departments?base=HZ`：0/7 条带 `sourceSystemCode`），若直接回落旧短名
 *（「惠州SMT」「惠州制造一部」…），会被账套可见性收口（只放行客户表 12 条统称）**全部挡下** → 下拉为空。
 *
 * 本函数**复用既有口径**：`SMT_ACCOUNT_SET_LABELS`（LCT_* → 统称）与
 * `toUnifiedAccountSetLabel`（MES_ORACLE_* → 统称），**不新增任何映射**；
 * 且只用 `isCanonicalAccountSetLabel` 放行表内项 —— 表外代号（`*_STANDBY` 等）仍然不产生值。
 */
export function accountSetLabelFromFactoryCode(code: string): string {
  const key = normalized(code)
  if (!key) return ''
  const fromLegacyTable = SMT_ACCOUNT_SET_LABELS[key]
  if (fromLegacyTable && isCanonicalAccountSetLabel(fromLegacyTable)) return fromLegacyTable
  const fromSourceSystem = toUnifiedAccountSetLabel(key)
  return fromSourceSystem && isCanonicalAccountSetLabel(fromSourceSystem) ? fromSourceSystem : ''
}

/** 制造部筛选项：MES 账套代号 + KanBanD5 登录中文名（如惠州制造一部【三期】）。 */
export function smtDepartmentMatchKeys(canonical: string): string[] {
  const keys = new Set<string>()
  const add = (value: string) => {
    const trimmed = text(value)
    if (trimmed) keys.add(trimmed)
  }

  add(canonical)
  if (normalizeKbn01RoutesBigsscode(canonical) === 'dep6') {
    add('dep6')
    add('LCT_MESSMT')
    add(displaySmtDepartmentValue('LCT_MESSMT'))
  }
  add(displaySmtDepartmentValue(canonical))
  add(SMT_DEPARTMENT_LABELS[normalized(canonical)] || '')
  for (const [alias, code] of Object.entries(SMT_DEPARTMENT_DISPLAY_ALIASES)) {
    if (normalized(code) === normalized(canonical)) {
      add(alias)
    }
  }

  return unique([...keys])
}

/**
 * 账套维度的**值函数**：统一统称放第 0 位，后面接该维度原本的返回值当历史别名。
 *
 * 统称由后端统一的 `sourceSystemCode` 解析（见 `accountSetCatalog.ts` 文件头）。
 * 本函数同时被两条路径调用，一处即双向生效 —— 别再各写一套：
 * - 产出下拉选项：`smtOrgDimensionValues(field='department')` / `optionValue`
 * - 把选中值匹配回路由：`matchesSmtOrgDimension` / `resolveSmtDepartmentBigsscode`
 *
 * `accountSetLabelFromRoute` 对表外 code（`MES_ORACLE_NC_ZB`、`*_STANDBY`）与无该字段的
 * 路由返回 `''`，由 `unique` 丢掉后自动回落到历史展示名 —— 旧后端只给 `dep1/dep3/dep5/dep6`
 * 时行为与改动前完全一致，历史链接与已渲染数据照旧可解析。
 */
export function smtDepartmentRouteValues(route: Kbn01RouteOption): string[] {
  return accountSetValuesForRoute(route, smtDepartmentMatchKeys(text(route.bigsscode)))
}

/** Portal 制造部展示名 / 账套代号 -> MES bigsscode（如 LCT_MES3HZB）。 */
export function resolveSmtDepartmentBigsscode(
  departmentLabel: string,
  routes: readonly Kbn01RouteOption[] = [],
): string {
  const selected = normalized(departmentLabel)
  if (!selected) return ''

  const canonicalFromRoutes = (candidate: string): string => {
    const trimmed = text(candidate)
    if (!trimmed) return ''
    const matched = routes.find((route) => normalized(route.bigsscode) === normalized(trimmed))
    return matched ? text(matched.bigsscode) : trimmed
  }

  for (const route of routes) {
    const bigsscode = text(route.bigsscode)
    if (!bigsscode) continue
    if (smtDepartmentRouteValues(route).some((key) => normalized(key) === selected)) {
      return bigsscode
    }
  }

  for (const [code, label] of Object.entries(SMT_ACCOUNT_SET_LABELS)) {
    if (normalized(label) === selected || normalized(code) === selected) {
      return canonicalFromRoutes(code)
    }
  }
  for (const [alias, code] of Object.entries(SMT_DEPARTMENT_DISPLAY_ALIASES)) {
    if (normalized(alias) === selected) {
      return canonicalFromRoutes(code)
    }
  }
  for (const [code, label] of Object.entries(SMT_DEPARTMENT_LABELS)) {
    if (normalized(label) === selected || normalized(code) === selected) {
      return canonicalFromRoutes(code)
    }
  }

  return canonicalFromRoutes(departmentLabel)
}

/** 大线筛选项：BIGLINEGROUP / TBLSS.BIGSSCODE（制造一部 / 制造五部…）。 */
export function majorLineMatchKeys(majorLine: string): string[] {
  const trimmed = text(majorLine)
  return trimmed ? unique([trimmed]) : []
}

function workshopSegDesc(route: Kbn01RouteOption): string {
  return text(route.segDesc)
}

export { resolveWorkshopDesc, SMT_SEGCODE_FALLBACK_LABELS } from './workshopSegLabels.ts'

export function formatSmtWorkshopLabel(segcode: string, segDesc: string): string {
  return resolveWorkshopDesc(text(segcode), segDesc)
}

function formatWorkshopLabel(segcode: string, segDesc: string): string {
  return formatSmtWorkshopLabel(segcode, segDesc)
}

export function readKbn01WorkshopLabel(route: Kbn01RouteOption): string {
  const desc = workshopSegDesc(route)
  const code = text(route.segcode)
  return desc || code
}

export function buildWorkshopLabelsBySegcode(routes: readonly Kbn01RouteOption[]): Map<string, string> {
  const bySegcode = new Map<string, string>()
  for (const route of routes) {
    const code = text(route.segcode)
    if (!code || bySegcode.has(code)) continue
    bySegcode.set(code, formatWorkshopLabel(code, workshopSegDesc(route)))
  }

  const labels = new Map<string, string>()
  for (const [code, desc] of bySegcode) {
    labels.set(code, desc)
  }
  return labels
}

export function workshopOptionLabel(
  route: Kbn01RouteOption,
  routesInScope: readonly Kbn01RouteOption[] | Map<string, string>,
): string {
  const code = text(route.segcode)
  if (!code) return ''
  const labels = routesInScope instanceof Map
    ? routesInScope
    : buildWorkshopLabelsBySegcode(routesInScope)
  return labels.get(code) || workshopSegDesc(route) || code
}

export type SmtOrgMatchContext = {
  workshopLabelsBySegcode: Map<string, string>
}

export function createSmtOrgMatchContext(routes: readonly Kbn01RouteOption[]): SmtOrgMatchContext {
  return { workshopLabelsBySegcode: buildWorkshopLabelsBySegcode(routes) }
}

export function displaySmtOrgValue(field: SmtOrgField, value: string): string {
  if (field === 'base') return displaySmtBaseValue(value)
  if (field === 'department') return displaySmtDepartmentValue(value)
  return text(value)
}

export function smtOrgDimensionValues(
  route: Kbn01RouteOption,
  field: SmtOrgField,
  contextRoutes: readonly Kbn01RouteOption[] | SmtOrgMatchContext = [],
): string[] {
  const canonical = canonicalRouteOrgValue(route, field)
  if (!canonical) return []

  if (field === 'base') {
    const display = displaySmtBaseValue(canonical)
    return display !== canonical ? unique([display, canonical]) : unique([display])
  }

  if (field === 'department') {
    // 账套维度统一走 `smtDepartmentRouteValues`（统称在第 0 位），与
    // `optionValue` / `resolveSmtDepartmentBigsscode` 同一个值函数 —— 三处口径必须一致。
    return smtDepartmentRouteValues(route)
  }

  if (field === 'majorLine') {
    return majorLineMatchKeys(resolveRouteMajorLine(route))
  }

  const workshopLabels = contextRoutes instanceof Map
    ? contextRoutes
    : 'workshopLabelsBySegcode' in contextRoutes
      ? contextRoutes.workshopLabelsBySegcode
      : buildWorkshopLabelsBySegcode(contextRoutes)
  const code = text(route.segcode)
  const desc = workshopSegDesc(route)
  const plainDesc = resolveWorkshopDesc(code, desc)
  const routeLabel = formatWorkshopLabel(code, desc) || plainDesc || code
  const sharedLabel = workshopLabels.get(code)
  const legacyLabel = code && plainDesc ? `${plainDesc} (${code})` : ''
  return unique([routeLabel, sharedLabel, plainDesc, desc, code, legacyLabel])
}

export function matchesSmtOrgDimension(
  route: Kbn01RouteOption,
  field: SmtOrgField,
  selectedValue: unknown,
  contextRoutes: readonly Kbn01RouteOption[] | SmtOrgMatchContext = [],
): boolean {
  const selected = normalized(selectedValue)
  if (!selected) return true
  return smtOrgDimensionValues(route, field, contextRoutes).some((value) => normalized(value) === selected)
}

function optionValue(
  route: Kbn01RouteOption,
  field: SmtOrgField,
  contextRoutes: readonly Kbn01RouteOption[],
): string {
  if (field === 'workshop') {
    return workshopOptionLabel(route, contextRoutes)
  }
  if (field === 'department') {
    // ⚠️ 必须保留 `displaySmtDepartmentValue` 这一层回落：`smtDepartmentRouteValues` 的第 0 位
    // 在**没有 sourceSystemCode 的路由**（旧后端 / fixture）上会是裸代号 `LCT_MESSMT` ——
    // 直接取 [0] 会让下拉退化成代号，这是历史上踩过的坑。
    const canonical = text(route.bigsscode)
    // 表外 code → `accountSetValuesForRoute` 返回 `[]` → `[0]` 为 undefined → 空串，
    // 该路由不下发（`uniqueSorted`/`unique` 会丢掉空值）。
    return accountSetValuesForRoute(route, [displaySmtDepartmentValue(canonical) || canonical])[0] || ''
  }
  if (field === 'majorLine') {
    return resolveRouteMajorLine(route)
  }
  return smtOrgDimensionValues(route, field, contextRoutes)[0] || ''
}

/**
 * kanbanType → 制程段。
 *
 * `line` 可选但**强烈建议传**：组装与组装-维修共用 kanbanType ZZ，只按 kanbanType
 * 反查会永远取到「组装」，维修线样式因此不可达（#4/#15/#25）。传线体编码后由
 * `resolveProcessSectionForLine` 先做覆盖。
 */
export function resolveProcessSectionFromKanbanType(
  kanbanType: string,
  line = '',
  workshopSegcode = '',
): string | null {
  const normalizedType = normalizeKbn01RouteValue(kanbanType)
  for (const [processSection, config] of Object.entries(SMT_PROCESS_BACKEND_ROUTE_MAP)) {
    if (normalizeKbn01RouteValue(config.kanbanType) === normalizedType) {
      // 「组装/维修」共用 kanbanType ZZ，需带上车问编码才能区分（维修车间 segcode='TS'）。
      return resolveProcessSectionForLine(line, processSection, workshopSegcode)
    }
  }
  return null
}

/** New KBN-01 catalogs use the selected account/workshop/line's actual MES code. */
export function resolveProcessSectionForRoute(route: Kbn01RouteOption, useMesProcessSection = false): string | null {
  if (useMesProcessSection && Object.prototype.hasOwnProperty.call(route, 'processSectionCode')) {
    return readKbn01ProcessSection(route)
  }
  // Compatibility for older servers only. Empty/unknown codes from the new server never fall back.
  return resolveProcessSectionFromKanbanType(route.kanbanType, route.sscode, route.segcode)
}

export function routeMatchesProfileRule(
  route: Kbn01RouteOption,
  rule: (typeof DASHBOARD_PROFILE_RULES)[number],
): boolean {
  const expectedRoute = SMT_PROCESS_BACKEND_ROUTE_MAP[rule.processSection]
  if (!expectedRoute) return false
  return (
    normalizeKbn01RouteValue(route.sscode) === normalizeKbn01RouteValue(rule.line)
    && normalizeKbn01RouteValue(route.kanbanType) === normalizeKbn01RouteValue(expectedRoute.kanbanType)
  )
}

export function filterSmtRoutesByOrg(
  routes: readonly Kbn01RouteOption[],
  filters: SmtCascadeFilterValues,
  orgContext: SmtOrgMatchContext | readonly Kbn01RouteOption[] = routes,
  useMesProcessSection = false,
): Kbn01RouteOption[] {
  const matchContext = Array.isArray(orgContext) ? createSmtOrgMatchContext(orgContext) : orgContext
  return routes.filter((route) => {
    if (!matchesSmtOrgDimension(route, 'base', filters.base, matchContext)) return false
    if (!matchesSmtOrgDimension(route, 'department', filters.department, matchContext)) return false
    if (!matchesSmtOrgDimension(route, 'majorLine', filters.majorLine, matchContext)) return false
    if (!matchesSmtOrgDimension(route, 'workshop', filters.workshop, matchContext)) return false
    if (filters.processSection) {
      if (!sameKbn01ProcessSection(resolveProcessSectionForRoute(route, useMesProcessSection), filters.processSection)) return false
    }
    if (filters.line && normalizeKbn01RouteValue(route.sscode) !== normalizeKbn01RouteValue(filters.line)) {
      return false
    }
    return true
  })
}

export function buildSmtOrgOptionsFromRoutes(
  routes: readonly Kbn01RouteOption[],
  filters: SmtCascadeFilterValues,
): { bases: string[]; departments: string[]; majorLines: string[]; workshops: string[] } {
  const scopedForBase = routes.filter((route) => matchesSmtOrgDimension(route, 'base', filters.base, routes))
  const scopedForDepartment = scopedForBase.filter((route) =>
    matchesSmtOrgDimension(route, 'department', filters.department, routes),
  )
  const scopedForMajorLine = scopedForDepartment.filter((route) =>
    matchesSmtOrgDimension(route, 'majorLine', filters.majorLine, routes),
  )

  return {
    bases: uniqueSorted(routes.map((route) => optionValue(route, 'base', routes))),
    departments: filters.base
      ? uniqueSorted(scopedForBase.map((route) => optionValue(route, 'department', routes)))
      : [],
    majorLines: filters.department
      ? uniqueSorted(scopedForDepartment.map((route) => optionValue(route, 'majorLine', routes)))
      : [],
    workshops: filters.majorLine
      ? uniqueSorted([...buildWorkshopLabelsBySegcode(scopedForMajorLine).values()])
      : [],
  }
}

export function getProcessSectionsFromRoutes(
  routes: readonly Kbn01RouteOption[],
  allowedSections: readonly string[],
  _customer?: string,
  useMesProcessSection = false,
): string[] {
  const allowed = new Set(allowedSections.length > 0 ? allowedSections : Object.keys(SMT_PROCESS_BACKEND_ROUTE_MAP))
  const sections = new Set<string>()
  for (const route of routes) {
    const processSection = resolveProcessSectionForRoute(route, useMesProcessSection)
    if (processSection && ((useMesProcessSection && Object.prototype.hasOwnProperty.call(route, 'processSectionCode'))
      || [...allowed].some((section) => sameKbn01ProcessSection(processSection, section)))) {
      sections.add(processSection)
    }
  }
  return uniqueSorted([...sections])
}

export function getLinesFromRoutes(
  routes: readonly Kbn01RouteOption[],
  processSection: string,
  _customer?: string,
  useMesProcessSection = false,
): string[] {
  return uniqueSorted(
    routes
      .filter((route) => sameKbn01ProcessSection(resolveProcessSectionForRoute(route, useMesProcessSection), processSection))
      .map((route) => normalizeKbn01RouteValue(route.sscode)),
  )
}

const SMT_AUTHORIZED_CONTEXT_CUSTOMER_PRIORITY: readonly DashboardCustomer[] = [
  '示例客户',
  'OV',
  '汽车电子',
  '三星',
]

function inferCustomerForAuthorizedRoute(processSection: string, line: string): DashboardCustomer | null {
  for (const customer of SMT_AUTHORIZED_CONTEXT_CUSTOMER_PRIORITY) {
    if (resolveDashboardContext({ customer, processSection, line })) return customer
  }
  for (const customer of DASHBOARD_CUSTOMERS) {
    if (SMT_AUTHORIZED_CONTEXT_CUSTOMER_PRIORITY.includes(customer)) continue
    if (resolveDashboardContext({ customer, processSection, line })) return customer
  }
  return null
}

/**
 * 在 KBN-01 授权路由存在时，允许任意已授权线体进入看板；
 * 展示 Profile 仍由客户 + 制程段解析，客户优先沿用静态唯一组合，否则按授权路由推断。
 */
export function resolveAuthorizedSmtDashboardContext(
  filters: { customer?: string; processSection: string; line: string },
  orgFilters: SmtCascadeFilterValues,
  authorizedRoutes: readonly Kbn01RouteOption[],
  useMesProcessSection = false,
): DashboardContext | null {
  const processSection = legacyKbn01ProcessSection(filters.processSection)
  const line = normalizeKbn01RouteValue(filters.line)
  if (!processSection || !line) return null

  const customer = filters.customer?.trim()
  if (customer) {
    const resolved = resolveDashboardContext({ customer, processSection, line })
    if (resolved) return resolved
  }

  const legacy = resolveDashboardContext({ processSection, line })
  if (legacy) return legacy

  const orgContext = createSmtOrgMatchContext(authorizedRoutes)
  const matchingRoutes = filterSmtRoutesByOrg(
    authorizedRoutes,
    { ...orgFilters, processSection, line },
    orgContext,
    useMesProcessSection,
  )
  if (matchingRoutes.length === 0) return null

  const inferredCustomer = inferCustomerForAuthorizedRoute(processSection, line) ?? '示例客户'
  return resolveDashboardContext({
    customer: inferredCustomer,
    processSection,
    line,
  }) ?? resolveDashboardContext({
    customer: '示例客户',
    processSection,
    line,
  })
}

/** @deprecated 下拉「有数据」以授权路由为准，不再用静态 profile 过滤。 */
export function isSelectableSmtPortalEntry(
  processSection: string,
  line: string,
  _dashboardCode?: string | null,
): boolean {
  return Boolean(processSection.trim() && normalizeKbn01RouteValue(line))
}

export type SmtPortalCombinationCheck = {
  dashboardCode?: string | null
  processSection: string
  line: string
  orgFilters: SmtCascadeFilterValues
  authorizedRoutes: readonly Kbn01RouteOption[]
  useMesProcessSection?: boolean
}

/** Portal 可选组合 = 当前组织筛选下存在授权路由。 */
export function isSelectableSmtPortalCombination(params: SmtPortalCombinationCheck): boolean {
  const processSection = params.processSection.trim()
  const line = normalizeKbn01RouteValue(params.line)
  if (!processSection || !line) return false

  const orgContext = createSmtOrgMatchContext(params.authorizedRoutes)
  return filterSmtRoutesByOrg(
    params.authorizedRoutes,
    { ...params.orgFilters, processSection, line },
    orgContext,
    params.useMesProcessSection === true,
  ).length > 0
}

export type AuthorizedSmtRouteLookupResult =
  | { route: Kbn01RouteOption; reason?: undefined; matchCount?: undefined }
  | { route: null; reason: 'not_found' | 'ambiguous'; matchCount: number }

/** 与 Portal 级联一致：先按组织 + 制程段 + 线体筛选，再要求 kanbanType 唯一。 */
export function findAuthorizedSmtKbn01Route(
  routes: readonly Kbn01RouteOption[],
  query: Pick<SmtProductionQuery, 'processSection' | 'line' | 'base' | 'department' | 'majorLine' | 'workshop'>,
  useMesProcessSection = false,
): AuthorizedSmtRouteLookupResult {
  const processSection = query.processSection.trim()
  const line = normalizeKbn01RouteValue(query.line)
  const expectedRoute = SMT_PROCESS_BACKEND_ROUTE_MAP[legacyKbn01ProcessSection(processSection)]
  if (!expectedRoute || !line) {
    return { route: null, reason: 'not_found', matchCount: 0 }
  }

  const expectedKanbanType = normalizeKbn01RouteValue(expectedRoute.kanbanType)
  const orgContext = createSmtOrgMatchContext(routes)
  const scopedMatches = filterSmtRoutesByOrg(
    routes,
    {
      base: query.base,
      department: query.department,
      majorLine: query.majorLine,
      workshop: query.workshop,
      processSection,
      line,
    },
    orgContext,
    useMesProcessSection,
  ).filter((route) => normalizeKbn01RouteValue(route.kanbanType) === expectedKanbanType)

  if (scopedMatches.length === 1) {
    return { route: scopedMatches[0] }
  }
  if (scopedMatches.length > 1) {
    return { route: null, reason: 'ambiguous', matchCount: scopedMatches.length }
  }

  // A legacy workshop/major-line label may differ from the target vocabulary. Relax those
  // child fields only; the chosen base/account set and requested MES process remain binding.
  const globalMatches = filterSmtRoutesByOrg(routes, {
    base: query.base,
    department: query.department,
    processSection,
    line,
  }, orgContext, useMesProcessSection)
    .filter((route) => normalizeKbn01RouteValue(route.kanbanType) === expectedKanbanType)
  if (globalMatches.length === 1) {
    return { route: globalMatches[0] }
  }
  return {
    route: null,
    reason: globalMatches.length > 1 ? 'ambiguous' : 'not_found',
    matchCount: globalMatches.length,
  }
}

export function isKbn01SmtPortalDashboardCode(code?: string | null): boolean {
  return code === 'smt_production_achievement' || code === 'line_body_wip'
}

export function isHmiSmtPortalDashboardCode(code?: string | null): boolean {
  return code === 'line_body' || code === 'hmi_line_dashboard'
}

/** 链接中的布尔参数恢复为筛选选项文案，空值仍保留为未选择。 */
export function displaySmtVisibilityValue(value?: string | boolean | number): string {
  const normalized = String(value ?? '').trim()
  if (['显示', 'true', '1', 'show'].includes(normalized.toLowerCase())) return '显示'
  if (normalized === '不显示') return '不显示'
  if (['隐藏', 'false', '0', 'hide'].includes(normalized.toLowerCase())) return '隐藏'
  return normalized
}

/**
 * 链接/预设里的「区域6展示」恢复为面板中文文案。
 * 链接与快照请求里存的是后端枚举（`STAFF` / `WIP`），面板选项是中文；
 * 不折算就会在筛选框里显示成英文（用户 2026-11-03 反馈）。
 * 空值仍保留为未选择，未知值原样返回，不吞用户状态。
 */
export function displaySmtA6VariantValue(value?: string): string {
  const normalized = String(value ?? '').trim()
  if (!normalized) return ''
  if (normalized === 'STAFF' || normalized === SMT_A6_VARIANT_DISPLAY.STAFF) return SMT_A6_VARIANT_DISPLAY.STAFF
  if (normalized === 'WIP' || normalized === SMT_A6_VARIANT_DISPLAY.WIP) return SMT_A6_VARIANT_DISPLAY.WIP
  return normalized
}

/** Portal 预览与全屏直连共用：从筛选值生成完整 SMT 线体看板 query。 */
export function buildSmtPortalLineDashboardQuery(
  filterValues: Record<string, string>,
  options: {
    routes: readonly Kbn01RouteOption[]
    dashboardCode: string
  },
): Record<string, string> {
  const isHmi = isHmiSmtPortalDashboardCode(options.dashboardCode)
  const useMesProcessSection = isKbn01SmtPortalDashboardCode(options.dashboardCode)
  const processSection = filterValues.processSection?.trim() || ''
  const line = normalizeKbn01RouteValue(filterValues.line)
  const query: Record<string, string> = {}

  for (const key of ['base', 'department', 'majorLine', 'workshop', 'line', 'processSection', 'model', 'date', 'mode'] as const) {
    const value = filterValues[key]?.trim()
    if (value) query[key] = value
  }
  if (line) query.line = line
  if (!query.mode) query.mode = '正常'
  if (!query.date) query.date = getSmtDefaultDate()

  /*
   * HMI 的「车间」是 C# zkkbsscode 分组名（如「3号楼二楼生产达成看板（组装）」），
   * 不是 KBN-01 路由的 TBLSEG 车间；路由解析只按 基地 + 帐套 + 线体 + 工段。
   * 展示值仍保留在 query 里，供链接/调试查看。
   */
  const routeOrgValues = {
    base: filterValues.base,
    department: filterValues.department,
    majorLine: isHmi ? '' : filterValues.majorLine,
    workshop: isHmi ? '' : filterValues.workshop,
  }
  const context = resolveAuthorizedSmtDashboardContext(
    { customer: isHmi ? '示例客户' : undefined, processSection, line },
    routeOrgValues,
    options.routes,
    useMesProcessSection,
  )
  if (context) {
    query.customer = context.customer
    query.processSection = context.processSection
    query.line = context.line
  }

  const routeLookup = findAuthorizedSmtKbn01Route(options.routes, {
    ...routeOrgValues,
    processSection: query.processSection || processSection,
    line: query.line || line,
  }, useMesProcessSection)
  if (routeLookup.route?.routeId) {
    query.routeId = routeLookup.route.routeId
  }

  const appendOptionalPortalNumber = (
    key: 'attendance' | 'attendanceStandard' | 'dailyTarget' | 'hourlyStandardOutput',
  ) => {
    const value = filterValues[key]?.trim()
    if (value) query[key] = value
  }

  if (isHmi) {
    // C# XMKB line boards compute 当班目标/标准出勤/出勤 from the source, and the HMI portal
    // hides these manual inputs. Never inject the legacy preview defaults into the URL: they
    // would override the snapshot with fixed values (e.g. 3500/24/25) on every HMI line.
    query.date = filterValues.date?.trim() || SMT_DEFAULT_DISPLAY_VALUES.date
  } else {
    appendOptionalPortalNumber('attendance')
    appendOptionalPortalNumber('attendanceStandard')
    appendOptionalPortalNumber('dailyTarget')
    appendOptionalPortalNumber('hourlyStandardOutput')
    query.a6Variant = resolveSmtA6Variant(filterValues.a6Variant)
    for (const key of ['showDeploymentPoint', 'showEsd', 'showEnvironment', 'showTop3'] as const) {
      const displayValue = displaySmtVisibilityValue(filterValues[key])
      query[key] = displayValue !== '不显示' && displayValue !== '隐藏' ? 'true' : 'false'
    }
  }

  if (options.dashboardCode === 'line_body_wip') {
    query.a6Variant = 'WIP'
  }

  // #13（0926 用户裁定「按当前线体执行」）：勾选「维修专属样式」时透传 repairStyle。
  // 两个入口（通用 / HMI）都支持 —— HMI 也在自己的字段表里保留了该勾选项。
  // 未勾选时不写该 key，保持与历史链接/历史 query 的兼容。
  if (filterValues.repairStyle?.trim() === 'true') {
    query.repairStyle = 'true'
  }

  return query
}
