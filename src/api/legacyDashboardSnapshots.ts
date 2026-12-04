import {
  fetchDashboardSnapshot,
  fetchDashboardRouteEndpoint,
  fetchDashboardRoutes,
  isDataWarmingUp,
  isRefreshQueueBusy,
  isSnapshotRetryable,
  resolveDashboardRouteId,
  type DashboardApiError,
  type DashboardSnapshotFetchOptions,
  type DashboardSnapshotResult,
} from './dashboardSnapshots'
import { applyEquipmentMaintenanceDateType } from './kbn09EquipmentMaintenancePortal'
import {
  equipmentMaintenanceShiftLines,
  resolveEquipmentMaintenanceShift,
  mapEquipmentMaintenanceLineRows,
  mapEquipmentMaintenanceMqyLineRows,
  mapEquipmentMaintenancePeriodicPlans,
} from './kbn09EquipmentMaintenanceMapping'
import { getCachedDashboardRoutes } from './dashboardFilters'
import { resolveZeroDefectRouteId, defaultZeroDefectTaktMinutes, type ZeroDefectRouteRecord } from './kbn06ZeroDefectPortalFilters'
import { resolveBoardTestStatusRouteId } from './kbn15BoardTestPortal'
import { resolveLoadedDashboardRouteId } from './dashboardRouteResolve'
import {
  createEmptyPasteHeadUsageViewModel,
  createEmptySuctionNozzleViewModel,
  isKbn10RouteResolutionError,
  mapPasteHeadUsage,
  mapSuctionNozzleUsage,
  type PasteHeadUsageViewModel,
  type SuctionNozzleViewModel,
} from './kbn10UsageMapping'
import { resolveSmtSuctionNozzleRouteId } from './pasteHeadUsage'
import {
  mapMaterialDeduction,
  type MaterialDeductionViewModel,
} from './kbn04MaterialDeductionMapping'
import { buildSegmentCatalog, rowMatchesSelection, unwrapWorkOrderSnapshotPayload } from './kbn02WorkOrderPortalSnapshot'
import { resolveWorkOrderStatusFlags } from './kbn02WorkOrderStatusFlags'
import {
  mapHmiWorkOrderViewModel,
  selectHmiTimelyRate,
  type HmiWorkOrderViewModel,
} from './kbn13HmiWorkOrderMapping'
import { unwrapHmiWorkOrderSnapshotPayload } from './kbn13HmiWorkOrderPortalSnapshot'
import { formatHmiWorkOrderTerminalError, isHmiWorkOrderTerminalErrorCode } from './kbn13HmiWorkOrderPortalMeta'
import { stencilPortalScopeFromFactoryCode, resolveStencilStatusRouteIdsForQuery, expandStencilCompositeRouteToSingleRouteIds, resolveStencilDetailWorkshop } from './kbn12StencilPortal'
import { resolveCentralControlCustomerMode } from './kbn03CentralControlPortalFilters'
import {
  mapSmtRepairWorkOrderSnapshot,
  splitSmtRepairFilterSelection,
  type SmtRepairWorkOrderViewModel,
} from './kbn17SmtRepairWorkOrderMapping'
import {
  isSmtRepairWorkOrderWorkshopInvalid,
  resolveSmtRepairWorkOrderSegcode,
} from './kbn17SmtRepairWorkOrderPortal'
import {
  resolveMainboardRepairSegcode,
} from './kbn16MainboardRepairPortal'
import { isMainboardRepairAllProject } from './kbn16MainboardRepairPortalSnapshot'
import {
  mapMainboardRepairSnapshot,
  type MainboardRepairViewModel,
} from './kbn16MainboardRepairMapping'
import {
  createEmptyPersonnelQualificationViewModel,
  mapStaffQualificationLineStaffs,
  type PersonnelQualificationViewModel,
} from './kbn07StaffQualificationMapping'
import {
  buildProductionProcessWipStationWipForLine,
  formatProductionProcessWipStationTitle,
  productionProcessWipLineMatches,
  productionProcessWipLineIsSelected,
  resolveProductionProcessWipDisplayLineCode,
  resolveProductionProcessWipLineFilter,
  resolveProductionProcessWipOperationColumnOrder,
  stationSeriesForLine,
  stationWipHasValues,
} from './kbn05ProductionProcessWipStationWip'
import { normalizeKeyPersonnelAttendanceRate } from './keyPersonnelAttendanceRate'

export type { MaterialDeductionViewModel }

export type { PasteHeadUsageViewModel, SuctionNozzleViewModel }

export type { PersonnelQualificationViewModel }

type RecordValue = Record<string, unknown>

function asRecord(value: unknown): RecordValue {
  return value && typeof value === 'object' ? (value as RecordValue) : {}
}

function asArray(value: unknown): RecordValue[] {
  return Array.isArray(value) ? value.filter((item): item is RecordValue => Boolean(item && typeof item === 'object')) : []
}

function text(value: unknown): string {
  return typeof value === 'string' || typeof value === 'number' ? String(value) : ''
}

function hmiRawQueryValue(value: unknown): string {
  // PARAMCODE/PARAMALIAS are opaque C# source tokens; preserve case and spaces.
  return typeof value === 'string' || typeof value === 'number' ? String(value) : ''
}

function number(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string' && value.trim() && Number.isFinite(Number(value))) return Number(value)
  return null
}

function boolean(value: unknown): boolean | null {
  if (typeof value === 'boolean') return value
  if (value === 1 || value === '1' || value === 'true') return true
  if (value === 0 || value === '0' || value === 'false') return false
  return null
}

function firstNumber(record: RecordValue, ...keys: string[]): number | null {
  for (const key of keys) {
    const value = number(record[key])
    if (value !== null) return value
  }
  return null
}

function firstNumberFromText(record: RecordValue, ...keys: string[]): number | null {
  for (const key of keys) {
    const exact = number(record[key])
    if (exact !== null) return exact
    const match = text(record[key]).match(/[-+]?\d+(?:\.\d+)?/)
    if (match) return number(match[0])
  }
  return null
}

function firstText(record: RecordValue, ...keys: string[]): string {
  for (const key of keys) {
    const value = text(record[key]).trim()
    if (value) return value
  }
  return ''
}

function normalizeResourceKey(value: unknown): string {
  return String(value ?? '').trim().toUpperCase()
}

function normalizeLooseResourceKey(value: unknown): string {
  return normalizeResourceKey(value).replace(/[^A-Z0-9]/g, '')
}

const BOARD_TEST_RF_HEAD_RATE_KEYS = [
  '射频头使用率',
  'rf_head',
  'RF_HEAD',
  'rfHeadUsageRate',
  'rfHeadUseRate',
  'RF_HEAD_USAGE_RATE',
  'RF_HEAD_USE_RATE',
  'rf_head_usage_rate',
  'rf_head_use_rate',
  'rfHeadRate',
  'rfHeadUsage',
  'RFHEADUSAGERATE',
  'RFHEADUSERATE',
] as const

const BOARD_TEST_THIMBLE_RATE_KEYS = [
  '顶针使用率',
  'thimble',
  'THIMBLE',
  'thimbleUsageRate',
  'thimbleUseRate',
  'THIMBLE_USAGE_RATE',
  'THIMBLE_USE_RATE',
  'thimble_usage_rate',
  'thimble_use_rate',
  'thimbleRate',
  'thimbleUsage',
  'THIMBLEUSAGERATE',
  'THIMBLEUSERATE',
] as const

function pickBoardTestRateFromRecord(
  parsePercent: (value: unknown) => number | null,
  record: RecordValue | undefined,
  pattern: RegExp,
  keys: readonly string[],
): number | null {
  if (!record) return null
  for (const key of keys) {
    const parsed = parsePercent(record[key])
    if (parsed !== null) return parsed
  }
  for (const [key, value] of Object.entries(record)) {
    if (!pattern.test(key)) continue
    /*
     * R23（2026-09-24）：「部分治具无射频头/顶针，是无使用率数据的，应显示为空」的真根因。
     *
     * 快照里同时存在 `rfHeadUseRate`（百分比，无耗材时是空串）和 `rfHeadUseStatus`（状态码，值 `"0"`）。
     * 上面那张调用表里 `/rf.?head|射频头/i`、`/thimble|顶针/i` 会**命中 `*UseStatus`**，而 `parsePercent("0")`
     * 得到 `0`，于是「这台治具没有射频头」被读成「使用率 0%」→ 页面显示 `0.00%` 而不是空。
     * 实测：17 个 `23T05U1_MBT*` 治具的 `rfHeadUseRate:""` + `rfHeadUseStatus:"0"`，40 行里 12 行错显 `0.00%`。
     *
     * 状态字段不是百分比，跳过它。**对另外 4 个良率调用点是无操作**：它们的 pattern 是
     * `/(一次|fpy|first.?pass)/i` 与 `/(最终|^py$|final.?yield)/i`，与 `*UseStatus` 键名不相交；
     * 而两个使用率调用点（`pickBoardTestUsageRate` / `pickBoardTestThimbleRate`）只被板测映射
     * （本文件 `:1068-1069`，`mapBoardTestDetailHistory` 一带）消费 —— 所以本改动**不触达任何已过审看板**。
     */
    if (/use.?status/i.test(key)) continue
    const parsed = parsePercent(value)
    if (parsed !== null) return parsed
  }
  return null
}

function pickBoardTestUsageRate(
  parsePercent: (value: unknown) => number | null,
  ...records: Array<RecordValue | undefined>
): number | null {
  for (const record of records) {
    const parsed = pickBoardTestRateFromRecord(
      parsePercent,
      record,
      /rf.?head|射频头/i,
      BOARD_TEST_RF_HEAD_RATE_KEYS,
    )
    if (parsed !== null) return parsed
  }
  return null
}

function pickBoardTestThimbleRate(
  parsePercent: (value: unknown) => number | null,
  ...records: Array<RecordValue | undefined>
): number | null {
  for (const record of records) {
    const parsed = pickBoardTestRateFromRecord(
      parsePercent,
      record,
      /thimble|顶针/i,
      BOARD_TEST_THIMBLE_RATE_KEYS,
    )
    if (parsed !== null) return parsed
  }
  return null
}

const BOARD_TEST_LINE_KEYS = [
  'line',
  'lineCode',
  'prodLineCode',
  'lineId',
  'sscode',
  '线体',
  '线体代码',
] as const

function boardTestLineText(record: RecordValue): string {
  return firstText(record, ...BOARD_TEST_LINE_KEYS)
}

type BoardTestDetailIndex = {
  byStation: Map<string, RecordValue[]>
  byResourceOp: Map<string, RecordValue[]>
  byResource: Map<string, RecordValue[]>
}

function indexBoardTestDetails(rows: RecordValue[]): BoardTestDetailIndex {
  const byStation = new Map<string, RecordValue[]>()
  const byResourceOp = new Map<string, RecordValue[]>()
  const byResource = new Map<string, RecordValue[]>()
  const append = (map: Map<string, RecordValue[]>, key: string, row: RecordValue) => {
    if (!key) return
    map.set(key, [...(map.get(key) || []), row])
  }
  for (const detail of rows) {
    const line = boardTestLineText(detail)
    const resource = firstText(detail, 'resource', 'resourceCode', 'resCode', 'rescode', '岗位', '岗位资源')
    const operation = firstText(detail, 'operation', 'opCode', 'opcode', '工序')
    append(
      byStation,
      [
        normalizeResourceKey(line),
        normalizeResourceKey(resource),
        normalizeResourceKey(operation),
      ].join('|'),
      detail,
    )
    append(
      byResourceOp,
      `${normalizeResourceKey(resource)}|${normalizeResourceKey(operation)}`,
      detail,
    )
    append(byResource, normalizeResourceKey(resource), detail)
    append(byResource, normalizeLooseResourceKey(resource), detail)
  }
  return { byStation, byResourceOp, byResource }
}

function lookupBoardTestDetails(
  index: BoardTestDetailIndex,
  line: string,
  resource: string,
  operation: string,
): RecordValue[] {
  const stationKey = [
    normalizeResourceKey(line),
    normalizeResourceKey(resource),
    normalizeResourceKey(operation),
  ].join('|')
  const resourceOpKey = `${normalizeResourceKey(resource)}|${normalizeResourceKey(operation)}`
  const looseResourceOpKey = `${normalizeLooseResourceKey(resource)}|${normalizeResourceKey(operation)}`
  return index.byStation.get(stationKey)
    ?? index.byResourceOp.get(resourceOpKey)
    ?? index.byResourceOp.get(looseResourceOpKey)
    ?? index.byResource.get(normalizeResourceKey(resource))
    ?? index.byResource.get(normalizeLooseResourceKey(resource))
    ?? []
}

function mapBoardTestDetailHistory(
  details: RecordValue[],
  rowResource: string,
): Array<{ pass: boolean; sn?: string; resource?: string; status?: string }> {
  // ⚠️ 不能写成 `details.sort(...)`：`details` 是 `lookupBoardTestDetails()` 直接返回的
  // **索引里的数组本体**（`indexBoardTestDetails` 建的地图），原地排序会把共享索引改掉，
  // 影响同一快照里其它行的取数。先拷贝再排。
  //
  // 排序口径：**rn 降序**。后端契约（`docs/backend-api/板测状态看板-前端联调接口文档.md`
  // §Snapshot：`details` = 「RN 倒序 20 条」）与实测一致；而 `rn` 是「按测试时间倒序的序号」
  //（「最近20次」只能取最新 20 条 → 内层 ORDER BY 测试时间 DESC → **rn=1 = 最新**），
  // 所以 rn 降序 = **从旧到新**。这与 `layoutHistorySquares()` 需要的顺序一致，
  // 那里**不再**反转（见该函数注释）。
  return details
    .slice()
    .sort((left, right) => (firstNumber(right, 'rn', 'RN') ?? 0) - (firstNumber(left, 'rn', 'RN') ?? 0))
    .slice(0, 20)
    .map((detail) => {
      const actionResult = firstNumber(detail, 'actionResult', 'actionresult', 'ACTIONRESULT')
      const status = firstText(
        detail,
        'statusText',
        'status',
        'result',
        'state',
        'postingEventDesc',
        'posting_event_desc',
      )
      const pass = resolveBoardTestHistoryPass(actionResult, status)
      return {
        pass,
        sn: firstText(detail, 'sn', 'SN', 'serialNumber', 'rcard', 'rcardNo'),
        resource: firstText(detail, 'resource', 'resourceCode', 'resCode', 'rescode', '岗位', '岗位资源') || rowResource,
        status: status || (pass ? 'GOOD' : 'NG'),
      }
    })
}

function indexBoardTestConsumableRows(rows: RecordValue[]): Map<string, RecordValue> {
  const indexed = new Map<string, RecordValue>()
  const assign = (key: string, row: RecordValue) => {
    if (!key) return
    if (!indexed.has(key)) indexed.set(key, row)
  }
  for (const row of rows) {
    const line = boardTestLineText(row)
    const resource = firstText(row, 'resCode', 'resource', 'resourceCode', 'resource_code', 'RES_CODE', 'rescode', '岗位', '岗位资源')
    const operation = firstText(row, 'operation', 'opCode', 'opcode', 'OP_CODE', '工序')
    const lineKey = normalizeResourceKey(line)
    const resourceKey = normalizeResourceKey(resource)
    const looseKey = normalizeLooseResourceKey(resource)
    assign(resourceKey, row)
    assign(looseKey, row)
    if (lineKey && resourceKey) assign(`${lineKey}|${resourceKey}`, row)
    if (lineKey && looseKey) assign(`${lineKey}|${looseKey}`, row)
    if (resourceKey && operation) {
      assign(`${resourceKey}|${normalizeResourceKey(operation)}`, row)
    }
    if (looseKey && operation) {
      assign(`${looseKey}|${normalizeResourceKey(operation)}`, row)
    }
  }
  return indexed
}

function resolveBoardTestConsumableRow(
  indexed: Map<string, RecordValue>,
  resource: string,
  operation: string,
  line = '',
): RecordValue | undefined {
  const resourceKey = normalizeResourceKey(resource)
  const looseKey = normalizeLooseResourceKey(resource)
  const lineKey = normalizeResourceKey(line)
  const operationKey = normalizeResourceKey(operation)
  return indexed.get(`${lineKey}|${resourceKey}`)
    ?? indexed.get(`${lineKey}|${looseKey}`)
    ?? indexed.get(`${resourceKey}|${operationKey}`)
    ?? indexed.get(`${looseKey}|${operationKey}`)
    ?? indexed.get(resourceKey)
    ?? indexed.get(looseKey)
}

function resolveBoardTestOverviewYield(
  rows: Array<{ firstPassYield?: number | null; finalYield?: number | null }>,
  values: RecordValue,
  kind: 'firstPass' | 'final',
  allowLegacyValuesFallback = true,
): number | null {
  const valueKey = kind === 'firstPass' ? 'firstPassYield' : 'finalYield'
  const fromRow = rows.find((row) => row[valueKey] != null)?.[valueKey] ?? null
  if (fromRow != null) return fromRow
  if (!allowLegacyValuesFallback) return null
  const parsePercent = (value: unknown): number | null => {
    const parsed = number(typeof value === 'string' ? value.replace('%', '') : value)
    return parsed === null ? null : parsed <= 1 ? parsed * 100 : parsed
  }
  const lastdata = asRecord(values.lastdata ?? values.lastData)
  if (kind === 'firstPass') {
    return parseBoardTestRowYield(values, 'firstPass')
      ?? parseYieldPercent(values, 'firstPassYield', 'fpyActual', 'FPY_ACTUAL', 'FPY', 'fpy', '一次良率')
      ?? parseBoardTestRowYield(lastdata, 'firstPass')
      ?? parseYieldPercent(lastdata, 'FPY', 'fpy', 'FPY_ACTUAL', 'firstPassYield', '一次良率')
      ?? parseBoardTestRowYield(asRecord(values.summary), 'firstPass')
      ?? pickBoardTestRateFromRecord(parsePercent, values, /(一次|fpy|first.?pass)/i, ['一次良率', 'FPY_ACTUAL', 'fpyActual', 'FPY'])
  }
  return parseBoardTestRowYield(values, 'final')
    ?? parseYieldPercent(values, 'finalYield', 'pyActual', 'PY_ACTUAL', 'PY', 'py', '最终良率')
    ?? parseBoardTestRowYield(lastdata, 'final')
    ?? parseYieldPercent(lastdata, 'PY', 'py', 'PY_ACTUAL', 'finalYield', '最终良率')
    ?? parseBoardTestRowYield(asRecord(values.summary), 'final')
    ?? pickBoardTestRateFromRecord(parsePercent, values, /(最终|^py$|final.?yield)/i, ['最终良率', 'PY_ACTUAL', 'pyActual', 'PY'])
}

function resolveBoardTestHistoryPass(
  actionResult: number | null,
  status: string,
): boolean {
  if (actionResult === 0) return true
  if (actionResult === 1) return false
  const labeled = status.match(/(?:状态|status|result)\s*[:：]\s*([^\s]+)/i)?.[1]
  const normalized = (labeled || status).trim().toUpperCase()
  if (!normalized) return false
  if (/^(NG|FAIL|不良|不通过|FAILED)$/.test(normalized)) return false
  if (/^(GOOD|PASS|通过|OK|SUCCESS|合格)$/.test(normalized)) return true
  return !/(^|\b)(NG|FAIL|不良)($|\b)/.test(normalized)
}

function unwrapSnapshot(value: unknown): RecordValue {
  const root = asRecord(value)
  const payload = asRecord(root.payload)
  if (Object.keys(payload).length > 0) return payload
  const nested = asRecord(root.data)
  if (Object.keys(asRecord(nested.components)).length > 0) return nested
  return root
}

function component(root: RecordValue, name: string): RecordValue {
  const components = asRecord(root.components)
  const value = components[name]
  return Object.keys(asRecord(value)).length > 0 ? asRecord(value) : root
}

function sourceUpdatedAt(root: RecordValue, value: RecordValue): string | undefined {
  const candidate = firstText(value, 'sourceUpdatedAt') || firstText(root, 'sourceUpdatedAt', 'generatedAt')
  return candidate || undefined
}

function invalidResponse<T>(message: string, status = 200): DashboardSnapshotResult<T> {
  const error: DashboardApiError = { code: 'INVALID_RESPONSE', message, status }
  return { status, data: null, error }
}

async function loadRawSnapshot(
  dashboardCode: string,
  query: Record<string, unknown> = {},
  routeId?: string,
  options: DashboardSnapshotFetchOptions = {},
): Promise<DashboardSnapshotResult<RecordValue>> {
  let resolvedRouteId = routeId?.trim() || (typeof query.routeId === 'string' ? query.routeId.trim() : '')
  if (dashboardCode === 'BOARD_TEST_STATUS_MONITOR') {
    const lineRouteId = resolveBoardTestStatusRouteId(
      resolvedRouteId ? { ...query, routeId: resolvedRouteId } : query,
    )
    if (!lineRouteId) {
      return {
        status: 404,
        data: null,
        error: {
          code: 'ROUTE_NOT_FOUND',
          message: '请补全上级筛选条件',
          status: 404,
        },
      }
    }
    return fetchDashboardSnapshot<RecordValue>(dashboardCode, lineRouteId, options)
  }
  if (!resolvedRouteId) {
    const portalCode = dashboardCode === 'CONTROL_CENTER_GENERAL'
        || dashboardCode === 'CONTROL_CENTER_HMI'
      ? (query.customer === '示例客户' || query.customer === '示例客户定制看板' ? 'packaging_production' : 'central_control')
      : dashboardCode === 'WORK_ORDER_WIP_GENERAL'
        ? 'work_order_query'
        : dashboardCode === 'HMI_WORK_ORDER_WIP'
          ? 'assembly_work_order'
        : dashboardCode === 'ZERO_DEFECT'
          ? 'zero_defect'
          : dashboardCode === 'ZERO_DEFECT_STAFF_QUALIFICATION'
            ? 'personnel_qualification'
          : dashboardCode === 'STENCIL_STATUS'
            ? 'stencil_status'
            : dashboardCode === 'FEEDER_MAINTENANCE_WARNING'
              ? 'feeder_maintenance'
            : dashboardCode === 'SMT_MATERIAL_DEDUCTION'
              ? 'smt_material_deduction'
            : dashboardCode === 'SMT_MAINBOARD_REPAIR'
              ? 'motherboard_repair'
          : ''
    const cachedRoutes = portalCode ? getCachedDashboardRoutes(portalCode) : []
    resolvedRouteId = cachedRoutes.length > 0
      ? resolveLoadedDashboardRouteId(dashboardCode, cachedRoutes, query)
      : await resolveDashboardRouteId(dashboardCode, query)
  }
  return fetchDashboardSnapshot<RecordValue>(dashboardCode, resolvedRouteId, options)
}

