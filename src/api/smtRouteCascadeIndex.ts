import { SMT_PROCESS_BACKEND_ROUTE_MAP } from '@/config/smtProduction'
import { resolveAuthoritativeLineProcessSection } from '@/config/smtLayoutProfiles'
import { resolveKbn01LineProcessSection } from '@/config/kbn01LineProcessSections'
import type { Kbn01RouteOption } from '@/types/kbn01'
import { normalizeKbn01RouteValue } from '@/utils/smtRouteMetadata'
import { accountSetValuesForRoute, isCanonicalAccountSetLabel } from './accountSetCatalog'
import type { SmtCascadeFilterValues } from './smtPortalFilters'
import {
  buildWorkshopLabelsBySegcode,
  displaySmtBaseValue,
  displaySmtDepartmentValue,
  formatSmtWorkshopLabel,
  majorLineMatchKeys,
  resolveProcessSectionForRoute,
  resolveRouteMajorLine,
  resolveWorkshopDesc,
  smtDepartmentMatchKeys,
} from './smtPortalFilters'
import { sameKbn01ProcessSection } from './kbn01ProcessSections'

export type SmtRouteCascadeEntry = {
  baseLabel: string
  departmentLabel: string
  /** 路由的 bigsscode；HMI 中控车间目录按帐套取数时使用。 */
  bigsscode: string
  majorLineLabel: string
  workshopLabel: string
  baseKeys: readonly string[]
  departmentKeys: readonly string[]
  majorLineKeys: readonly string[]
  workshopKeys: readonly string[]
  processSection: string | null
  processSectionFromMes?: boolean
  line: string
}

export type SmtRouteCascadeIndex = {
  entries: readonly SmtRouteCascadeEntry[]
}

function text(value: unknown): string {
  return typeof value === 'string' || typeof value === 'number' ? String(value).trim() : ''
}

function normalized(value: unknown): string {
  return text(value).toLowerCase()
}

function unique(values: Array<string | undefined>): string[] {
  return [...new Set(values.map((value) => text(value)).filter(Boolean))]
}

function uniqueSorted(values: string[]): string[] {
  return unique(values).sort((left, right) => left.localeCompare(right, 'zh-CN'))
}

function displayKeys(canonical: string, display: string): string[] {
  if (!canonical) return []
  return display !== canonical ? unique([display, canonical]) : unique([display])
}

export function entryMatchesKeys(keys: readonly string[], selectedValue: unknown): boolean {
  const selected = normalized(selectedValue)
  if (!selected) return true
  return keys.some((key) => normalized(key) === selected)
}

/** 有数据 = KBN-01 授权路由且 kanbanType 能映射到制程段。 */
export function entryHasPortalData(entry: SmtRouteCascadeEntry): boolean {
  return Boolean(entry.processSection && entry.line)
}

export function buildSmtRouteCascadeIndex(routes: readonly Kbn01RouteOption[], useMesProcessSection = false): SmtRouteCascadeIndex {
  const workshopLabelsBySegcode = buildWorkshopLabelsBySegcode(routes)
  const entries = routes.map((route) => {
    const segcode = text(route.segcode)
    const segDesc = text(route.segDesc)
    const workshopDesc = resolveWorkshopDesc(segcode, segDesc)
    const routeWorkshopLabel = formatSmtWorkshopLabel(segcode, segDesc) || workshopDesc || segcode
    const legacyWorkshopLabel = segcode && workshopDesc ? `${workshopDesc} (${segcode})` : ''
    const workshopLabel = routeWorkshopLabel
    const baseCanonical = text(route.factoryCode)
    const bigsscode = text(route.bigsscode)
    const departmentCanonical = bigsscode
    const majorLineLabel = resolveRouteMajorLine(route)
    const processSection = resolveProcessSectionForRoute(route, useMesProcessSection)
    const line = normalizeKbn01RouteValue(route.sscode)
    // 账套统称优先取自后端统一的 `sourceSystemCode`（表外返回 ''，自动落回旧展示名）。
    // 该值同时进 `departmentLabel`（产出下拉）与 `departmentKeys`（把选中值匹配回路由），
    // 两边必须一致 —— 只放进任一边都会「能选不能用」或「看不到但能选」。
    // 表外 code（组包库 / `_STANDBY`）→ `[]` → `departmentLabel` 为空串，
    // 该路由不进账套下拉（`querySmtCascadeOptions` 的 `isCanonicalAccountSetLabel` 兜底），
    // 也不参与按账套的匹配。`departmentKeys` 仍保留 legacy key，历史链接照旧可解析。
    const accountSetValues = accountSetValuesForRoute(route, [
      displaySmtDepartmentValue(departmentCanonical) || departmentCanonical,
    ])
    const unifiedDepartmentLabel = accountSetValues[0] || ''
    return {
      baseLabel: displaySmtBaseValue(baseCanonical) || baseCanonical,
      departmentLabel: unifiedDepartmentLabel,
      bigsscode,
      majorLineLabel,
      workshopLabel,
      baseKeys: displayKeys(baseCanonical, displaySmtBaseValue(baseCanonical)),
      departmentKeys: unique([unifiedDepartmentLabel, ...smtDepartmentMatchKeys(bigsscode)]),
      majorLineKeys: majorLineMatchKeys(majorLineLabel),
      workshopKeys: unique([
        routeWorkshopLabel,
        workshopLabelsBySegcode.get(segcode),
        workshopDesc,
        segDesc,
        segcode,
        legacyWorkshopLabel,
      ]),
      processSection,
      processSectionFromMes: useMesProcessSection && Object.prototype.hasOwnProperty.call(route, 'processSectionCode'),
      line,
    }
  })
  return { entries }
}

