import type { SmtBackendKanbanType, SmtRegionCode } from '@/types/smtProduction'
import { normalizeKbn01RouteValue } from '@/utils/smtRouteMetadata'

export const SMT_PRODUCTION_DASHBOARD_CODE = 'smt_production_achievement'
export const SMT_PRODUCTION_QUERY_ENDPOINT = '/v1/dashboard/smt/data'
export const SMT_PRODUCTION_ROUTE_ENDPOINT = '/v1/dashboard/smt/routes'

/**
 * `Date` 的本地日期（YYYY-MM-DD）。
 * `toISOString()` 是 UTC：东八区 00:00–08:00 会退回昨天，面板「日期」默认值、
 * 直达链接的 date 都会显示成昨天的日期（用户 2026-11-03 反馈）。看板的「当天」
 * 指的是现场本地日期，所以统一按本地时区折算。
 */
export function formatSmtLocalDate(date: Date = new Date()): string {
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 10)
}

/** 当天日期（本地时区 YYYY-MM-DD）。 */
export function getSmtDefaultDate(): string {
  return formatSmtLocalDate()
}

export const SMT_DEFAULT_DISPLAY_VALUES = {
  attendance: '25',
  attendanceStandard: '24',
  dailyTarget: '3500',
  hourlyStandardOutput: '350',
  date: getSmtDefaultDate(),
} as const

/** Portal「区域6展示」下拉文案 */
export const SMT_A6_VARIANT_DISPLAY = {
  STAFF: '各岗位人力明细',
  WIP: 'WIP实时统计',
} as const

/** 将 Portal 展示文案或 API 枚举解析为区域 6 变体；缺省为 WIP。 */
export function resolveSmtA6Variant(
  value?: string,
  fallback: 'STAFF' | 'WIP' = 'WIP',
): 'STAFF' | 'WIP' {
  const normalized = value?.trim()
  if (!normalized) return fallback
  if (normalized === 'STAFF' || normalized === SMT_A6_VARIANT_DISPLAY.STAFF) return 'STAFF'
  if (normalized === 'WIP' || normalized === SMT_A6_VARIANT_DISPLAY.WIP) return 'WIP'
  return fallback
}
import { DASHBOARD_SNAPSHOT_REFRESH_MS } from './dashboardRefresh'
const configuredRefreshInterval = Number(import.meta.env?.VITE_SMT_REFRESH_INTERVAL_MS ?? '')
export const SMT_PRODUCTION_REFRESH_INTERVAL =
  Number.isFinite(configuredRefreshInterval) && configuredRefreshInterval > 0 ? configuredRefreshInterval : DASHBOARD_SNAPSHOT_REFRESH_MS
export const SMT_PRODUCTION_STALE_AFTER = 300_000

/**
 * Portal 展示名称与 Doris longqi 库编码的唯一翻译表。
 * 客户是标准线体看板的查询条件，并与 processSection 共同决定区域 6/9/10 的展示 Profile。
 */
export const SMT_PROCESS_BACKEND_ROUTE_MAP: Record<
  string,
  {
    processCode: string
    processName: string
    kanbanType: SmtBackendKanbanType
  }
> = {
  SMT: { processCode: '0', processName: '贴片', kanbanType: normalizeKbn01RouteValue('SMT') as SmtBackendKanbanType },
  TEST: { processCode: '1', processName: '板测', kanbanType: normalizeKbn01RouteValue('BC') as SmtBackendKanbanType },
  预组段: { processCode: '2', processName: '预组', kanbanType: normalizeKbn01RouteValue('TH') as SmtBackendKanbanType },
  组装: { processCode: '3', processName: '组装', kanbanType: normalizeKbn01RouteValue('ZZ') as SmtBackendKanbanType },
  /**
   * 维修：**独立工段**（用户 2026-09-27），与「组装」共用 kanbanType `ZZ`
   *（后端 KBN-01 无独立维修类型；接口文档 §3.4 枚举也没有）。
   *
   * ⚠️ 因此**不能只按 kanbanType 反查** —— 按表内顺序会永远命中先出现的「组装」。
   * 判定统一走 `resolveProcessSectionForLine(line, fallback, workshopSegcode)`：
   *   · 后端真实的**维修车间**（实测 `segcode = 'TS'`、`segDesc = 维修车间/三部SMT维修车间`）→ 维修；
   *   · 客户已确认的维修线清单（`SMT_REPAIR_LINE_CODES`）→ 维修；
   *   · 其余 `ZZ` → 组装。
   *
   * ⚠️ 2026-10-08 口径修正：原来这里写着「当前 `22F03`」，客户已明确 **22F03 是组装工段**
   *（路由目录 `kbn01-hz-md3~FA2~22F03~KanBanDetail`：`segcode=FA2`「二期二楼组装车间」、kanbanType `ZZ`），
   * 故该例外已移除、清单置空 —— 见 `SMT_REPAIR_LINE_CODES` 的注释。
   */
  维修: {
    processCode: '3',
    processName: '组装',
    kanbanType: normalizeKbn01RouteValue('ZZ') as SmtBackendKanbanType,
  },
  二测: { processCode: '4', processName: '二检', kanbanType: normalizeKbn01RouteValue('EC') as SmtBackendKanbanType },
  包装: { processCode: '6', processName: '包装', kanbanType: normalizeKbn01RouteValue('BZ') as SmtBackendKanbanType },
}

