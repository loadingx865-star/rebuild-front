import { KBN01_SNAPSHOT_WARMUP_MAX_ATTEMPTS } from '@/api/kbn01'
import { resolveKbn01SnapshotFromFilter } from '@/api/kbn01SnapshotQuery'
import { fetchKbn01RepairControl } from '@/api/kbn01Repair'
import { fetchKbn01InspectionSummary, type Kbn01InspectionDependencies } from '@/api/kbn01Inspection'
import { getAuthCacheNamespace } from '@/security/authCacheSession'
import { kbn01ProjectOptionsFromWorkOrder } from '@/api/kbn01SnapshotProjectOptions'
import { reuseEqualData } from '@/utils/reuseEqualData'
import { personnelPhotoUrl } from '@/api/personnelPhotos'
import {
  SMT_PROCESS_BACKEND_ROUTE_MAP,
  SMT_PRODUCTION_DASHBOARD_CODE,
  createSmtSubscriptionKey,
  getSmtDefaultDate,
} from '@/config/smtProduction'
import {
  resolveDashboardContext,
  resolveLineBoardDisplayProfile,
  type DashboardCustomer,
  type DashboardContext,
  type DashboardProfile,
} from '@/config/smtLayoutProfiles'
import { createSmtProductionQueryKey } from '@/utils/smtDashboardRoute'
import { normalizeKbn01Route, normalizeKbn01RouteValue } from '@/utils/smtRouteMetadata'
import {
  resolveAuthorizedSmtDashboardContext,
  type SmtCascadeFilterValues,
} from '@/api/smtPortalFilters'
import type { DashboardDataProfile, EsdCellStatus, EsdMatrixData } from '@/config/smtDataBase'
import {
  SMT_PRODUCTION_SCHEMA_VERSION,
  type SmtA10Region,
  type SmtA9Region,
  type SmtInspectionSummary,
  type SmtProductionRegions,
  type SmtProductionQuery,
  type SmtProductionResponse,
  type SmtRepairControlRow,
  type SmtShiftCode,
  type SmtTop3Row,
} from '@/types/smtProduction'
import type {
  Kbn01DefectRank,
  Kbn01EsdMachinePoint,
  Kbn01EsdStatus,
  Kbn01LineDashboardComponents,
  Kbn01LineDashboardSnapshot,
  Kbn01ProcessMetric,
  Kbn01RouteOption,
  Kbn01WorkOrderPerson,
  Kbn01WorkOrderMoDetail,
  Kbn01HourlyTrendPoint,
} from '@/types/kbn01'
import { resolveHourlyShiftFromTimeBegin, resolveGeneralCumulativeHourTarget, resolveHmiCumulativeHourTarget, resolveProratedCumulativeHourTarget, resolveProratedPlanHourCount } from '@/utils/smtShift'

export type SmtDataSourceMode = 'api' | 'mock'

export function getSmtDataSourceMode(): SmtDataSourceMode {
  return String(import.meta.env.VITE_DATA_SOURCE ?? import.meta.env.VITE_DASHBOARD_DATA_SOURCE ?? '').trim().toLowerCase() === 'mock' ? 'mock' : 'api'
}

export function resolveSmtProductionDashboardContext(
  query: Pick<SmtProductionQuery, 'customer' | 'processSection' | 'line' | 'base' | 'department' | 'majorLine' | 'workshop'>,
  routes?: readonly Kbn01RouteOption[],
): DashboardContext | null {
  const processSection = String(query.processSection ?? '').trim()
  const line = normalizeKbn01RouteValue(query.line)
  if (!processSection || !line) return null

  const customer = String(query.customer ?? '').trim() || undefined
  const orgFilters: SmtCascadeFilterValues = {
    base: query.base,
    department: query.department,
    majorLine: query.majorLine,
    workshop: query.workshop,
  }

  if (routes?.length) {
    return resolveAuthorizedSmtDashboardContext(
      { customer, processSection, line },
      orgFilters,
      routes,
    )
  }

  return resolveDashboardContext({ customer, processSection, line })
    ?? resolveDashboardContext({ processSection, line })
}

function optionalQueryNumber(value: unknown): number | undefined {
  if (value == null || value === '') return undefined
  const parsed = typeof value === 'number' ? value : Number(String(value).trim())
  return Number.isFinite(parsed) ? parsed : undefined
}

export function normalizeSmtProductionQuery(input: Partial<SmtProductionQuery>): SmtProductionQuery {
  const processSection = String(input.processSection ?? '').trim()
  const line = normalizeKbn01RouteValue(input.line)
  const customer =
    String(input.customer ?? '').trim() || resolveDashboardContext({ processSection, line })?.customer || ''
  return {
    lineBoardVariant: input.lineBoardVariant === 'HMI' ? 'HMI' : 'GENERAL',
    customer: customer as DashboardCustomer,
    processSection,
    line,
    ...(input.a6Variant === 'STAFF' || input.a6Variant === 'WIP' ? { a6Variant: input.a6Variant } : {}),
    ...(typeof input.showDeploymentPoint === 'boolean' ? { showDeploymentPoint: input.showDeploymentPoint } : {}),
    ...(typeof input.showEsd === 'boolean' ? { showEsd: input.showEsd } : {}),
    ...(typeof input.showEnvironment === 'boolean' ? { showEnvironment: input.showEnvironment } : {}),
    ...(typeof input.showTop3 === 'boolean' ? { showTop3: input.showTop3 } : {}),
    // #13：维修专属样式（前端展示开关，不影响后端快照参数）。
    ...(typeof input.repairStyle === 'boolean' ? { repairStyle: input.repairStyle } : {}),
    mode: String(input.mode ?? '正常').trim() || '正常',
    date: String(input.date ?? getSmtDefaultDate()).trim(),
    ...(input.base ? { base: String(input.base).trim() } : {}),
    ...(input.department ? { department: String(input.department).trim() } : {}),
    ...(input.majorLine ? { majorLine: String(input.majorLine).trim() } : {}),
    ...(input.workshop ? { workshop: String(input.workshop).trim() } : {}),
    ...(input.model ? { model: String(input.model).trim() } : {}),
    ...(input.routeId ? { routeId: String(input.routeId).trim() } : {}),
    ...(optionalQueryNumber(input.attendance) !== undefined
      ? { attendance: optionalQueryNumber(input.attendance) }
      : {}),
    ...(optionalQueryNumber(input.attendanceStandard) !== undefined
      ? { attendanceStandard: optionalQueryNumber(input.attendanceStandard) }
      : {}),
    ...(optionalQueryNumber(input.dailyTarget) !== undefined
      ? { dailyTarget: optionalQueryNumber(input.dailyTarget) }
      : {}),
    ...(optionalQueryNumber(input.hourlyStandardOutput) !== undefined
      ? { hourlyStandardOutput: optionalQueryNumber(input.hourlyStandardOutput) }
      : {}),
  }
}

export function validateSmtProductionQuery(
  query: SmtProductionQuery,
  routes?: readonly Kbn01RouteOption[],
): string | null {
  const context = resolveSmtProductionDashboardContext(query, routes)
  const customer = context?.customer || query.customer
  if (!customer || !query.processSection || !query.line) return '客户、制程段和线体不能为空'
  if (!/^\d{4}-\d{2}-\d{2}$/.test(query.date)) return '日期格式必须为 YYYY-MM-DD'
  if (!context) {
    return `未配置客户 + 制程段 + 线体组合: ${customer} / ${query.processSection} / ${query.line}`
  }
  return null
}