export function collectProcessSectionsFromRoutes(routes: readonly Kbn01RouteOption[], useMesProcessSection = false): string[] {
  const sections = new Set<string>()
  for (const route of routes) {
    const processSection = resolveProcessSectionForRoute(route, useMesProcessSection)
    if (processSection) sections.add(processSection)
  }
  return uniqueSorted([...sections])
}

export const SMT_PORTAL_PROCESS_SECTIONS = Object.keys(SMT_PROCESS_BACKEND_ROUTE_MAP)

/**
 * 线体 → 权威工段的**唯一解析入口**（两级，先窄后宽）：
 *
 *   1. 客户 Excel 权威表 `DASHBOARD_PROFILE_RULES`（16 条，客户已确认，优先级最高）；
 *   2. `src/config/kbn01LineProcessSections.ts`（由 `MES_DB.TBLSS.PROCESSSECTION` 生成，
 *      覆盖约 1000 条真实线体；含「车间名 + 线体」消歧分支）。
 *
 * 两级都查不到 → `null`。调用方**不得据此猜测**（0927 用户口径：工段应由业务台账确定）。
 */
export function resolveLineProcessSection(line: string, workshop?: string): string | null {
  return resolveAuthoritativeLineProcessSection(line) ?? resolveKbn01LineProcessSection(line, workshop)
}

/**
 * 线体已选但工段为空时「自动带出」哪个工段。
 *
 * ⚠️ 0927 二轮实测（真实后端 1557 条线体）：KBN-01 对**每条线体**都下发全部 8 种 kanbanType，
 * 「工艺最靠前」并不等于「该线体的工段」；旧实现回落「工艺顺序第一个」会让 1544/1557 条线体
 * 被默认成贴片。因此这里**只认权威映射**（`resolveLineProcessSection`），其余返回 `''`
 * （留空，由操作员显式选择），不再给出无依据的默认值。
 *
 * 表内线体但候选里没有该工段（理论上不会发生）同样返回 `''`，不凭空造值。
 *
 * @param workshop 当前选中的车间展示名（用于消解 TBLSS 里的真实跨账套冲突，可不传）。
 */
export function pickAutoProcessSection(
  options: readonly string[], line = '', workshop = '', processSectionFromMes = false,
): string {
  // A single candidate from the scoped MES directory is sufficient, including a newly added line.
  if (processSectionFromMes) return options.length === 1 ? options[0] || '' : ''
  const authoritative = resolveLineProcessSection(line, workshop)
  if (authoritative && options.includes(authoritative)) return authoritative
  return ''
}

export function hasScopedMesProcessSection(
  index: SmtRouteCascadeIndex | null, filters: SmtCascadeFilterValues,
): boolean {
  const line = normalizeKbn01RouteValue(filters.line)
  return Boolean(line && index?.entries.some((entry) => entry.processSectionFromMes
    && entry.line === line
    && entryMatchesKeys(entry.baseKeys, filters.base)
    && entryMatchesKeys(entry.departmentKeys, filters.department)
    && entryMatchesKeys(entry.majorLineKeys, filters.majorLine)
    && entryMatchesKeys(entry.workshopKeys, filters.workshop)))
}

export function hasAuthorizedPortalDataInIndex(
  index: SmtRouteCascadeIndex | null,
  filters: SmtCascadeFilterValues,
  processSection: string,
  line: string,
): boolean {
  if (!index) return false
  const normalizedSection = processSection.trim()
  const normalizedLine = normalizeKbn01RouteValue(line)
  if (!normalizedSection || !normalizedLine) return false

  for (const entry of index.entries) {
    if (!sameKbn01ProcessSection(entry.processSection, normalizedSection) || entry.line !== normalizedLine) continue
    if (!entryMatchesKeys(entry.baseKeys, filters.base)) continue
    if (!entryMatchesKeys(entry.departmentKeys, filters.department)) continue
    if (!entryMatchesKeys(entry.majorLineKeys, filters.majorLine)) continue
    if (!entryMatchesKeys(entry.workshopKeys, filters.workshop)) continue
    if (entryHasPortalData(entry)) return true
  }
  return false
}

export function countAuthorizedPortalDataEntries(
  index: SmtRouteCascadeIndex | null,
  filters: SmtCascadeFilterValues = {},
): number {
  if (!index) return 0
  let count = 0
  for (const entry of index.entries) {
    if (!entryHasPortalData(entry)) continue
    if (!entryMatchesKeys(entry.baseKeys, filters.base)) continue
    if (!entryMatchesKeys(entry.departmentKeys, filters.department)) continue
    if (!entryMatchesKeys(entry.majorLineKeys, filters.majorLine)) continue
    if (!entryMatchesKeys(entry.workshopKeys, filters.workshop)) continue
    count += 1
  }
  return count
}

