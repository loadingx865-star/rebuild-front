/**
 * KBN-13 HMI-在制工单看板 Portal 筛选层级与数据可用性说明。
 *
 * 路由级（/routes）+ C# discovery：基地 → FACCODE 账套 → TBLSYSPARAM 车间 → 制程段。
 * Portal 展示顺序：基地 → 账套 → 车间 → 制程段 → 线体 → 项目；车间和制程为必填，前两者来自同一 discovery。
 * 快照级（行数据）：线体 / 项目在 routeId 确定后从快照行级联，仅用于前端过滤展示。
 */

import {
  KBN13_PROCESS_VARIANTS,
  displayProcessSection,
  isHmiWorkOrderRouteExecutable,
  resolveHmiWorkOrderRouteId,
  resolveProcessVariant,
  resolveProcessVariantFromSection,
  type HmiWorkOrderRouteRecord,
} from './kbn13HmiWorkOrderPortal'
import {
  matchesWorkOrderDimension,
} from './kbn02WorkOrderPortalFilters'

export const HMI_WORK_ORDER_ROUTE_FILTER_KEYS = ['base', 'department', 'workshop', 'processSection'] as const
export const HMI_WORK_ORDER_SNAPSHOT_FILTER_KEYS = ['line', 'project'] as const
export const HMI_WORK_ORDER_CASCADE_KEYS = [
  ...HMI_WORK_ORDER_ROUTE_FILTER_KEYS,
  ...HMI_WORK_ORDER_SNAPSHOT_FILTER_KEYS,
] as const

/** KBN-13 四制程均由各自 Oracle 双源快照合同提供真实数据。 */
export const KBN13_ORACLE_LIVE_PROCESS_VARIANT = 'ASSEMBLY'
export const KBN13_ORACLE_LIVE_PROCESS_VARIANTS = KBN13_PROCESS_VARIANTS
export const KBN13_ORACLE_LIVE_PROCESS_SECTION = '组装'

/** Portal 制造部标签：保留当前 C# / route 目录使用的制造部名称。 */
export const KBN13_ASSEMBLY_ORACLE_DATA_DEPARTMENTS = [
  '惠州制造三部',
  '南昌组包',
  '惠州PU3L组包',
] as const

export type HmiWorkOrderDataTier = 'oracle_live' | 'catalog_placeholder'

/** Backend terminal states must never be treated as cache warm-up. */
export const KBN13_HMI_TERMINAL_ERROR_CODES = [
  'DASHBOARD_VARIANT_UNSUPPORTED',
  'HMI_ROUTE_NOT_CONFIGURED',
] as const

export type Kbn13HmiTerminalErrorCode = (typeof KBN13_HMI_TERMINAL_ERROR_CODES)[number]

export function isHmiWorkOrderTerminalErrorCode(value: unknown): value is Kbn13HmiTerminalErrorCode {
  return typeof value === 'string'
    && (KBN13_HMI_TERMINAL_ERROR_CODES as readonly string[]).includes(value)
}

export function formatHmiWorkOrderTerminalError(code: string): string {
  if (code === 'DASHBOARD_VARIANT_UNSUPPORTED') {
    return '当前制程段尚未接通真实工单数据，请改选已接通制程或稍后重试。'
  }
  if (code === 'HMI_ROUTE_NOT_CONFIGURED') {
    return '当前车间 / 制程段暂无可用快照路由，请调整筛选。'
  }
  return 'HMI 在制工单数据暂时不可用，请稍后重试。'
}

function normalized(value: unknown): string {
  return typeof value === 'string' || typeof value === 'number'
    ? String(value).trim().toLowerCase()
    : ''
}

export function isHmiWorkOrderOracleLiveRoute(route: HmiWorkOrderRouteRecord): boolean {
  if (!isHmiWorkOrderRouteExecutable(route)) return false
  const variant = normalized(resolveProcessVariant(route))
  return KBN13_ORACLE_LIVE_PROCESS_VARIANTS.some((candidate) => normalized(candidate) === variant)
}