export function createSmtQueryKey(query: SmtProductionQuery): string {
  return createSmtProductionQueryKey(query)
}

export function isSmtSnapshotWarmingMessage(message: string | undefined): boolean {
  if (!message) return false
  return message.includes('DATA_WARMING_UP')
    || message.includes('快照仍在预热')
    || message.includes('快照预热')
}

function createEmptyBaseline(query: SmtProductionQuery, customer: DashboardCustomer): DashboardDataProfile {
  return {
    customer,
    customerLabel: customer,
    processSection: query.processSection,
    processLabel: query.processSection,
    line: query.line,
    lineLabel: query.line,
    mode: query.mode,
    date: query.date,
    attendance: 0,
    attendanceStd: 0,
    attendanceShortage: 0,
    attendanceRatio: 0,
    dailyTarget: 0,
    hourlyStd: 0,
    yieldBase: 0,
    finalYieldBase: 0,
    outputBase: 0,
    speedBase: 0,
    downtimeBase: 0,
    defectMult: 0,
    machineLoad: 0,
    staffName: '',
    workOrderPrefix: '',
    productModel: query.model ?? '',
    cityCode: '',
    workOrderNo1: '',
    workOrderNo2: '',
    workOrderNo3: '',
    focusDefects: [],
    focusArea: '',
    focusKeyPoint: '',
    lineBaseline: {
      label: query.line,
      yieldBase: 0,
      outputBase: 0,
      speedBase: 0,
      downtimeBase: 0,
      defectMultiplier: 0,
      machineLoad: 0,
      defectWeights: [],
      tempBase: 0,
      humBase: 0,
    },
  }
}

function createEmptyEsdMatrix(): EsdMatrixData {
  return { machines: [], rows: [] }
}

function createEmptyA10Region(profile: DashboardProfile): SmtA10Region {
  if (profile.a10 === 'TEMP_HUMID') {
    return { variant: 'TEMP_HUMID', temperature: asRequired<number>(null), humidity: asRequired<number>(null) }
  }
  if (profile.a10 === 'ESD_ONLY') {
    return { variant: 'ESD_ONLY', esdMatrix: createEmptyEsdMatrix() }
  }
  return {
    variant: 'FULL',
    esdMatrix: createEmptyEsdMatrix(),
    temperature: asRequired<number>(null),
    humidity: asRequired<number>(null),
  }
}

function createEmptyA9Region(profile: DashboardProfile): SmtA9Region {
  if (profile.a9 === 'REPAIR') {
    return { variant: 'REPAIR', rows: [] }
  }
  return {
    variant: 'DUAL_TOP3',
    firstPassYield: asRequired<number>(null),
    finalYield: asRequired<number>(null),
    firstPassYieldTarget: null,
    finalYieldTarget: null,
    firstTop3: [],
    finalTop3: [],
  }
}

function createEmptyRegions(query: SmtProductionQuery, profile: DashboardProfile): SmtProductionRegions {
  return {
    a1: {
      dailyTarget: asRequired<number>(null),
      hourlyStandardOutput: asRequired<number>(null),
      totalInput: asRequired<number>(null),
      actualOutput: asRequired<number>(null),
      totalDifference: asRequired<number>(null),
      currentTarget: asRequired<number>(null),
      currentOutput: asRequired<number>(null),
      currentDifference: asRequired<number>(null),
      currentAchievementRate: asRequired<number>(null),
      achievementRate: asRequired<number>(null),
    },
    a2: {
      line: query.line,
      lineLabel: query.line,
      model: query.model ?? '',
      date: query.date,
      mode: query.mode,
    },
    a3: { rows: [] },
    a4: { rows: [] },
    a5: { standard: asRequired<number>(null), attendance: asRequired<number>(null), shortage: asRequired<number>(null), ratio: asRequired<number>(null) },
    a6: profile.a6 === 'WIP'
      ? { variant: 'WIP', rows: [] }
      : { variant: 'STAFF', rows: [] },
    a7: { points: [], totals: { input: asRequired<number>(null), output: asRequired<number>(null), target: asRequired<number>(null) } },
    a8: { rows: [] },
    a9: createEmptyA9Region(profile),
    a10: createEmptyA10Region(profile),
  }
}

/** 快照预热期间展示空布局，避免整页报错阻断看板框架。 */
export function createEmptySmtProductionResponse(query: SmtProductionQuery): SmtProductionResponse {
  const context = resolveSmtProductionDashboardContext(query)
  if (!context) {
    throw new Error(`[SMT API] 非法制程段 + 线体组合: ${query.processSection} / ${query.line}`)
  }
  const displayProfile = resolveLineBoardDisplayProfile(
    context.profile,
    query.processSection,
    query.a6Variant,
    query.showEsd,
    query.repairStyle,
    query.showEnvironment,
  )
  const serverTime = ''
  const baseline = createEmptyBaseline(query, context.customer)
  const regions = createEmptyRegions(query, displayProfile)
  applySmtPortalDisplayOverrides(query, regions, baseline)
  return {
    schemaVersion: SMT_PRODUCTION_SCHEMA_VERSION,
    requestId: `warming-${createSmtQueryKey(query)}`,
    snapshotVersion: 0,
    serverTime,
    context: {
      dashboardCode: SMT_PRODUCTION_DASHBOARD_CODE,
      processSection: context.processSection,
      line: context.line,
      customer: context.customer,
      profile: displayProfile,
      subscriptionKey: createSmtSubscriptionKey(context.customer, context.processSection, context.line),
    },
    query: { ...query },
    baseline,
    regions,
    meta: {
      source: 'api',
      refreshAt: serverTime,
      stale: false,
      degraded: true,
      warnings: [],
    },
  }
}

function displayNumber(value: number | undefined): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

/**
 * 良率目标（FPY/PY）：`0` 是有效目标，界面上必须显示成 `0%`，不能折成 null 变成「—」。
 * 2026-10-28 用户先为「线体看板-通用」放开零目标；2026-11-03 用户对「线体看板-HMI」
 * 提出同一口径（环形图目标为 0 时显示破折号）。负数/缺失/非有限值仍为 null，继续走空值占位。
 */
function displayYieldTarget(value: number | undefined): number | null {
  const numeric = displayNumber(value)
  return numeric === null || numeric < 0 ? null : numeric
}

function displaySnapshotVersion(value: number | string | undefined): number | string | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string' && value.trim()) return value.trim()
  return null
}

function displayText(value: string | undefined): string {
  return typeof value === 'string' ? value : ''
}

