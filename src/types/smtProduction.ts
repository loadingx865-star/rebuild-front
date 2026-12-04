import type { DashboardDataProfile, EsdMatrixData } from '@/config/smtDataBase'
import type { DashboardCustomer, DashboardProfile } from '@/config/smtLayoutProfiles'
import type { DefectDetailRow } from '@/types/defectDetails'

export const SMT_PRODUCTION_SCHEMA_VERSION = '2.0' as const

export type SmtDashboardSource = 'mock' | 'api' | 'api-fallback'
export type SmtRegionCode = 'a1' | 'a2' | 'a3' | 'a4' | 'a5' | 'a6' | 'a7' | 'a8' | 'a9' | 'a10'
export type SmtBackendKanbanType = 'SMT' | 'BC' | 'TH' | 'ZZ' | 'EC' | 'BZ'
export type SmtShiftCode = 'DAY' | 'NIGHT'

export interface SmtProductionQuery {
  /** Actual page entry selects business rules; never sent to the backend or inferred from customer. */
  lineBoardVariant?: 'GENERAL' | 'HMI'
  customer: DashboardCustomer
  processSection: string
  line: string
  /** Portal line-board variant; frontend-only and omitted from backend query params. */
  a6Variant?: 'STAFF' | 'WIP'
  /** Portal line-board visibility controls; frontend-only and omitted from backend query params. */
  showDeploymentPoint?: boolean
  showEsd?: boolean
  showEnvironment?: boolean
  showTop3?: boolean
  /**
   * 「维修专属样式」筛选勾选（#13，0926 用户裁定「按当前线体执行」）。
   *
   * 勾选后**不改数据来源**，仍取当前线体的快照；只把展示 Profile 切到维修版：
   * A6=STAFF、A9=REPAIR（维修员/维修数量/投入/产出/维修良率…）、A10=ESD_ONLY。
   * 前端专用，不进后端查询参数。
   */
  repairStyle?: boolean
  mode: string
  date: string
  base?: string
  department?: string
  majorLine?: string
  workshop?: string
  model?: string
  /** Portal 手动覆盖：留空则使用 KBN-01 快照中的出勤/目标值。 */
  attendance?: number
  attendanceStandard?: number
  dailyTarget?: number
  hourlyStandardOutput?: number
  /** Portal 确认后注入的 KBN-01 授权 routeId，可跳过重复路由解析。 */
  routeId?: string
}

/** Complete page context. Customer is selected by the standard line dashboard. */
export type SmtDashboardRouteContext = SmtProductionQuery

export interface SmtResolvedBackendRoute {
  routeKey: string
  sourceSystemCode: string
  processCode: string
  kanbanType: SmtBackendKanbanType
  scopeType: 'LINE'
  scopeCode: string
}

export interface SmtProductionContext {
  dashboardCode: string
  processSection: string
  line: string
  customer: DashboardCustomer
  profile: DashboardProfile
  subscriptionKey: string
  backendRoute?: SmtResolvedBackendRoute
}

export interface SmtProductionRefreshMetrics {
  refreshCount: number
  requestStartedAt: string | null
  requestFinishedAt: string | null
  requestDurationMs: number | null
  snapshotVersion: number | string | null
  snapshotGeneratedAt: string | null
  sourceUpdatedAt: string | null
}

export interface SmtTargetSummaryData {
  dailyTarget: number
  hourlyStandardOutput: number
  totalInput: number
  actualOutput: number
  totalDifference: number
  currentTarget: number
  currentOutput: number
  currentDifference: number
  currentAchievementRate: number
  achievementRate: number
  /**
   * C# HMI `totalPlanHours`：到当前时刻「小时目标>0」的小时数（当前小时按分钟折算）。
   * 用于「平均投入 / 平均产出」的分母；缺失时渲染层回退到可见小时数。
   */
  planHourCount?: number
}

export interface SmtLineTimeModelData {
  line: string
  lineLabel: string
  model: string
  date: string
  mode: string
}

export interface SmtWorkOrderRow {
  workOrderNo: string
  product: string
  status: '生产中' | '待切换' | '已完工'
  planned: number
  input: number
  output: number
  completed: number
}

export interface SmtShiftStaffData {
  rows: Array<{
    position: string
    name: string
    phone: string
    photoUrl?: string
    avatarText?: string
    employeeId?: string
    shift?: SmtShiftCode
  }>
}

export interface SmtAttendanceSummaryData {
  standard: number
  attendance: number
  shortage: number
  ratio: number
}

export interface SmtStaffDetailData {
  variant: 'STAFF'
  rows: Array<{
    positionName: string
    actualAttendance: number
    standardHeadcount: number
  }>
}

export interface SmtWipRealtimeData {
  variant: 'WIP'
  rows: Array<{
    station: string
    input: number
    wip: number
  }>
}

export interface SmtHourlyOutputPoint {
  hour: string
  businessHour: number
  shift: SmtShiftCode
  target: number
  input: number
  output: number
}

export interface SmtHourlyOutputTrendData {
  points: SmtHourlyOutputPoint[]
  totals: { input: number; output: number; target: number }
}

export interface SmtStationCapacityYieldData {
  /**
   * API capacity rows already ordered by the C# list3 projection. HMI uses this order as the
   * fallback when the current MO's route omits some `opSequence` values.
   */
  capacityRows?: SmtStationCapacityYieldData['rows']
  rows: Array<{
    station: string
    /** Source opcode, used to align chart rows with the C# list3 capacity order. */
    opcode?: string
    /** Source operation sequence, when the API supplies it. */
    opSequence?: number | null
    capacityTarget: number
    capacityActual: number
    fpyTarget: number
    fpy: number
    pyTarget: number
    finalYield: number
  }>
}