export interface FeederMaintenanceViewModel {
  sourceUpdatedAt?: string
  routeId: string
  statusOverview: { normal: number; warning: number; overdue: number; online: number; offline: number }
  lineStatistics: Array<{ line: string; total: number; warning: number; overdue: number }>
  specStatistics: Array<{ spec: string; total: number; offline: number; online: number; warning: number; pending: number }>
  warningList: Array<{
    feederCode: string
    area: string
    station: string
    maintenanceTime: string
    maintainer: string
    remainingCount: number | null
    remainingDays: number | null
  }>
  overdueList: Array<{
    feederCode: string
    area: string
    station: string
    maintenanceTime: string
    maintainer: string
    remainingCount: number | null
    remainingDays: number | null
  }>
}

export async function fetchFeederMaintenanceSnapshot(
  query: Record<string, unknown> = {},
  options: DashboardSnapshotFetchOptions = {},
): Promise<DashboardSnapshotResult<FeederMaintenanceViewModel>> {
  const dashboardCode = 'FEEDER_MAINTENANCE_WARNING'
  let raw: DashboardSnapshotResult<RecordValue>
  try {
    raw = await loadRawSnapshot(dashboardCode, query, undefined, options)
  } catch (error) {
    return invalidResponse<FeederMaintenanceViewModel>(error instanceof Error ? error.message : '璺敱瑙ｆ瀽澶辫触', -1)
  }
  if (!raw.data) return { ...raw, data: null }

  const root = unwrapSnapshot(raw.data)
  const value = component(root, 'feederMaintenanceWarning')
  const lineRows = asArray(value.feederStatus)
  const specRows = asArray(value.feederSpec)
  const warningRows = asArray(value.feederAlart)
  const overdueRows = asArray(value.feederOverTime)
  if (!Array.isArray(value.feederStatus) || !Array.isArray(value.feederSpec) || !Array.isArray(value.feederAlart) || !Array.isArray(value.feederOverTime)) {
    return invalidResponse('FEEDER_MAINTENANCE_WARNING 蹇収缂哄皯 feederStatus/feederSpec/feederAlart/feederOverTime')
  }

  const normal = lineRows.reduce((sum, row) => sum + (firstNumber(row, 'normalQty') ?? 0), 0)
  const warning = lineRows.reduce((sum, row) => sum + (firstNumber(row, 'alertQty') ?? 0), 0)
  const overdue = lineRows.reduce((sum, row) => sum + (firstNumber(row, 'overtimeQty') ?? 0), 0)
  const online = specRows.reduce((sum, row) => sum + (firstNumber(row, 'onlineQty') ?? 0), 0)
  const offline = specRows.reduce((sum, row) => sum + (firstNumber(row, 'offlineQty') ?? 0), 0)
  const mapRecord = (row: RecordValue) => ({
    feederCode: firstText(row, 'feederCode'),
    area: firstText(row, 'sscode'),
    station: firstText(row, 'machineStationCode'),
    maintenanceTime: firstText(row, 'maintainDate'),
    maintainer: firstText(row, 'maintainUser'),
    remainingCount: firstNumber(row, 'remainingTimes'),
    remainingDays: firstNumber(row, 'remainingDays'),
  })

  return {
    ...raw,
    data: {
      sourceUpdatedAt: sourceUpdatedAt(root, value),
      routeId: firstText(value, 'viewSetId', 'factoryCode'),
      statusOverview: { normal, warning, overdue, online, offline },
      lineStatistics: lineRows.map((row) => {
        const normalQty = firstNumber(row, 'normalQty') ?? 0
        const warningQty = firstNumber(row, 'alertQty') ?? 0
        const overdueQty = firstNumber(row, 'overtimeQty') ?? 0
        return { line: firstText(row, 'sscode'), total: normalQty + warningQty + overdueQty, warning: warningQty, overdue: overdueQty }
      }),
      specStatistics: specRows.map((row) => ({
        spec: firstText(row, 'feederSpecCode'),
        total: firstNumber(row, 'totalQty') ?? 0,
        offline: firstNumber(row, 'offlineQty') ?? 0,
        online: firstNumber(row, 'onlineQty') ?? 0,
        warning: firstNumber(row, 'alertQty') ?? 0,
        pending: firstNumber(row, 'overtimeQty') ?? 0,
      })),
      warningList: warningRows.map(mapRecord),
      overdueList: overdueRows.map(mapRecord),
    },
  }
}

function modulePosition(value: unknown): number | null {
  const match = text(value).match(/(\d+)(?!.*\d)/)
  return match ? Number(match[1]) : null
}

function kbn10EmptySnapshotResult<T>(
  raw: DashboardSnapshotResult<RecordValue>,
  data: T,
): DashboardSnapshotResult<T> {
  return { status: raw.status > 0 ? raw.status : 200, data, error: null, etag: raw.etag, notModified: raw.notModified }
}

function shouldRenderKbn10EmptyBoard(error: DashboardApiError | null): boolean {
  if (!error) return false
  if (isDataWarmingUp(error)) return false
  const message = error.message ?? ''
  return error.code === 'ROUTE_NOT_FOUND'
    || message.includes('ROUTE_NOT_FOUND')
    || error.code === 'INVALID_RESPONSE'
    || error.status === 404
}

export async function fetchSuctionNozzleSnapshot(
  query: Record<string, unknown> = {},
  options: DashboardSnapshotFetchOptions = {},
): Promise<DashboardSnapshotResult<SuctionNozzleViewModel>> {
  const dashboardCode = 'SMT_SUCTION_NOZZLE_USAGE'
  let raw: DashboardSnapshotResult<RecordValue>
  try {
    // 2026-10-17：`/routes` 只给部门摘要，routeId 需按部门路由明细解析。
    const resolvedRouteId = await resolveSmtSuctionNozzleRouteId(query)
    raw = await loadRawSnapshot(dashboardCode, query, resolvedRouteId, options)
  } catch (error) {
    if (isKbn10RouteResolutionError(error)) {
      return { status: 200, data: createEmptySuctionNozzleViewModel(query), error: null }
    }
    return invalidResponse<SuctionNozzleViewModel>(error instanceof Error ? error.message : '路由解析失败', -1)
  }
  if (!raw.data) {
    if (shouldRenderKbn10EmptyBoard(raw.error)) {
      return kbn10EmptySnapshotResult(raw, createEmptySuctionNozzleViewModel(query))
    }
    return { ...raw, data: null }
  }
  const mapped = mapSuctionNozzleUsage(raw.data)
  if (!mapped.ok) {
    return kbn10EmptySnapshotResult(raw, createEmptySuctionNozzleViewModel(query))
  }
  return { ...raw, data: mapped.data }
}

export async function fetchPasteHeadUsageSnapshot(
  query: Record<string, unknown> = {},
  options: DashboardSnapshotFetchOptions = {},
): Promise<DashboardSnapshotResult<PasteHeadUsageViewModel>> {
  const dashboardCode = 'SMT_PASTE_HEAD_USAGE'
  let raw: DashboardSnapshotResult<RecordValue>
  try {
    raw = await loadRawSnapshot(dashboardCode, query, undefined, options)
  } catch (error) {
    if (isKbn10RouteResolutionError(error)) {
      return { status: 200, data: createEmptyPasteHeadUsageViewModel(query), error: null }
    }
    return invalidResponse<PasteHeadUsageViewModel>(error instanceof Error ? error.message : '路由解析失败', -1)
  }
  if (!raw.data) {
    if (shouldRenderKbn10EmptyBoard(raw.error)) {
      return kbn10EmptySnapshotResult(raw, createEmptyPasteHeadUsageViewModel(query))
    }
    return { ...raw, data: null }
  }
  const mapped = mapPasteHeadUsage(raw.data)
  if (!mapped.ok) {
    return kbn10EmptySnapshotResult(raw, createEmptyPasteHeadUsageViewModel(query))
  }
  return { ...raw, data: mapped.data }
}

export async function fetchMaterialDeductionSnapshot(
  query: Record<string, unknown> = {},
  options: DashboardSnapshotFetchOptions = {},
): Promise<DashboardSnapshotResult<MaterialDeductionViewModel>> {
  const dashboardCode = 'SMT_MATERIAL_DEDUCTION'
  let raw: DashboardSnapshotResult<RecordValue>
  let resolvedRouteId = ''
  try {
    resolvedRouteId = await resolveDashboardRouteId(dashboardCode, query)
    raw = await loadRawSnapshot(dashboardCode, query, resolvedRouteId, options)
  } catch (error) {
    return invalidResponse<MaterialDeductionViewModel>(error instanceof Error ? error.message : '路由解析失败', -1)
  }
  if (!raw.data) return { ...raw, data: null }
  let routes = getCachedDashboardRoutes('smt_material_deduction')
  if (routes.length === 0) {
    try {
      routes = await fetchDashboardRoutes(dashboardCode)
    } catch {
      routes = getCachedDashboardRoutes('smt_material_deduction')
    }
  }
  const resolvedRoute = routes.find((item) => (
    String(item.routeId ?? '').trim().toLowerCase() === resolvedRouteId.trim().toLowerCase()
  ))
  const mapped = mapMaterialDeduction(
    raw.data,
    query,
    resolvedRoute,
    resolvedRouteId,
  )
  if (!mapped.ok) return invalidResponse(mapped.message)
  return { ...raw, data: mapped.data }
}

export interface BoardTestStatusViewModel {
  sourceUpdatedAt?: string
  /** MESBI 班次投入产出。服务端可以返回多条线体，前端不得只保留首行。 */
  productionSummary: Array<{
    line: string
    inputQtyPerHour: number
    outputQtyPerHour: number
    outputTargetPerHour: number
    targetHour: number
    differenceValue: number
    totalPlanHours: number
    avgInputQty: number
    avgOutputQty: number
  }>
  /** 良率站位/线体行；百分数在本适配器统一为 0–100。 */
  yieldRateRows: Array<{
    firstPassYieldLabel: string
    finalYieldLabel: string
    baseName: string
    departmentName: string
    workshop: string
    processSection: string
    line: string
    site: string
    customerModel: string
    projectCode: string
    workingDate: string
    shiftDescription: string
    shiftType: string
    firstPassYield: number | null
    firstPassTarget: number | null
    finalYield: number | null
    finalTarget: number | null
  }>
  testStatusData: Array<{
    bigLine: string
    workshop: string
    line: string
    model: string
    station: number
    testCount: number
    ncTotal: number
    rft: string
    testSuccess: number
    testFail: number
    dailyTestCount: number
    dailySuccess: number
    dailyFail: number
    recentTestCount: number
    recentSuccess: number
    recentFail: number
    testHistory: Array<{ pass: boolean; sn?: string; resource?: string; status?: string }>
    yield: number | null
    defectRate: number | null
  }>
  detailOverview: { target: number; totalInput: number; totalOutput: number; firstPassYield: number | null; finalYield: number | null }
  detailWorkOrders: Array<{
    baseName: string
    mfgDeptName: string
    shopFloorName: string
    processSectionName: string
    line: string
    model: string
    workingDay: string
    shiftDescription: string
    shiftType: string
    workOrderNo: string
    openedCount: number
    input: number
    output: number
    completed: number
    remaining: number
  }>
  detailStaff: Array<{ line: string; role: string; name: string; phone: string; photoUrl: string }>
  /** SQL 4 每线一行的四角色完整列，供明细模式完整表格呈现。 */
  detailPersonnelRows: Array<{
    line: string
    leaderName: string
    leaderPhone: string
    leaderPhotoUrl: string
    meName: string
    mePhone: string
    mePhotoUrl: string
    ipqcName: string
    ipqcPhone: string
    ipqcPhotoUrl: string
    peName: string
    pePhone: string
    pePhotoUrl: string
  }>
  /** SQL 6 的原始九字段。不要把 RN 或状态文本降级为仅颜色方块。 */
  recentSnDetails: Array<{
    bigLine: string
    workshop: string
    line: string
    operation: string
    resource: string
    serialNumber: string
    rn: number | null
    actionResult: number | null
    statusText: string
  }>
}

/**
 * KBN-15 的新增 SQL 都会在同一账套内返回多条线体；浏览器只能展示本次可信
 * line-level route 对应的行。route 后缀是服务端已注册的 SSCODE，优先级高于
 * 可编辑的 Portal `line` 文本；后者仅用于没有 routeId 的兼容调用。
 */
function selectedBoardTestLine(query: Record<string, unknown>): string {
  const routeId = resolveBoardTestStatusRouteId(query)
  const routeSuffix = routeId?.slice(routeId.lastIndexOf('~') + 1).trim() || ''
  if (routeSuffix) {
    try {
      return decodeURIComponent(routeSuffix).trim()
    } catch {
      return routeSuffix
    }
  }
  return text(query.line).trim()
}

function belongsToSelectedBoardTestLine(
  rowLine: unknown,
  selectedLine: string,
  allowMissingLine = true,
): boolean {
  const candidate = normalizeResourceKey(rowLine)
  // Old snapshot components have no line column. Only keep that compatibility
  // fallback when the entire component is genuinely old-shaped; a malformed row
  // among line-scoped rows must not leak into a different selected line.
  return !selectedLine || candidate === normalizeResourceKey(selectedLine) || (!candidate && allowMissingLine)
}

function parseYieldPercent(yieldValue: Record<string, unknown>, ...keys: string[]): number | null {
  const direct = firstNumber(yieldValue, ...keys) ?? firstNumberFromText(yieldValue, ...keys)
  if (direct === null) {
    return null
  }
  return direct <= 1 ? direct * 100 : direct
}

function parseBoardTestRowYield(
  row: RecordValue,
  kind: 'firstPass' | 'final',
): number | null {
  const parsePercent = (value: unknown): number | null => {
    const parsed = number(typeof value === 'string' ? value.replace('%', '') : value)
    return parsed === null ? null : parsed <= 1 ? parsed * 100 : parsed
  }
  if (kind === 'firstPass') {
    return parseYieldPercent(row, 'firstPassYield', 'fpyActual', 'FPY_ACTUAL', 'FPY', 'fpy', '一次良率', 'FPY实际', '一次通过率')
      ?? pickBoardTestRateFromRecord(parsePercent, row, /(一次|fpy|first.?pass)/i, ['一次良率', 'FPY_ACTUAL', 'fpyActual', 'FPY'])
  }
  return parseYieldPercent(row, 'finalYield', 'pyActual', 'PY_ACTUAL', 'PY', 'py', '最终良率', 'PY实际', '最终通过率')
    ?? pickBoardTestRateFromRecord(parsePercent, row, /(最终|^py$|final.?yield)/i, ['最终良率', 'PY_ACTUAL', 'pyActual', 'PY'])
}

function asNumberArray(value: unknown): number[] {
  if (Array.isArray(value)) {
    return value
      .map((entry) => number(entry))
      .filter((entry): entry is number => entry !== null)
  }
  if (typeof value === 'string' && value.trim()) {
    try {
      const parsed = JSON.parse(value)
      if (Array.isArray(parsed)) return asNumberArray(parsed)
    } catch {
      // fall through to delimiter split
    }
    return value
      .split(/[,，\s]+/)
      .map((entry) => number(entry))
      .filter((entry): entry is number => entry !== null)
  }
  return []
}

function asUnknownArray(value: unknown): unknown[] {
  if (Array.isArray(value)) return value
  if (typeof value === 'string' && value.trim()) {
    try {
      const parsed = JSON.parse(value)
      if (Array.isArray(parsed)) return parsed
    } catch {
      // fall through to delimiter split
    }
    return value.split(/[,，\s]+/).filter(Boolean)
  }
  return []
}

type BoardTestHistoryEntry = {
  pass: boolean
  sn?: string
  resource?: string
  status?: string
}

function mergeBoardTestHistory(
  primary: BoardTestHistoryEntry[],
  legacy: BoardTestHistoryEntry[],
): BoardTestHistoryEntry[] {
  const merged: BoardTestHistoryEntry[] = []
  const seen = new Set<string>()
  for (const entry of [...primary, ...legacy]) {
    const key = [
      entry.sn || '',
      entry.resource || '',
      entry.status || '',
      entry.pass ? '1' : '0',
    ].join('|')
    if (seen.has(key)) continue
    seen.add(key)
    merged.push(entry)
    if (merged.length >= 20) break
  }
  return merged
}

function parseBoardTestHistoryCard(value: unknown, fallbackResource: string, fallbackStatus: string) {
  const record = asRecord(value)
  const rawText = text(value).trim()
  const labeledSn = rawText.match(/(?:SN|序列号)\s*[:：]\s*([^\s]+)/i)?.[1]
  const labeledResource = rawText.match(/(?:资源|resource)\s*[:：]\s*([^\s]+)/i)?.[1]
  const labeledStatus = rawText.match(/(?:状态|status|result)\s*[:：]\s*([^\s]+)/i)?.[1]

  return {
    sn:
      firstText(record, 'sn', 'SN', 'serialNumber', 'serialNo', 'rcardNo', 'rCardNo', 'cardNo')
      || labeledSn
      || (rawText && !/[：:]/.test(rawText) ? rawText : undefined),
    resource:
      firstText(record, 'resource', 'resourceCode', 'resCode', 'model', 'productCode', 'productModel')
      || labeledResource
      || fallbackResource,
    status: firstText(record, 'status', 'testStatus', 'result', 'state') || labeledStatus || fallbackStatus,
  }
}

function boardTestStatusScopeLabel(query: Record<string, unknown>): string {
  const fields: Array<[string, string]> = [
    ['base', '基地'],
    ['department', '账套'],
    ['majorLine', '制造部'],
    ['workshop', '车间'],
    ['line', '线体'],
  ]
  const parts = fields
    .map(([key, label]) => {
      const value = typeof query[key] === 'string' ? (query[key] as string).trim() : ''
      return value ? `${label}「${value}」` : ''
    })
    .filter(Boolean)
  return parts.length > 0 ? `（${parts.join('，')}）` : ''
}