export function querySmtCascadeOptions(
  index: SmtRouteCascadeIndex | null,
  filters: SmtCascadeFilterValues,
  allowedProcessSections: readonly string[],
): {
  bases: string[]
  departments: string[]
  majorLines: string[]
  workshops: string[]
  processSections: string[]
  lines: string[]
} {
  if (!index || index.entries.length === 0) {
    return { bases: [], departments: [], majorLines: [], workshops: [], processSections: [], lines: [] }
  }

  const allowed = new Set(
    allowedProcessSections.length > 0 ? allowedProcessSections : SMT_PORTAL_PROCESS_SECTIONS,
  )
  const bases = new Set<string>()
  const departments = new Set<string>()
  const majorLines = new Set<string>()
  const workshops = new Set<string>()
  const processSections = new Set<string>()
  const lines = new Set<string>()
  const normalizedLine = normalizeKbn01RouteValue(filters.line)

  for (const entry of index.entries) {
    if (entry.baseLabel) bases.add(entry.baseLabel)
    if (!entryMatchesKeys(entry.baseKeys, filters.base)) continue
    // 账套（制造部）筛选字段只显示客户《筛选项统一.xlsx》的 12 个制造部，表外一律隐藏
    // （用户 2026-09-23 裁定）。legacy 代号 `dep1/dep3/dep5/dep6/…` 在此被挡下 ——
    // 它们经 `SMT_DEPARTMENT_LABELS` 兜底成「制造一部」这类旧短名，既不是统称也在表外，
    // 正是「下拉多显示了旧名」的成因。在只能连到该后端的环境里本下拉会几乎空掉，
    // 这是用户**已知悉并接受**的有意行为，不要为它加"兜底显示"。
    // 注意：只过滤本下拉；`entry.departmentKeys` 仍保留 legacy key，历史链接照旧可解析。
    if (filters.base && entry.departmentLabel && isCanonicalAccountSetLabel(entry.departmentLabel)) {
      departments.add(entry.departmentLabel)
    }
    if (!entryMatchesKeys(entry.departmentKeys, filters.department)) continue
    if (filters.department && entry.majorLineLabel) majorLines.add(entry.majorLineLabel)
    if (!entryMatchesKeys(entry.majorLineKeys, filters.majorLine)) continue
    if (filters.majorLine && entry.workshopLabel) workshops.add(entry.workshopLabel)
    if (!entryMatchesKeys(entry.workshopKeys, filters.workshop)) continue
    if (filters.workshop && entry.line && (entry.processSectionFromMes || entryHasPortalData(entry))) {
      lines.add(entry.line)
    }
    if (!entryHasPortalData(entry)) continue
    // 线体选中后：工段候选 = 索引内**全部**有数据的工段（不再只取该线体自己的那一个）。
    // 后端 MES 数据里每条线体只带一个 processSectionCode，只取本线体的话下拉恒为
    // 默认值那一个，无法切换；默认值仍由权威映射回填，候选集放开给用户切换
    // （用户 2026-10-18 口径：默认选中后应能选择其它工段）。
    if (normalizedLine && entry.processSection
      && (entry.processSectionFromMes || [...allowed].some((section) => sameKbn01ProcessSection(entry.processSection, section)))) {
      processSections.add(entry.processSection)
    }
  }


  /*
   * 工段候选保持**该线体的全部候选**（授权工段集内的条目），不再收窄成权威映射
   * 的那一个：选中线体后工段会被自动回填权威值（autoSelectLineDashboardGeneral
   * ProcessSection），但用户仍要能在下拉里切换到其它工段（用户 2026-10-18 要求）。
   * 权威映射只决定默认值，不再决定候选集。
   */
  return {
    bases: uniqueSorted([...bases]),
    departments: uniqueSorted([...departments]),
    majorLines: uniqueSorted([...majorLines]),
    workshops: uniqueSorted([...workshops]),
    processSections: uniqueSorted([...processSections]),
    lines: uniqueSorted([...lines]),
  }
}

/** 在当前基地/制造部下，指定制程段有哪些车间存在授权线体。 */
export function querySmtWorkshopsWithLines(
  index: SmtRouteCascadeIndex | null,
  filters: SmtCascadeFilterValues,
  processSection: string,
): string[] {
  if (!index || !processSection.trim()) return []
  const workshops = new Set<string>()
  for (const entry of index.entries) {
    if (!sameKbn01ProcessSection(entry.processSection, processSection.trim())) continue
    if (!entryHasPortalData(entry)) continue
    if (!entryMatchesKeys(entry.baseKeys, filters.base)) continue
    if (!entryMatchesKeys(entry.departmentKeys, filters.department)) continue
    if (!entryMatchesKeys(entry.majorLineKeys, filters.majorLine)) continue
    if (entry.workshopLabel) workshops.add(entry.workshopLabel)
  }
  return uniqueSorted([...workshops])
}