/** 页眉「数据加载时间」：优先快照生成时刻；源更新时间可能长期不变。 */
export function resolveSmtProductionHeaderUpdatedAt(
  response: Pick<
    SmtProductionResponse,
    'snapshotGeneratedAt' | 'sourceUpdatedAt' | 'serverTime' | 'metadata' | 'meta'
  > & { sourceUpdatedAtEstimated?: boolean },
): string | null {
  const snapshotGeneratedAt =
    displayText(response.snapshotGeneratedAt)
    || displayText(response.metadata?.snapshotGeneratedAt)
    || displayText(response.metadata?.generatedAt)
    || displayText(response.meta?.snapshotGeneratedAt)
    || displayText(response.serverTime)
    || null

  const sourceUpdatedAt =
    displayText(response.sourceUpdatedAt)
    || displayText(response.metadata?.sourceUpdatedAt)
    || displayText(response.meta?.sourceUpdatedAt)
    || null

  if (response.sourceUpdatedAtEstimated && snapshotGeneratedAt) {
    return snapshotGeneratedAt
  }

  if (snapshotGeneratedAt && sourceUpdatedAt) {
    const generatedMs = Date.parse(snapshotGeneratedAt)
    const sourceMs = Date.parse(sourceUpdatedAt)
    if (Number.isFinite(generatedMs) && Number.isFinite(sourceMs)) {
      return generatedMs >= sourceMs ? snapshotGeneratedAt : sourceUpdatedAt
    }
  }

  return snapshotGeneratedAt || sourceUpdatedAt
}

export function applySmtPortalDisplayOverrides(
  query: SmtProductionQuery,
  regions: SmtProductionRegions,
  baseline?: DashboardDataProfile,
): void {
  // C# XMKB (ZZ/BZ/EC/SMT/TH) has no manual attendance/target inputs: those cards are
  // computed from the source. The HMI line dashboard mirrors those pages, so legacy URL
  // parameters must not replace the snapshot values. The general line board keeps the
  // existing preview/manual override behavior below.
  const allowManualDisplayOverrides = query.lineBoardVariant !== 'HMI'
  const overrideAttendance = allowManualDisplayOverrides ? optionalQueryNumber(query.attendance) : undefined
  const overrideAttendanceStd = allowManualDisplayOverrides ? optionalQueryNumber(query.attendanceStandard) : undefined
  const overrideDailyTarget = allowManualDisplayOverrides ? optionalQueryNumber(query.dailyTarget) : undefined
  const overrideHourlyStd = allowManualDisplayOverrides ? optionalQueryNumber(query.hourlyStandardOutput) : undefined

  if (overrideAttendanceStd !== undefined) {
    regions.a5.standard = overrideAttendanceStd
    if (baseline) baseline.attendanceStd = overrideAttendanceStd
  }
  if (overrideAttendance !== undefined) {
    regions.a5.attendance = overrideAttendance
    if (baseline) baseline.attendance = overrideAttendance
  }
  if (overrideAttendance !== undefined || overrideAttendanceStd !== undefined) {
    const standard = overrideAttendanceStd ?? regions.a5.standard
    const attendance = overrideAttendance ?? regions.a5.attendance
    // C# TH/BZ/EC/KanBanDetail views: `absence = Attendance - AttendanceStandard`.
    regions.a5.shortage = asRequired(nullableDifference(attendance, standard))
    regions.a5.ratio = asRequired(nullableRatio(attendance, standard))
    if (baseline) {
      baseline.attendanceShortage = regions.a5.shortage
      baseline.attendanceRatio = regions.a5.ratio
    }
  }

  if (overrideDailyTarget !== undefined) {
    regions.a1.dailyTarget = overrideDailyTarget
    regions.a1.totalDifference = asRequired(
      nullableDifference(regions.a1.actualOutput, overrideDailyTarget),
    )
    regions.a1.achievementRate = asRequired(
      nullableRatio(regions.a1.actualOutput, overrideDailyTarget),
    )
    if (baseline) baseline.dailyTarget = overrideDailyTarget
  }

  if (overrideHourlyStd !== undefined) {
    regions.a1.hourlyStandardOutput = overrideHourlyStd
    if (baseline) baseline.hourlyStd = overrideHourlyStd
  }

  if (query.model?.trim()) {
    regions.a2.model = query.model.trim()
    if (baseline) baseline.productModel = query.model.trim()
  }
}

function nullableDifference(left: number | undefined, right: number | undefined): number | null {
  const leftValue = displayNumber(left)
  const rightValue = displayNumber(right)
  return leftValue === null || rightValue === null ? null : leftValue - rightValue
}

function nullableRatio(numerator: number | undefined, denominator: number | undefined): number | null {
  const numeratorValue = displayNumber(numerator)
  const denominatorValue = displayNumber(denominator)
  return numeratorValue === null || denominatorValue === null || denominatorValue === 0
    ? null
    : numeratorValue / denominatorValue
}

function asRequired<T>(value: T | null): T {
  // Existing customer-facing region contracts predate nullable source values.
  // Keep the runtime null so renderers display an empty value instead of an invented metric.
  return value as T
}

function toSmtShift(value: string | undefined): SmtShiftCode | undefined {
  if (value === 'DAY' || value === 'NIGHT') return value
  if (value === 'D') return 'DAY'
  if (value === 'N') return 'NIGHT'
  return undefined
}

function sumNumbers(values: Array<number | undefined>): number | null {
  const present = values.filter((value): value is number => displayNumber(value) !== null)
  return present.length === 0 ? null : present.reduce((total, value) => total + value, 0)
}

function resolveCumulativeHourTarget(
  hourlyRows: Kbn01HourlyTrendPoint[],
  referenceAt?: string,
): number | null {
  const prorated = resolveProratedCumulativeHourTarget(hourlyRows, referenceAt)
  if (prorated !== null) return prorated
  if (hourlyRows.length === 0) return null
  const lastRow = hourlyRows[hourlyRows.length - 1]
  return displayNumber(lastRow.cumulativeTotalTarget)
}

function resolveStationLabel(
  opDescription: string | undefined,
  stageCode: string | undefined,
  opcode: string | undefined,
): string {
  const code = displayText(opcode)
  if (code) return code
  const stage = displayText(stageCode)
  if (stage && !/kanban$/i.test(stage)) return stage
  const description = displayText(opDescription)
  if (description) return description
  return ''
}

/**
 * 站位表「投入数」：C# 包装/组装等看板的站位表用 {@code GetOpDelayQty}/{@code GetOpWipQty}
 * 的当班该工位去重 rcard 数（KBN-01 投影写入 correctedStageQty/sourceStageQty），
 * 不是良率口径的一次通过/最终良品数。
 */
function resolveWipInputQty(row: Kbn01ProcessMetric): number | null {
  return displayNumber(row.correctedStageQty ?? row.sourceStageQty ?? row.targetInputQty)
}

function mapYieldProcessRow(row: Kbn01ProcessMetric): SmtProductionRegions['a8']['rows'][number] {
  return {
    station: resolveStationLabel(row.opDescription, row.stageCode, row.opcode),
    opcode: displayText(row.opcode),
    opSequence: displayNumber(row.opSequence),
    capacityTarget: asRequired(displayNumber(row.capacityInputQty ?? row.targetInputQty)),
    capacityActual: asRequired(displayNumber(row.capacityOutputQty)),
    fpyTarget: asRequired(displayNumber(row.fpyTarget)),
    fpy: asRequired(displayNumber(row.dayFpyPct ?? row.targetFpyActualPct)),
    pyTarget: asRequired(displayNumber(row.pyTarget)),
    finalYield: asRequired(displayNumber(row.dayPyPct ?? row.targetPyActualPct)),
  }
}

/** D5 emits one card for each of these roles; retained/older payloads may contain duplicates. */
function generalPersonnel(
  people: Kbn01LineDashboardComponents['workOrderSnapshot']['people'],
): Kbn01WorkOrderPerson[] {
  const source = people ?? []
  return ['组长', 'ME', 'IPQC', 'PE'].map((role) => {
    const candidates = source.filter((person) => {
      const label = displayText(person.role).trim().toUpperCase()
      return label === role || (role === '组长' && ['TEAMLEADER', 'TEAM LEADER'].includes(label))
    })
    const person = candidates.find((person) => displayText(person.userCode).trim())
      ?? candidates[0]
    return { ...person, role }
  })
}