export async function fetchBoardTestStatusSnapshot(
  query: Record<string, unknown> = {},
  options: DashboardSnapshotFetchOptions = {},
): Promise<DashboardSnapshotResult<BoardTestStatusViewModel>> {
  const dashboardCode = 'BOARD_TEST_STATUS_MONITOR'
  let raw: DashboardSnapshotResult<RecordValue>
  try {
    raw = await loadRawSnapshot(dashboardCode, query, undefined, options)
  } catch (error) {
    return invalidResponse<BoardTestStatusViewModel>(error instanceof Error ? error.message : '璺敱瑙ｆ瀽澶辫触', -1)
  }
  if (!raw.data) {
    if (raw.error?.status === 404) {
      return {
        ...raw,
        data: null,
        error: {
          ...raw.error,
          message: raw.error.code === 'ROUTE_NOT_FOUND'
            ? raw.error.message
            : `所选线体未在后端注册或不可用${boardTestStatusScopeLabel(query)}，请检查当前账套/车间的筛选或联系管理员确认数据范围。`,
        },
      }
    }
    return { ...raw, data: null }
  }
  const root = unwrapSnapshot(raw.data)
  const rowsOf = (value: RecordValue, ...keys: string[]): RecordValue[] => {
    const values = asRecord(value.values)
    for (const key of ['rows', ...keys]) {
      if (Array.isArray(values[key])) return asArray(values[key])
      if (Array.isArray(value[key])) return asArray(value[key])
    }
    return []
  }
  const station = component(root, 'stationStatus')
  const consumables = component(root, 'consumables')
  const hourly = component(root, 'hourlyOutput')
  const legacyPassRate = component(root, 'passRate')
  const productionSummaryComponent = component(root, 'productionSummary')
  const yieldRate = component(root, 'yieldRate')
  const workOrderStatus = component(root, 'workOrderStatus')
  const personnel = component(root, 'personnel')
  const details = component(root, 'details')
  const selectedLine = selectedBoardTestLine(query)
  const stationRows = rowsOf(station, 'stationSummaries')
  const consumableRows = rowsOf(consumables)
  const hourlyValue = asRecord(hourly.values)
  const productionRows = rowsOf(productionSummaryComponent, 'productionSummaries')
  const yieldRows = rowsOf(yieldRate, 'yieldRates')
  const workOrderRows = rowsOf(workOrderStatus, 'workOrders')
  const legacyPassRows = rowsOf(legacyPassRate)
  const personnelRows = rowsOf(personnel, 'personnelByLine')
  const detailRows = rowsOf(details, 'recentSnDetails')
  const yieldValue = asRecord(yieldRate.values)
  if (stationRows.length === 0 && !Array.isArray(asRecord(station.values).rows)) {
    return invalidResponse('BOARD_TEST_STATUS_MONITOR 快照缺少 stationStatus 站位汇总')
  }
  const parsePercent = (value: unknown): number | null => {
    const parsed = number(typeof value === 'string' ? value.replace('%', '') : value)
    return parsed === null ? null : parsed <= 1 ? parsed * 100 : parsed
  }
  const allowsLegacyLineFallback = (rows: RecordValue[], ...lineKeys: string[]) =>
    !rows.some((row) => Boolean(firstText(row, ...lineKeys)))
  const consumablesByKey = indexBoardTestConsumableRows(consumableRows)
  const selectedStationRows = stationRows.filter((row) => belongsToSelectedBoardTestLine(
    boardTestLineText(row), selectedLine,
    allowsLegacyLineFallback(stationRows, ...BOARD_TEST_LINE_KEYS),
  ))
  const selectedProductionRows = productionRows.filter((row) => belongsToSelectedBoardTestLine(
    boardTestLineText(row), selectedLine,
    allowsLegacyLineFallback(productionRows, ...BOARD_TEST_LINE_KEYS),
  ))
  const selectedYieldRows = yieldRows.filter((row) => belongsToSelectedBoardTestLine(
    boardTestLineText(row), selectedLine,
    allowsLegacyLineFallback(yieldRows, ...BOARD_TEST_LINE_KEYS),
  ))
  const selectedWorkOrderRows = workOrderRows.filter((row) => belongsToSelectedBoardTestLine(
    boardTestLineText(row), selectedLine,
    allowsLegacyLineFallback(workOrderRows, ...BOARD_TEST_LINE_KEYS),
  ))
  const selectedPersonnelRows = personnelRows.filter((row) => belongsToSelectedBoardTestLine(
    boardTestLineText(row), selectedLine,
    allowsLegacyLineFallback(personnelRows, ...BOARD_TEST_LINE_KEYS),
  ))
  const selectedDetailRows = detailRows.filter((row) => belongsToSelectedBoardTestLine(
    boardTestLineText(row), selectedLine,
    allowsLegacyLineFallback(detailRows, ...BOARD_TEST_LINE_KEYS),
  ))
  const detailIndex = indexBoardTestDetails(detailRows.length > 0 ? detailRows : selectedDetailRows)
  const testStatusData = selectedStationRows.map((row) => {
    const line = boardTestLineText(row)
    const rowResource = firstText(row, 'resource', 'resourceCode', 'productCode', 'productModel', 'resCode', 'rescode', '岗位资源', '岗位')
    const operation = firstText(row, 'operation', 'opCode', 'opcode', '工序')
    const matchedDetails = lookupBoardTestDetails(detailIndex, line, rowResource, operation)
    const newDetails = mapBoardTestDetailHistory(matchedDetails, rowResource)
    const nearData = asNumberArray(row.nearData ?? row.near_data ?? row.NEAR_DATA)
    const nearRcardData = asUnknownArray(row.nearRcardData ?? row.near_rcard_data ?? row.NEAR_RCARD_DATA)
    const legacyHistory = nearData.flatMap((statusValue, index) => {
      if (statusValue === -1) return []
      const pass = statusValue === 0
      return [{ pass, ...parseBoardTestHistoryCard(nearRcardData[index], rowResource, pass ? 'GOOD' : 'NG') }]
    })
    const consumable = resolveBoardTestConsumableRow(
      consumablesByKey,
      rowResource,
      operation,
      line || selectedLine,
    )
    const dailyTestCount = firstNumber(row, 'totalTestQty', 'dailyTestQty', 'dayTestQty', 'testQty', '总测试数量') ?? 0
    const dailySuccess = firstNumber(row, 'totalPassQty', 'dailyPassQty', 'dayPassQty', 'passQty', 'firstQty', '总通过数量') ?? 0
    const dailyFail = firstNumber(row, 'totalNgQty', 'dailyNgQty', 'dayNgQty', 'ngQty', '总NG数量') ?? 0
    const recentTestCount = firstNumber(row, 'recentTestQty', 'twoHourTestQty', 'testQty', '测试数量') ?? dailyTestCount
    const recentSuccess = firstNumber(row, 'recentPassQty', 'twoHourPassQty', 'passQty', 'firstQty', '通过数量', '通过次数') ?? dailySuccess
    const recentFail = firstNumber(row, 'recentNgQty', 'twoHourNgQty', 'ngQty', 'NG数量', 'NG次数') ?? dailyFail
    return {
      bigLine: firstText(row, 'bigLine', 'mfgDeptName', 'departmentName'),
      workshop: firstText(row, 'workshop', 'shopFloorName', 'workshopName', 'segdesc'),
      line,
      model: rowResource,
      station: firstNumber(row, 'station', 'stationNo') ?? (modulePosition(rowResource) ?? 0),
      testCount: dailyTestCount,
      ncTotal: dailyFail,
      rft: operation,
      testSuccess: dailySuccess,
      testFail: dailyFail,
      dailyTestCount,
      dailySuccess,
      dailyFail,
      recentTestCount,
      recentSuccess,
      recentFail,
      testHistory: mergeBoardTestHistory(newDetails, legacyHistory),
      yield: pickBoardTestUsageRate(parsePercent, row, consumable),
      defectRate: pickBoardTestThimbleRate(parsePercent, row, consumable),
    }
  })
  const productionSummary = selectedProductionRows.map((row) => ({
    line: firstText(row, 'line', 'lineId', 'prodLineCode', 'sscode'),
    inputQtyPerHour: firstNumber(row, 'inputQtyPerHour', 'INPUTQTYPERHOUR') ?? 0,
    outputQtyPerHour: firstNumber(row, 'outputQtyPerHour', 'OUTPUTQTYPERHOUR') ?? 0,
    outputTargetPerHour: firstNumber(row, 'outputTargetPerHour', 'OUTPUTTARGETPERHOUR') ?? 0,
    targetHour: firstNumber(row, 'targetHour', 'TARGETHOUR') ?? 0,
    differenceValue: firstNumber(row, 'differenceValue', 'DIFFERENCEVALUE') ?? 0,
    totalPlanHours: firstNumber(row, 'totalPlanHours', 'TOTALPLANHOURS') ?? 0,
    avgInputQty: firstNumber(row, 'avgInputQty', 'AVGINPUTQTY') ?? 0,
    avgOutputQty: firstNumber(row, 'avgOutputQty', 'AVGOUTPUTQTY') ?? 0,
  }))
  const yieldRowsAreLegacyUnscoped = allowsLegacyLineFallback(yieldRows, ...BOARD_TEST_LINE_KEYS)
  const yieldSourceRows = selectedYieldRows.length > 0
    ? selectedYieldRows
    : yieldRows.length > 0
      ? yieldRowsAreLegacyUnscoped ? yieldRows : []
      : asArray(yieldValue.rows).length > 0
        ? asArray(yieldValue.rows)
        : [yieldValue]
  const normalisedYieldRows = yieldSourceRows.map((row) => ({
    firstPassYieldLabel: firstText(row, 'firstPassYieldLabel', '一次良率') || '一次良率',
    finalYieldLabel: firstText(row, 'finalYieldLabel', '最终良率') || '最终良率',
    baseName: firstText(row, 'baseName', 'base', 'baseNameLabel', '基地名称'),
    departmentName: firstText(row, 'departmentName', 'mfgDeptName', 'department', '制造部名称'),
    workshop: firstText(row, 'workshop', 'shopFloorName', 'workshopName', '车间名称'),
    processSection: firstText(row, 'processSection', 'processSectionName', 'site', 'siteName', 'sitename', '制程段名称'),
    line: firstText(row, 'line', 'lineCode', 'prodLineCode', 'lineId', '线体代码', '线体'),
    site: firstText(row, 'site', 'siteName', 'sitename', 'processSection', 'processSectionName', '制程段名称'),
    customerModel: firstText(row, 'customerModel', 'model', '客户机型'),
    projectCode: firstText(row, 'projectCode', 'project'),
    workingDate: firstText(row, 'workingDate', 'workingDay', 'date', '工作日'),
    shiftDescription: firstText(row, 'shiftDescription', 'shiftDesc', '班次描述'),
    shiftType: firstText(row, 'shiftType', 'shift', '班次类型'),
    firstPassYield: parseBoardTestRowYield(row, 'firstPass'),
    firstPassTarget: parseYieldPercent(row, 'firstPassTarget', 'fpyTarget', 'fpyTargetLine', 'FPYTARGETLINE', 'fpy目标', 'FPY目标', '一次良率目标'),
    finalYield: parseBoardTestRowYield(row, 'final'),
    finalTarget: parseYieldPercent(row, 'finalTarget', 'pyTarget', 'pyTargetLine', 'PYTARGETLINE', 'py目标', 'PY目标', '最终良率目标'),
  })).filter((row) => row.line || row.site || row.firstPassYield !== null || row.finalYield !== null)
  const firstSummary = productionSummary[0]
  const input = firstSummary?.inputQtyPerHour ?? firstNumber(hourlyValue, 'inputCountsTotal') ?? 0
  const output = firstSummary?.outputQtyPerHour ?? firstNumber(hourlyValue, 'outputCountsTotal') ?? 0
  const target = firstSummary?.targetHour ?? firstNumber(hourlyValue, 'totalTarget') ?? 0
  const firstPassYield = resolveBoardTestOverviewYield(
    normalisedYieldRows,
    yieldValue,
    'firstPass',
    yieldRowsAreLegacyUnscoped,
  )
  const finalYield = resolveBoardTestOverviewYield(
    normalisedYieldRows,
    yieldValue,
    'final',
    yieldRowsAreLegacyUnscoped,
  )
  const workOrders = (selectedWorkOrderRows.length > 0 ? selectedWorkOrderRows : legacyPassRows).map((row) => {
    const plan = firstNumber(row, 'openedQty', 'openedCount', 'outPutCounts', 'moplanQty') ?? 0
    const completed = firstNumber(row, 'completedQty', 'completed', 'actPrdCnt', 'overCounts') ?? 0
    return {
      baseName: firstText(row, 'baseName', 'base'),
      mfgDeptName: firstText(row, 'mfgDeptName', 'departmentName', 'bigLine'),
      shopFloorName: firstText(row, 'shopFloorName', 'workshop', 'workshopName'),
      processSectionName: firstText(row, 'processSectionName', 'processSection', 'site'),
      line: firstText(row, 'line', 'prodLineCode', 'sscode'),
      model: firstText(row, 'model', 'customerModel', 'custModel'),
      workingDay: firstText(row, 'workingDay', 'workingDate', 'date'),
      shiftDescription: firstText(row, 'shiftDescription', 'shiftDesc'),
      shiftType: firstText(row, 'shiftType', 'shift'),
      workOrderNo: firstText(row, 'workOrderCode', 'workOrderNo', 'mocode'),
      openedCount: plan,
      input: firstNumber(row, 'inputQty', 'inputCounts', 'timePeriodInpCnt') ?? 0,
      output: firstNumber(row, 'outputQty', 'outputCounts', 'timePeriodOutpCnt') ?? 0,
      completed,
      remaining: firstNumber(row, 'remainingQty', 'remaining') ?? Math.max(0, plan - completed),
    }
  })
  const detailStaff = selectedPersonnelRows
    .flatMap((row) => {
      const line = firstText(row, 'line', 'prodLineCode', 'sscode')
      const explicitRole = firstText(row, 'role', 'job', 'userType')
      if (explicitRole) {
        return [{ line, role: explicitRole, name: firstText(row, 'name', 'userName', 'personName'), phone: firstText(row, 'phone', 'tel', 'userTel', 'telephone'), photoUrl: firstText(row, 'photoUrl', 'photo', 'picStr') }]
      }
      return [
        ['组长', 'leader'], ['ME', 'me'], ['IPQC', 'ipqc'], ['PE', 'pe'],
      ].map(([role, prefix]) => ({
        line,
        role,
        name: firstText(row, `${prefix}Name`, `${prefix}UserName`, `${role}姓名`),
        phone: firstText(row, `${prefix}Phone`, `${prefix}Tel`, `${role}电话`),
        photoUrl: firstText(row, `${prefix}PhotoUrl`, `${prefix}Photo`, `${role}照片`),
      })).filter((staff) => staff.name || staff.phone || staff.photoUrl)
    })
  const detailPersonnelRows = selectedPersonnelRows
    .filter((row) => !firstText(row, 'role', 'job', 'userType'))
    .map((row) => ({
      line: firstText(row, 'line', 'prodLineCode', 'sscode'),
      leaderName: firstText(row, 'leaderName', 'leaderUserName', '组长姓名'),
      leaderPhone: firstText(row, 'leaderPhone', 'leaderTel', '组长电话'),
      leaderPhotoUrl: firstText(row, 'leaderPhotoUrl', 'leaderPhoto', '组长照片'),
      meName: firstText(row, 'meName', 'meUserName', 'ME姓名'),
      mePhone: firstText(row, 'mePhone', 'meTel', 'ME电话'),
      mePhotoUrl: firstText(row, 'mePhotoUrl', 'mePhoto', 'ME照片'),
      ipqcName: firstText(row, 'ipqcName', 'ipqcUserName', 'IPQC姓名'),
      ipqcPhone: firstText(row, 'ipqcPhone', 'ipqcTel', 'IPQC电话'),
      ipqcPhotoUrl: firstText(row, 'ipqcPhotoUrl', 'ipqcPhoto', 'IPQC照片'),
      peName: firstText(row, 'peName', 'peUserName', 'PE姓名'),
      pePhone: firstText(row, 'pePhone', 'peTel', 'PE电话'),
      pePhotoUrl: firstText(row, 'pePhotoUrl', 'pePhoto', 'PE照片'),
    }))
  return {
    ...raw,
    data: {
      sourceUpdatedAt: sourceUpdatedAt(root, root),
      productionSummary,
      yieldRateRows: normalisedYieldRows,
      testStatusData,
      detailOverview: {
        target,
        totalInput: input,
        totalOutput: output,
        firstPassYield,
        finalYield,
      },
      detailWorkOrders: workOrders,
      detailStaff,
      detailPersonnelRows,
      recentSnDetails: selectedDetailRows
        .map((row) => ({
          bigLine: firstText(row, 'bigLine', 'bigsscode'),
          workshop: firstText(row, 'workshop', 'workshopName', 'segdesc'),
          line: firstText(row, 'line', 'prodLineCode', 'sscode'),
          operation: firstText(row, 'operation', 'operationCode', 'opCode', 'opcode'),
          resource: firstText(row, 'resource', 'resourceCode', 'resCode'),
          serialNumber: firstText(row, 'serialNumber', 'sn', 'SN', 'rcard', 'rcardNo'),
          rn: firstNumber(row, 'rn', 'RN', 'rowNumber'),
          actionResult: firstNumber(row, 'actionResult', 'actionresult'),
          statusText: firstText(row, 'statusText', 'status', 'result', 'state'),
        }))
        .sort((left, right) => (right.rn ?? Number.MIN_SAFE_INTEGER) - (left.rn ?? Number.MIN_SAFE_INTEGER)),
    },
  }
}

export interface EquipmentMaintenanceViewModel {
  sourceUpdatedAt?: string
  equipmentTreeData: unknown[]
  periodicMaintenancePlans: unknown[]
}

export async function fetchEquipmentMaintenanceSnapshot(
  query: Record<string, unknown> = {},
  options: DashboardSnapshotFetchOptions = {},
): Promise<DashboardSnapshotResult<EquipmentMaintenanceViewModel>> {
  const requested = text(query.routeId)
  const explicitDateType = text(query.dateType).toLowerCase()
  const legacyProcessSection = text(query.processSection).toLowerCase()
  const legacyDateType = /^(daily|weekly|monthlyquarterlyyearly|day|week|mqy)$/.test(legacyProcessSection)
    ? legacyProcessSection
    : ''
  const dateType = explicitDateType || legacyDateType
  if (!requested) {
    return invalidResponse<EquipmentMaintenanceViewModel>('EQUIPMENT_MAINTENANCE 需要由 Portal 解析的 routeId')
  }
  const routeId = applyEquipmentMaintenanceDateType(requested, dateType)
  const suffix = routeId.toLowerCase().match(/-(day|week|mqy)$/)?.[1] || 'day'
  const raw = await fetchDashboardSnapshot<RecordValue>('EQUIPMENT_MAINTENANCE', routeId, options)
  if (!raw.data) return { ...raw, data: null }
  const root = unwrapSnapshot(raw.data)
  const dayWeek = component(root, 'dayWeekStatus')
  const mqy = component(root, 'mqyStatus')
  const shift = resolveEquipmentMaintenanceShift(query.shift)
  const lines = equipmentMaintenanceShiftLines(suffix === 'mqy' ? mqy : dayWeek, shift)
  const shiftRates = asRecord(asRecord(mqy.shiftAchievementRates)[shift])
  if (!Array.isArray(dayWeek.lines) && !Array.isArray(mqy.lines)) {
    return invalidResponse('EQUIPMENT_MAINTENANCE 蹇収缂哄皯 dayWeekStatus.lines 鎴?mqyStatus.lines')
  }
  if (lines === null || (suffix === 'mqy' && Object.keys(shiftRates).length === 0)) {
    return invalidResponse('所选班次数据准备中，请稍后重试', raw.status)
  }
  return {
    ...raw,
    data: {
      sourceUpdatedAt: sourceUpdatedAt(root, dayWeek) || sourceUpdatedAt(root, mqy),
      // Day/Week use dayWeekStatus; MQY uses mqyStatus plus the documented plan.
      equipmentTreeData: suffix === 'mqy'
        ? mapEquipmentMaintenanceMqyLineRows(lines)
        : mapEquipmentMaintenanceLineRows(lines),
      periodicMaintenancePlans: suffix === 'mqy'
        ? mapEquipmentMaintenancePeriodicPlans(shiftRates)
        : [],
    },
  }
}

export interface CentralControlViewModel {
  sourceUpdatedAt?: string
  lineAchievement: Array<{ lineCode: string; project?: string; target: number; actual: number; rate: number }>
  projectParams: Array<{ project: string; lineCount: number; uph: number }>
  lineInfo: Array<{ line: string; fpyTarget: string; fpy: string; pyTarget: string; py: string }>
  kpis?: Partial<{
    planTarget: number
    totalInput: number
    totalOutput: number
    inputDifference: number
    outputDifference: number
    achievementRate: number
    lineCount: number
    openLineCount: number
  }>
  productionRows?: Array<{
    lineCode: string
    shift: string
    project: string
    plannedQty?: number
    currentTarget?: number
    currentInput?: number
    currentOutput?: number
    achievementRate?: number
    py?: number
    fpy?: number
    pyTarget?: number
    fpyTarget?: number
    defectCount?: number
    sevenDayDefectWip?: number
    defectRecords?: Array<{ date: string; quantity: number }>
    repairCompletedRecords?: Array<{ date: string; quantity: number }>
    processSection?: string
    processSectionName?: string
    bigsscode?: string
    segcode?: string
    shiftDay?: number
    shiftCode?: string
    currentDifference?: number
    totalDifference?: number
    hasData?: boolean
  }>
}

export type CentralControlKpiFields = NonNullable<CentralControlViewModel['kpis']>

export interface CentralControlRealtimeViewData {
  sourceUpdatedAt?: string
  lineAchievement: CentralControlViewModel['lineAchievement']
  projectParams: CentralControlViewModel['projectParams']
  lineInfo: CentralControlViewModel['lineInfo']
  productionRows: NonNullable<CentralControlViewModel['productionRows']>
  kpis?: CentralControlKpiFields
}

function optionalNumber(record: RecordValue, ...keys: string[]): number | undefined {
  return firstNumber(record, ...keys) ?? undefined
}

function optionalText(record: RecordValue, ...keys: string[]): string | undefined {
  const value = firstText(record, ...keys)
  return value || undefined
}

function optionalPercentText(value: number | undefined): string {
  return value === undefined ? '' : String(value)
}

export function mapCentralControlLine(row: RecordValue): NonNullable<CentralControlViewModel['productionRows']>[number] {
  const lineCode = firstText(row, 'sscode', 'lineCode', 'line')
  const currentTarget = optionalNumber(row, 'currentTarget', 'hourTarget', 'target')
  const currentOutput = optionalNumber(row, 'currentOutput', 'totalOutput', 'outputCounts', 'output')
  const currentInput = optionalNumber(row, 'currentInput', 'totalInput', 'inputCounts', 'input')
  const achievementRate = optionalNumber(row, 'achievementRate', 'rate')
    ?? (currentTarget !== undefined && currentTarget > 0 && currentOutput !== undefined
      ? Number(((currentOutput / currentTarget) * 100).toFixed(2))
      : undefined)
  const shiftCode = optionalText(row, 'shiftLabel', 'shiftClass', 'shift', 'shiftCode')
  const processSectionName = optionalText(row, 'processSectionName', 'processSection', 'processName')
  const line: NonNullable<CentralControlViewModel['productionRows']>[number] = {
    lineCode,
    shift: shiftCode ?? '',
    project: firstText(row, 'projectCode', 'project', 'projectTag'),
    plannedQty: optionalNumber(row, 'plannedQty', 'planQty', 'targetQty', 'planTarget'),
    currentTarget,
    currentInput,
    currentOutput,
    achievementRate,
    py: optionalNumber(row, 'py', 'linePy', 'PY'),
    fpy: optionalNumber(row, 'fpy', 'lineFpy', 'FPY'),
    pyTarget: optionalNumber(row, 'pyTarget', 'PYTarget', 'py_target'),
    fpyTarget: optionalNumber(row, 'fpyTarget', 'FPYTarget', 'fpy_target'),
    defectCount: optionalNumber(row, 'defectCount', 'ngQty', 'ngCount', '不良数'),
    sevenDayDefectWip: optionalNumber(row, 'sevenDayDefectWip', 'wip7Qty', 'sevenDayWip', '7日不良WIP'),
    processSection: optionalText(row, 'processSection', 'processSectionCode'),
    processSectionName,
    bigsscode: optionalText(row, 'bigsscode', 'bigSscode', 'department'),
    segcode: optionalText(row, 'segcode', 'workshop'),
    shiftDay: optionalNumber(row, 'shiftDay', 'shiftday'),
    shiftCode: optionalText(row, 'shiftCode', 'shift') ?? undefined,
    currentDifference: optionalNumber(row, 'currentDifference'),
    totalDifference: optionalNumber(row, 'totalDifference'),
    hasData: typeof row.hasData === 'boolean' ? row.hasData : undefined,
  }
  return line
}