export interface SmtTop3Row {
  name: string
  count: number
  ratio: number
  rankNo?: number
  detailsAvailable?: boolean
  details?: DefectDetailRow[]
}

export interface SmtDualYieldTop3Data {
  variant: 'DUAL_TOP3'
  /** Certifies an empty list as complete; nonempty groups still require each rank's details. */
  detailsAvailable?: boolean
  /** Captured source shift, used to invalidate an open detail view when the shift changes. */
  shiftCode?: string
  firstPassYield: number
  finalYield: number
  firstPassYieldTarget: number | null
  finalYieldTarget: number | null
  firstTop3: SmtTop3Row[]
  finalTop3: SmtTop3Row[]
}

export interface SmtRepairControlRow {
  repairer: string
  repairParameterCount: number | null
  inputCount: number | null
  outputCount: number | null
  repairRate: number | null
  monthRepairCount: number | null
  monthReworkCount: number | null
  monthReworkRate: number | null
}

export interface SmtRepairControlData {
  variant: 'REPAIR'
  rows: SmtRepairControlRow[]
}

export interface SmtFullEnvironmentData {
  variant: 'FULL'
  esdMatrix: EsdMatrixData
  temperature: number
  humidity: number
}

export interface SmtEsdOnlyData {
  variant: 'ESD_ONLY'
  esdMatrix: EsdMatrixData
}

export interface SmtTempHumidityData {
  variant: 'TEMP_HUMID'
  temperature: number
  humidity: number
}

export type SmtA6Region = SmtStaffDetailData | SmtWipRealtimeData
export type SmtA9Region = SmtDualYieldTop3Data | SmtRepairControlData
export type SmtA10Region = SmtFullEnvironmentData | SmtEsdOnlyData | SmtTempHumidityData

export interface SmtProductionRegions {
  a1: SmtTargetSummaryData
  a2: SmtLineTimeModelData
  a3: { rows: SmtWorkOrderRow[] }
  a4: SmtShiftStaffData
  a5: SmtAttendanceSummaryData
  a6: SmtA6Region
  a7: SmtHourlyOutputTrendData
  a8: SmtStationCapacityYieldData
  a9: SmtA9Region
  a10: SmtA10Region
}

export interface SmtProductionSnapshotMetadata {
  generatedAt?: string
  snapshotGeneratedAt?: string
  sourceUpdatedAt?: string
  sourceUpdatedAtEstimated?: boolean
}

export interface SmtInspectionCounts {
  /** Selected line's daily inspection process items, not an asset inventory count. */
  equipmentCount: number
  /** Inspection or review has an OK/NG result. */
  inspectedCount: number
  /** Review has an OK/NG result. */
  reviewedCount: number
  /** Review is OK. */
  completedCount: number
}

export interface SmtInspectionProvenance {
  kbn01RouteId: string
  routeId?: string
  factoryCode: string
  sourceSystemCode: string
  line: string
  /** Original selection; an old card cannot be reused after an organization/process change. */
  selection: Pick<SmtProductionQuery, 'base' | 'department' | 'majorLine' | 'workshop' | 'processSection'>
  /** K09 uses the source's current day (SYSDATE), independently of query.date. */
  window: 'SOURCE_CURRENT_DAY'
  snapshotVersion?: string | number
  generatedAt?: string
  sourceUpdatedAt?: string
  sourceUpdatedAtEstimated?: boolean
  etag?: string
  notModified?: boolean
  refreshing?: boolean
}

export type SmtInspectionSummary = SmtInspectionProvenance & (
  | { state: 'ready' | 'empty'; counts: SmtInspectionCounts }
  | {
    state: 'warming' | 'unavailable'
    counts: null
    error: { code: string; message: string; status?: number; retryAfterMs?: number }
  }
)

export interface SmtProductionResponse {
  schemaVersion: typeof SMT_PRODUCTION_SCHEMA_VERSION
  requestId: string
  snapshotVersion: number | string
  serverTime: string
  /** Optional adapter-exposed aliases for backend snapshot metadata. */
  snapshotGeneratedAt?: string
  sourceUpdatedAt?: string
  sourceUpdatedAtEstimated?: boolean
  /** True when the underlying KBN-01 snapshot was served by ETag/304. */
  notModified?: boolean
  etag?: string
  metadata?: SmtProductionSnapshotMetadata
  context: SmtProductionContext
  query: SmtProductionQuery
  baseline: DashboardDataProfile
  regions: SmtProductionRegions
  /** Independent K09 daily inspection result; failure does not invalidate K01 regions. */
  inspection?: SmtInspectionSummary
  meta: {
    source: SmtDashboardSource
    refreshAt: string
    snapshotGeneratedAt?: string
    sourceUpdatedAt?: string
    stale: boolean
    degraded: boolean
    warnings: string[]
  }
}

export interface SmtProductionIncrementEvent {
  type: 'smt-production.increment'
  contextKey: string
  queryKey: string
  snapshotVersion: number
  eventSequence: number
  serverTime: string
  regions: Partial<SmtProductionRegions>
}

export interface SmtProductionError {
  snapshotError?: import('@/api/dashboardSnapshots').DashboardApiError
  code:
    | 'INVALID_QUERY'
    | 'INVALID_COMBINATION'
    | 'ROUTE_NOT_FOUND'
    | 'ROUTE_AMBIGUOUS'
    | 'DATA_NOT_READY'
    | 'STALE_DATA'
    | 'NETWORK_ERROR'
    | 'INVALID_RESPONSE'
  message: string
  retryable: boolean
}