function mapWorkOrderRows(
  workOrder: Kbn01LineDashboardComponents['workOrderSnapshot'],
): SmtProductionRegions['a3']['rows'] {
  // C# XMKBController gates the work-order list on `mocodeOK == "yes"`, where the current MO
  // comes from GetMo filtered by the active shift code. When the active shift has no MO,
  // GetMocodeAndMo still contains previous-shift rows but the C# page does not load the list.
  // Keep the same visible contract instead of showing rows C# would not show.
  if (!displayText(workOrder.moCode).trim()) return []
  // The backend publishes one row per visible MO. For SMT/BC lines it applies the C# cache
  // writer's mainboard/sub-board selection, so an empty array means the selected board kind has
  // no work order — it must not fall back to the current MO row. The fallback remains only for
  // old/partial payloads that omit `moDetails` entirely.
  const moDetails = workOrder.moDetails
  if (Array.isArray(moDetails)) {
    return moDetails.map((row) => mapWorkOrderDetailRow(row, workOrder.itemName))
  }
  return [mapWorkOrderDetailRow(
    {
      moCode: workOrder.moCode,
      workOrderPlanQty: workOrder.workOrderPlanQty,
      sourceMoInputQty: workOrder.sourceMoInputQty,
      totalOutputQty: workOrder.totalOutputQty,
      sourceMoActualQty: workOrder.sourceMoActualQty,
    },
    workOrder.itemName,
  )]
}

function mapWorkOrderDetailRow(
  row: Kbn01WorkOrderMoDetail,
  itemName: string | undefined,
): SmtProductionRegions['a3']['rows'][number] {
  return {
    workOrderNo: displayText(row.moCode),
    product: displayText(itemName),
    status: '生产中',
    planned: asRequired(displayNumber(row.workOrderPlanQty)),
    input: asRequired(displayNumber(row.sourceMoInputQty)),
    output: asRequired(displayNumber(row.totalOutputQty)),
    completed: asRequired(displayNumber(row.sourceMoActualQty)),
  }
}

function mapDefects(rows: Kbn01DefectRank[]): SmtTop3Row[] {
  return [...rows]
    .sort((left, right) => (left.rankNo ?? Number.MAX_SAFE_INTEGER) - (right.rankNo ?? Number.MAX_SAFE_INTEGER))
    .slice(0, 3)
    .map((row) => ({
      rankNo: row.rankNo,
      detailsAvailable: row.detailsAvailable === true,
      details: row.details,
      name: displayText(row.failureDescription),
      count: asRequired(displayNumber(row.failureQty)),
      // C# XMKB/BC and KanBanDetail_D5 divide each TOP3 count by the selected
      // worst-difference station's input (firstOPCodeFPYInput/firstOPCodePYInput), not by
      // the current MO input. The backend already publishes that denominator as the
      // general* pair; the MO-based failureRatePct is a legacy fallback only.
      ratio: asRequired(displayNumber(row.generalFailureRatePct ?? row.failureRatePct)),
    }))
}

function splitDefects(rows: Kbn01DefectRank[], isGeneral: boolean): { first: SmtTop3Row[]; final: SmtTop3Row[] } {
  const firstPattern = isGeneral ? /^(FIRST_PASS|FIRST|FPY)$/i : /FIRST|FPY/i
  const finalPattern = isGeneral ? /^(FINAL_PASS|FINAL|PY)$/i : /FINAL|PY/i
  const first = rows.filter((row) => firstPattern.test(row.rankingType ?? ''))
  const final = rows.filter((row) => finalPattern.test(row.rankingType ?? ''))
  return {
    first: mapDefects(isGeneral || first.length > 0 ? first : rows),
    final: mapDefects(final),
  }
}

function formatEsdMachineLabel(machineId: string, machineLabel?: string): string {
  const label = displayText(machineLabel).trim()
  if (label) return label
  return /^M\d+$/i.test(machineId) ? machineId.toUpperCase() : `M${machineId}`
}

function mapEsdPointStatus(status: string | undefined): EsdCellStatus {
  const code = displayText(status).trim().toUpperCase()
  if (!code || code === 'EMPTY') return 'empty'
  if (code === '0' || code === 'NORMAL' || code === 'OK' || code === '正常') return 'normal'
  // PointStatus：正常 0 绿、异常 7 黄、待机 3 灰、其它/离线 1 红；与历史异常次数无关。
  if (code === '1' || code === 'ALARM') return 'alarm'
  if (code === '3' || code === 'INACTIVE') return 'inactive'
  if (code === '7' || code === 'WARNING') return 'warning'
  return 'alarm'
}

function resolveEsdPointAnomalyCount(
  machineId: string,
  point: Kbn01EsdMachinePoint,
  channelAlarms: NonNullable<Kbn01EsdStatus['channelAlarms']>,
): number {
  const channel = displayText(point.channelName).trim()
  if (channel) {
    const alarm = channelAlarms.find(
      (entry) => displayText(entry.machineId) === machineId && displayText(entry.channelName).trim() === channel,
    )
    return displayNumber(alarm?.ngCount) ?? 0
  }
  const pointName = displayText(point.pointName).trim()
  const alarm = channelAlarms.find(
    (entry) => displayText(entry.machineId) === machineId && displayText(entry.channelName).trim() === pointName,
  )
  return displayNumber(alarm?.ngCount) ?? 0
}

/** Maps KBN-01 `esdStatus` into the A10 matrix contract (machines as columns, aligned rows). */
export function mapKbn01EsdMatrix(esd: Kbn01EsdStatus) {
  const machinePoints = esd.machinePoints ?? []
  const channelAlarms = esd.channelAlarms ?? []
  const machineIds: string[] = []
  const machineLabels = new Map<string, string>()
  const pointsByMachine = new Map<string, Kbn01EsdMachinePoint[]>()

  for (const point of machinePoints) {
    const machineId = displayText(point.machineId).trim()
    if (!machineId) continue
    if (!pointsByMachine.has(machineId)) {
      machineIds.push(machineId)
      pointsByMachine.set(machineId, [])
    }
    const machineLabel = displayText(point.machineLabel).trim()
    if (machineLabel && !machineLabels.has(machineId)) {
      machineLabels.set(machineId, machineLabel)
    }
    pointsByMachine.get(machineId)!.push(point)
  }

  const machines = machineIds.map((machineId) => formatEsdMachineLabel(machineId, machineLabels.get(machineId)))
  const maxRows = machineIds.reduce((max, machineId) => Math.max(max, pointsByMachine.get(machineId)?.length ?? 0), 0)

  const rows = Array.from({ length: maxRows }, (_, rowIndex) =>
    machineIds.map((machineId) => {
      const point = pointsByMachine.get(machineId)?.[rowIndex]
      if (!point) {
        return { station: '/', status: 'empty' as const, anomalyCount: asRequired(0) }
      }
      return {
        station: displayText(point.pointName).trim() || '/',
        status: mapEsdPointStatus(point.pointStatus),
        anomalyCount: asRequired(resolveEsdPointAnomalyCount(machineId, point, channelAlarms)),
      }
    }),
  )

  return {
    machines,
    rows,
  } as SmtProductionResponse['regions']['a10'] extends { esdMatrix: infer Matrix } ? Matrix : never
}