export function mapCentralControlProjectParam(row: RecordValue): CentralControlViewModel['projectParams'][number] {
  return {
    project: firstText(row, 'projectCode', 'project', 'projectTag'),
    lineCount: optionalNumber(row, 'sscodeQty', 'lineCount') ?? 0,
    uph: optionalNumber(row, 'uph', 'UPH') ?? 0,
  }
}

export function mapCentralControlKpis(value: unknown): CentralControlKpiFields | undefined {
  const rawKpis = asRecord(value)
  const mapped = {
    planTarget: optionalNumber(rawKpis, 'planTarget', 'plannedQty', 'totalPlanQty'),
    totalInput: optionalNumber(rawKpis, 'totalInput', 'inputCounts'),
    totalOutput: optionalNumber(rawKpis, 'totalOutput', 'outputCounts'),
    inputDifference: optionalNumber(rawKpis, 'inputDifference'),
    outputDifference: optionalNumber(rawKpis, 'outputDifference'),
    achievementRate: optionalNumber(rawKpis, 'achievementRate', 'achievementRatio'),
    lineCount: optionalNumber(rawKpis, 'lineCount', 'openLineCount'),
    openLineCount: optionalNumber(rawKpis, 'openLineCount', 'lineCount'),
  }
  const defined = Object.fromEntries(
    Object.entries(mapped).filter(([, item]) => item !== undefined),
  ) as CentralControlKpiFields
  return Object.keys(defined).length > 0 ? defined : undefined
}

export function deriveCentralControlKpis(
  rows: Array<{
    plannedQty?: number
    currentInput?: number
    currentOutput?: number
    hasData?: boolean
  }>,
  remote: CentralControlKpiFields = {},
): CentralControlKpiFields {
  const sumCompleteRowMetric = (
    key: 'plannedQty' | 'currentInput' | 'currentOutput',
  ): number | undefined => {
    if (rows.length === 0 || rows.some((row) => row[key] === undefined)) return undefined
    return rows.reduce((sum, row) => sum + (row[key] as number), 0)
  }
  const planTarget = sumCompleteRowMetric('plannedQty')
  const totalOutput = sumCompleteRowMetric('currentOutput')
  const totalInput = sumCompleteRowMetric('currentInput')
  const activeLineCount = rows.length > 0 && rows.every((row) => row.hasData !== undefined)
    ? rows.filter((row) => row.hasData === true).length
    : undefined
  const derived: CentralControlKpiFields = {
    planTarget,
    totalInput,
    totalOutput,
    inputDifference: planTarget === undefined || totalInput === undefined ? undefined : planTarget - totalInput,
    outputDifference: planTarget === undefined || totalOutput === undefined ? undefined : planTarget - totalOutput,
    achievementRate: totalInput !== undefined && totalInput > 0 && totalOutput !== undefined
      ? (totalOutput / totalInput) * 100
      : undefined,
    lineCount: activeLineCount,
  }
  const merged = Object.fromEntries(
    Object.entries({ ...derived, ...remote }).filter(([, item]) => item !== undefined),
  ) as CentralControlKpiFields
  if (remote.achievementRate !== undefined) {
    // The Java DTO is a ratio (e.g. 1.2), while this view renders percent.
    merged.achievementRate = remote.achievementRate * 100
  }
  return merged
}

function unwrapCentralControlPayload(value: unknown): RecordValue {
  const root = unwrapSnapshot(value)
  const components = asRecord(root.components)
  const fromComponents = asRecord(components.controlCenter)
  if (Object.keys(fromComponents).length > 0) return fromComponents
  const direct = asRecord(root.controlCenter)
  if (Object.keys(direct).length > 0) return direct
  return root
}

export function mapCentralControlRealtimePayload(value: unknown): CentralControlRealtimeViewData {
  const root = unwrapCentralControlPayload(value)
  const lines = asArray(root.lines)
  const mappedLines = lines.map(mapCentralControlLine)
  const productionRows = Array.isArray(root.productionRows)
    ? asArray(root.productionRows).map(mapCentralControlLine)
    : mappedLines
  const projectByLine = new Map(
    productionRows
      .filter((row) => row.lineCode && row.project)
      .map((row) => [normalizeResourceKey(row.lineCode), row.project as string]),
  )
  const lineAchievement = Array.isArray(root.lineAchievement)
    ? asArray(root.lineAchievement).map((row) => {
      const lineCode = firstText(row, 'lineCode', 'sscode', 'line')
      return {
        lineCode,
        project: firstText(row, 'projectCode', 'project', 'projectTag')
          || projectByLine.get(normalizeResourceKey(lineCode)),
        target: firstNumber(row, 'target', 'currentTarget', 'hourTarget') ?? 0,
        actual: firstNumber(row, 'actual', 'currentOutput', 'outputCounts') ?? 0,
        rate: firstNumber(row, 'rate', 'achievementRate') ?? 0,
      }
    })
    : mappedLines.map((row) => ({
      lineCode: row.lineCode,
      project: row.project,
      target: row.currentTarget ?? 0,
      actual: row.currentOutput ?? 0,
      rate: row.achievementRate ?? 0,
    }))
  const projectSource = Array.isArray(root.projectParams)
    ? root.projectParams
    : root.projectUphSummary
  const projectParams = Array.isArray(projectSource)
    ? asArray(projectSource).map(mapCentralControlProjectParam)
    : []
  const lineInfo = Array.isArray(root.lineInfo)
    ? asArray(root.lineInfo).map((row) => ({
      line: firstText(row, 'line', 'lineCode', 'sscode'),
      fpyTarget: firstText(row, 'fpyTarget', 'FPYTarget'),
      fpy: firstText(row, 'fpy', 'FPY'),
      pyTarget: firstText(row, 'pyTarget', 'PYTarget'),
      py: firstText(row, 'py', 'PY'),
    }))
    : mappedLines
      .filter((row) => row.py !== undefined || row.fpy !== undefined)
      .map((row) => ({
        line: row.lineCode,
        fpyTarget: optionalPercentText(row.fpyTarget),
        fpy: optionalPercentText(row.fpy),
        pyTarget: optionalPercentText(row.pyTarget),
        py: optionalPercentText(row.py),
      }))
  return {
    sourceUpdatedAt: firstText(root, 'sourceUpdatedAt') || undefined,
    lineAchievement,
    projectParams,
    lineInfo,
    productionRows,
    kpis: mapCentralControlKpis(root.kpis),
  }
}

export async function fetchCentralControlSnapshot(
  query: Record<string, unknown> = {},
  options: DashboardSnapshotFetchOptions = {},
  dashboardCode = 'CONTROL_CENTER_GENERAL',
): Promise<DashboardSnapshotResult<CentralControlViewModel>> {
  let raw: DashboardSnapshotResult<RecordValue>
  try {
    raw = await loadRawSnapshot(dashboardCode, {
      ...query,
      customer: resolveCentralControlCustomerMode('central_control', query.customer),
    }, undefined, options)
  } catch (error) {
    return invalidResponse<CentralControlViewModel>(error instanceof Error ? error.message : '路由解析失败', -1)
  }
  if (!raw.data) return { ...raw, data: null }
  const envelope = unwrapSnapshot(raw.data)
  const root = component(envelope, 'controlCenter')
  const lines = asArray(root.lines)
  const projects = asArray(root.projectUphSummary)
  if (!Array.isArray(root.lines) || !Array.isArray(root.projectUphSummary)) {
    return invalidResponse(`${dashboardCode} 快照缺少 components.controlCenter.lines/projectUphSummary`)
  }
  const productionRows = lines.map(mapCentralControlLine)
  return {
    ...raw,
    data: {
      sourceUpdatedAt: sourceUpdatedAt(envelope, root),
      lineAchievement: productionRows.map((row) => {
        const target = row.currentTarget ?? 0
        const actual = row.currentOutput ?? 0
        return { lineCode: row.lineCode, project: row.project, target, actual, rate: row.achievementRate ?? 0 }
      }),
      projectParams: projects.map(mapCentralControlProjectParam),
      lineInfo: productionRows
        .filter((row) => row.py !== undefined || row.fpy !== undefined)
        .map((row) => ({
          line: row.lineCode,
          fpyTarget: optionalPercentText(row.fpyTarget),
          fpy: optionalPercentText(row.fpy),
          pyTarget: optionalPercentText(row.pyTarget),
          py: optionalPercentText(row.py),
        })),
      productionRows,
      kpis: mapCentralControlKpis(root.kpis ?? envelope.kpis),
    },
  }
}

export interface PackagingProductionViewModel {
  sourceUpdatedAt?: string
  workshopSummary: { target: number; actual: number }
  lineAchievement: Array<{ lineCode: string; target: number; actual: number; rate: number }>
  projectParams: Array<{ project: string; lineCount: number; uph: number }>
  lineStatus: Array<{ lineCode: string; target: number; actual: number; rate: number }>
}

export async function fetchPackagingProductionSnapshot(
  query: Record<string, unknown> = {},
  options: DashboardSnapshotFetchOptions = {},
): Promise<DashboardSnapshotResult<PackagingProductionViewModel>> {
  const result = await fetchCentralControlSnapshot({
    ...query,
    customer: resolveCentralControlCustomerMode('packaging_production', query.customer),
  }, options, 'CONTROL_CENTER_HMI')
  if (!result.data) return { ...result, data: null }

  const lines = result.data.lineAchievement
  const splitIndex = Math.max(1, Math.ceil(lines.length / 2))
  const workshopSummary = lines.reduce(
    (summary, row) => ({
      target: summary.target + row.target,
      actual: summary.actual + row.actual,
    }),
    { target: 0, actual: 0 },
  )

  return {
    ...result,
    data: {
      sourceUpdatedAt: result.data.sourceUpdatedAt,
      workshopSummary,
      lineAchievement: lines.slice(0, splitIndex).map((row) => ({ ...row, rate: row.rate ?? 0 })),
      lineStatus: lines.slice(splitIndex).map((row) => ({ ...row, rate: row.rate ?? 0 })),
      projectParams: result.data.projectParams.map((row) => ({
        project: row.project,
        lineCount: row.lineCount ?? 0,
        uph: row.uph ?? 0,
      })),
    },
  }
}

export interface WorkOrderQueryViewModel {
  sourceUpdatedAt?: string
  generatedAt?: string
  sourceUpdatedAtEstimated?: boolean
  totalSnapshotRows?: number
  /** 后端按上限截断了行（此时卡片合计/计数会小于后端总量）。 */
  rowsTruncated?: boolean
  maxDisplayRows?: number | null
  workshopFilterActive?: boolean
  headerInfo: { department: string; workshop: string; processSection: string; line: string; leader: string; project: string; partNumber: string; workOrder: string; executionTimeRange: string }
  kpiData: { inProgressCount: number; warningCount: number; overdueCount: number }
  workOrderComparisonData: Array<{ type: string; orderCount: number; productCount: number }>
  workOrderList: Array<{ rowKey?: string; project: string; line: string; leader: string; partNumber: string; processSection: string; orderNo: string; status: string; planQty: number; inputQty: number; /** 汇总卡片投入：min(计划, 投入)；明细表用 inputQty。 */ summaryInputQty?: number; notInputQty: number; wipComplete: number; erpComplete: number; wip: number; executedHours: number; executionTime?: string; standardHours: number; /** 旧①口径标记（与环形图同源，三档可重叠）；旧负载可能缺失，缺失时按 status 回退。 */ inProgress?: boolean; warning?: boolean; overdue?: boolean }>
}

export function resolveWorkOrderQueryLoadTime(
  data: Pick<WorkOrderQueryViewModel, 'sourceUpdatedAt' | 'generatedAt' | 'sourceUpdatedAtEstimated'>,
): string | undefined {
  // 时效判断对齐后端 4 分钟快照新鲜度：以快照生成时间为准。业务源时间（最早/最新过站）
  // 可能远早于本次刷新，拿它做 stale SLA 会让看板一加载就立即触发 bypass 补拉。
  if (data.generatedAt) {
    return data.generatedAt
  }
  return data.sourceUpdatedAt
}

export async function fetchWorkOrderQuerySnapshot(
  query: Record<string, unknown> = {},
  options: DashboardSnapshotFetchOptions = {},
): Promise<DashboardSnapshotResult<WorkOrderQueryViewModel>> {
  const dashboardCode = 'WORK_ORDER_WIP_GENERAL'
  const routeId = text(query.routeId)
  let raw: DashboardSnapshotResult<RecordValue>
  try {
    raw = await loadRawSnapshot(dashboardCode, query, routeId || undefined, options)
  } catch (error) {
    return invalidResponse<WorkOrderQueryViewModel>(error instanceof Error ? error.message : '璺敱瑙ｆ瀽澶辫触', -1)
  }
  if (!raw.data) return { ...raw, data: null }
  const envelope = asRecord(raw.data)
  const body = unwrapWorkOrderSnapshotPayload(raw.data)
  const root = { ...envelope, ...body }
  const generatedAt = firstText(envelope, 'generatedAt') || firstText(root, 'generatedAt')
  const sourceUpdatedAtEstimated = envelope.sourceUpdatedAtEstimated === true
    || root.sourceUpdatedAtEstimated === true
  const segments = asArray(body.segments)
  const rows = asArray(body.rows)
  const totalSnapshotRows = rows.length
  if (!Array.isArray(body.segments) || !Array.isArray(body.rows)) {
    return invalidResponse('WORK_ORDER_WIP_GENERAL 快照缺少 components.workOrderWip.segments/rows')
  }
  const normalizeFilter = (value: unknown): string => text(value).trim().toLowerCase()
  // KBN-02 exposes segCode as its workshop selector. processSection is the
  // standardized Portal name but stays a compatibility fallback until the
  // backend publishes a separate process-section dimension.
  const selectedSegment = normalizeFilter(query.segCode || query.workshop || query.processSection || query.process)
  const selectedLine = normalizeFilter(query.line || query.lineCode || query.sscode)
  const selectedProject = normalizeFilter(query.project || query.model)
  const selectedWorkOrder = normalizeFilter(query.workOrder || query.orderNo || query.mocode)
  const selectedLeader = normalizeFilter(query.leader || query.username)
  const selectedPartNumber = normalizeFilter(query.partNumber || query.itemCode)
  const minExecutionHours = number(query.minExecutionHours ?? query.minExecutionTime)
  const maxExecutionHours = number(query.maxExecutionHours ?? query.maxExecutionTime)
  /*
   * 车间匹配必须与 Portal 级联候选**同一实现**（`rowMatchesSelection`）：
   * 它按 label/segName/segCode 三个别名比，而旧实现只比 `segCode || segName`，
   * 一旦快照 segments 为空或行的 segName 与目录名不一致，就会把整批行静默丢光，
   * 表现为「车间能选、看板 0 行」（Portal 侧却因为它自己别名容错而看着正常）。
   */
  const segmentCatalog = buildSegmentCatalog(body)
  const rowMatchesSegment = (row: RecordValue): boolean =>
    !selectedSegment || rowMatchesSelection(row, segmentCatalog, 'workshop', selectedSegment)
  const filteredRows = rows.filter((row) => {
    const rowLine = normalizeFilter(row.sscode || row.lineCode || row.line)
    const rowProject = normalizeFilter(row.matModel || row.project || row.projectCode)
    const rowWorkOrder = normalizeFilter(row.mocode || row.workOrder || row.orderNo)
    const rowLeader = normalizeFilter(row.username || row.leader)
    const rowPartNumber = normalizeFilter(row.itemCode || row.partNumber)
    const rowExecutionHours = firstNumber(row, 'elapsedHours') ?? firstNumberFromText(row, 'executionTime')
    return rowMatchesSegment(row)
      && (!normalizeFilter(query.processSection || query.process)
        || normalizeFilter(row.processSection) === normalizeFilter(query.processSection || query.process))
      && (!selectedLine || rowLine === selectedLine)
      && (!selectedProject || rowProject === selectedProject)
      && (!selectedWorkOrder || rowWorkOrder === selectedWorkOrder)
      && (!selectedLeader || rowLeader === selectedLeader)
      && (!selectedPartNumber || rowPartNumber === selectedPartNumber)
      && (minExecutionHours === null || (rowExecutionHours !== null && rowExecutionHours >= minExecutionHours))
      && (maxExecutionHours === null || (rowExecutionHours !== null && rowExecutionHours <= maxExecutionHours))
  })
  const base = normalizeFilter(query.base || query.factory || query.factoryCode || query.bigsscode)
  const nanchang = base === '南昌' || base.includes('mesnc')
  // 惠州按飞书数据集口径：明细/卡片/柱状图只取工单类型 NORMAL（REWORK 等不展示）。
  // 南昌下方 SQL 的 UNION ALL 会让 NORMAL 工单同时出现在红/正常两支中，保留原有逻辑行。
  const normalRows = filteredRows.filter((row) => normalizeFilter(row.workOrderType) === 'normal')
  const detailRows = nanchang
    ? filteredRows.flatMap((row) => normalizeFilter(row.workOrderType) === 'normal'
      ? [{ row, branch: 'red' }, { row, branch: 'normal' }]
      : [{ row, branch: 'red' }])
    : normalRows.map((row) => ({ row, branch: 'normal' }))
  const list = detailRows.map(({ row, branch }, index) => {
    const planQty = firstNumber(row, 'moPlanQty') ?? 0
    const sourceInputQty = firstNumber(row, 'moInputQty') ?? 0
    // 飞书业务口径：惠州明细投入 = MOINPUTQTY - OFFMOQTY（拆单数），不截断到计划数；
    // 汇总卡片的投入才按 min(计划, 投入) 汇总（summaryInputQty）。
    const offMoqty = nanchang ? 0 : firstNumber(row, 'offMoqty') ?? 0
    const effectiveInputQty = sourceInputQty - offMoqty
    const inputQty = nanchang ? sourceInputQty : effectiveInputQty
    const summaryInputQty = nanchang ? inputQty : Math.min(planQty, effectiveInputQty)
    // 惠州 MES完工数取 MOACTQTY（后端 mesCompleteQty）；旧负载缺该字段时才回退 MIDDLE OUTPUT_QTY。
    const mesCompleteQty = nanchang
      ? (firstNumber(row, 'mesCompleteQty') ?? 0)
      : (firstNumber(row, 'mesCompleteQty') ?? firstNumber(row, 'outputQty') ?? 0)
    const elapsedHours = firstNumber(row, 'elapsedHours') ?? firstNumberFromText(row, 'executionTime') ?? 0
    const executionTime = firstText(row, 'executionTime') || String(elapsedHours)
    const standardSource = firstNumber(row, 'standardTime') ?? 0
    const standardHours = nanchang ? (standardSource || 72) : standardSource
    // 旧①口径：环形图（summary/kpiData）与「在制/预警/超期」三张卡片共用这一份标记，
    // 三者可重叠（见 kbn02WorkOrderStatusFlags 模块注释）。
    const flags = resolveWorkOrderStatusFlags({
      elapsedHours,
      standardHours,
      earlyWarningHours: firstNumber(row, 'earlyWarningHours'),
      nanchang,
    })
    return {
      rowKey: `${firstText(row, 'mocode')}|${branch}|${index}`,
      project: firstText(row, 'matModel'),
      line: firstText(row, 'sscode'),
      leader: firstText(row, 'username'),
      partNumber: firstText(row, 'itemCode'),
      processSection: firstText(row, 'processSection') || firstText(row, 'segCode'),
      orderNo: firstText(row, 'mocode'),
      // 工单状态文案沿用源数据；预警/超期只通过 flags 影响页面颜色，避免把“生产中”改写成“超期”。
      status: firstText(row, 'moStatus') || '生产中',
      inProgress: flags.inProgress,
      warning: flags.warning,
      overdue: flags.overdue,
      planQty,
      inputQty,
      summaryInputQty,
      // 惠州未投入 = 计划 - 投入（允许负数，后端 moUninputQty 为同口径）；南昌保持原口径。
      notInputQty: nanchang
        ? planQty - inputQty
        : (firstNumber(row, 'moUninputQty') ?? (planQty - effectiveInputQty)),
      wipComplete: mesCompleteQty,
      erpComplete: firstNumber(row, 'endQty') ?? 0,
      // 惠州 WIP = 投入 - MOACTQTY（后端 wipQty 为同口径）；南昌保持投入 - MOACTQTY。
      wip: nanchang
        ? inputQty - mesCompleteQty
        : (firstNumber(row, 'wipQty') ?? (effectiveInputQty - mesCompleteQty)),
      executedHours: elapsedHours,
      executionTime,
      standardHours,
    }
  })
  // 柱状图「工单数」按**工单**聚合：同一工单只计一次
  // （南昌旧⑥ UNION ALL 会让「标准未维护且已执行>72h」的工单出现两行，旧④ 的计数也只算一次）。
  const grouped = new Map<string, { orderCount: number; productCount: number }>()
  const groupedOrders = new Set<string>()
  list.forEach((row) => {
    const orderNo = (row.orderNo || '').trim()
    if (orderNo) {
      if (groupedOrders.has(orderNo)) return
      groupedOrders.add(orderNo)
    }
    const existing = grouped.get(row.project) ?? { orderCount: 0, productCount: 0 }
    existing.orderCount += 1
    existing.productCount += row.wip
    grouped.set(row.project, existing)
  })
  const summaryRows = filteredRows
  const summary = summaryRows.map((row) => {
    const elapsedHours = firstNumber(row, 'elapsedHours') ?? firstNumberFromText(row, 'executionTime') ?? 0
    const sourceStandardHours = firstNumber(row, 'standardTime') ?? 0
    const standardHours = nanchang ? (sourceStandardHours || 72) : sourceStandardHours
    return {
      elapsedHours,
      ...resolveWorkOrderStatusFlags({
        elapsedHours,
        standardHours,
        earlyWarningHours: firstNumber(row, 'earlyWarningHours'),
        nanchang,
      }),
    }
  })
  return {
    ...raw,
    data: {
      sourceUpdatedAt: sourceUpdatedAt(root, root),
      generatedAt: generatedAt || undefined,
      sourceUpdatedAtEstimated,
      totalSnapshotRows,
      rowsTruncated: body.rowsTruncated === true,
      maxDisplayRows: number(body.maxDisplayRows) ?? null,
      workshopFilterActive: Boolean(selectedSegment),
      // 看板头「筛选项」= 进入看板时的筛选面板逐项值（用户 2026-09-30 #1）：
      // 只显示用户真正选中过的项，未筛选的一律留空（模板渲染为 '-'），
      // **不再**从快照首行/首个车间「猜」值——否则只筛了工单也会显示一堆没筛过的线体/组长/项目。
      // ⚠️ Portal 写入 query 的就是面板里的展示名（制造部/车间），与面板逐字一致。
      headerInfo: {
        department: firstText(query, 'department', 'manufacturerName', 'departmentName', 'departmentDesc', 'displayName'),
        workshop: firstText(query, 'workshop'),
        processSection: firstText(query, 'processSection', 'process'),
        line: firstText(query, 'line', 'lineCode', 'sscode'),
        leader: firstText(query, 'leader', 'username'),
        project: firstText(query, 'project', 'model', 'projectCode'),
        partNumber: firstText(query, 'partNumber', 'itemCode'),
        workOrder: firstText(query, 'workOrder', 'orderNo', 'mocode'),
        executionTimeRange: minExecutionHours !== null || maxExecutionHours !== null
          ? `${minExecutionHours ?? 0} - ${maxExecutionHours ?? '不限'}`
          : '',
      },
      kpiData: {
        inProgressCount: summary.filter((row) => row.inProgress).length,
        warningCount: summary.filter((row) => row.warning).length,
        overdueCount: summary.filter((row) => row.overdue).length,
      },
      workOrderComparisonData: Array.from(grouped, ([type, value]) => ({ type, ...value })),
      workOrderList: list,
    },
  }
}

