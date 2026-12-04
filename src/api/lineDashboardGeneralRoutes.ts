import { fetchDashboardRoutes, type DashboardRouteRecord } from './dashboardSnapshots'
import { resolveProcessSectionFromKanbanType, smtOrgDimensionValues } from './smtPortalFilters'
import type { Kbn01RouteOption } from '@/types/kbn01'

/** 通用线体看板路由目录：/api/v1/dashboards/LINE_DASHBOARD_GENERAL/routes。 */
export const LINE_DASHBOARD_GENERAL_CODE = 'LINE_DASHBOARD_GENERAL'

type OrgField = 'base' | 'department' | 'majorLine' | 'workshop'

export type LineProcessSection = { code: string; name: string }

export function usesLineDashboardGeneralProcessSections(code?: string | null): boolean {
  return code === 'smt_production_achievement' || code === 'line_body' || code === 'hmi_line_dashboard'
}

function text(value: unknown): string {
  return typeof value === 'string' || typeof value === 'number' ? String(value).trim() : ''
}

function normalized(value: unknown): string {
  return text(value).toLowerCase()
}

function firstValue(route: DashboardRouteRecord, keys: readonly string[]): string {
  for (const key of keys) {
    const value = text(route[key])
    if (value) return value
  }
  return ''
}

function lineValue(route: DashboardRouteRecord): string {
  return firstValue(route, ['sscode', 'lineCode', 'line', 'lineName'])
}

/**
 * 根据通用线体路由目录解析线体对应工段。
 * 线体精确匹配；组织字段仅在能命中候选时用于消歧。
 * 两个目录的组织编码/展示名可能不同，不能因此丢弃已匹配的线体。
 */
export function getLineDashboardGeneralProcessSections(
  routes: readonly DashboardRouteRecord[],
  values: Record<string, unknown>,
): LineProcessSection[] {
  const line = normalized(values.line ?? values.sscode ?? values.lineCode)
  if (!line) return []

  const lineRoutes = routes.filter((route) => normalized(lineValue(route)) === line)
  if (lineRoutes.length === 0) return []

  return sectionsOfRoutes(filterByOrgDimensions(lineRoutes, lineRoutes, values))
}

/**
 * 工段**候选**（下拉用）：车间范围内全部工段，不再按已选线体收窄。
 * 后端 MES 数据里每条线体只带一个 processSectionCode，按线体收窄会让下拉
 * 恒为默认值那一个、无法切换；默认值仍由
 * `resolveLineDashboardGeneralProcessSection`（线体级）回填（用户 2026-10-18 口径）。
 */
export function getLineDashboardGeneralWorkshopSections(
  routes: readonly DashboardRouteRecord[],
  values: Record<string, unknown>,
): LineProcessSection[] {
  const line = normalized(values.line ?? values.sscode ?? values.lineCode)
  if (!line) return []
  return sectionsOfRoutes(filterByOrgDimensions(routes, routes, values))
}

function filterByOrgDimensions(
  seed: readonly DashboardRouteRecord[],
  dimensionProbe: readonly DashboardRouteRecord[],
  values: Record<string, unknown>,
): DashboardRouteRecord[] {
  const dimensions: Array<{ field: OrgField; value: string; keys: readonly string[] }> = [
    { field: 'base', value: text(values.base), keys: ['base', 'baseName', 'factory', 'factoryCode', 'site', 'siteName'] },
    { field: 'department', value: text(values.department), keys: ['department', 'departmentName', 'accountSet', 'accountSetName', 'sourceSystemCode', 'factoryCode', 'bigsscode'] },
    { field: 'majorLine', value: text(values.majorLine), keys: ['majorLine', 'majorLineName', 'bigline', 'bigLine', 'paramAlias'] },
    { field: 'workshop', value: text(values.workshop), keys: ['workshop', 'workshopName', 'segcode', 'segCode', 'segDesc', 'segdesc'] },
  ]

  let candidates = [...seed]
  for (const dimension of dimensions) {
    if (!dimension.value || !dimensionProbe.some((route) => firstValue(route, dimension.keys))) continue
    const matched = candidates.filter((route) => {
      const metadata = {
        ...route,
        factoryCode: text(route.factoryCode),
        bigsscode: text(route.bigsscode) || text(route.factoryCode),
        segcode: text(route.segcode),
        segDesc: text(route.segDesc ?? route.segdesc),
      } as unknown as Kbn01RouteOption
      const aliases = [
        ...dimension.keys.map((key) => text(route[key])),
        ...smtOrgDimensionValues(metadata, dimension.field),
      ]
      return aliases.some((alias) => normalized(alias) === normalized(dimension.value))
    })
    if (matched.length > 0) candidates = matched
  }
  return candidates
}

function sectionsOfRoutes(routes: readonly DashboardRouteRecord[]): LineProcessSection[] {
  const sections = new Map<string, LineProcessSection>()
  for (const route of routes) {
    const code = text(route.processSectionCode)
    let name = text(route.processSectionName)
    if (!name) {
      // TBLSS 未维护 PROCESSSECTION 的线体：用看板类型兼容映射兜底，
      // 否则工段下拉为空、确认按钮无法点击（维修车间 TS 会映射为「维修」）。
      name = resolveProcessSectionFromKanbanType(
        text(route.kanbanType),
        lineValue(route),
        text(route.segcode),
      ) ?? ''
    }
    if (name) sections.set(JSON.stringify([code, name]), { code, name })
  }
  return [...sections.values()]
}

export function resolveLineDashboardGeneralProcessSection(
  routes: readonly DashboardRouteRecord[],
  values: Record<string, unknown>,
): string {
  const sections = getLineDashboardGeneralProcessSections(routes, values)
  return sections.length === 1 ? sections[0]!.name : ''
}

export async function fetchLineDashboardGeneralRoutes(forceRefresh = false): Promise<DashboardRouteRecord[]> {
  return fetchDashboardRoutes(LINE_DASHBOARD_GENERAL_CODE, forceRefresh)
}