function mapEsdMatrix(esd: Kbn01EsdStatus) {
  return mapKbn01EsdMatrix(esd)
}

/** Replace only the A10 ESD matrix from the independent ESD read endpoint. */
export function withKbn01EsdStatus(
  response: SmtProductionResponse,
  esd: Kbn01EsdStatus,
): SmtProductionResponse {
  const current = response.regions.a10
  if (current.variant === 'TEMP_HUMID') return response
  const esdMatrix = mapKbn01EsdMatrix(esd)
  const a10 = reuseEqualData<SmtProductionResponse['regions']['a10']>(current, current.variant === 'ESD_ONLY'
    ? { variant: 'ESD_ONLY', esdMatrix } : { ...current, esdMatrix })
  if (a10 === current) return response
  return {
    ...response,
    regions: { ...response.regions, a10 },
  }
}


function mapA9(
  profile: NonNullable<ReturnType<typeof resolveDashboardContext>>['profile'],
  components: Kbn01LineDashboardComponents,
  isGeneral: boolean,
  usesGeneralSmtRules: boolean,
): SmtA9Region {
  const workOrder = components.workOrderSnapshot
  const smt = usesGeneralSmtRules ? workOrder.generalSmtMetrics : null
  const generalRows = isGeneral ? components.defectRanking.generalRows : null
  const defects = generalRows != null
    ? splitDefects(generalRows, true)
    : smt
      ? { first: mapDefects(smt.firstTop3), final: mapDefects(smt.finalTop3) }
      : splitDefects(components.defectRanking.rows ?? [], isGeneral)
  if (profile.a9 === 'REPAIR') {
    /*
     * 2026-09-30 用户报「勾选维修板布局后，右方表格里维修员数据显示错误」。
     *
     * 实情（有证据）：**真实后端不下发 `repairControl`** —— `docs/backend-api/KBN-01-测试环境接口文档.md` §五
     * 明确「当前后端 SnapshotAssembler 仅输出 5 个组件（workOrderSnapshot / processMetrics / hourlyTrend /
     * defectRanking / esdStatus）」，`repairControl` 只是前端为本地夹具留的可选字段。
     * 实测 22F03 快照：5 个分量里没有 repairControl，且 defectRanking.rows = 0。
     *
     * 而改前这里在 `repairControl` 为空时**拿 defectRanking（缺陷 TOP）冒充维修员**——
     * 于是「维修员」列里显示的是 `锡桥/偏移/少锡` 这类**不良现象名称**（正是用户看到的「数据显示错误」），
     * 数量列也变成缺陷的分母投料数。
     *
     * 现在改成**空表**；有维修员明细时按接口返回展示，仅显示接口提供的汇总行，
     * 宁可保持空表，也不拿别的分量的数据充数（与仓库「不做假判定」的口径一致）。
     * ⚠️ 待办：维修员明细要真数据，需要后端补 `repairControl` 组件（列：维修员 / 维修数量 / 投入数 /
     *    产出数 / 维修良率 / 当月维修数 / 当月返修数 / 当月返修率，见原型 `18.HMI-线体看板/HMI线体看板2.jpg`）。
     */
    const repairRows = components.repairControl?.rows ?? []
    const rows: SmtRepairControlRow[] =
      repairRows.length > 0
        ? repairRows.map((row) => ({
            repairer: displayText(row.repairer),
            repairParameterCount: asRequired(displayNumber(row.repairParameterCount)),
            inputCount: asRequired(displayNumber(row.inputCount)),
            outputCount: asRequired(displayNumber(row.outputCount)),
            repairRate: asRequired(displayNumber(row.repairRatePct)),
            monthRepairCount: asRequired(displayNumber(row.monthRepairCount)),
            monthReworkCount: asRequired(displayNumber(row.monthReworkCount)),
            monthReworkRate: asRequired(displayNumber(row.monthReworkRatePct)),
          }))
        : []
    return { variant: 'REPAIR', rows }
  }
  return {
    variant: 'DUAL_TOP3',
    shiftCode: workOrder.shiftCode,
    detailsAvailable: generalRows != null || components.defectRanking.detailsAvailable === true,
    firstPassYield: asRequired(displayNumber(smt ? smt.firstPassYieldPct ?? undefined : workOrder.dayFpyPct)),
    finalYield: asRequired(displayNumber(smt ? smt.finalYieldPct ?? undefined : workOrder.dayPyPct)),
    firstPassYieldTarget: displayYieldTarget(workOrder.dayFpyTarget),
    finalYieldTarget: displayYieldTarget(workOrder.dayPyTarget),
    firstTop3: defects.first,
    finalTop3: defects.final,
  }
}

function mapA10(
  profile: NonNullable<ReturnType<typeof resolveDashboardContext>>['profile'],
  components: Kbn01LineDashboardComponents,
): SmtA10Region {
  const esdMatrix = mapEsdMatrix(components.esdStatus)
  const environment = components.environment ?? {}
  const temperature = asRequired(displayNumber(environment.temperature))
  const humidity = asRequired(displayNumber(environment.humidity))
  if (profile.a10 === 'ESD_ONLY') return { variant: 'ESD_ONLY', esdMatrix }
  if (profile.a10 === 'TEMP_HUMID') return { variant: 'TEMP_HUMID', temperature, humidity }
  return { variant: 'FULL', esdMatrix, temperature, humidity }
}

function assertSnapshotComponents(
  snapshot: Partial<Kbn01LineDashboardComponents>,
): asserts snapshot is Kbn01LineDashboardComponents {
  const required = ['workOrderSnapshot', 'processMetrics', 'hourlyTrend', 'defectRanking', 'esdStatus'] as const
  for (const component of required) {
    if (!snapshot?.[component] || typeof snapshot[component] !== 'object') {
      throw new Error(`KBN-01D 快照缺少必需组件: ${component}`)
    }
  }
}

function normalizeKbn01Snapshot(snapshot: Kbn01LineDashboardSnapshot): Kbn01LineDashboardComponents {
  const components = snapshot.components ?? {
    workOrderSnapshot: snapshot.workOrderSnapshot,
    processMetrics: snapshot.processMetrics,
    hourlyTrend: snapshot.hourlyTrend,
    defectRanking: snapshot.defectRanking,
    repairControl: snapshot.repairControl,
    esdStatus: snapshot.esdStatus,
    environment: snapshot.environment,
    positionHeadcounts: snapshot.positionHeadcounts,
  }
  if (!components.environment && snapshot.environment) {
    components.environment = snapshot.environment
  }
  if (!components.repairControl && snapshot.repairControl) {
    components.repairControl = snapshot.repairControl
  }
  assertSnapshotComponents(components)
  return components
}

