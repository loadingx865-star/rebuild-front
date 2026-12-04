/**
 * KBN-01D frontend contract.
 *
 * The server owns trusted route attributes and source access. The browser only
 * sends the opaque routeId returned by the routes endpoint.
 */

import type { DefectDetailRow } from './defectDetails'

export type Kbn01JsonValue = string | number | boolean | null | Kbn01JsonObject | Kbn01JsonValue[]

export interface Kbn01JsonObject {
  [key: string]: Kbn01JsonValue
}

export interface Kbn01RouteOption {
  routeId: string
  factoryCode: string
  bigsscode: string
  paramAlias: string
  segcode: string
  segDesc?: string
  sscode: string
  kanbanType: string
  esdApplicable: boolean
  /** 账套权威代号（后端 2026-09 统一后所有看板路由都返回）。见 `accountSetCatalog.ts`。 */
  sourceSystemCode?: string
  /** MES_DB.TBLSS.PROCESSSECTION; an empty/null value has no SQL-mapped section. */
  processSectionCode?: string | null
  processSectionName?: string
}

export interface Kbn01ComponentTiming {
  queryStartedAt?: string
  queryFinishedAt?: string
}

export interface Kbn01WorkOrderPerson {
  role?: string
  userCode?: string
  displayName?: string
  telephone?: string
}

export interface Kbn01WorkOrderMoDetail {
  moCode?: string
  workOrderPlanQty?: number
  sourceMoInputQty?: number
  totalOutputQty?: number
  sourceMoActualQty?: number
}

export interface Kbn01WorkOrderSnapshot {
  /** Captured dedicated C# SMT-page metrics; HMI retains the existing scalar fields. */
  generalSmtMetrics?: {
    firstPassYieldPct?: number | null
    finalYieldPct?: number | null
    currentTarget?: number | null
    totalInputQty?: number | null
    firstTop3: Kbn01DefectRank[]
    finalTop3: Kbn01DefectRank[]
  } | null
  timing?: Kbn01ComponentTiming
  bizDate?: string
  sscode?: string
  shiftCode?: string
  moCode?: string
  itemCode?: string
  itemName?: string
  projectCode?: string
  /** 产品配置，形如 `P15,P15X,P15XR`；首段等价 CUSTOMER_LCMODEL.PARAMALIAS，无数据时为 ""。 */
  productConfig?: string
  /** 客户项目名称（Oracle CUSTOMERMODEL），无数据时为 ""。 */
  customerProjectName?: string
  /** C# 通用机型：按已解析项目查 PARAMALIAS，缺失时回退项目码；与 CUSTOMERMODEL 独立。 */
  generalModelName?: string
  /** 制造机型（Oracle MAT_PROJECT），无数据时为 ""。 */
  longcheerModel?: string
  workOrderPlanQty?: number
  sourceMoInputQty?: number
  sourceMoActualQty?: number
  orderInputQty?: number
  lineTotalInputQty?: number
  sourceDayOutputQty?: number
  correctedDayOutputQty?: number
  totalOutputQty?: number
  closeRatePct?: number
  sourceTargetValue?: number
  standardOutputPerHour?: number
  standardPeople?: number
  attendancePeople?: number
  todayTarget?: number
  /** C# 通用看板的班计划总量，独立于 HMI 小时计划。 */
  generalTodayTarget?: number | null
  dayFpyPct?: number
  dayPyPct?: number
  dayFpyTarget?: number
  dayPyTarget?: number
  moDetails?: Kbn01WorkOrderMoDetail[]
  /** 通用看板当班打卡四角色；缺失时保持空槽，不借 HMI 登记兜底人员。 */
  generalPeople?: Kbn01WorkOrderPerson[]
  people?: Kbn01WorkOrderPerson[]
}

export interface Kbn01ProcessMetric {
  opDescription?: string
  opcode?: string
  /** Source operation sequence used by the HMI station charts (ascending). */
  opSequence?: number
  stageCode?: string
  wipQty?: number
  delayQty?: number
  targetInputQty?: number
  sourceStageQty?: number
  correctedStageQty?: number
  capacityInputQty?: number
  capacityOutputQty?: number
  fpyTarget?: number
  targetFpyActualPct?: number
  dayFpyPct?: number
  pyTarget?: number
  targetPyActualPct?: number
  dayPyPct?: number
}

export interface Kbn01ProcessMetrics {
  timing?: Kbn01ComponentTiming
  rows?: Kbn01ProcessMetric[]
  yieldRows?: Kbn01ProcessMetric[]
  /** C# list3 order and membership, independent of the yield table and HMI ordering. */
  capacityRows?: Kbn01ProcessMetric[]
}

export interface Kbn01HourlyTrendPoint {
  hourSlot?: string
  shiftDay?: number
  timeBeginHhmmss?: number
  timeEndHhmmss?: number
  targetRatio?: number
  /** GetProOutByHourD5.HourMinutes at source capture; only the general entry uses it. */
  generalHourMinutes?: number
  /** Ordinal from the captured TBLTP ORDER BY TPSEQ, independent of HMI clock sorting. */
  generalHourOrder?: number
  hourTarget?: number
  cumulativeTotalTarget?: number
  inputQty?: number
  sourceOutputQty?: number
  correctedOutputQty?: number
}