export type { HmiWorkOrderViewModel }

export type HmiWorkOrderSnapshotViewModel = HmiWorkOrderViewModel & {
  /** 未经前端重算的 KBN-13 及时率原始矩阵。 */
  timelyRate: unknown | null
}

export async function fetchHmiWorkOrderSnapshot(
  query: Record<string, unknown> = {},
  options: DashboardSnapshotFetchOptions = {},
): Promise<DashboardSnapshotResult<HmiWorkOrderSnapshotViewModel>> {
  const dashboardCode = 'HMI_WORK_ORDER_WIP'
  const routeId = text(query.routeId)
  const rawSscode = Object.prototype.hasOwnProperty.call(query, 'SSCODE')
    ? query.SSCODE
    : query.sscode
  const queryParams = {
    bigsscode: hmiRawQueryValue(query.bigsscode),
    SSCODE: hmiRawQueryValue(rawSscode),
    process: hmiRawQueryValue(query.process ?? query.processSection),
  }
  let raw: DashboardSnapshotResult<RecordValue>
  try {
    raw = await loadRawSnapshot(dashboardCode, query, routeId || undefined, { ...options, queryParams })
  } catch (error) {
    return invalidResponse<HmiWorkOrderSnapshotViewModel>(error instanceof Error ? error.message : '路由解析失败', -1)
  }
  if (!raw.data) {
    if (raw.error && isHmiWorkOrderTerminalErrorCode(raw.error.code)) {
      return {
        ...raw,
        data: null,
        error: { ...raw.error, message: formatHmiWorkOrderTerminalError(raw.error.code) },
      }
    }
    return { ...raw, data: null }
  }

  const root = unwrapSnapshot(raw.data)
  const payload = mapHmiWorkOrderViewModel(raw.data, query)
  const componentPayload = unwrapHmiWorkOrderSnapshotPayload(raw.data)
  const updatedAt = payload.sourceUpdatedAt || sourceUpdatedAt(root, componentPayload)
  // C# 的及时率报表同样按选中车间取数；新快照按 bigsscode 发布逐车间矩阵。
  const timelyRate = selectHmiTimelyRate(componentPayload, query) ?? componentPayload.timelyRate ?? null

  return {
    ...raw,
    data: {
      sourceUpdatedAt: updatedAt,
      boardPayload: payload.boardPayload,
      timelyRate,
    },
  }
}

export interface StencilStatusViewModel {
  sourceUpdatedAt?: string
  /** Present only when one authoritative route supplied all rows. */
  detailsRouteId?: string
  stencilData: Array<{
    base?: string
    accountSet?: string
    department?: string
    floor?: string
    workshopName?: string
    line?: string
    model: string
    stencilNo: string
    area: string
    status: string
    date: string
    time: string
    operationStatus: string
    workOrderCode: string
    usedCount: number | null
    maxUsage: number | null
    version: string
    table: string
    tensionA: number | null
    tensionB: number | null
    tensionC: number | null
    tensionD: number | null
    tensionE: number | null
    tensionF: number | null
    cornerTensionDiff: number | null
    tensionDiffE: number | null
    tensionDiffF: number | null
    maintainer: string
  }>
}

export interface StencilStatusDetailsPage {
  header: Record<string, unknown>
  summary: Record<string, unknown>
  details: StencilStatusViewModel['stencilData']
  alerts: string[]
  sourceUpdatedAt: string
  sourceUpdatedAtEstimated: boolean
  page: number
  pageSize: number
  total: number
  totalPages: number
  hasNext: boolean
  sort: Array<{ field: string; direction: 'asc' | 'desc' }>
  snapshotVersion: string
}

/**
 * KBN-12 明细状态来自最新履历 `TBLARMORRESUMELOG.STATUS`。保留状态码的精确显示别名，
 * 兼容旧 Redis 快照；不要用
 * `includes`，否则 ArmorPlateStatus_EndUsing 会被错误归到 Using。
 */
const STENCIL_STATUS_LABELS: Record<string, string> = {
  ArmorPlateStatus_NeedClean: '待清洗',
  ArmorPlateStatus_Scrap: '报废',
  ArmorPlateStatus_In: '入库',
  ArmorPlateStatus_New: '登记',
  ArmorPlateStatus_NeedCheckIn: '待钢网检测登记',
  ArmorPlateStatus_NeedCheck: '待检测',
  ArmorPlateStatus_EndUsing: '禁用',
  ArmorPlateStatus_Out: '出库',
  ArmorPlateStatus_StartUsing: '启用',
  ArmorPlateStatus_Using: '使用中',
  ArmorPlateStatus_CheckPass: '检测完成',
  ArmorPlateStatus_ProcessClean: '待检测',
  NeedClean: '待清洗',
  Scrap: '报废',
  In: '入库',
  New: '登记',
  NeedCheckIn: '待钢网检测登记',
  NeedCheck: '待检测',
  EndUsing: '禁用',
  Out: '出库',
  StartUsing: '启用',
  Using: '使用中',
  CheckPass: '检测完成',
  ProcessClean: '待检测',
  // Legacy display aliases emitted before the master-status SQL was aligned.
  待钢网检测: '待检测',
  钢网检测: '待检测',
  停用: '禁用',
  在库: '入库',
}

export function stencilStatusLabel(value: string): string {
  const trimmed = value.trim()
  return STENCIL_STATUS_LABELS[trimmed] || trimmed
}

/** 明细工单只取最新履历行；严禁用 header 的 MO 回填空值。 */
export function stencilDetailWorkOrderCode(record: Record<string, unknown>): string {
  return firstText(asRecord(record), 'workOrderCode', 'moCode', 'mocode')
}

function stencilDateTimeSortKey(date: string, time: string): string {
  const dateParts = date.match(/\d+/g) || []
  const timeParts = time.match(/\d+/g) || []
  const dateDigits = dateParts.length >= 3
    ? `${(dateParts[0] || '').padStart(4, '0')}${(dateParts[1] || '').padStart(2, '0')}${(dateParts[2] || '').padStart(2, '0')}`
    : date.replace(/\D/g, '')
  const timeDigits = timeParts.length >= 2
    ? `${(timeParts[0] || '').padStart(2, '0')}${(timeParts[1] || '').padStart(2, '0')}${(timeParts[2] || '0').padStart(2, '0')}`
    : time.replace(/\D/g, '')
  // Oracle MDATE/MTIME are normally YYYY-MM-DD / HH:mm:ss. Keep an
  // deterministic descending fallback for legacy string-formatted snapshots.
  return `${dateDigits.padStart(8, '0').slice(0, 8)}${timeDigits.padStart(6, '0').slice(0, 6)}`
}

/** Merged route responses need one global MDATE + MTIME descending order. */
export function sortStencilStatusRowsByDateTimeDescending<T extends { date: string; time: string }>(
  rows: readonly T[],
): T[] {
  return rows
    .map((row, index) => ({ row, index }))
    .sort((left, right) => {
      const result = stencilDateTimeSortKey(right.row.date, right.row.time)
        .localeCompare(stencilDateTimeSortKey(left.row.date, left.row.time))
      return result || left.index - right.index
    })
    .map(({ row }) => row)
}

/** 合并 route 404 时回退为逐线体拉取的最大并行度。 */
const STENCIL_STATUS_FALLBACK_CONCURRENCY = 3

async function mapWithConcurrency<T, R>(
  items: readonly T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  if (items.length === 0) return []
  const results = new Array<R>(items.length)
  let nextIndex = 0
  async function runWorker(): Promise<void> {
    while (true) {
      const index = nextIndex
      nextIndex += 1
      if (index >= items.length) return
      results[index] = await worker(items[index], index)
    }
  }
  const workers = Math.min(Math.max(1, concurrency), items.length)
  await Promise.all(Array.from({ length: workers }, () => runWorker()))
  return results
}

function isStencilRouteNotFound(result: DashboardSnapshotResult<RecordValue>): boolean {
  if (result.status !== 404) return false
  const code = result.error?.code ?? ''
  const message = result.error?.message ?? ''
  return code === 'ROUTE_NOT_FOUND' || message.includes('ROUTE_NOT_FOUND')
}

export function mapStencilStatusRows(
  query: Record<string, unknown>,
  header: Record<string, unknown>,
  details: unknown[],
): StencilStatusViewModel['stencilData'] {
  const portalScope = stencilPortalScopeFromFactoryCode(firstText(header, 'factoryCode'))
  const queryBase = firstText(query, 'base')
  const queryAccountSet = firstText(query, 'accountSet')
  const rowBase = queryBase || firstText(header, 'base', 'baseName', 'site', 'siteName') || portalScope.base
  const rowAccountSet = queryAccountSet || firstText(header, 'accountSet', 'accountSetName') || portalScope.accountSet
  const headerLine = firstText(header, 'sscode', 'line', 'lineCode', 'lineName') || firstText(query, 'line')
  const headerModel = firstText(header, 'longcheerModel', 'model')
  return details.map((row) => {
    const record = asRecord(row)
    const processAlert = boolean(record.processCleanAlert) === true
    const manualAlert = boolean(record.manualCleanAlert) === true
    const returnedAlert = boolean(record.returnedAlert) === true
    const needClean = boolean(record.needClean) === true
    const scrap = boolean(record.scrap) === true
    const usageAlert = boolean(record.usageAlert) === true
    const rowDate = firstText(record, 'resumeDate', 'date', 'mdate')
    const rowTime = firstText(record, 'resumeTime', 'time', 'mtime')
    const area = firstText(record, 'area', 'region')
    const rowLine = firstText(record, 'lineSscode', 'sscode', 'line', 'lineCode')
      || (area && area !== '线外' ? area : headerLine)
    const workshopCode = firstText(record, 'workshopCode', 'workshopName')
    const workshopDesc = firstText(record, 'workshopDesc')
    const rowWorkshop = resolveStencilDetailWorkshop(workshopCode, workshopDesc)
    return {
      base: rowBase,
      accountSet: rowAccountSet,
      department: firstText(header, 'department', 'departmentName', 'plant', 'plantName') || firstText(query, 'department'),
      floor: firstText(header, 'floor', 'floorName') || firstText(query, 'floor'),
      workshopName: rowWorkshop,
      line: rowLine,
      model: firstText(record, 'model', 'longcheerModel', 'bpcode') || headerModel,
      stencilNo: firstText(record, 'apid', 'apId', 'stencilNo'),
      area,
      status: stencilStatusLabel(firstText(record, 'status', 'statusText', 'stencilStatus')),
      date: rowDate,
      time: rowTime,
      operationStatus: firstText(record, 'operationStatus', 'operStatus', 'operstatus')
        || (processAlert ? '设备清洗' : manualAlert ? '手动清洗' : returnedAlert ? '退回' : needClean ? '待清洗' : scrap ? '报废' : usageAlert ? '使用次数预警' : ''),
      workOrderCode: stencilDetailWorkOrderCode(record),
      usedCount: firstNumber(record, 'usedTimes', 'usedCount'),
      maxUsage: firstNumber(record, 'maxUsageTimes', 'maxUsage', 'maxTimes'),
      version: firstText(record, 'version'),
      table: firstText(record, 'plateTable', 'table', 'eattribute1'),
      tensionA: firstNumber(record, 'tensionA', 'TENSIONA'),
      tensionB: firstNumber(record, 'tensionB', 'TENSIONB'),
      tensionC: firstNumber(record, 'tensionC', 'TENSIONC'),
      tensionD: firstNumber(record, 'tensionD', 'TENSIOND'),
      tensionE: firstNumber(record, 'tensionE', 'TENSIONE'),
      tensionF: firstNumber(record, 'tensionF', 'TENSIONF'),
      cornerTensionDiff: firstNumber(record, 'cornerTensionDiff', 'tensionDiff1'),
      tensionDiffE: firstNumber(record, 'tensionDiffE', 'tensionDiff2'),
      tensionDiffF: firstNumber(record, 'tensionDiffF', 'tensionDiff3'),
      maintainer: firstText(record, 'maintainer', 'maintenancePerson'),
    }
  })
}

export async function fetchStencilStatusSnapshot(
  query: Record<string, unknown> = {},
  options: DashboardSnapshotFetchOptions = {},
): Promise<DashboardSnapshotResult<StencilStatusViewModel>> {
  const dashboardCode = 'STENCIL_STATUS'
  const portalCode = 'stencil_status'
  let routes = getCachedDashboardRoutes(portalCode)
  if (!routes.length) {
    try {
      routes = await fetchDashboardRoutes(dashboardCode)
    } catch {
      routes = []
    }
  }
  const { routeIds } = resolveStencilStatusRouteIdsForQuery(routes, query)
  if (routeIds.length === 0) {
    return invalidResponse<StencilStatusViewModel>(
      '未找到匹配的钢网路由，请确认制造部、大线、车间与线体组合已授权',
      404,
    )
  }

  async function fetchMergedStencilSnapshots(
    targetRouteIds: readonly string[],
  ): Promise<DashboardSnapshotResult<StencilStatusViewModel>> {
    const rawSnapshots = await mapWithConcurrency(
      targetRouteIds,
      STENCIL_STATUS_FALLBACK_CONCURRENCY,
      (routeId) => fetchDashboardSnapshot<RecordValue>(dashboardCode, routeId, options),
    )
    const mergedRows: StencilStatusViewModel['stencilData'] = []
    const seenStencilNos = new Set<string>()
    let latestUpdatedAt = ''
    let lastRetryable: DashboardSnapshotResult<RecordValue> | null = null
    for (const snapshot of rawSnapshots) {
      if (!snapshot.data) {
        if (isSnapshotRetryable(snapshot.error)) lastRetryable = snapshot
        continue
      }
      const root = unwrapSnapshot(snapshot.data)
      const value = component(root, 'stencilStatus')
      const header = asRecord(value.header)
      const details = asArray(value.details)
      const timestamp = sourceUpdatedAt(root, value) || ''
      if (timestamp > latestUpdatedAt) latestUpdatedAt = timestamp
      for (const row of mapStencilStatusRows(query, header, details)) {
        if (seenStencilNos.has(row.stencilNo)) continue
        seenStencilNos.add(row.stencilNo)
        mergedRows.push(row)
      }
    }
    const anyData = rawSnapshots.some((snapshot) => snapshot.data)
    if (anyData) {
      return {
        status: 200,
        data: {
          sourceUpdatedAt: latestUpdatedAt || undefined,
          stencilData: sortStencilStatusRowsByDateTimeDescending(mergedRows),
        },
        error: null,
      }
    }
    const failed = rawSnapshots.find((snapshot) => !snapshot.data) ?? lastRetryable
    return failed
      ? { ...failed, data: null }
      : invalidResponse<StencilStatusViewModel>('钢网快照加载失败', 503)
  }

  if (routeIds.length > 1) {
    return fetchMergedStencilSnapshots(routeIds)
  }

  let raw: DashboardSnapshotResult<RecordValue>
  try {
    raw = await fetchDashboardSnapshot<RecordValue>(dashboardCode, routeIds[0], options)
  } catch (error) {
    return invalidResponse<StencilStatusViewModel>(error instanceof Error ? error.message : '路由解析失败', -1)
  }

  if (!raw.data && isStencilRouteNotFound(raw)) {
    const fallbackRouteIds = expandStencilCompositeRouteToSingleRouteIds(routeIds[0])
    if (fallbackRouteIds.length > 1) {
      return fetchMergedStencilSnapshots(fallbackRouteIds)
    }
  }

  if (!raw.data) return { ...raw, data: null }
  const root = unwrapSnapshot(raw.data)
  const value = component(root, 'stencilStatus')
  const header = asRecord(value.header)
  const details = asArray(value.details)
  if (!Array.isArray(value.details)) return invalidResponse('STENCIL_STATUS 快照缺少 components.stencilStatus.details')
  const mapped = mapStencilStatusRows(query, header, details)
  const timestamp = sourceUpdatedAt(root, value) || ''
  return {
    ...raw,
    data: {
      sourceUpdatedAt: timestamp || undefined,
      detailsRouteId: routeIds[0],
      stencilData: sortStencilStatusRowsByDateTimeDescending(mapped),
    },
  }
}

const STENCIL_DETAILS_SORT_FIELDS: Record<string, string> = {
  model: 'model',
  stencilNo: 'apid',
  area: 'area',
  status: 'status',
  date: 'resumeDate',
  time: 'resumeTime',
  operationStatus: 'operationStatus',
  workOrderCode: 'moCode',
  usedCount: 'usedTimes',
  maxUsage: 'maxUsageTimes',
  version: 'version',
  table: 'plateTable',
  tensionA: 'tensionA',
  tensionB: 'tensionB',
  tensionC: 'tensionC',
  tensionD: 'tensionD',
  tensionE: 'tensionE',
  tensionF: 'tensionF',
  cornerTensionDiff: 'cornerTensionDiff',
  tensionDiffE: 'tensionDiffE',
  tensionDiffF: 'tensionDiffF',
  maintainer: 'maintainer',
}

export function buildStencilStatusDetailsQuery(
  page: number,
  pageSize: number,
  sortStack: readonly { column: string; direction: 'asc' | 'desc' }[] = [],
): URLSearchParams {
  const params = new URLSearchParams()
  const safePage = Number.isFinite(page) ? Math.min(2147483647, Math.max(1, Math.floor(page))) : 1
  const safePageSize = Number.isFinite(pageSize) ? Math.min(500, Math.max(1, Math.floor(pageSize))) : 100
  params.set('page', String(safePage))
  params.set('pageSize', String(safePageSize))
  const seen = new Set<string>()
  for (const item of sortStack.slice(0, 36)) {
    const field = STENCIL_DETAILS_SORT_FIELDS[item.column]
    if (field && !seen.has(field)) {
      params.append('sort', `${field},${item.direction}`)
      seen.add(field)
    }
  }
  return params
}

export async function fetchStencilStatusDetailsPage(
  query: Record<string, unknown> = {},
  page = 1,
  pageSize = 100,
  sortStack: readonly { column: string; direction: 'asc' | 'desc' }[] = [],
  options: Pick<DashboardSnapshotFetchOptions, 'signal'> = {},
): Promise<DashboardSnapshotResult<StencilStatusDetailsPage>> {
  const dashboardCode = 'STENCIL_STATUS'
  let routes = getCachedDashboardRoutes('stencil_status')
  if (!routes.length) {
    try {
      routes = await fetchDashboardRoutes(dashboardCode)
    } catch {
      routes = []
    }
  }
  const { routeIds } = resolveStencilStatusRouteIdsForQuery(routes, query)
  if (routeIds.length !== 1) {
    return invalidResponse<StencilStatusDetailsPage>(
      routeIds.length === 0 ? '未找到匹配的钢网路由' : '分页明细暂只支持单线路由',
      routeIds.length === 0 ? 404 : 422,
    )
  }
  const raw = await fetchDashboardRouteEndpoint<RecordValue>(
    dashboardCode,
    routeIds[0],
    'details',
    buildStencilStatusDetailsQuery(page, pageSize, sortStack),
    options,
  )
  if (!raw.data) return { ...raw, data: null }
  const root = unwrapSnapshot(raw.data)
  const value = component(root, 'stencilStatus')
  const header = asRecord(value.header)
  const details = asArray(value.details)
  if (!Array.isArray(value.details)) {
    return invalidResponse<StencilStatusDetailsPage>('STENCIL_STATUS 明细接口缺少 details')
  }
  const responsePage = number(value.page)
  const responsePageSize = number(value.pageSize)
  const total = number(value.total)
  const totalPages = number(value.totalPages)
  if (responsePage === null || !Number.isInteger(responsePage) || responsePage < 1
    || responsePageSize === null || !Number.isInteger(responsePageSize) || responsePageSize < 1 || responsePageSize > 500
    || total === null || !Number.isInteger(total) || total < 0
    || totalPages === null || !Number.isInteger(totalPages) || totalPages !== Math.ceil(total / responsePageSize)
    || details.length > responsePageSize) {
    return invalidResponse<StencilStatusDetailsPage>('STENCIL_STATUS 明细接口分页信息无效')
  }
  const mapped = mapStencilStatusRows(query, header, details)
  const rawSort = Array.isArray(value.sort) ? value.sort : []
  const sort = rawSort.map((entry) => {
    const record = asRecord(entry)
    const direction = firstText(record, 'direction').toLowerCase() === 'asc' ? 'asc' : 'desc'
    return { field: firstText(record, 'field'), direction: direction as 'asc' | 'desc' }
  }).filter((entry) => entry.field)
  const sourceUpdatedAtValue = sourceUpdatedAt(root, value) || firstText(raw.data, 'sourceUpdatedAt')
  return {
    ...raw,
    data: {
      header,
      summary: asRecord(value.summary),
      details: mapped,
      alerts: Array.isArray(value.alerts) ? value.alerts.map(text).filter(Boolean) : [],
      sourceUpdatedAt: sourceUpdatedAtValue || '',
      sourceUpdatedAtEstimated: boolean(value.sourceUpdatedAtEstimated) === true,
      page: responsePage,
      pageSize: responsePageSize,
      total,
      totalPages,
      hasNext: boolean(value.hasNext) === true,
      sort,
      snapshotVersion: firstText(value, 'snapshotVersion') || firstText(root, 'snapshotVersion'),
    },
  }
}