/** Pure conversion from the trusted KBN-01D snapshot contract into A1–A10 regions. */
export function adaptKbn01SnapshotToSmtProduction(
  query: SmtProductionQuery,
  route: Kbn01RouteOption,
  snapshot: Kbn01LineDashboardSnapshot,
): SmtProductionResponse {
  const layout = resolveSmtProductionDashboardContext(query)
  const expectedRoute = SMT_PROCESS_BACKEND_ROUTE_MAP[query.processSection]
  if (!layout || !expectedRoute) {
    throw new Error(`未配置生产看板布局: ${query.processSection} / ${query.line}`)
  }
  const displayProfile = resolveLineBoardDisplayProfile(
    layout.profile,
    query.processSection,
    query.a6Variant,
    query.showEsd,
    query.repairStyle,
    query.showEnvironment,
  )
  const normalizedRoute = normalizeKbn01Route(route)
  if (
    normalizedRoute.sscode !== normalizeKbn01RouteValue(query.line) ||
    normalizedRoute.kanbanType !== normalizeKbn01RouteValue(expectedRoute.kanbanType)
  ) {
    throw new Error(`KBN-01D 授权路由与请求线体不匹配: ${query.line}`)
  }
  const components = normalizeKbn01Snapshot(snapshot)

  const workOrder = components.workOrderSnapshot
  const isGeneral = query.lineBoardVariant !== 'HMI'
  const usesGeneralSmtRules = isGeneral && normalizedRoute.kanbanType === 'SMT'
  const generalSmt = usesGeneralSmtRules ? workOrder.generalSmtMetrics : null
  // KanBanDetail_D5.js applies this hourly block only to assembly, packaging,
  // second test and pre-assembly. Preserve the separate SMT/board-test contracts.
  const usesGeneralHourlyRules = isGeneral && ['ZZ', 'BZ', 'EC', 'TH'].includes(normalizedRoute.kanbanType)
  const businessDate = isGeneral ? displayText(workOrder.bizDate) || query.date : query.date
  const processRows = components.processMetrics.rows ?? []
  const yieldRows = components.processMetrics.yieldRows ?? []
  const capturedHourlyRows = components.hourlyTrend.rows ?? []
  const hasGeneralHourOrder = capturedHourlyRows.every((row) =>
    typeof row.generalHourOrder === 'number' && Number.isInteger(row.generalHourOrder) && row.generalHourOrder >= 0,
  ) && new Set(capturedHourlyRows.map((row) => row.generalHourOrder)).size === capturedHourlyRows.length
  const hourlyRows = usesGeneralHourlyRules && hasGeneralHourOrder
    ? [...capturedHourlyRows].sort((a, b) => a.generalHourOrder! - b.generalHourOrder!)
    : capturedHourlyRows
  const generalUph = optionalQueryNumber(query.hourlyStandardOutput)
    ?? displayNumber(workOrder.standardOutputPerHour)
  const targetRows = usesGeneralHourlyRules
    ? hourlyRows.map((row) => {
        const ratio = displayNumber(row.targetRatio)
        return {
          ...row,
          // D5 toDecimal rounds both operands to two decimals before multiplying.
          hourTarget: generalUph === null || ratio === null ? undefined
            : Math.round((Math.round(generalUph * 100) / 100) * (Math.round(ratio * 100) / 100)),
        }
      })
    : hourlyRows
  const snapshotTime = displayText(snapshot.generatedAt)
  const sourceUpdatedAt = displayText(snapshot.sourceUpdatedAt) || snapshotTime
  const sourceUpdatedAtEstimated = snapshot.sourceUpdatedAtEstimated === true
  const hourlyInputTotal = sumNumbers(hourlyRows.map((row) => row.inputQty))
  const hourlyOutputTotal = sumNumbers(hourlyRows.map((row) => row.correctedOutputQty))
  const hourlyTargetTotal = usesGeneralHourlyRules && targetRows.some((row) => displayNumber(row.hourTarget) === null)
    ? null : sumNumbers(targetRows.map((row) => row.hourTarget))
  const dayOutput = usesGeneralHourlyRules ? hourlyOutputTotal : displayNumber(workOrder.correctedDayOutputQty)
  const dailyTarget = isGeneral
    ? displayNumber(workOrder.generalTodayTarget ?? undefined) ?? displayNumber(workOrder.todayTarget)
    : displayNumber(workOrder.todayTarget)
  const cumulativeTarget = generalSmt
    ? displayNumber(generalSmt.currentTarget ?? undefined)
    : usesGeneralHourlyRules
      ? resolveGeneralCumulativeHourTarget(targetRows, snapshotTime)
      : query.lineBoardVariant === 'HMI'
        // C# HMI GetProOutByHourTarget.TotalTarget: 10-minute buckets, capped at today's target.
        ? resolveHmiCumulativeHourTarget(hourlyRows, snapshotTime, dailyTarget)
        : resolveCumulativeHourTarget(hourlyRows, snapshotTime) ?? displayNumber(workOrder.sourceTargetValue)
  const hourlyOutputSum =
    hourlyOutputTotal !== null && hourlyOutputTotal > 0 ? hourlyOutputTotal : null
  const trackedOutput = usesGeneralHourlyRules ? hourlyOutputTotal : hourlyOutputSum ?? dayOutput
  // C# HMI「平均投入/平均产出」的分母：totalPlanHours（到此刻有目标的小时数，当前小时按分钟折算）。
  const planHourCount = resolveProratedPlanHourCount(hourlyRows, snapshotTime)
  const effectiveCumulativeTarget = generalSmt ? cumulativeTarget : usesGeneralHourlyRules
    ? cumulativeTarget
    : cumulativeTarget ?? (hourlyRows.length > 0 ? hourlyTargetTotal : null)
  const hourlyPoints = targetRows.map((row) => ({
    hour: displayText(row.hourSlot),
    businessHour: asRequired(displayNumber(row.shiftDay)),
    shift: asRequired<SmtShiftCode>(
      resolveHourlyShiftFromTimeBegin(row.timeBeginHhmmss, workOrder.shiftCode) ?? null,
    ),
    target: asRequired(
      usesGeneralHourlyRules ? displayNumber(row.hourTarget) : displayNumber(row.hourTarget ?? workOrder.standardOutputPerHour),
    ),
    input: asRequired(displayNumber(row.inputQty)),
    output: asRequired(displayNumber(row.correctedOutputQty)),
  }))
  // 用户新口径：通用优先客户维护机型，未维护时回退制造通用机型。
  // HMI 保留其独立回退顺序。
  // The alias/project fallback supports older APIs; current snapshots carry the exact scalar
  // independently so an alias containing commas or a different item project is not truncated.
  const productConfigFirstSegment = displayText(workOrder.productConfig).split(',')[0].trim()
  const hmiProductModel =
    displayText(workOrder.customerProjectName)
    || productConfigFirstSegment
    || displayText(workOrder.projectCode)
    || displayText(workOrder.itemName)
  const productModel = isGeneral
    ? kbn01ProjectOptionsFromWorkOrder(workOrder, 'GENERAL')[0] ?? ''
    : hmiProductModel
  const positionHeadcountRows = components.positionHeadcounts?.rows ?? []
  const ordinaryAttendancePeople = displayNumber(workOrder.attendancePeople)
  // C# HMI `XMKBDal.getAttendanceCount`: 实际出勤 = 普通岗位(SHENFEN=1) + 关键岗位(SHENFEN=3)。
  // KBN-01D 的 attendancePeople 是通用看板的 SHENFEN=1 口径，关键岗位人数在
  // positionHeadcounts.actualAttendance（与 C# 同一 project/process 的第一项目口径）。
  const keyPositionAttendancePeople = positionHeadcountRows.reduce((total, row) => {
    const actual = displayNumber(row.actualAttendance)
    return actual === null ? total : total + actual
  }, 0)
  const hmiAttendancePeople = ordinaryAttendancePeople === null
    ? null
    : ordinaryAttendancePeople + keyPositionAttendancePeople
  const attendancePeople = isGeneral ? ordinaryAttendancePeople : hmiAttendancePeople
  // C# HMI `XMKBDal.getAttendanceCount` keys standard People by the clock project
  // (`TBLONBUTYLOG.PROJECTCODE`) and `TBLPROJECTUPH`; KBN-01D `standardPeople` is the general
  // `DalKanBan.GetAttendancePlan` item-model alias. `positionHeadcounts.standardPeople` carries
  // the clock-project UPH total; older snapshots without it keep the general fallback.
  const hmiStandardPeople =
    displayNumber(components.positionHeadcounts?.standardPeople)
    ?? displayNumber(workOrder.standardPeople)
  const standardPeople = isGeneral ? displayNumber(workOrder.standardPeople) : hmiStandardPeople
  const regions: SmtProductionRegions = {
    a1: {
      dailyTarget: asRequired(dailyTarget),
      hourlyStandardOutput: asRequired(displayNumber(workOrder.standardOutputPerHour)),
      totalInput: asRequired(generalSmt ? displayNumber(generalSmt.totalInputQty ?? undefined)
        : usesGeneralHourlyRules ? hourlyInputTotal : displayNumber(workOrder.lineTotalInputQty)),
      actualOutput: asRequired(dayOutput),
      totalDifference: asRequired(nullableDifference(dayOutput ?? undefined, dailyTarget ?? undefined)),
      currentTarget: asRequired(effectiveCumulativeTarget),
      currentOutput: asRequired(trackedOutput),
      currentDifference: asRequired(
        nullableDifference(trackedOutput ?? undefined, effectiveCumulativeTarget ?? undefined),
      ),
      currentAchievementRate: asRequired(
        usesGeneralHourlyRules && hourlyInputTotal === 0 && trackedOutput !== null
          ? 0
          : nullableRatio(trackedOutput ?? undefined, (usesGeneralHourlyRules ? hourlyInputTotal : effectiveCumulativeTarget) ?? undefined),
      ),
      ...(planHourCount === null ? {} : { planHourCount }),
      achievementRate: asRequired(nullableRatio(dayOutput ?? undefined, dailyTarget ?? undefined)),
    },
    a2: {
      line: query.line,
      lineLabel: query.line,
      model: query.model || productModel,
      date: businessDate,
      mode: query.mode,
    },
    a3: {
      rows: mapWorkOrderRows(workOrder),
    },
    a4: {
      rows: (isGeneral ? generalPersonnel(workOrder.generalPeople) : workOrder.people ?? []).map((person) => {
        const employeeId = displayText(person.userCode)
        return {
          position: displayText(person.role),
          name: displayText(person.displayName),
          phone: displayText(person.telephone),
          employeeId,
          photoUrl: personnelPhotoUrl(employeeId),
          shift: toSmtShift(workOrder.shiftCode) as SmtShiftCode,
        }
      }),
    },
    a5: {
      standard: asRequired(standardPeople),
      attendance: asRequired(attendancePeople),
      // C# `absence = Attendance - AttendanceStandard`, not standard minus attendance.
      shortage: asRequired(nullableDifference(attendancePeople ?? undefined, standardPeople ?? undefined)),
      ratio: asRequired(nullableRatio(attendancePeople ?? undefined, standardPeople ?? undefined)),
    },
    a6:
      displayProfile.a6 === 'STAFF'
        ? {
            variant: 'STAFF',
            // 各岗位人力明细改读 KBN-01D 新组件 components.positionHeadcounts。
            // 不再按人员角色(people[].role)自行计数，避免用「组长/PE/ME/IPQC」冒充岗位口径；
            // 组件未下发时保持空表，不用实际出勤顶替标准人力。
            rows: positionHeadcountRows.map((row) => ({
              positionName: displayText(row.positionName),
              actualAttendance: asRequired(displayNumber(row.actualAttendance)),
              standardHeadcount: asRequired(displayNumber(row.standardHeadcount)),
            })),
          }
        : {
            variant: 'WIP',
            rows: processRows.map((row) => ({
              station: resolveStationLabel(row.opDescription, row.stageCode, row.opcode),
              input: asRequired(resolveWipInputQty(row)),
              wip: asRequired(displayNumber(row.delayQty ?? row.wipQty)),
            })),
          },
    a7: {
      points: hourlyPoints,
      totals: {
        input: asRequired(hourlyInputTotal),
        output: asRequired(hourlyOutputTotal),
        target: asRequired(hourlyTargetTotal),
      },
    },
    a8: {
      // HMI also keeps the C# list3 order: when the current MO's route omits some opSequence
      // values, the renderer uses this order instead of putting the remaining stations last.
      ...(components.processMetrics.capacityRows !== undefined
        ? { capacityRows: components.processMetrics.capacityRows.map(mapYieldProcessRow) }
        : {}),
      rows: (yieldRows.length > 0 ? yieldRows : processRows).map((row) =>
        yieldRows.length > 0 ? mapYieldProcessRow(row) : {
          station: resolveStationLabel(row.opDescription, row.stageCode, row.opcode),
          opSequence: displayNumber(row.opSequence),
          capacityTarget: asRequired(
            displayNumber(row.capacityInputQty ?? row.targetInputQty),
          ),
          capacityActual: asRequired(displayNumber(row.capacityOutputQty)),
          fpyTarget: asRequired(displayNumber(row.fpyTarget)),
          fpy: asRequired(displayNumber(row.dayFpyPct ?? row.targetFpyActualPct)),
          pyTarget: asRequired(displayNumber(row.pyTarget)),
          finalYield: asRequired(displayNumber(row.dayPyPct ?? row.targetPyActualPct)),
        },
      ),
    },
    a9: mapA9(displayProfile, components, isGeneral, usesGeneralSmtRules),
    a10: mapA10(displayProfile, components),
  }
  const esdAvailabilityReason = displayText(components.esdStatus.availabilityReason).trim().toUpperCase()
  const ignoredEsdAvailabilityReasons = new Set([
    'NOT_APPLICABLE',
    'ESD_HTTP_API_PENDING',
    'UNAVAILABLE',
    'OPTIONAL_UNAVAILABLE',
    'AVAILABLE',
  ])
  const esdAvailabilityWarning =
    components.esdStatus.available === false && !ignoredEsdAvailabilityReasons.has(esdAvailabilityReason)
      ? esdAvailabilityReason === 'NOT_YET_COLLECTED'
        ? 'ESD 数据待补齐'
        : displayText(components.esdStatus.availabilityReason).trim()
      : ''
  const environmentPending = components.environment?.available === false &&
    displayText(components.environment.availabilityReason).trim().toUpperCase() === 'NOT_YET_COLLECTED'
  const warnings = [esdAvailabilityWarning, environmentPending ? '温湿度数据待补齐' : ''].filter(Boolean)
  const baseline: DashboardDataProfile = {
    customer: layout.customer,
    customerLabel: layout.customer,
    processSection: query.processSection,
    processLabel: query.processSection,
    line: query.line,
    lineLabel: query.line,
    mode: query.mode,
    date: businessDate,
    attendance: asRequired(attendancePeople),
    attendanceStd: asRequired(standardPeople),
    attendanceShortage: asRequired(nullableDifference(attendancePeople ?? undefined, standardPeople ?? undefined)),
    attendanceRatio: asRequired(nullableRatio(attendancePeople ?? undefined, standardPeople ?? undefined)),
    dailyTarget: asRequired(dailyTarget),
    hourlyStd: asRequired(displayNumber(workOrder.standardOutputPerHour)),
    yieldBase: asRequired(displayNumber(workOrder.dayFpyPct)),
    finalYieldBase: asRequired(displayNumber(workOrder.dayPyPct)),
    outputBase: asRequired(dayOutput),
    speedBase: asRequired<number>(null),
    downtimeBase: asRequired<number>(null),
    defectMult: asRequired<number>(null),
    machineLoad: asRequired<number>(null),
    staffName: displayText(workOrder.people?.[0]?.displayName),
    workOrderPrefix: displayText(workOrder.moCode),
    productModel,
    cityCode: '',
    workOrderNo1: displayText(workOrder.moCode),
    workOrderNo2: '',
    workOrderNo3: '',
    focusDefects: (components.defectRanking.rows ?? [])
      .map((row) => displayText(row.failureDescription))
      .filter(Boolean),
    focusArea: '',
    focusKeyPoint: '',
    lineBaseline: {
      label: query.line,
      yieldBase: asRequired(displayNumber(workOrder.dayFpyPct)),
      outputBase: asRequired(dayOutput),
      speedBase: asRequired<number>(null),
      downtimeBase: asRequired<number>(null),
      defectMultiplier: asRequired<number>(null),
      machineLoad: asRequired<number>(null),
      defectWeights: [],
      tempBase: asRequired<number>(null),
      humBase: asRequired<number>(null),
    },
  }
  applySmtPortalDisplayOverrides(query, regions, baseline)
  return {
    schemaVersion: SMT_PRODUCTION_SCHEMA_VERSION,
    requestId: route.routeId,
    snapshotVersion: asRequired(displaySnapshotVersion(snapshot.snapshotVersion)),
    serverTime: snapshotTime,
    snapshotGeneratedAt: snapshotTime,
    sourceUpdatedAt,
    sourceUpdatedAtEstimated,
    metadata: {
      generatedAt: snapshotTime,
      snapshotGeneratedAt: snapshotTime,
      sourceUpdatedAt,
      sourceUpdatedAtEstimated,
    },
    context: {
      dashboardCode: SMT_PRODUCTION_DASHBOARD_CODE,
      processSection: query.processSection,
      line: query.line,
      customer: layout.customer,
      profile: displayProfile,
      subscriptionKey: createSmtSubscriptionKey(query.customer, query.processSection, query.line),
      backendRoute: {
        routeKey: route.routeId,
        sourceSystemCode: route.paramAlias,
        processCode: expectedRoute.processCode,
        kanbanType: expectedRoute.kanbanType,
        scopeType: 'LINE',
        scopeCode: normalizedRoute.sscode,
      },
    },
    query: { ...query },
    baseline,
    regions,
    meta: {
      source: 'api',
      refreshAt: snapshotTime,
      snapshotGeneratedAt: snapshotTime,
      sourceUpdatedAt,
      stale: false,
      degraded: false,
      warnings,
    },
  }
}