/**
 * 维修线对应的线体编码（#4 / #15 / #25）与**维修车间编码**。
 *
 * 「组装」与「维修」在 KBN-01 路由里共用同一个 kanbanType（ZZ），
 * `resolveProcessSectionFromKanbanType` 按表内顺序取首个匹配，因此只按 kanbanType
 * 反查永远取不到「维修」。判定采用**两个数据来源**：
 *   1. `SMT_REPAIR_WORKSHOP_CODES`：后端真实的维修车间（实测 `segcode='TS'`）；
 *   2. `SMT_REPAIR_LINE_CODES`：客户已确认的维修线清单（**当前为空**）。
 * 按客户 #4/#15 的要求，**线体/车间是本维度的权威来源**，kanbanType 只作为兜底。
 *
 * ⚠️ **2026-10-08 口径修正（用户报障）**：原来的例外只有一条 `'22F03'`，它同时导致
 *   「选完线体自动带出工段」得到「维修」、看板标题变「维修生产达成看板」、A9 变维修明细表。
 *   客户明确 **22F03 是组装工段**，且后端事实一致（路由 `kbn01-hz-md3~FA2~22F03~KanBanDetail`
 *   的 `segcode=FA2`「二期二楼组装车间」；客户 MES 生成的 `kbn01LineProcessSections.ts` 也是「组装」）。
 *   故清单置空 —— **维修只由维修车间 `segcode='TS'` 决定**（实测真实维修线 `TS` / `TS01`）。
 *   保留本常量（而不是删掉）是为了让这条口径有唯一可改点：将来若客户再给维修线清单，只改这里。
 */
export const SMT_REPAIR_LINE_CODES: readonly string[] = []

/** 后端维修车间编码（实测 `segcode='TS'`，`segDesc` 为「维修车间」/「三部SMT维修车间」）。 */
export const SMT_REPAIR_WORKSHOP_CODES: readonly string[] = ['TS']

/**
 * 线体/车间 → 制程段覆盖；无覆盖时返回 fallback。
 *
 * **只覆盖「组装」**：维修线与普通组装线共用 kanbanType ZZ，歧义只存在于这一处
 *（每条线体在 KBN-01 里都有全部 8 种 kanbanType，若无条件覆盖，它的包装/贴片等路由也会被错标）。
 * 2026-10-08：`SMT_REPAIR_LINE_CODES` 已置空（22F03 不是维修线），因此这里实际只认维修车间 `segcode='TS'`。
 */
export function resolveProcessSectionForLine(
  line: string,
  fallback: string,
  workshopSegcode = '',
): string {
  const normalized = String(line ?? '').trim().toUpperCase()
  if (fallback !== '组装') return fallback
  if (SMT_REPAIR_LINE_CODES.includes(normalized)) return '维修'
  const workshop = String(workshopSegcode ?? '').trim().toUpperCase()
  if (workshop && SMT_REPAIR_WORKSHOP_CODES.includes(workshop)) return '维修'
  return fallback
}

/** 该线体是否是维修线（供看板样式开关使用）。 */
export function isRepairLineCode(line: string): boolean {
  return SMT_REPAIR_LINE_CODES.includes(String(line ?? '').trim().toUpperCase())
}

export const SMT_PRODUCTION_QUERY_FIELDS = [
  'customer',
  'processSection',
  'line',
  'mode',
  'date',
  'base',
  'department',
  'workshop',
  'model',
] as const

/**
 * A8 主要工站产能达成固定展示 8 个工站。
 *
 * 两个线体看板入口使用同一套图表结构，但分别使用 STAFF/WIP 数据集，
 * 这样切换入口或筛选条件时，工站数量和演示数据都不会回退成旧的 6 条。
 */