export interface ProductionProcessWipViewModel {
  sourceUpdatedAt?: string
  snapshotVersion?: string
  lineWIP: {
    title: string
    categories: string[]
    values: Array<number | null>
  }
  lineWIPAnalysis: {
    categories: string[]
    wipValues: number[]
    orderValues: number[]
  }
  projectInfo: Array<{
    project: string
    partNumber: string
    workOrder: string
    plannedQuantity: number
    line: string
    svi: number
    mbt: number
    cal: number
    fct: number
    wifi: number
    pcbaCurrent: number
    blmmi: number
    dj: number
    box: number
    wip: number
  }>
}

function productionProcessWipOperationValue(ops: RecordValue, ...keys: string[]): number {
  for (const key of keys) {
    const direct = number(ops[key])
    if (direct !== null) return direct
    const match = Object.entries(ops).find(([name]) => name.toLowerCase() === key.toLowerCase())
    if (match && number(match[1]) !== null) return number(match[1]) as number
  }
  return 0
}

function mapProductionProcessWipDetailRow(row: RecordValue): ProductionProcessWipViewModel['projectInfo'][number] {
  const ops = asRecord(row.operationValues)
  return {
    project: firstText(row, 'projectName'),
    partNumber: firstText(row, 'productCode'),
    workOrder: firstText(row, 'moCode'),
    plannedQuantity: firstNumber(row, 'moPlanQty') ?? 0,
    line: firstText(row, 'lineCode'),
    svi: productionProcessWipOperationValue(ops, 'SVI'),
    mbt: productionProcessWipOperationValue(ops, 'MBT'),
    cal: productionProcessWipOperationValue(ops, 'CAL'),
    fct: productionProcessWipOperationValue(ops, 'FCT'),
    wifi: productionProcessWipOperationValue(ops, 'WIFI'),
    pcbaCurrent: productionProcessWipOperationValue(ops, 'PCBA', 'PCBACurrent', 'PCBA_CURRENT'),
    blmmi: productionProcessWipOperationValue(ops, 'BLMMI'),
    dj: productionProcessWipOperationValue(ops, 'DJ'),
    box: productionProcessWipOperationValue(ops, 'BOX'),
    wip: firstNumber(row, 'wipSum') ?? 0,
  }
}

export async function fetchProductionProcessWipSnapshot(
  query: Record<string, unknown> = {},
  options: DashboardSnapshotFetchOptions = {},
): Promise<DashboardSnapshotResult<ProductionProcessWipViewModel>> {
  const routeId = text(query.routeId)
  if (!routeId) {
    return {
      status: 400,
      data: null,
      error: { code: 'ROUTE_ID_REQUIRED', message: '缺少 routeId', status: 400 },
    }
  }
  const raw = await fetchDashboardSnapshot<RecordValue>('PRODUCTION_PROCESS_WIP', routeId, options)
  if (!raw.data) return { ...raw, data: null }
  const root = unwrapSnapshot(raw.data)
  const componentPayload = component(root, 'productionProcessWip')
  const header = asRecord(componentPayload.header)
  const factory = asRecord(header.factory)
  const lineStationWip = asRecord(componentPayload.lineStationWip)
  const defaultSelection = asRecord(lineStationWip.defaultSelection)
  const lineWipAnalysis = asRecord(componentPayload.lineWipAnalysis)
  const detailTable = asRecord(componentPayload.detailTable)
  const stationSeries = asArray(lineStationWip.series)
  const analysisSeries = asArray(lineWipAnalysis.series)
  const rows = asArray(detailTable.rows)
  const selectedLine = resolveProductionProcessWipLineFilter(query)
  const filteredRows = rows.filter((row) => productionProcessWipLineIsSelected(firstText(row, 'lineCode'), selectedLine))
  const defaultLineCode = firstText(defaultSelection, 'lineCode') || firstText(rows[0] || {}, 'lineCode')
  const displayLineCode = resolveProductionProcessWipDisplayLineCode(selectedLine, defaultLineCode, rows)
  const rowsForStation = filteredRows.filter((row) =>
    productionProcessWipLineMatches(firstText(row, 'lineCode'), displayLineCode),
  )
  const displayMoCode = firstText(
    rowsForStation.find((row) => (firstNumber(row, 'wipSum') ?? 0) > 0) || rowsForStation[0] || {},
    'moCode',
  ) || (productionProcessWipLineMatches(displayLineCode, defaultLineCode) ? firstText(defaultSelection, 'moCode') : '')
  const columnOrder = resolveProductionProcessWipOperationColumnOrder(
    root,
    componentPayload,
    stationSeries,
    selectedLine ? filteredRows : rows,
  )
  let stationWip = buildProductionProcessWipStationWipForLine(rowsForStation, displayLineCode, columnOrder)
  if (!stationWipHasValues(stationWip)) {
    const fallbackSeries = stationSeriesForLine(stationSeries, displayLineCode, defaultLineCode)
    if (fallbackSeries.length > 0) {
      stationWip = {
        categories: fallbackSeries.map((item) => firstText(item, 'opUnifiedName')),
        values: fallbackSeries.map((item) => firstNumber(item, 'wip') ?? 0),
      }
    }
  }
  const filteredAnalysisSeries = analysisSeries.filter((item) =>
    productionProcessWipLineIsSelected(firstText(item, 'sscode'), selectedLine),
  )
  const titleTemplate = firstText(lineStationWip, 'titleTemplate')
  return {
    ...raw,
    data: {
      sourceUpdatedAt: sourceUpdatedAt(root, componentPayload),
      snapshotVersion: firstText(root, 'snapshotVersion'),
      lineWIP: {
        title: formatProductionProcessWipStationTitle(
          titleTemplate,
          firstText(factory, 'displayName'),
          displayLineCode,
          displayMoCode,
        ),
        categories: stationWip.categories,
        values: stationWip.values,
      },
      lineWIPAnalysis: {
        categories: filteredAnalysisSeries.map((item) => firstText(item, 'sscode')),
        wipValues: filteredAnalysisSeries.map((item) => firstNumber(item, 'wip') ?? 0),
        orderValues: filteredAnalysisSeries.map((item) => firstNumber(item, 'workOrderCount') ?? 0),
      },
      projectInfo: filteredRows.map((row) => mapProductionProcessWipDetailRow(row)),
    },
  }
}

export interface ZeroDefectViewModel {
  sourceUpdatedAt?: string
  topInfo?: Record<string, unknown>
  bubbleMetrics?: Record<string, unknown>
  statisticsData?: Record<string, unknown>
  inputOutputData?: Record<string, unknown>
  metricsData?: Record<string, unknown>
  beatAchievementData?: unknown
  dtWorkOrderData?: unknown
  firstPassDefectData?: unknown
  tableBucketLabels?: string[]
  thresholds?: Record<string, unknown>
}

function readZeroDefectSummary(envelope: RecordValue): RecordValue {
  for (const name of ['summary', 'zeroDefect'] as const) {
    const candidate = unwrapZeroDefectSummaryComponent(component(envelope, name))
    if (hasZeroDefectSummaryShape(candidate)) return candidate
  }
  return {}
}

function unwrapZeroDefectSummaryComponent(value: RecordValue): RecordValue {
  const direct = asRecord(value)
  const nested = asRecord(direct.data)
  if (Object.keys(nested).length > 0 && hasZeroDefectSummaryShape(nested)) {
    return nested
  }
  return direct
}

function hasZeroDefectSummaryShape(summary: RecordValue): boolean {
  if (Object.keys(summary).length === 0) return false
  const overview = asRecord(summary.overview)
  if (
    firstNumber(overview, 'totalInput', 'mustInput', 'totalOutput', 'LJINPUT', 'LJOUT') !== null
    || text(overview.mocode)
    || text(overview.sscode)
    || text(overview.itemCode)
    || text(overview.itemName)
  ) {
    return true
  }
  if (readZeroDefectHourlyChart(summary).length > 0) return true
  return Object.keys(asRecord(summary.ttMetrics)).length > 0
}

function parsePercentValue(value: unknown): number {
  const raw = text(value).replace('%', '')
  const numeric = Number(raw)
  return Number.isFinite(numeric) ? numeric : 0
}

function mapZeroDefectCellPassNums(cells: unknown[]): number[] {
  return cells.map((cell) => number(asRecord(cell).passNum) ?? 0)
}

function mapZeroDefectCellGoodQuantities(cells: unknown[]): Array<number | null> {
  return cells.map((cell) => {
    const record = asRecord(cell)
    const raw = Object.prototype.hasOwnProperty.call(record, 'goodQty')
      ? record.goodQty
      : Object.prototype.hasOwnProperty.call(record, 'okQty') ? record.okQty : record.passNum
    return number(raw)
  })
}

function mapZeroDefectCellMaintenanceFlags(cells: unknown[]): number[] {
  return cells.map((cell) => {
    const record = asRecord(cell)
    const raw = record.maintainTime ?? record.maintenanceTime ?? record.isMaintain ?? record.maintFlag
    return parseIntegerValue(raw)
  })
}

function formatMinutesToClockLabel(totalMinutes: number): string {
  const normalized = ((totalMinutes % (24 * 60)) + (24 * 60)) % (24 * 60)
  const hours = Math.floor(normalized / 60)
  const minutes = normalized % 60
  return `${hours}:${String(minutes).padStart(2, '0')}`
}

/** C# Index.cshtml formatter + GetTTData 行统计（比较值为 raw passNum，maxcount=1）。 */
export function classifyZeroDefectBeatCellCSharp(
  passNum: number,
  thresholds: { min?: number; max?: number; large?: number },
): 'empty' | 'green' | 'yellow' | 'red' | 'dark-red' {
  const min = thresholds.min ?? 0
  const max = thresholds.max ?? 0
  const large = thresholds.large ?? 0
  if (!Number.isFinite(passNum)) return 'empty'
  if (passNum === 0 && min > 0) return 'red'
  if (passNum === 0) return 'empty'
  if (passNum >= min && passNum <= max) return 'green'
  if (passNum > max && passNum <= large) return 'yellow'
  if (passNum < min) return 'red'
  return 'dark-red'
}

/** C# ZEROKANBAN Index.cshtml jqGrid formatter class mapping. */
export function mapZeroDefectBeatCellCSharpToClass(
  tone: ReturnType<typeof classifyZeroDefectBeatCellCSharp>,
): string {
  switch (tone) {
    case 'empty':
      return 'threshold-cell-transparent'
    case 'green':
      return 'threshold-cell-green'
    case 'yellow':
      return 'threshold-cell-orange'
    case 'red':
      return 'threshold-cell-red'
    case 'dark-red':
      return 'threshold-cell-dark-red'
    default:
      return ''
  }
}

/** C# DT/FPY time-column formatter: null/'' transparent; >0 red; else green. */
export function classifyZeroDefectSimpleCountCellCSharp(
  value: number | undefined,
  isEmpty: boolean,
): 'empty' | 'green' | 'red' {
  if (isEmpty) return 'empty'
  if (value === undefined || !Number.isFinite(value)) return 'empty'
  return value > 0 ? 'red' : 'green'
}

export function mapZeroDefectSimpleCountCellCSharpToClass(
  tone: ReturnType<typeof classifyZeroDefectSimpleCountCellCSharp>,
): string {
  switch (tone) {
    case 'empty':
      return 'threshold-cell-transparent'
    case 'green':
      return 'threshold-cell-green'
    case 'red':
      return 'threshold-cell-red'
    default:
      return ''
  }
}

export type ZeroDefectThresholdCellTone =
  | 'transparent'
  | 'gray'
  | 'dark-gray'
  | 'green'
  | 'dark-green'

/**
 * 维护时间判定 —— 业务口径是 **`= 1`**（逐字对齐蓝图 `realtime-dashboard(蓝图)` 的
 * `ZeroDefectDashboard.vue:557`：`... === 1`，以及业务给的阈值文末「维护时间=1：无色透明」）。
 *
 * ⚠️ 历史 bug：本仓曾写成 `>= 1`，会把 >1 的值（如误传的序号/次数）也当成维护时段而抹掉颜色。
 */
export function isZeroDefectMaintenanceTime(
  series: readonly unknown[] | unknown,
  index: number,
): boolean {
  const value = Array.isArray(series) ? series[index] : series
  return number(value) === 1
}

/** DT损失数：>0 且维护时间≠1 → 灰 rgb(171,171,171)；<=0 或空且维护时间≠1 → 绿；维护时段透明。 */
export function classifyZeroDefectDtCellTone(
  lossCount: number | undefined,
  isMaintenance: boolean,
): ZeroDefectThresholdCellTone {
  if (isMaintenance) return 'transparent'
  if (lossCount === undefined || lossCount <= 0) return 'green'
  return 'dark-gray'
}

/** 仅节拍表参与全零时段判断；空值、缺失值不等同于 0。 */
export function collectZeroDefectBeatZeroColumns(
  series: readonly (readonly unknown[] | undefined)[],
): ReadonlySet<number> {
  const columnCount = Math.max(0, ...series.map((values) => values?.length ?? 0))
  const indexes = new Set<number>()
  for (let index = 0; index < columnCount; index += 1) {
    if (series.every((values) => number(values?.[index]) === 0)) indexes.add(index)
  }
  return indexes
}

/**
 * 节拍良品数量：维护时段透明；同一时段所有展示节拍工序值为 0 时灰色 rgb(217,217,217)；
 * 工序整行良品合计为 0 时深灰 rgb(171,171,171)；其余值（含单个 0）按上下限判色。
 * 整行求和范围为该工序全部时段，DT / 一次不良不参与全零列判断。
 */
export function classifyZeroDefectBeatGoodQtyCellTone(
  goodQty: number | undefined,
  isMaintenance: boolean,
  thresholds: { lowerLimit: number; upperLimit: number },
  options: { rowTotalIsZero?: boolean; columnAllZero?: boolean } = {},
): ZeroDefectThresholdCellTone {
  if (isMaintenance) return 'transparent'
  if (goodQty === undefined) return 'transparent'
  if (options.columnAllZero && goodQty === 0) return 'gray'
  if (options.rowTotalIsZero) return 'dark-gray'
  if (goodQty < thresholds.lowerLimit) return 'dark-gray'
  if (goodQty > thresholds.upperLimit) return 'dark-green'
  return 'green'
}

/**
 * 一次不良数（不良数量）阈值着色 —— 逐条对齐业务口径，与蓝图 `getDefectCellClass` 同分支：
 *
 * ```text
 * 维护时间=1                                                      → 无色透明
 * 不良数量 = 0 或为空                                             → 绿 rgb(0,174,96)
 * 不良数量 < 下限值（且 ≠0、非空）                                → 深绿 rgb(35,148,92)
 * 下限值 < 不良数量 < 上限值                                      → 绿
 * 上限值 < 不良数量 <= 最高上限值                                 → 绿
 * 不良数量 > 最高上限值（业务未定义）                              → 绿（与蓝图兜底一致）
 * ```
 *
 * ⚠️ 业务没给「> 最高上限值」的颜色；蓝图该分支的兜底也是绿，所以这里保持绿，**不自创颜色**。
 * 需要区分时，业务补一条即可（改这里 + 加一个 CSS 类）。
 *
 * ⚠️ `thresholds` 目前**不是后端下发**：后端 `TtThresholds` 只有节拍/DT 的 `upph/max/min/large`，
 * FPY 行不带不良阈值（见 `memory.md`）。当前取蓝图默认 `{2, 5, 10}`，待业务给真实值。
 */
export function classifyZeroDefectDefectCellTone(
  defectCount: number | undefined,
  isEmpty: boolean,
  isMaintenance: boolean,
  thresholds: { lowerLimit: number; upperLimit: number; highestUpperLimit: number },
): ZeroDefectThresholdCellTone {
  if (isMaintenance) return 'transparent'
  if (isEmpty || defectCount === undefined || defectCount === 0) return 'green'
  if (defectCount < thresholds.lowerLimit) return 'dark-green'
  if (defectCount < thresholds.upperLimit) return 'green'
  if (defectCount <= thresholds.highestUpperLimit) return 'green'
  return 'green'
}

export function mapZeroDefectThresholdCellToneToClass(tone: ZeroDefectThresholdCellTone): string {
  switch (tone) {
    case 'transparent':
      return 'threshold-cell-transparent'
    case 'gray':
      return 'threshold-cell-gray'
    case 'dark-gray':
      return 'threshold-cell-dark-gray'
    case 'green':
      return 'threshold-cell-green'
    case 'dark-green':
      return 'threshold-cell-dark-green'
    default:
      return ''
  }
}

export function computeZeroDefectBeatRowStatsCSharp(
  passNums: number[],
  thresholds: { min?: number; max?: number; large?: number },
): { redCount: number; yellowCount: number; greenCount: number; achievementRate: number } {
  let redCount = 0
  let yellowCount = 0
  let greenCount = 0
  for (const raw of passNums) {
    const passNum = Number.isFinite(raw) ? raw : 0
    if (passNum < (thresholds.min ?? 0)) {
      redCount++
      continue
    }
    if (passNum > (thresholds.max ?? 0) && passNum <= (thresholds.large ?? 0)) {
      yellowCount++
      continue
    }
    if (passNum >= (thresholds.min ?? 0) && passNum <= (thresholds.max ?? 0)) {
      greenCount++
    }
  }
  const achievementRate =
    passNums.length === 0 ? 0 : Number(((greenCount / passNums.length) * 100).toFixed(2))
  return { redCount, yellowCount, greenCount, achievementRate }
}

function mapZeroDefectTimeBucketLabels(ttMetrics: RecordValue): string[] {
  return readZeroDefectTimeBuckets(ttMetrics).map((bucket) => bucket.displayColumn)
}

type ZeroDefectTimeBucket = {
  startTime: number
  displayColumn: string
}

function parseClockLabelToMinutes(label: string): number | null {
  const match = text(label).match(/^(\d{1,2}):(\d{2})$/)
  if (!match) return null
  return Number(match[1]) * 60 + Number(match[2])
}

function hhmmValueToMinutes(hhmm: number): number {
  const hours = Math.floor(hhmm / 100)
  const minutes = hhmm % 100
  return hours * 60 + minutes
}

function bucketToMinutes(bucket: ZeroDefectTimeBucket): number | null {
  if (bucket.startTime > 0) return hhmmValueToMinutes(bucket.startTime)
  return parseClockLabelToMinutes(bucket.displayColumn)
}

function detectZeroDefectBucketIntervalMinutes(buckets: ZeroDefectTimeBucket[]): number {
  if (buckets.length < 2) return 10

  const minuteMarks = buckets
    .map(bucketToMinutes)
    .filter((value): value is number => value !== null)
    .sort((left, right) => left - right)

  if (minuteMarks.length < 2) return 10

  const diffs: number[] = []
  for (let index = 1; index < minuteMarks.length; index += 1) {
    const diff = minuteMarks[index] - minuteMarks[index - 1]
    if (diff > 0) diffs.push(diff)
  }

  return diffs.length > 0 ? Math.min(...diffs) : 10
}

export function resolveZeroDefectPortalTaktMinutes(query: Record<string, unknown>): 5 | 10 {
  return defaultZeroDefectTaktMinutes(text(query.taktMinutes)) === '5' ? 5 : 10
}

function readZeroDefectTimeBuckets(ttMetrics: RecordValue): ZeroDefectTimeBucket[] {
  const bucketRows = asArray(ttMetrics.timeBuckets)
    .map((row) => {
      const record = asRecord(row)
      const displayColumn = text(record.displayColumn)
      if (!displayColumn) return null
      return {
        startTime: number(record.startTime) ?? 0,
        displayColumn,
      }
    })
    .filter((bucket): bucket is ZeroDefectTimeBucket => bucket !== null)

  if (bucketRows.length > 0) return bucketRows

  const firstProcess = asRecord(asArray(ttMetrics.ttProcesses)[0])
  const cellLabels = asArray(firstProcess.cells)
    .map((cell) => text(asRecord(cell).displayColumn))
    .filter(Boolean)
  if (cellLabels.length > 0) {
    return cellLabels.map((displayColumn) => ({ startTime: 0, displayColumn }))
  }

  const firstDt = asRecord(asArray(ttMetrics.dtProcesses)[0])
  const dtLabels = asArray(firstDt.cells)
    .map((cell) => text(asRecord(cell).displayColumn))
    .filter(Boolean)
  if (dtLabels.length > 0) {
    return dtLabels.map((displayColumn) => ({ startTime: 0, displayColumn }))
  }

  const firstFpy = asRecord(asArray(ttMetrics.fpyProcesses)[0])
  return asArray(firstFpy.cells)
    .map((cell) => text(asRecord(cell).displayColumn))
    .filter(Boolean)
    .map((displayColumn) => ({ startTime: 0, displayColumn }))
}