export interface Kbn01HourlyTrend {
  timing?: Kbn01ComponentTiming
  rows?: Kbn01HourlyTrendPoint[]
}

export interface Kbn01DefectRank {
  /** Missing/false on older or incomplete snapshots; never treat it as an empty detail result. */
  detailsAvailable?: boolean
  details?: DefectDetailRow[]
  rankingType?: string
  rankNo?: number
  failureDescription?: string
  failureQty?: number
  failureRatePct?: number
  denominatorInputQty?: number
  generalDenominatorInputQty?: number | null
  generalFailureRatePct?: number | null
}

export interface Kbn01DefectRanking {
  timing?: Kbn01ComponentTiming
  /** Complete detail facts, including an empty ranking; missing/false means an older snapshot. */
  detailsAvailable?: boolean
  rows?: Kbn01DefectRank[]
  /** Dedicated NC GENERAL ranking; an explicit empty list overrides all legacy ranking sources. */
  generalRows?: Kbn01DefectRank[] | null
}

export interface Kbn01RepairControlRow {
  repairer?: string
  repairParameterCount?: number
  inputCount?: number
  outputCount?: number
  repairRatePct?: number
  monthRepairCount?: number
  monthReworkCount?: number
  monthReworkRatePct?: number
}

export interface Kbn01RepairControl {
  timing?: Kbn01ComponentTiming
  rows?: Kbn01RepairControlRow[]
  /**
   * 主快照把维修表委托给独立的车间 overlay 时置为 true（NC_XM）。
   * 前端按 routeId 读取 `/api/v1/kbn01/routes/{routeId}/repair` 后再展示。
   */
  repairDeferred?: boolean
}

export interface Kbn01EsdMachinePoint {
  machineId?: string
  pointName?: string
  pointStatus?: string
  channelName?: string
  machineLabel?: string
}

export interface Kbn01EsdChannelAlarm {
  machineId?: string
  channelName?: string
  ngCount?: number
}

export interface Kbn01EsdStatus {
  timing?: Kbn01ComponentTiming
  available?: boolean
  availabilityReason?: string
  lineId?: number | null
  machinePoints?: Kbn01EsdMachinePoint[]
  channelAlarms?: Kbn01EsdChannelAlarm[]
}

export interface Kbn01EnvironmentStatus {
  timing?: Kbn01ComponentTiming
  available?: boolean
  availabilityReason?: string
  temperature?: number
  humidity?: number
}

/**
 * 各岗位人力明细行（a6 STAFF 变体）。
 *
 * 组件本体已由后端下发（2026-09-23 实测 `components.positionHeadcounts` 存在，
 * 但当时的产线 `rows` 为空，行内字段名按 a6 STAFF 既有契约声明，尚未实测确认）。
 * 组件缺行时前端保持空表，不得按人员角色自行推断岗位。
 */
export interface Kbn01PositionHeadcount {
  positionName?: string
  actualAttendance?: number
  standardHeadcount?: number
}

export interface Kbn01PositionHeadcounts {
  timing?: Kbn01ComponentTiming
  rows?: Kbn01PositionHeadcount[]
  rowCount?: number
  /** HMI standard people keyed by the clock project (C# XMKBDal.getAttendanceCount). */
  standardPeople?: number
}

export interface Kbn01LineDashboardComponents {
  workOrderSnapshot: Kbn01WorkOrderSnapshot
  processMetrics: Kbn01ProcessMetrics
  hourlyTrend: Kbn01HourlyTrend
  defectRanking: Kbn01DefectRanking
  repairControl?: Kbn01RepairControl
  esdStatus: Kbn01EsdStatus
  environment?: Kbn01EnvironmentStatus
  positionHeadcounts?: Kbn01PositionHeadcounts
}

/**
 * Typed SnapshotSerializer payload. Production responses place components in
 * `components`; direct component properties remain optional for local fixture
 * compatibility while the backend migration is rolled out.
 */
export interface Kbn01LineDashboardSnapshot {
  snapshotVersion?: number | string
  generatedAt?: string
  sourceUpdatedAt?: string
  sourceUpdatedAtEstimated?: boolean
  consistency?: string
  freshUntil?: string
  staleUntil?: string
  rowCount?: number
  timings?: Record<string, Kbn01ComponentTiming>
  metadata?: Kbn01JsonObject
  components?: Kbn01LineDashboardComponents
  workOrderSnapshot?: Kbn01WorkOrderSnapshot
  processMetrics?: Kbn01ProcessMetrics
  hourlyTrend?: Kbn01HourlyTrend
  defectRanking?: Kbn01DefectRanking
  repairControl?: Kbn01RepairControl
  esdStatus?: Kbn01EsdStatus
  environment?: Kbn01EnvironmentStatus
  positionHeadcounts?: Kbn01PositionHeadcounts
}

/** @deprecated Use Kbn01LineDashboardSnapshot. */
export type Kbn01Snapshot = Kbn01LineDashboardSnapshot

export type Kbn01UnavailableCode = 'DATA_WARMING_UP' | 'DATA_TEMPORARILY_UNAVAILABLE'

export interface Kbn01ApiError {
  code: string
  message: string
  traceId?: string
  timestamp?: string
  retryAfterMs?: number
}

export interface Kbn01ApiResult<T> {
  status: number
  data: T | null
  error: Kbn01ApiError | null
  etag?: string
  notModified?: boolean
}