export const SMT_STATION_CHART_COUNT = 8
export const SMT_STATION_CHART_DATASETS = {
  STAFF: [
    { station: '印刷', capacityRatio: 0.9, fpyOffset: 0, finalYieldOffset: 0 },
    { station: '贴片1', capacityRatio: 0.92, fpyOffset: -0.12, finalYieldOffset: -0.08 },
    { station: '贴片2', capacityRatio: 0.94, fpyOffset: -0.24, finalYieldOffset: -0.16 },
    { station: '回流', capacityRatio: 0.96, fpyOffset: -0.36, finalYieldOffset: -0.24 },
    { station: 'AOI1_A', capacityRatio: 0.98, fpyOffset: -0.48, finalYieldOffset: -0.32 },
    { station: 'AOI1_B', capacityRatio: 1, fpyOffset: -0.6, finalYieldOffset: -0.4 },
    { station: 'SPI_A', capacityRatio: 1.02, fpyOffset: -0.72, finalYieldOffset: -0.48 },
    { station: 'SPI_B', capacityRatio: 1.04, fpyOffset: -0.84, finalYieldOffset: -0.56 },
  ],
  WIP: [
    { station: 'PCB_INPUTA', capacityRatio: 0.88, fpyOffset: -0.18, finalYieldOffset: -0.18 },
    { station: 'SPI_A', capacityRatio: 0.92, fpyOffset: -0.08, finalYieldOffset: -0.12 },
    { station: 'AOI1_A', capacityRatio: 0.95, fpyOffset: -0.12, finalYieldOffset: -0.2 },
    { station: 'AOI2_A', capacityRatio: 0.9, fpyOffset: -0.2, finalYieldOffset: -0.28 },
    { station: 'PCB_INPUTB', capacityRatio: 0.86, fpyOffset: -0.24, finalYieldOffset: -0.24 },
    { station: 'SPI_B', capacityRatio: 0.91, fpyOffset: -0.14, finalYieldOffset: -0.16 },
    { station: 'AOI1_B', capacityRatio: 0.94, fpyOffset: -0.1, finalYieldOffset: -0.22 },
    { station: 'AOI2_B', capacityRatio: 0.97, fpyOffset: -0.05, finalYieldOffset: -0.1 },
  ],
} as const

export const SMT_PRODUCTION_REGION_CONFIG: Record<
  SmtRegionCode,
  {
    title: string
    dataSource: `regions.${SmtRegionCode}`
    metricCode: string
    renderer: string
    variants?: readonly string[]
  }
> = {
  a1: {
    title: '目标及达成摘要',
    dataSource: 'regions.a1',
    metricCode: 'target_summary',
    renderer: 'ProductionKpiStrip',
  },
  a2: {
    title: '线体时间机型',
    dataSource: 'regions.a2',
    metricCode: 'line_time_model',
    renderer: 'ProductionIdentityStrip',
  },
  a3: { title: '工单投入产出', dataSource: 'regions.a3', metricCode: 'work_order_io', renderer: 'WorkOrderPanel' },
  a4: { title: '当班岗位人员', dataSource: 'regions.a4', metricCode: 'shift_staff', renderer: 'DutyStaffPanel' },
  a5: { title: '出勤摘要', dataSource: 'regions.a5', metricCode: 'attendance_summary', renderer: 'AttendanceStrip' },
  a6: {
    title: '人员明细/WIP',
    dataSource: 'regions.a6',
    metricCode: 'region_a6',
    renderer: 'A6RegionRenderer',
    variants: ['STAFF', 'WIP'],
  },
  a7: { title: '每小时产出', dataSource: 'regions.a7', metricCode: 'hourly_output', renderer: 'HourlyOutputPanel' },
  a8: {
    title: '工站产能及良率',
    dataSource: 'regions.a8',
    metricCode: 'station_capacity_yield',
    renderer: 'StationAchievementPanel',
  },
  a9: {
    title: '良率分析',
    dataSource: 'regions.a9',
    metricCode: 'region_a9',
    renderer: 'QualityAnalysisPanel',
    variants: ['DUAL_TOP3', 'REPAIR'],
  },
  a10: {
    title: '设备/环境监测',
    dataSource: 'regions.a10',
    metricCode: 'region_a10',
    renderer: 'EquipmentEnvironmentPanel',
    variants: ['FULL', 'ESD_ONLY', 'TEMP_HUMID'],
  },
}

export function createSmtContextKey(customer: string, processSection: string, line: string): string {
  return `${customer}:${processSection}:${line}`
}

export function createSmtSubscriptionKey(customer: string, processSection: string, line: string): string {
  return `dashboard:smt-production:${encodeURIComponent(customer)}:${encodeURIComponent(processSection)}:${encodeURIComponent(line)}`
}