export type FetchSmtProductionOptions = {
  signal?: AbortSignal
  onWarmupAttempt?: (attempt: number, maxAttempts: number) => void
  inspectionDependencies?: Kbn01InspectionDependencies
  /** Resolve main data first; the receiver owns auxiliary completion/cancellation errors. */
  onInspectionPending?: (inspection: Promise<SmtInspectionSummary | undefined>) => void
  /** Skip the KBN-01 ETag condition so the backend receives an unconditional read. */
  force?: boolean
}

/**
 * NC_XM 的维修表由车间级 overlay 单独发布：主快照只带 `repairDeferred=true` 和空表。
 * 这里按 routeId 取一次 overlay，再合并进快照；202/PENDING 或请求失败时保持空表，
 * 由下一个轮询周期重试，不阻塞线体看板。
 */
async function withDeferredRepairControl(
  snapshot: Kbn01LineDashboardSnapshot,
  routeId: string,
  signal?: AbortSignal,
): Promise<Kbn01LineDashboardSnapshot> {
  const components = snapshot.components
  const current = components?.repairControl ?? snapshot.repairControl
  if (!current?.repairDeferred) return snapshot
  const repair = await fetchKbn01RepairControl(routeId, { signal })
  if (!repair) return snapshot
  if (components) {
    return { ...snapshot, components: { ...components, repairControl: repair } }
  }
  return { ...snapshot, repairControl: repair }
}