export function resampleZeroDefectSeries(
  buckets: ZeroDefectTimeBucket[],
  values: number[],
  targetTaktMinutes: 5 | 10,
  aggregation: 'sum' | 'flag' = 'sum',
): { labels: string[]; values: number[] } {
  if (buckets.length === 0) {
    return { labels: [], values: [] }
  }

  const alignedValues = values.slice(0, buckets.length)
  while (alignedValues.length < buckets.length) {
    alignedValues.push(0)
  }

  const nativeInterval = detectZeroDefectBucketIntervalMinutes(buckets)
  if (nativeInterval === targetTaktMinutes) {
    return {
      labels: buckets.map((bucket) => bucket.displayColumn),
      values: alignedValues,
    }
  }

  if (targetTaktMinutes > nativeInterval && targetTaktMinutes % nativeInterval === 0) {
    const mergeFactor = targetTaktMinutes / nativeInterval
    const labels: string[] = []
    const mergedValues: number[] = []

    for (let index = 0; index < buckets.length; index += mergeFactor) {
      const slice = alignedValues.slice(index, index + mergeFactor)
      labels.push(buckets[index]?.displayColumn ?? `#${labels.length + 1}`)
      mergedValues.push(
        aggregation === 'flag'
          ? (slice.some((value) => value === 1) ? 1 : 0)
          : slice.reduce((sum, value) => sum + value, 0),
      )
    }

    return { labels, values: mergedValues }
  }

  return {
    labels: buckets.map((bucket) => bucket.displayColumn),
    values: alignedValues,
  }
}

/** 保留数量空值：全空桶仍为空，合并桶中有数值时只累加有效数量。 */
function resampleZeroDefectQuantitySeries(
  buckets: ZeroDefectTimeBucket[],
  values: Array<number | null>,
  targetTaktMinutes: 5 | 10,
): { labels: string[]; values: Array<number | null> } {
  const quantities = resampleZeroDefectSeries(buckets, values.map((value) => value ?? 0), targetTaktMinutes)
  const present = resampleZeroDefectSeries(buckets, values.map((value) => value === null ? 0 : 1), targetTaktMinutes)
  return {
    labels: quantities.labels,
    values: quantities.values.map((value, index) => present.values[index] > 0 ? value : null),
  }
}

function mapZeroDefectBeatThresholds(thresholds: RecordValue): {
  upph: number
  min: number
  max: number
  large: number
  maxcount: number
  lowerLimit: number
  upperLimit: number
  highestUpperLimit: number
} {
  const upph = number(thresholds.upph) ?? 0
  const min = number(thresholds.min) ?? 0
  const max = number(thresholds.max) ?? 0
  const large = number(thresholds.large) ?? 0
  const maxcount = number(thresholds.maxcount) ?? 1
  return {
    upph,
    min,
    max,
    large,
    maxcount,
    lowerLimit: min,
    upperLimit: max,
    highestUpperLimit: large,
  }
}

function parseIntegerValue(value: unknown): number {
  const numeric = number(value)
  if (numeric !== null) return numeric
  const parsed = Number.parseInt(text(value), 10)
  return Number.isFinite(parsed) ? parsed : 0
}

/** C# GetplanworktimeByMo UPPH column: floor(3600 / (CYCLETIME / maxcount)), raw CYCLETIME. */
function resolveZeroDefectHourlyStandardCapacity(
  overview: RecordValue,
  maxcountFallback = 0,
): number {
  const lineUph = number(overview.lineUph)
  if (lineUph !== null && lineUph > 0) return lineUph

  const cycleSeconds = number(overview.standardCycleSeconds) ?? number(overview.standCycleTime) ?? 0
  const snCount = number(overview.cycleTimeSnCount) ?? maxcountFallback
  if (cycleSeconds > 0 && snCount > 0) {
    return Math.floor((3600 * snCount) / cycleSeconds)
  }

  const mustInput = number(overview.mustInput)
  const workHours = number(overview.workHours)
  if (mustInput !== null && workHours !== null && workHours > 0) {
    return Math.round(mustInput / Math.ceil(workHours))
  }
  return 0
}

/**
 * C# ShowChart: round((LJOUT / maxcount × standcycletime) × 100 / (ceil(workHours) × 3600), 2)
 * standcycletime = raw CYCLETIME; maxcount = GetCycleTimeSNnum (first RCARD group, not MAX).
 */
function resolveZeroDefectUpphPercent(
  overview: RecordValue,
  totalOutput: number,
  maxcountFallback = 0,
): number {
  if (text(overview.upphPercent)) {
    return parsePercentValue(overview.upphPercent)
  }

  const maxcount = number(overview.cycleTimeSnCount) ?? maxcountFallback
  // C# ShowChart uses raw CYCLETIME (standcycletime alias), not floor(CYCLETIME) exported as standCycleTime.
  const standCycleTime =
    number(overview.standardCycleSeconds) ?? number(overview.standCycleTime) ?? 0
  const workHours = number(overview.workHours)

  if (maxcount <= 0 || standCycleTime <= 0 || totalOutput <= 0 || workHours === null || workHours <= 0) {
    return parsePercentValue(overview.upphPercent) ?? 0
  }

  const effectiveHours = Math.ceil(workHours)
  const percent =
    ((totalOutput / maxcount) * standCycleTime * 100) / (effectiveHours * 3600)
  return Math.round(percent * 100) / 100
}

/** C# GetplanworktimeByMo: floor(3600/(floor(CYCLETIME)/maxcount)); mustInput = round(UPPH × ceil(workHours)). */
function resolveZeroDefectMustInput(overview: RecordValue, hourlyStandard: number): number {
  const planUpph =
    hourlyStandard > 0
      ? hourlyStandard
      : number(overview.lineUph) ?? number(overview.upphValue) ?? 0
  const workHours = number(overview.workHours)
  if (planUpph > 0 && workHours !== null && workHours > 0) {
    return Math.round(planUpph * Math.ceil(workHours))
  }
  return number(overview.mustInput) ?? 0
}

function sumZeroDefectHourlyChart(hourlyChart: unknown[], ...keys: string[]): number {
  if (hourlyChart.length === 0) return 0
  return hourlyChart.reduce<number>(
    (sum, row) => sum + readZeroDefectHourlyQty(asRecord(row), ...keys),
    0,
  )
}

function readZeroDefectOverview(summary: RecordValue): RecordValue {
  const nested = asRecord(summary.overview)
  if (firstNumber(nested, 'totalInput', 'mustInput', 'totalOutput') !== null) {
    return nested
  }
  if (firstNumber(summary, 'totalInput', 'mustInput', 'totalOutput') !== null) {
    return summary
  }
  return nested
}

function readZeroDefectOverviewNumber(
  overview: RecordValue,
  summary: RecordValue,
  ...keys: string[]
): number | null {
  return firstNumber(overview, ...keys) ?? firstNumber(summary, ...keys)
}

function readZeroDefectTtSummaryNumber(summary: RecordValue, ...keys: string[]): number {
  return firstNumber(summary, ...keys) ?? 0
}

function readZeroDefectHourlyChart(summary: RecordValue): unknown[] {
  const primary = asArray(summary.hourlyChart)
  if (primary.length > 0) return primary

  // C# ShowChart 返回 chart[]（Tpcode / Inputcounts / Outputcounts），兼容旧字段名。
  const legacyChart = asArray(summary.chart)
  if (legacyChart.length > 0) {
    return legacyChart.map((row) => {
      const record = asRecord(row)
      const bucket = buildZeroDefectInputOutputTimeLabels([record], 10)[0]
        || text(record.bucket ?? record.Tpcode ?? record.tpcode)
      const inputQty = readZeroDefectHourlyQty(record, 'inputQty', 'Inputcounts', 'inputCounts')
      const outputQty = readZeroDefectHourlyQty(record, 'outputQty', 'Outputcounts', 'outputCounts')
      return { bucket, inputQty, outputQty }
    })
  }

  return asArray(summary.chart)
}

/** 将历史快照的小数小时值还原为时钟分钟；7.833333… 表示 7:50，而不是 7:83。 */
function parseZeroDefectDecimalHourToMinutes(value: string): number | null {
  const hourValue = Number(value)
  if (!Number.isFinite(hourValue) || hourValue < 0 || hourValue >= 24) return null

  const totalMinutes = Math.round(hourValue * 60)
  return totalMinutes >= 0 && totalMinutes < 24 * 60 ? totalMinutes : null
}

/** 历史快照中的分钟可为单数字（如 8:0）；统一校验后再按时钟格式显示。 */
function parseZeroDefectClockMinutes(hoursText: string, minutesText: string): number | null {
  const hours = Number(hoursText)
  const minutes = Number(minutesText)
  if (!Number.isInteger(hours) || !Number.isInteger(minutes)
    || hours < 0 || hours >= 24 || minutes < 0 || minutes >= 60) {
    return null
  }
  return hours * 60 + minutes
}

/** 旧 C# 标签只保留整点；分钟须从同一快照的原始时段或班次时段恢复。 */
function parseZeroDefectLegacyHourlyRange(bucket: string): { startHour: number; endHour: number } | null {
  const wholeHourRange = bucket.match(/^(\d{1,2})-(\d{1,2})$/)
    ?? bucket.match(/^(\d{1,2}\.0+)-(\d{1,2}\.0+)$/)
    ?? bucket.match(/^(\d{1,2}):0-(\d{1,2}):0$/)
  if (!wholeHourRange) return null

  const startHour = Number(wholeHourRange[1])
  const endHour = Number(wholeHourRange[2])
  if (!Number.isInteger(startHour) || !Number.isInteger(endHour)
    || startHour < 0 || startHour >= 24 || endHour < 0 || endHour >= 24) {
    return null
  }
  return { startHour, endHour }
}

function parseZeroDefectHourlyBucketSourceStartMinutes(record: RecordValue): number | null {
  const startTime = number(record.startTime)
  if (startTime !== null && startTime >= 100) {
    const hours = Math.floor(startTime / 100)
    const minutes = startTime % 100
    const parsed = parseZeroDefectClockMinutes(String(hours), String(minutes))
    if (parsed !== null) return parsed
  }

  const tpbtime = number(record.Tpbtime ?? record.tpbtime)
  if (tpbtime !== null) {
    if (tpbtime >= 10000) {
      const parsed = parseZeroDefectClockMinutes(
        String(Math.floor(tpbtime / 10000)),
        String(Math.floor((tpbtime % 10000) / 100)),
      )
      if (parsed !== null) return parsed
    }
    if (tpbtime >= 100) {
      const parsed = parseZeroDefectClockMinutes(
        String(Math.floor(tpbtime / 100)),
        String(tpbtime % 100),
      )
      if (parsed !== null) return parsed
    }
  }
  return null
}

/** 解析 hourlyChart 桶起始分钟（H:M / 8-9 / 8.0-9.0 / startTime / Tpbtime）。 */
export function parseZeroDefectHourlyBucketStartMinutes(record: RecordValue): number | null {
  const sourceStart = parseZeroDefectHourlyBucketSourceStartMinutes(record)
  if (sourceStart !== null) return sourceStart

  const bucket = text(record.bucket ?? record.Tpcode ?? record.tpcode)
  const clock = bucket.match(/^(\d{1,2}):(\d{1,2})$/)
  if (clock) return parseZeroDefectClockMinutes(clock[1], clock[2])

  const clockRange = bucket.match(/^(\d{1,2}):(\d{1,2})-(\d{1,2}):(\d{1,2})$/)
  if (clockRange) return parseZeroDefectClockMinutes(clockRange[1], clockRange[2])

  const hourlyRange = bucket.match(/^(\d{1,2})-(\d{1,2})$/)
  if (hourlyRange) return Number(hourlyRange[1]) * 60

  const decimalRange = bucket.match(/^(\d{1,2}\.\d+)-(\d{1,2}\.\d+)$/)
  if (decimalRange) return parseZeroDefectDecimalHourToMinutes(decimalRange[1])

  const decimalHour = bucket.match(/^(\d{1,2}\.\d+)$/)
  if (decimalHour) return parseZeroDefectDecimalHourToMinutes(decimalHour[1])

  return null
}

export function formatZeroDefectClockRange(startMinutes: number, endMinutes: number): string {
  return `${formatMinutesToClockLabel(startMinutes)}-${formatMinutesToClockLabel(endMinutes)}`
}

/** 投入产出图横轴：分钟级区间「起点-终点」，如 8:00-8:05 或 8:00-9:00。 */
export function buildZeroDefectInputOutputTimeLabels(
  hourlyChart: unknown[],
  portalTaktMinutes: 5 | 10 = 10,
  shiftTimeBuckets: unknown[] = [],
): string[] {
  if (hourlyChart.length === 0) return []

  const records = hourlyChart.map((row) => asRecord(row))
  const shiftStartMinutes = shiftTimeBuckets
    .map((row) => parseZeroDefectHourlyBucketSourceStartMinutes(asRecord(row)))
    .find((value): value is number => value !== null) ?? null
  const starts = records.map((record) => {
    const sourceStart = parseZeroDefectHourlyBucketSourceStartMinutes(record)
    if (sourceStart !== null) return sourceStart

    const legacyRange = parseZeroDefectLegacyHourlyRange(text(record.bucket ?? record.Tpcode ?? record.tpcode))
    if (legacyRange && shiftStartMinutes !== null) {
      return legacyRange.startHour * 60 + (shiftStartMinutes % 60)
    }
    return parseZeroDefectHourlyBucketStartMinutes(record)
  })

  return starts.map((start, index) => {
    const record = records[index]
    if (start === null) {
      const bucket = text(record.bucket ?? record.Tpcode ?? record.tpcode)
      return bucket || `#${index + 1}`
    }

    const bucket = text(record.bucket ?? record.Tpcode ?? record.tpcode)
    const sourceStart = parseZeroDefectHourlyBucketSourceStartMinutes(record)
    const legacyRange = parseZeroDefectLegacyHourlyRange(bucket)
    if (legacyRange && (sourceStart !== null || shiftStartMinutes !== null)) {
      const rawDuration = (legacyRange.endHour - legacyRange.startHour + 24) % 24
      const duration = rawDuration > 0 ? rawDuration * 60 : 60
      return formatZeroDefectClockRange(start, start + duration)
    }

    const clockRange = bucket.match(/^(\d{1,2}):(\d{1,2})-(\d{1,2}):(\d{1,2})$/)
    if (clockRange) {
      const end = parseZeroDefectClockMinutes(clockRange[3], clockRange[4])
      if (end !== null) return formatZeroDefectClockRange(start, end)
    }

    const hourlyRange = bucket.match(/^(\d{1,2})-(\d{1,2})$/)
    if (hourlyRange) {
      return formatZeroDefectClockRange(start, Number(hourlyRange[2]) * 60)
    }

    const decimalRange = bucket.match(/^(\d{1,2}\.\d+)-(\d{1,2}\.\d+)$/)
    if (decimalRange) {
      const end = parseZeroDefectDecimalHourToMinutes(decimalRange[2])
      if (end !== null) return formatZeroDefectClockRange(start, end)
    }

    const nextStart = starts[index + 1]
    if (nextStart !== null && nextStart > start) {
      return formatZeroDefectClockRange(start, nextStart)
    }

    return formatZeroDefectClockRange(start, start + portalTaktMinutes)
  })
}

/** @deprecated 仅保留起始时刻；投入产出图请用 buildZeroDefectInputOutputTimeLabels。 */
export function normalizeZeroDefectHourlyBucketLabel(record: RecordValue): string {
  const start = parseZeroDefectHourlyBucketStartMinutes(record)
  if (start !== null) return formatMinutesToClockLabel(start)
  return text(record.bucket ?? record.Tpcode ?? record.tpcode)
}

/**
 * C# ShowChart：LJINPUT/LJOUT = 小时柱图各桶求和；mustInput = round(UPPH × ceil(workHours))；
 * GAP = 累计 − mustInput（产出 GAP 同样减 mustInput）。
 */
function resolveZeroDefectStatistics(
  overview: RecordValue,
  summary: RecordValue,
  hourlyChart: unknown[],
  maxcountFallback = 0,
): {
  totalInput: number
  totalOutput: number
  mustInput: number
  inputGap: number
  outputGap: number
} {
  const hourlyInput = sumZeroDefectHourlyChart(hourlyChart, 'inputQty', 'Inputcounts', 'inputCounts')
  const hourlyOutput = sumZeroDefectHourlyChart(hourlyChart, 'outputQty', 'Outputcounts', 'outputCounts')

  const totalInput =
    readZeroDefectOverviewNumber(overview, summary, 'totalInput', 'LJINPUT')
    ?? (hourlyInput > 0 ? hourlyInput : 0)
  const totalOutput =
    readZeroDefectOverviewNumber(overview, summary, 'totalOutput', 'LJOUT')
    ?? (hourlyOutput > 0 ? hourlyOutput : 0)

  const hourlyStandard = resolveZeroDefectHourlyStandardCapacity(overview, maxcountFallback)
  const mustInput =
    readZeroDefectOverviewNumber(overview, summary, 'mustInput')
    ?? resolveZeroDefectMustInput(overview, hourlyStandard)

  const inputGap =
    readZeroDefectOverviewNumber(overview, summary, 'mustInputGap', 'inputGap')
    ?? totalInput - mustInput
  const outputGap =
    readZeroDefectOverviewNumber(overview, summary, 'mustOutputGap', 'outputGap')
    ?? totalOutput - mustInput

  return {
    totalInput,
    totalOutput,
    mustInput,
    inputGap,
    outputGap,
  }
}

function readZeroDefectHourlyQty(row: RecordValue, ...keys: string[]): number {
  for (const key of keys) {
    const value = number(row[key])
    if (value !== null) return value
  }
  return 0
}

function resolveZeroDefectChartStandardLine(overview: RecordValue, maxcountFallback = 0): number {
  return resolveZeroDefectHourlyStandardCapacity(overview, maxcountFallback)
}

/** 投入产出图：总时 = 小时桶数；达成时 = 投入 ≥ 小时标准产能 的桶数（与 C# 柱图「标准」参考线一致）。 */
function computeZeroDefectHourlyAchievementStats(
  hourlyChart: unknown[],
  hourlyStandard: number,
): { achievementLine: number; totalBlocks: number } {
  if (hourlyChart.length === 0) {
    return { achievementLine: 0, totalBlocks: 0 }
  }
  const rows = hourlyChart.map((row) => asRecord(row))
  const totalBlocks = rows.length
  if (hourlyStandard <= 0) {
    return { achievementLine: 0, totalBlocks }
  }
  const achievementLine = rows.filter((row) => {
    const inputQty = readZeroDefectHourlyQty(row, 'inputQty', 'input', 'Inputcounts', 'inputCounts')
    return inputQty >= hourlyStandard
  }).length
  return { achievementLine, totalBlocks }
}

function computeZeroDefectTtSlotThresholds(
  standCycleTime: number,
  taktMinutes: number,
  backendThresholds: RecordValue,
): { standardValue: number; offline: number; online: number } {
  if (standCycleTime <= 0 || taktMinutes <= 0) {
    return {
      standardValue: number(backendThresholds.upph) ?? 0,
      offline: number(backendThresholds.min) ?? 0,
      online: number(backendThresholds.max) ?? 0,
    }
  }
  const upTakt = Math.floor(3600 / standCycleTime / 60 * taktMinutes)
  let min = upTakt
  let max = upTakt + 1
  if (upTakt > 20) {
    min = upTakt - 1
  }
  if (upTakt > 50) {
    min = upTakt - 2
    max = upTakt + 2
  }
  if (upTakt > 100) {
    min = upTakt - 5
    max = upTakt + 5
  }
  return { standardValue: upTakt, offline: min, online: max }
}

function readZeroDefectRepairTimelyRate(overview: RecordValue): number | null {
  const direct = number(overview.repairTimelyRate ?? overview.repairTimelyRatePercent)
  if (direct !== null) return direct
  const percentText = text(overview.repairTimelyRatePercent)
  if (!percentText) return null
  return parsePercentValue(percentText)
}

/** C# Index.cshtml #jp：floor(CYCLETIME) / maxcount，单位秒（标签「节拍(S)」）。与 Portal taktMinutes（TT 明细桶宽）无关。 */
function resolveZeroDefectProductBeatSeconds(overview: RecordValue): number {
  const snCount = number(overview.cycleTimeSnCount) ?? 0
  if (snCount <= 0) return 0
  const standCycleTime = number(overview.standCycleTime) ?? number(overview.standardCycleSeconds) ?? 0
  if (standCycleTime > 0) {
    return Math.floor(standCycleTime / snCount)
  }
  return 0
}