/** Concise reason for a registered route that cannot serve a snapshot. */
export function hmiWorkOrderRouteCapabilityReason(route: HmiWorkOrderRouteRecord): string {
  const blocked = String(route.blockedReason ?? '').trim()
  if (blocked) {
    const code = blocked.toUpperCase()
    if (isHmiWorkOrderTerminalErrorCode(code)) return formatHmiWorkOrderTerminalError(code)
    return '当前车间 / 制程段尚未接入数据路由，请改选。'
  }
  if (route.snapshotSupported === false) {
    return formatHmiWorkOrderTerminalError('DASHBOARD_VARIANT_UNSUPPORTED')
  }
  return ''
}

export function describeHmiWorkOrderDataTier(
  factoryCode: string,
  processVariant: string,
): HmiWorkOrderDataTier {
  if (KBN13_ORACLE_LIVE_PROCESS_VARIANTS.some((candidate) => normalized(candidate) === normalized(processVariant))) {
  return 'oracle_live'
  }
  return 'catalog_placeholder'
}

export function listHmiWorkOrderOracleLiveRoutes(routes: HmiWorkOrderRouteRecord[]): HmiWorkOrderRouteRecord[] {
  return routes.filter(isHmiWorkOrderOracleLiveRoute)
}

export function buildHmiWorkOrderFilterHint(
  routes: HmiWorkOrderRouteRecord[],
  query: Record<string, unknown> = {},
): string {
  if (routes.length === 0) {
    return '暂无可用看板'
  }

  const base = typeof query.base === 'string' ? query.base.trim() : ''
  const department = typeof query.department === 'string' ? query.department.trim() : ''
  const processSection = typeof query.processSection === 'string' ? query.processSection.trim() : ''
  const routeId = resolveHmiWorkOrderRouteId(routes, query)

  if (!base && !department && !processSection) {
    return ''
  }

  if (!routeId) {
    if (!base) return '请先选择基地。'
    if (!department) return '请选择制造部。'
    if (!query.workshop || !String(query.workshop).trim()) return '请选择车间。'
    if (!processSection) return '请选择制程段。'
    // The route resolver can fail before a registered route is considered executable. Surface
    // the real capability gap (route not configured / variant unsupported) at filter time.
    const selectedVariant = resolveProcessVariantFromSection(processSection)
    if (selectedVariant) {
      const blockedMatch = routes.find((route) => {
        if (isHmiWorkOrderRouteExecutable(route)) return false
        if (!matchesWorkOrderDimension(route, 'base', base)) return false
        if (!matchesWorkOrderDimension(route, 'department', department)) return false
        return normalized(resolveProcessVariant(route)) === normalized(selectedVariant)
      })
      if (blockedMatch) {
        const capabilityReason = hmiWorkOrderRouteCapabilityReason(blockedMatch)
        if (capabilityReason) return capabilityReason
      }
    }
    return '当前组合暂不可用，请调整'
  }

  const matched = routes.find((route) => normalized(route.routeId) === normalized(routeId))
  if (matched && isHmiWorkOrderOracleLiveRoute(matched)) {
    return ''
  }

  if (matched) {
    const capabilityReason = hmiWorkOrderRouteCapabilityReason(matched)
    if (capabilityReason) return capabilityReason
  }

  const variantLabel = processSection
    || (matched ? displayProcessSection(resolveProcessVariant(matched)) : '未知')
  // 界面只留短句；含制程名的细节只进 console。
  console.warn(`[kbn13-hint] 制程 ${variantLabel} 无可视数据`)
  return '当前制程暂不可用，请改选'
}

export function processSectionsWithLiveDataForQuery(
  routes: HmiWorkOrderRouteRecord[],
  query: Record<string, unknown> = {},
): string[] {
  const base = typeof query.base === 'string' ? query.base.trim() : ''
  const department = typeof query.department === 'string' ? query.department.trim() : ''
  return routes
    .filter((route) => {
      if (base && !matchesWorkOrderDimension(route, 'base', base)) return false
      if (department && !matchesWorkOrderDimension(route, 'department', department)) return false
      return isHmiWorkOrderOracleLiveRoute(route)
    })
    .map((route) => displayProcessSection(resolveProcessVariant(route)))
}