export async function fetchSmtProductionData(
  input: Partial<SmtProductionQuery>,
  options: FetchSmtProductionOptions = {},
): Promise<SmtProductionResponse> {
  const query = normalizeSmtProductionQuery(input)
  if (!query.processSection || !query.line) {
    throw new Error('客户、制程段和线体不能为空')
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(query.date)) {
    throw new Error('日期格式必须为 YYYY-MM-DD')
  }

  const namespace = getAuthCacheNamespace()
  const assertActive = () => {
    if (options.signal?.aborted || getAuthCacheNamespace() !== namespace) {
      const error = new Error('SMT 数据请求已取消')
      error.name = 'AbortError'
      throw error
    }
  }
  assertActive()

  if (getSmtDataSourceMode() === 'mock') {
    const { buildMockSmtProductionResponse } = await import('./mock/smtProduction')
    assertActive()
    return buildMockSmtProductionResponse(query)
  }

  const resolved = await resolveKbn01SnapshotFromFilter(query, {
    signal: options.signal,
    onWarmupAttempt: options.onWarmupAttempt,
    maxWarmupAttempts: KBN01_SNAPSHOT_WARMUP_MAX_ATTEMPTS,
    force: options.force,
  })
  assertActive()

  const queryWithContext: SmtProductionQuery = {
    ...query,
    customer: (resolveSmtProductionDashboardContext(query, resolved.routes)?.customer || query.customer) as DashboardCustomer,
    routeId: resolved.route.routeId,
  }
  const validationErrorWithRoutes = validateSmtProductionQuery(
    queryWithContext,
    resolved.routes.length > 0 ? resolved.routes : undefined,
  )
  if (validationErrorWithRoutes) throw new Error(validationErrorWithRoutes)

  const snapshot = await withDeferredRepairControl(
    resolved.snapshot,
    resolved.route.routeId,
    options.signal,
  )
  assertActive()

  const response = adaptKbn01SnapshotToSmtProduction(queryWithContext, resolved.route, snapshot)
  const responseWithSnapshotMeta = {
    ...response,
    ...(resolved.notModified ? { notModified: true } : {}),
    ...(resolved.etag ? { etag: resolved.etag } : {}),
  }
  const inspectionPending = fetchKbn01InspectionSummary(queryWithContext, resolved.route, {
    signal: options.signal,
    trustedRoutes: resolved.routes.length > 0 ? resolved.routes : undefined,
    dependencies: options.inspectionDependencies,
  }).then((inspection) => {
    assertActive()
    return inspection
  })
  if (options.onInspectionPending) {
    options.onInspectionPending(inspectionPending)
    return responseWithSnapshotMeta
  }
  const inspection = await inspectionPending
  assertActive()
  return inspection ? { ...responseWithSnapshotMeta, inspection } : responseWithSnapshotMeta
}