export function mapZeroDefectSummaryToViewModel(
  envelope: RecordValue,
  summary: RecordValue,
  query: Record<string, unknown>,
): ZeroDefectViewModel {
  const overview = readZeroDefectOverview(summary)
  const hourlyChart = readZeroDefectHourlyChart(summary)
  const ttMetrics = asRecord(summary.ttMetrics)
  const thresholds = asRecord(ttMetrics.thresholds)
  const ttSummary = asRecord(ttMetrics.summary)
  const moList = asArray(ttMetrics.moList)
  const anchorMoCode = text(overview.mocode)
  const anchorMo =
    moList.map(asRecord).find((row) => text(row.mocode) === anchorMoCode) ?? asRecord(moList[0])
  const selectedLine = text(query.line || query.sscode || query.lineCode)
  const lineCode = selectedLine || text(overview.sscode)
  const portalTaktMinutes = resolveZeroDefectPortalTaktMinutes(query)
  const timeBuckets = readZeroDefectTimeBuckets(ttMetrics)
  const tableBucketLabels = resampleZeroDefectSeries(
    timeBuckets,
    new Array(timeBuckets.length).fill(0),
    portalTaktMinutes,
  ).labels
  const beatThresholds = mapZeroDefectBeatThresholds(thresholds)

  const beatAchievementData = asArray(ttMetrics.ttProcesses).map((row) => {
    const record = asRecord(row)
    const cells = asArray(record.cells)
    const passNums = mapZeroDefectCellPassNums(cells)
    const goodQuantities = mapZeroDefectCellGoodQuantities(cells)
    const maintenanceTimes = mapZeroDefectCellMaintenanceFlags(cells)
    const resampled = resampleZeroDefectSeries(timeBuckets, passNums, portalTaktMinutes)
    const resampledGoodQuantities = resampleZeroDefectQuantitySeries(timeBuckets, goodQuantities, portalTaktMinutes)
    const resampledMaintenanceTimes = resampleZeroDefectSeries(timeBuckets, maintenanceTimes, portalTaktMinutes, 'flag')
    const rowStats = computeZeroDefectBeatRowStatsCSharp(resampled.values, beatThresholds)
    const backendAchievementPercent = text(record.achievementPercent)
    return {
      station: text(record.opcode),
      // The snapshot assembler is the C#-aligned source of truth. Recalculate
      // only for an older snapshot that does not yet expose these row metrics.
      redLightCount: number(record.redCount) ?? rowStats.redCount,
      yellowLightCount: number(record.yellowCount) ?? rowStats.yellowCount,
      greenLightCount: number(record.greenCount) ?? rowStats.greenCount,
      achievementRate: backendAchievementPercent
        ? parsePercentValue(backendAchievementPercent)
        : rowStats.achievementRate,
      rates: resampledGoodQuantities.values,
      goodQuantities: resampledGoodQuantities.values,
      maintenanceTimes: resampledMaintenanceTimes.values,
      counts: resampled.values,
    }
  })

  const dtWorkOrderData = asArray(ttMetrics.dtProcesses).map((row) => {
    const record = asRecord(row)
    const cells = asArray(record.cells)
    const lossCounts = cells.map((cell) => number(asRecord(cell).passNum))
    const maintenanceTimes = mapZeroDefectCellMaintenanceFlags(cells)
    const resampled = resampleZeroDefectQuantitySeries(timeBuckets, lossCounts, portalTaktMinutes)
    const resampledMaintenanceTimes = resampleZeroDefectSeries(timeBuckets, maintenanceTimes, portalTaktMinutes, 'flag')
    return {
      station: text(record.opcode),
      monitoringEquipment: text(record.monitorDevice),
      lossCount: number(record.lossQty) ?? resampled.values.reduce<number>((sum, value) => sum + (value ?? 0), 0),
      dtRate: parsePercentValue(record.dtPercent),
      counts: resampled.values,
      maintenanceTimes: resampledMaintenanceTimes.values,
    }
  })

  const firstPassDefectData = asArray(ttMetrics.fpyProcesses).map((row) => {
    const record = asRecord(row)
    const cells = asArray(record.cells)
    const defectCounts = cells.map((cell) => number(asRecord(cell).passNum))
    const maintenanceTimes = mapZeroDefectCellMaintenanceFlags(cells)
    const resampled = resampleZeroDefectQuantitySeries(timeBuckets, defectCounts, portalTaktMinutes)
    const resampledMaintenanceTimes = resampleZeroDefectSeries(timeBuckets, maintenanceTimes, portalTaktMinutes, 'flag')
    const defectCount = number(record.defectQty) ?? 0
    const fty = parsePercentValue(record.ftyPercent)
    return {
      station: text(record.opcode),
      counts: resampled.values,
      maintenanceTimes: resampledMaintenanceTimes.values,
      defectQty: defectCount,
      defectCount,
      ftyPercent: fty,
      fty,
    }
  })

  const inputSeries = hourlyChart.map((row) =>
    readZeroDefectHourlyQty(asRecord(row), 'inputQty', 'Inputcounts', 'inputCounts'),
  )
  const outputSeries = hourlyChart.map((row) =>
    readZeroDefectHourlyQty(asRecord(row), 'outputQty', 'Outputcounts', 'outputCounts'),
  )
  const timeLabels = buildZeroDefectInputOutputTimeLabels(
    hourlyChart,
    portalTaktMinutes,
    asArray(ttMetrics.timeBuckets),
  )
  const standCycleTime = number(overview.standCycleTime) ?? number(overview.standardCycleSeconds) ?? 0
  const ttSlotThresholds =
    beatThresholds.upph > 0
      ? {
          standardValue: beatThresholds.upph,
          offline: beatThresholds.min,
          online: beatThresholds.max,
        }
      : computeZeroDefectTtSlotThresholds(standCycleTime, portalTaktMinutes, thresholds)
  const upphValue = number(overview.upphValue) ?? 0
  const maxcountFallback = number(thresholds.maxcount) ?? 0
  const stats = resolveZeroDefectStatistics(overview, summary, hourlyChart, maxcountFallback)
  const hourlyStandard = resolveZeroDefectHourlyStandardCapacity(overview, maxcountFallback)
  const chartStandardLine = resolveZeroDefectChartStandardLine(overview, maxcountFallback)
  const hourlyAchievement = computeZeroDefectHourlyAchievementStats(hourlyChart, chartStandardLine)
  const repairTimelyRate = readZeroDefectRepairTimelyRate(overview)
  const productBeatSeconds = resolveZeroDefectProductBeatSeconds(overview)
  const manCountDirect = number(overview.manCountDirect) ?? 0
  const stdOutput = number(overview.stdOutput) ?? 0
  const standCycleTimeForBubble =
    number(overview.standCycleTime) ?? number(overview.standardCycleSeconds) ?? 0

  const view: ZeroDefectViewModel = {
    sourceUpdatedAt: firstText(overview, 'sourceUpdatedAt') || sourceUpdatedAt(envelope, overview),
    topInfo: {
      // C# ZEROKANBAN 顶部“机型”等价于项目，来源为 TBLITEM.MAT_PROJECT。
      // itemName 仅兼容尚未发布 project 字段的旧快照；不得回退到 lineName。
      model: firstText(anchorMo, 'project', 'itemName'),
      materialNo: text(anchorMo.itemCode),
      workOrderNo: anchorMoCode,
      line: lineCode,
    },
    bubbleMetrics: {
      beat: productBeatSeconds,
      standardManpower: manCountDirect,
      uph: hourlyStandard,
      upph: upphValue,
      chartStandardLine,
      standardHours: stdOutput > 0 ? stdOutput : Math.round(standCycleTimeForBubble),
    },
    statisticsData: {
      cumulativeMustInput: stats.mustInput,
      cumulativeInputPerson: stats.mustInput,
      cumulativeInput: stats.totalInput,
      cumulativeInputGap: stats.inputGap,
      workOrderAchievementRate:
        number(overview.achievementRatePercent) ??
        parsePercentValue(anchorMo.achievementRatePercent) ??
        0,
      cumulativeCapacity: stats.mustInput,
      cumulativeOutput: stats.totalOutput,
      cumulativeOutputGap: stats.outputGap,
      uphAchievementRate: resolveZeroDefectUpphPercent(overview, stats.totalOutput, maxcountFallback),
      upphAchievementRate: resolveZeroDefectUpphPercent(overview, stats.totalOutput, maxcountFallback),
    },
    inputOutputData: {
      times: timeLabels,
      input: inputSeries,
      output: outputSeries,
    },
    metricsData: {
      currentShiftBeatRate: parsePercentValue(ttSummary.avge),
      currentShiftFty: parsePercentValue(ttSummary.sumFty),
      currentShiftDefectCount: readZeroDefectTtSummaryNumber(ttSummary, 'ngqty', 'ngQty', 'NGQTY'),
      currentShiftBeatTotal: readZeroDefectTtSummaryNumber(ttSummary, 'sumok', 'sumOk', 'SUMOK'),
      currentShiftBeat达标Count: readZeroDefectTtSummaryNumber(ttSummary, 'lxok', 'lxOk', 'LXOK'),
      currentShiftDtMra: parsePercentValue(ttSummary.dtmax),
      currentShiftCqy: parsePercentValue(ttSummary.cqy),
      currentShiftCoy: parsePercentValue(ttSummary.cqy),
      currentShiftLossBlocks: readZeroDefectTtSummaryNumber(ttSummary, 'sumdt', 'sumDt', 'SUMDT'),
      smallLineBeatRate: repairTimelyRate ?? 0,
      achievementLine: hourlyAchievement.achievementLine,
      totalBlocks: hourlyAchievement.totalBlocks,
      standardValue: ttSlotThresholds.standardValue,
      offline: ttSlotThresholds.offline,
      online: ttSlotThresholds.online,
    },
    beatAchievementData,
    dtWorkOrderData,
    firstPassDefectData,
    tableBucketLabels,
    thresholds: {
      beat: beatThresholds,
      dt: {},
      // ⚠️ 后端**不下发**一次不良（FPY）的阈值：`TtThresholds` 只有节拍/DT 的 upph/max/min/large。
      // 这里取**蓝图 `(蓝图)/ZeroDefectDashboard.vue:302` 的默认值**，不是本仓自创；
      // 业务给出真实「不良下限/上限/最高上限」后把它接到快照字段上即可。
      // （历史值 `{0,1,2}` 会让「不良 < 下限 → 深绿」永远不触发，等于丢掉一档，已废弃。）
      defect: { lowerLimit: 2, upperLimit: 5, highestUpperLimit: 10 },
    },
  }
  if (overview.calculationBasis === 'NANCHANG_SQL_20260910') {
    // G/F values can be NULL. Do not reconstruct them with legacy formulas or chart-only totals.
    const pct = (value: unknown) => value == null || text(value) === '%' ? null : parsePercentValue(value)
    Object.assign(view.bubbleMetrics!, {
      beat: number(overview.standCycleTime), standardManpower: number(overview.manCountDirect),
      uph: number(overview.lineUph), upph: number(overview.upphValue),
      chartStandardLine: number(overview.lineUph), standardHours: number(overview.stdOutput),
    })
    Object.assign(view.statisticsData!, {
      cumulativeMustInput: number(overview.mustInput), cumulativeInputPerson: number(overview.mustInput),
      cumulativeInput: number(overview.totalInput), cumulativeInputGap: number(overview.mustInputGap),
      cumulativeCapacity: number(overview.mustOutput), cumulativeOutput: number(overview.totalOutput),
      cumulativeOutputGap: number(overview.mustOutputGap),
      workOrderAchievementRate: number(overview.achievementRatePercent),
      uphAchievementRate: pct(overview.upphPercent), upphAchievementRate: pct(overview.upphPercent),
    })
    Object.assign(view.metricsData!, {
      achievementLine: number(overview.achieveHourCount), totalBlocks: number(overview.totalHourCount),
      smallLineBeatRate: number(overview.repairTimelyRate),
      standardValue: number(thresholds.upph), offline: number(thresholds.min), online: number(thresholds.max),
      currentShiftBeatRate: pct(ttSummary.avge), currentShiftFty: pct(ttSummary.sumFty),
      currentShiftDtMra: pct(ttSummary.dtmax), currentShiftCqy: pct(ttSummary.cqy), currentShiftCoy: pct(ttSummary.cqy),
      currentShiftDefectCount: number(ttSummary.ngqty), currentShiftBeatTotal: number(ttSummary.sumok),
      currentShiftBeat达标Count: number(ttSummary.lxok), currentShiftLossBlocks: number(ttSummary.sumdt),
    })
    ;(view.dtWorkOrderData as Array<RecordValue>).forEach((row, i) => {
      row.dtRate = pct(asRecord(asArray(ttMetrics.dtProcesses)[i]).dtPercent)
    })
  }
  return view
}

export async function fetchZeroDefectSnapshot(
  query: Record<string, unknown> = {},
  refreshOptions: DashboardSnapshotFetchOptions = {},
): Promise<DashboardSnapshotResult<ZeroDefectViewModel>> {
  const dashboardCode = 'ZERO_DEFECT'
  const routes = getCachedDashboardRoutes('zero_defect') as ZeroDefectRouteRecord[]
  const routeId = routes.length > 0
    ? resolveZeroDefectRouteId(routes, query)
    : text(query.routeId)
  if (!routeId) {
    return invalidResponse<ZeroDefectViewModel>(
      'ZERO_DEFECT 需要由 Portal 解析的 routeId（请选择基地、制造部与线体）',
    )
  }
  // `defaultZeroDefectTaktMinutes` supplies the URL/query representation
  // ("5" | "10"); comparison with parsed bucket spacing must stay numeric.
  const taktMinutes = defaultZeroDefectTaktMinutes(text(query.taktMinutes))
  const requestedTaktMinutes = resolveZeroDefectPortalTaktMinutes(query)
  let raw: DashboardSnapshotResult<RecordValue>
  try {
    raw = await loadRawSnapshot(dashboardCode, query, routeId, {
      ...refreshOptions,
      queryParams: {
        ...(refreshOptions.queryParams ?? {}),
        taktMinutes,
      },
    })
  } catch (error) {
    return invalidResponse<ZeroDefectViewModel>(error instanceof Error ? error.message : '路由解析失败', -1)
  }
  if (!raw.data) return { ...raw, data: null }

  const envelope = unwrapSnapshot(raw.data)
  const summary = readZeroDefectSummary(envelope)
  if (Object.keys(summary).length === 0) {
    return invalidResponse('ZERO_DEFECT 快照缺少 components.summary')
  }
  const nativeBuckets = readZeroDefectTimeBuckets(asRecord(summary.ttMetrics))
  const nativeInterval = nativeBuckets.length >= 2
    ? detectZeroDefectBucketIntervalMinutes(nativeBuckets)
    : requestedTaktMinutes
  if (nativeInterval !== requestedTaktMinutes) {
    return invalidResponse(
      `ZERO_DEFECT 请求 ${taktMinutes} 分钟快照，但缓存返回 ${nativeInterval} 分钟数据；正在等待原生时段快照`,
      503,
    )
  }

  return {
    ...raw,
    data: mapZeroDefectSummaryToViewModel(envelope, summary, query),
  }
}

export type { SmtRepairWorkOrderViewModel }

export async function fetchSmtRepairWorkOrderSnapshot(
  query: Record<string, unknown> = {},
  options: DashboardSnapshotFetchOptions = {},
): Promise<DashboardSnapshotResult<SmtRepairWorkOrderViewModel>> {
  const routeId = text(query.routeId)
  if (!routeId) {
    return invalidResponse<SmtRepairWorkOrderViewModel>('SMT_REPAIR_WORK_ORDER 需要由 Portal 解析的 routeId')
  }

  if (isSmtRepairWorkOrderWorkshopInvalid(query)) {
    return invalidResponse<SmtRepairWorkOrderViewModel>(
      '所选车间已不在当前账套的维修车间目录中，请重新选择',
      400,
    )
  }
  const routes = getCachedDashboardRoutes('smt_repair_workorder')
  const segcode = resolveSmtRepairWorkOrderSegcode(query, routes)
  const projectRaw = text(query.project ?? query.projectCode)
  const projectSelections = splitSmtRepairFilterSelection(projectRaw)
  // The snapshot API accepts one project; multi-select is filtered locally from the full snapshot.
  const projectCode = projectSelections.length === 1 ? projectSelections[0] : ''
  const queryParams: Record<string, string | undefined> = {}
  if (segcode) queryParams.segcode = segcode
  if (projectCode) queryParams.projectCode = projectCode

  const raw = await fetchDashboardSnapshot<RecordValue>(
    'SMT_REPAIR_WORK_ORDER',
    routeId,
    { ...options, ...(Object.keys(queryParams).length > 0 ? { queryParams } : {}) },
  )
  if (!raw.data) return { ...raw, data: null }

  try {
    return {
      ...raw,
      data: mapSmtRepairWorkOrderSnapshot(raw.data),
    }
  } catch (error) {
    return invalidResponse<SmtRepairWorkOrderViewModel>(
      error instanceof Error ? error.message : 'SMT_REPAIR_WORK_ORDER 快照解析失败',
    )
  }
}

export async function fetchMotherboardRepairSnapshot(
  query: Record<string, unknown> = {},
  options: DashboardSnapshotFetchOptions = {},
): Promise<DashboardSnapshotResult<MainboardRepairViewModel>> {
  const routeId = text(query.routeId)
  if (!routeId) {
    return invalidResponse<MainboardRepairViewModel>('SMT_MAINBOARD_REPAIR 需要由 Portal 解析的 routeId')
  }

  const segcode = resolveMainboardRepairSegcode(query)
  const projectRaw = text(query.project ?? query.projectCode)
  const projectCode = isMainboardRepairAllProject(projectRaw) ? '' : projectRaw
  const queryParams: Record<string, string | undefined> = {}
  if (segcode) queryParams.segcode = segcode
  if (projectCode) queryParams.projectCode = projectCode

  const raw = await fetchDashboardSnapshot<RecordValue>(
    'SMT_MAINBOARD_REPAIR',
    routeId,
    { ...options, ...(Object.keys(queryParams).length > 0 ? { queryParams } : {}) },
  )
  if (!raw.data) return { ...raw, data: null }

  const mapped = mapMainboardRepairSnapshot(raw.data)
  if (!mapped.ok) {
    return invalidResponse<MainboardRepairViewModel>(mapped.message)
  }
  return { ...raw, data: mapped.data }
}

export async function fetchPersonnelQualificationSnapshot(
  query: Record<string, unknown> = {},
  options: DashboardSnapshotFetchOptions = {},
): Promise<DashboardSnapshotResult<PersonnelQualificationViewModel>> {
  const dashboardCode = 'ZERO_DEFECT_STAFF_QUALIFICATION'
  const routeId = text(query.routeId)
  if (!routeId) {
    return invalidResponse<PersonnelQualificationViewModel>(
      '人员资质看板需要 Portal 解析的 routeId（请选择基地与线体，且线体需在 KBN-07 路由目录中）',
    )
  }
  let raw: DashboardSnapshotResult<RecordValue>
  try {
    raw = await loadRawSnapshot(dashboardCode, query, routeId, options)
  } catch (error) {
    return invalidResponse<PersonnelQualificationViewModel>(
      error instanceof Error ? error.message : '路由解析失败',
      -1,
    )
  }
  if (!raw.data) return { ...raw, data: null }

  const envelope = unwrapSnapshot(raw.data)
  const lineStaffs = component(envelope, 'lineStaffs')
  if (lineStaffs.personnel !== undefined && !Array.isArray(lineStaffs.personnel)) {
    return invalidResponse('ZERO_DEFECT_STAFF_QUALIFICATION 快照 components.lineStaffs.personnel 格式无效')
  }

  return {
    ...raw,
    data: mapStaffQualificationLineStaffs(lineStaffs, envelope),
  }
}

export interface KeyPersonnelAttendanceLineItem {
  lineName: string
  required: number
  actual: number
  difference: number
  attendanceRate: number
  processSection?: string
  /** TBLSEG workshop description of this line, used to scope process-section candidates. */
  workshop?: string
}

export interface KeyPersonnelAttendanceViewModel {
  sourceUpdatedAt?: string
  manufacturingDept?: string
  /** Business date actually covered by this snapshot scope (AUTO routes may differ from config). */
  businessDate?: string
  lineAttendanceData: KeyPersonnelAttendanceLineItem[]
}

function keyPersonnelAttendanceBusinessDate(scope: RecordValue): string {
  const iso = firstText(scope, 'businessDate', 'business_date')
  const match = iso.match(/^(\d{4})-(\d{2})-(\d{2})/)
  if (match) return `${match[1]}-${match[2]}-${match[3]}`
  const digits = firstText(scope, 'businessDateInt', 'business_date_int').replace(/\D/g, '')
  if (digits.length === 8) return `${digits.slice(0, 4)}-${digits.slice(4, 6)}-${digits.slice(6, 8)}`
  return ''
}

function mapKeyPersonnelAttendanceLines(rows: RecordValue[]): KeyPersonnelAttendanceLineItem[] {
  return rows.flatMap((row) => {
    const lineName = firstText(row, 'lineCode', 'lineName', 'line', 'sscode')
    if (!lineName) return []
    const rawRequired = firstNumber(row, 'requiredHeadcount', 'required', 'headcountRequired')
    const rawActual = firstNumber(row, 'actualHeadcount', 'actual', 'headcountActual')
    const required = rawRequired ?? 0
    const actual = rawActual ?? 0
    const difference = firstNumber(row, 'headcountGap', 'difference', 'gap')
      ?? (actual - required)
    const attendanceRate = normalizeKeyPersonnelAttendanceRate(
      row.attendanceRate ?? row.attendance_rate ?? row.rate,
      rawActual,
      rawRequired,
    )
    return [{
      lineName,
      required,
      actual,
      difference,
      attendanceRate,
      processSection: firstText(row, 'processSection', 'process_section', 'segcode') || undefined,
      workshop: firstText(row, 'workshop', 'workshopName', 'segDesc') || undefined,
    }]
  })
}

export async function fetchKeyPersonnelAttendanceSnapshot(
  query: Record<string, unknown> = {},
  options: DashboardSnapshotFetchOptions = {},
): Promise<DashboardSnapshotResult<KeyPersonnelAttendanceViewModel>> {
  const dashboardCode = 'KEY_POSITION_ATTENDANCE'
  const routeId = text(query.routeId)
  if (!routeId) {
    return invalidResponse<KeyPersonnelAttendanceViewModel>(
      'KEY_POSITION_ATTENDANCE 需要由 Portal 解析的 routeId',
    )
  }

  const raw = await fetchDashboardSnapshot<RecordValue>(dashboardCode, routeId, options)
  if (!raw.data) return { ...raw, data: null }

  const envelope = unwrapSnapshot(raw.data)
  const lineAttendance = component(envelope, 'lineAttendance')
  const lines = asArray(lineAttendance.lines)
  if (!Array.isArray(lineAttendance.lines)) {
    return invalidResponse('KEY_POSITION_ATTENDANCE 快照缺少 components.lineAttendance.lines')
  }

  const scope = asRecord(lineAttendance.scope)
  const manufacturingDept = firstText(scope, 'mfgDeptName', 'departmentName', 'bigsscode')
  const businessDate = keyPersonnelAttendanceBusinessDate(scope)

  return {
    ...raw,
    data: {
      sourceUpdatedAt: sourceUpdatedAt(envelope, lineAttendance),
      manufacturingDept: manufacturingDept || undefined,
      businessDate: businessDate || undefined,
      lineAttendanceData: mapKeyPersonnelAttendanceLines(lines),
    },
  }
}
