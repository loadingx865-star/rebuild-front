/**
 * KBN-13 HMI 在制工单快照 → ReferenceWorkOrderBoard 数据契约。
 */

import { unwrapHmiWorkOrderSnapshotPayload } from './kbn13HmiWorkOrderPortalSnapshot'
import { SHANGHAI_TIME_ZONE } from '@/utils/formatDashboardLoadTime'

type RecordValue = Record<string, unknown>

const REAL_HMI_SMT_ROW_MARKER: unique symbol = Symbol('real-hmi-smt-row')

type MarkedHmiSmtRow = ReferenceWorkOrderRow & {
  [REAL_HMI_SMT_ROW_MARKER]?: true
}

export type ReferenceWorkOrderRow = {
  project: string
  workOrderNo: string
  materialNo: string
  line: string
  orderQty: number
  completedQty: number
  remainingQty: number
  notInputQty: number
  scrapQty: number
  disassemblyQty: number
  executionHours: number
  erpRemainingQty?: number
  mesRemainingQty?: number
  fullMaterialNo?: string
  headMaterialNo?: string
  inputQty?: number
  mesCompletedQty?: number
  erpCompletedQty?: number
  closeNode?: string
  appearance1Qty?: number
  assemblyWipQty?: number
  appearance2Qty?: number
  workOrderWipQty?: number
  defectQty?: number
  orderType?: 'normal' | 'rework'
}

export type NormalWorkOrderSummaryRow = {
  project: string
  defect: number
  /** 工单条数（旧口径；明细行数）。 */
  orderCount: number
  /**
   * C# `HMIWorkOrder_ViewBoard.js` 的「工单数量」列取 `INPUTQTY`（投入数量合计），
   * 不是工单条数。后端快照的 `summaryByWorkshop.normal[].inputQty` 原样带到此字段。
   */
  inputQty?: number
  completedCount: number
  unfinishedCount: number
}

export type ReworkWorkOrderSummaryRow = {
  project: string
  /** 工单条数（旧口径；明细行数）。 */
  orderCount: number
  /** C# 返工汇总「工单数量」列取 `INPUTQTY`。 */
  inputQty?: number
  completedCount: number
  unfinishedCount: number
}

export type HmiWorkOrderBoardPayload = {
  rows: ReferenceWorkOrderRow[]
  normalSummaryData: NormalWorkOrderSummaryRow[]
  reworkSummaryData: ReworkWorkOrderSummaryRow[]
}

export type HmiWorkOrderViewModel = {
  sourceUpdatedAt?: string
  boardPayload: HmiWorkOrderBoardPayload
}

function asRecord(value: unknown): RecordValue {
  return value && typeof value === 'object' ? (value as RecordValue) : {}
}

function asArray(value: unknown): RecordValue[] {
  return Array.isArray(value) ? value.filter((item): item is RecordValue => Boolean(item && typeof item === 'object')) : []
}

function text(value: unknown): string {
  return typeof value === 'string' || typeof value === 'number' ? String(value).trim() : ''
}

function normalized(value: unknown): string {
  return text(value).toLowerCase()
}

type SscodeScope = {
  present: boolean
  values: string[]
}

function querySscodeValues(query: Record<string, unknown>): SscodeScope {
  const key = Object.prototype.hasOwnProperty.call(query, 'SSCODE')
    ? 'SSCODE'
    : Object.prototype.hasOwnProperty.call(query, 'sscode')
      ? 'sscode'
      : null
  if (!key) return { present: false, values: [] }
  const raw = query[key]
  if (typeof raw !== 'string' || raw.length === 0) return { present: true, values: [] }
  return { present: true, values: raw.split(',') }
}

function rawRowMatchesSscodeScope(row: RecordValue, scope: SscodeScope): boolean {
  return scope.values.some((value) => row.sscode === value)
}

function workshopSscodeSet(entry: RecordValue): string[] {
  const raw = entry.sscodeSet ?? entry.sscodes
  return Array.isArray(raw)
    ? raw.map((value) => text(value)).filter((value) => value.length > 0)
    : []
}

function sameSscodeSet(left: readonly string[], right: readonly string[]): boolean {
  if (left.length !== right.length) return false
  const leftSet = new Set(left)
  return right.every((code) => leftSet.has(code))
}

/**
 * C# 在选定车间后只按该车间的 SSCODE 列表取数（`HMIWorkOrder_ViewBoard.js` 的
 * `GetWorkOrderData`/`GetTimelyData` 都只传 `loginInfo.SSCODE`）。一个 KBN-13 路由
 * 覆盖工厂/制程段下的多个车间，所以后端按 `bigsscode` 发布逐车间块；这里优先按
 * Portal 回传的 `bigsscode` 选中，其次按完整 SSCODE 列表匹配。
 * 返回 null 表示当前请求没有可唯一确定的车间，沿用路由级数据。
 */
function selectWorkshopEntry(
  entries: readonly RecordValue[],
  query: Record<string, unknown>,
): RecordValue | null {
  if (entries.length === 0) return null
  const bigsscode = text(query.bigsscode)
  if (bigsscode) {
    const exact = entries.find((entry) => text(entry.bigsscode) === bigsscode)
    if (exact) return exact
  }
  const scope = querySscodeValues(query)
  if (!scope.present) return null
  const wanted = Array.from(new Set(scope.values.map((value) => value.trim()).filter(Boolean)))
  if (wanted.length === 0) return null
  const exact = entries.find((entry) => sameSscodeSet(workshopSscodeSet(entry), wanted))
  if (exact) return exact
  // C# 的车间选择是一对一 PARAMCODE；若上游只给出部分线体，仍归到包含这些线体的车间。
  return entries.find((entry) => {
    const codes = new Set(workshopSscodeSet(entry))
    return codes.size > 0 && wanted.every((code) => codes.has(code))
  }) ?? null
}

/** 当前请求对应车间的及时率矩阵；旧快照或未选车间时返回 null（回退路由级）。 */
export function selectHmiTimelyRate(
  body: RecordValue,
  query: Record<string, unknown>,
): RecordValue | null {
  const entry = selectWorkshopEntry(asArray(body.timelyRateByWorkshop), query)
  const rate = entry ? entry.timelyRate : null
  return rate && typeof rate === 'object' ? rate as RecordValue : null
}

function markRealHmiSmtRow(row: ReferenceWorkOrderRow): ReferenceWorkOrderRow {
  Object.defineProperty(row, REAL_HMI_SMT_ROW_MARKER, {
    configurable: false,
    enumerable: false,
    value: true,
    writable: false,
  })
  return row
}

export function isRealHmiSmtRow(value: unknown): boolean {
  return Boolean(
    value
    && typeof value === 'object'
    && (value as MarkedHmiSmtRow)[REAL_HMI_SMT_ROW_MARKER] === true,
  )
}

export function markRealHmiSmtRowForBoard<T extends ReferenceWorkOrderRow>(row: T): T {
  return markRealHmiSmtRow(row) as T
}

function numberValue(value: unknown, fallback = 0): number {
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : fallback
}

/**
 * 取第一个「存在且可转数字」的字段值；全都不存在时返回 undefined（与 0 区分）。
 * 用于兼容后端新增字段：老快照缺字段时不能退化成 0，要回退到别处的口径。
 */
function firstPresentNumber(source: RecordValue, keys: readonly string[]): number | undefined {
  for (const key of keys) {
    if (!Object.prototype.hasOwnProperty.call(source, key)) continue
    const raw = source[key]
    if (raw === null || raw === undefined || raw === '') continue
    const parsed = Number(raw)
    if (Number.isFinite(parsed)) return parsed
  }
  return undefined
}

/**
 * 汇总表的「工单数量」是**工单条数**（原型 `HMI在制工单看板2.jpg`：P10=5 正好等于明细里
 * 5 行 P10；Mock/无 summary 的回退分支 `aggregateNormalRows` 也是逐行 +1），不是数量。
 *
 * 真实后端 `AssemblySummary.NormalRow/ReworkRow` 目前只下发
 * `projectCode/ngQty/inputQty/completedQty/uncompletedQty`，**没有条数字段**，
 * 所以这里先用「未按 SSCODE/线体/项目筛选的明细行」逐项目计数 —— 后端 summary 不受
 * 这些筛选影响，用全量明细计数才是同口径。
 */
function countWorkOrdersByProject(rows: readonly ReferenceWorkOrderRow[]): Map<string, number> {
  const counts = new Map<string, number>()
  rows.forEach((row) => {
    const project = row.project || '未指定项目'
    counts.set(project, (counts.get(project) ?? 0) + 1)
  })
  return counts
}

/** 后端补「工单条数」字段后可用的名字（任一命中即优先于明细行计数）。 */
const SUMMARY_ORDER_COUNT_KEYS = [
  'orderCount',
  'workOrderCount',
  'moCount',
  'workOrderQtyCount',
  'orderQtyCount',
  'count',
] as const

function isReworkType(value: unknown): boolean {
  const normalizedValue = normalized(value)
  return ['rework', 'repair', '返工', '维修'].includes(normalizedValue)
}

function formatCloseNode(value: unknown): string | undefined {
  const raw = text(value)
  if (!raw) return undefined
  // Java PackagingRow serializes Instant with an explicit zone. Convert that
  // instant to the existing dashboard business zone; do not merely strip Z.
  if (/[T\s].*(?:Z|[+-]\d{2}:?\d{2})$/i.test(raw)) {
    const instant = new Date(raw)
    if (Number.isFinite(instant.getTime())) {
      const parts = new Intl.DateTimeFormat('en-GB', {
        timeZone: SHANGHAI_TIME_ZONE,
        year: 'numeric', month: '2-digit', day: '2-digit',
        hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
      }).formatToParts(instant)
      const part = (type: string) => parts.find((entry) => entry.type === type)?.value || ''
      return `${part('year')}-${part('month')}-${part('day')} ${part('hour')}:${part('minute')}:${part('second')}`
    }
  }
  const match = raw.match(/^(\d{4}-\d{2}-\d{2})[T\s](\d{2}:\d{2}:\d{2})/)
  return match ? `${match[1]} ${match[2]}` : raw
}

function mapAssemblyRow(row: RecordValue): ReferenceWorkOrderRow {
  const orderQty = numberValue(row.moPlanQty)
  const inputQty = numberValue(row.inputQty)
  return {
    project: text(row.projectCode),
    workOrderNo: text(row.moCode),
    materialNo: '',
    line: text(row.sscode),
    orderQty,
    completedQty: inputQty,
    remainingQty: numberValue(row.moWipQty),
    notInputQty: 0,
    scrapQty: 0,
    disassemblyQty: 0,
    executionHours: numberValue(row.workOrderHours),
    appearance1Qty: numberValue(row.cosmetic1Qty),
    assemblyWipQty: numberValue(row.assemblyWipQty),
    appearance2Qty: numberValue(row.cosmetic2Qty),
    inputQty,
    workOrderWipQty: numberValue(row.moWipQty),
    orderType: isReworkType(row.moType) || isReworkType(row.productionType) ? 'rework' : 'normal',
  }
}

function mapPreAssemblyRow(row: RecordValue): ReferenceWorkOrderRow {
  const orderQty = numberValue(row.moPlanQty)
  const mesRemaining = numberValue(row.moUnactQty)
  return {
    project: text(row.projectCode),
    workOrderNo: text(row.moCode),
    materialNo: text(row.itemCode),
    line: text(row.sscode),
    orderQty,
    completedQty: 0,
    remainingQty: mesRemaining,
    notInputQty: numberValue(row.uninputQty),
    scrapQty: 0,
    disassemblyQty: 0,
    executionHours: numberValue(row.workOrderHours),
    erpRemainingQty: numberValue(row.erpUnendQty),
    mesRemainingQty: mesRemaining,
  }
}

function mapPackagingRow(row: RecordValue): ReferenceWorkOrderRow {
  const orderQty = numberValue(row.moPlanQty)
  const inputQty = numberValue(row.inputQty)
  const mesCompleted = numberValue(row.moActQty)
  const erpCompleted = numberValue(row.erpEndQty)
  return {
    project: text(row.projectCode),
    workOrderNo: text(row.moCode),
    materialNo: text(row.itemCode),
    line: text(row.sscode),
    orderQty,
    completedQty: mesCompleted,
    remainingQty: Math.max(orderQty - mesCompleted, 0),
    notInputQty: 0,
    scrapQty: 0,
    disassemblyQty: 0,
    executionHours: numberValue(row.workOrderHours),
    fullMaterialNo: text(row.itemCode),
    headMaterialNo: text(row.headItemCode),
    inputQty,
    mesCompletedQty: mesCompleted,
    erpCompletedQty: erpCompleted,
    closeNode: formatCloseNode(row.closeOrderTime),
  }
}

function mapSmtRow(row: RecordValue): ReferenceWorkOrderRow {
  const orderQty = numberValue(row.moPlanQty)
  const completedQty = numberValue(row.completionQty)
  return markRealHmiSmtRow({
    project: text(row.projectCode),
    workOrderNo: text(row.moCode),
    materialNo: text(row.itemCode),
    line: text(row.sscode),
    orderQty,
    completedQty,
    remainingQty: numberValue(row.uncompleteQty),
    notInputQty: numberValue(row.uninputQty),
    scrapQty: numberValue(row.moScrapQty),
    disassemblyQty: numberValue(row.offMoQty),
    executionHours: numberValue(row.workOrderHours),
  })
}

function mapWorkOrderRows(table: RecordValue): ReferenceWorkOrderRow[] {
  const kind = normalized(table.kind)
  const rows = asArray(table.rows)
  if (kind === 'assembly') return rows.map(mapAssemblyRow)
  if (kind === 'pre_assembly') return rows.map(mapPreAssemblyRow)
  if (kind === 'packaging') return rows.map(mapPackagingRow)
  if (kind === 'smt') return rows.map(mapSmtRow)
  return rows.map((row) => ({
    project: text(row.projectCode || row.project),
    workOrderNo: text(row.moCode || row.workOrderNo),
    materialNo: text(row.itemCode || row.materialNo),
    line: text(row.sscode || row.line),
    orderQty: numberValue(row.moPlanQty || row.orderQty),
    completedQty: numberValue(row.completionQty || row.completedQty || row.inputQty),
    remainingQty: numberValue(row.uncompleteQty || row.remainingQty || row.moWipQty),
    notInputQty: numberValue(row.uninputQty || row.notInputQty),
    scrapQty: numberValue(row.moScrapQty || row.scrapQty),
    disassemblyQty: numberValue(row.offMoQty || row.disassemblyQty),
    executionHours: numberValue(row.workOrderHours || row.executionHours),
  }))
}

function filterRows(rows: ReferenceWorkOrderRow[], query: Record<string, unknown>): ReferenceWorkOrderRow[] {
  const selectedLine = text(query.line)
  const selectedProject = text(query.project)
  return rows.filter((row) => {
    return (!selectedLine || normalized(row.line) === normalized(selectedLine))
      && (!selectedProject || normalized(row.project) === normalized(selectedProject))
  })
}

/**
 * C# InitMoStateData enriches only the first row of each MOCODE on a page.
 * The API keeps every route row; this pure projection applies that display
 * rule after the caller has sliced the actual page, so each page resets seen.
 */
export function projectHmiSmtVisibleRows(
  rows: readonly ReferenceWorkOrderRow[],
): ReferenceWorkOrderRow[] {
  const seen = new Set<string>()
  return rows.map((row) => {
    if (!isRealHmiSmtRow(row)) return row
    const moCode = row.workOrderNo
    if (!moCode || !seen.has(moCode)) {
      if (moCode) seen.add(moCode)
      return row
    }
    return {
      ...row,
      completedQty: 0,
      scrapQty: 0,
      disassemblyQty: 0,
      remainingQty: row.orderQty,
    }
  })
}

function mapSummary(
  body: RecordValue,
  rows: ReferenceWorkOrderRow[],
  allRows: ReferenceWorkOrderRow[],
  query: Record<string, unknown>,
): {
  normalSummaryData: NormalWorkOrderSummaryRow[]
  reworkSummaryData: ReworkWorkOrderSummaryRow[]
} {
  const summary = asRecord(body.summary)
  // C# 只汇总当前选中车间的 SSCODE 范围；summaryByWorkshop 就是按车间重算的结果。
  // 选中车间后即使该车间为空也使用它，不能回退到路由级（跨车间）汇总。
  const workshop = selectWorkshopEntry(asArray(body.summaryByWorkshop), query)
  const queryScope = querySscodeValues(query)
  // 显式给了 SSCODE 却没有对应车间块时，也不能回退路由级汇总（会多出其它车间行），
  // 改用已按 SSCODE 过滤的明细行聚合。
  const scopedWithoutWorkshop = workshop === null && queryScope.present && queryScope.values.length > 0
  const normalRows = workshop
    ? asArray(workshop.normal)
    : scopedWithoutWorkshop ? [] : asArray(summary.normal)
  const reworkRows = workshop
    ? asArray(workshop.rework)
    : scopedWithoutWorkshop ? [] : asArray(summary.rework)

  if (workshop || (!scopedWithoutWorkshop && (normalRows.length > 0 || reworkRows.length > 0))) {
    // 返工 MO 不在明细表里（明细只出正常 MO）→ 返工行数只能等后端补字段，
    // 命中不到时保留原来的 1，不把「拿不到」显示成 0。
    const normalCounts = countWorkOrdersByProject(allRows.filter((row) => row.orderType !== 'rework'))
    const reworkCounts = countWorkOrdersByProject(allRows.filter((row) => row.orderType === 'rework'))
    return {
      normalSummaryData: normalRows.map((row) => {
        const project = text(row.projectCode || row.project)
        return {
          project,
          defect: firstPresentNumber(row, ['ngQty', 'defect', 'defectQty', 'badCount']) ?? 0,
          orderCount: firstPresentNumber(row, SUMMARY_ORDER_COUNT_KEYS)
            ?? normalCounts.get(project)
            ?? 1,
          inputQty: firstPresentNumber(row, ['inputQty']),
          completedCount: firstPresentNumber(row, ['completedQty', 'completedCount', 'finishCount']) ?? 0,
          unfinishedCount: firstPresentNumber(row, ['uncompletedQty', 'unfinishedCount', 'unfinishedQty']) ?? 0,
        }
      }),
      reworkSummaryData: reworkRows.map((row) => {
        const project = text(row.projectCode || row.project)
        return {
          project,
          orderCount: firstPresentNumber(row, SUMMARY_ORDER_COUNT_KEYS)
            ?? reworkCounts.get(project)
            ?? 1,
          inputQty: firstPresentNumber(row, ['inputQty']),
          completedCount: firstPresentNumber(row, ['completedQty', 'completedCount', 'finishCount']) ?? 0,
          unfinishedCount: firstPresentNumber(row, ['uncompletedQty', 'unfinishedCount', 'unfinishedQty']) ?? 0,
        }
      }),
    }
  }

  const normalRowsFromDetail = rows.filter((row) => row.orderType !== 'rework')
  const reworkRowsFromDetail = rows.filter((row) => row.orderType === 'rework')
  const aggregateNormal = new Map<string, NormalWorkOrderSummaryRow>()
  normalRowsFromDetail.forEach((row) => {
    const project = row.project || '未指定项目'
    const current = aggregateNormal.get(project) || {
      project,
      defect: 0,
      orderCount: 0,
      inputQty: 0,
      completedCount: 0,
      unfinishedCount: 0,
    }
    current.orderCount += 1
    current.inputQty = (current.inputQty ?? 0) + (row.inputQty ?? row.orderQty)
    current.completedCount += row.completedQty
    current.unfinishedCount += row.remainingQty
    current.defect += row.scrapQty + row.disassemblyQty
    aggregateNormal.set(project, current)
  })
  const aggregateRework = new Map<string, ReworkWorkOrderSummaryRow>()
  reworkRowsFromDetail.forEach((row) => {
    const project = row.project || '未指定项目'
    const current = aggregateRework.get(project) || {
      project,
      orderCount: 0,
      inputQty: 0,
      completedCount: 0,
      unfinishedCount: 0,
    }
    current.orderCount += 1
    current.inputQty = (current.inputQty ?? 0) + (row.inputQty ?? row.orderQty)
    current.completedCount += row.completedQty
    current.unfinishedCount += row.remainingQty
    aggregateRework.set(project, current)
  })
  return {
    normalSummaryData: Array.from(aggregateNormal.values()),
    reworkSummaryData: Array.from(aggregateRework.values()),
  }
}

export function mapHmiWorkOrderViewModel(
  rawSnapshot: unknown,
  query: Record<string, unknown> = {},
): HmiWorkOrderViewModel {
  const body = unwrapHmiWorkOrderSnapshotPayload(rawSnapshot)
  const header = asRecord(body.header)
  const table = asRecord(body.workOrderTable)
  const rawRows = asArray(table.rows)
  const sscodeScope = querySscodeValues(query)
  const isSmt = normalized(table.kind) === 'smt' || normalized(header.processVariant) === 'smt'
  const scopedRawRows = !sscodeScope.present
    ? rawRows
    : rawRows.filter((row) => rawRowMatchesSscodeScope(row, sscodeScope))
  const rows = isSmt && !sscodeScope.present
    ? []
    : filterRows(
      mapWorkOrderRows({ ...table, rows: scopedRawRows }),
      query,
    )
  // C# 的汇总按项目聚合、不受线体/项目级筛选影响，且按选中车间取数；
  // 条数回退仍使用未按 SSCODE/线体/项目筛选的明细。
  const summary = mapSummary(body, rows, mapWorkOrderRows({ ...table, rows: rawRows }), query)
  const sourceUpdatedAt = text(header.sourceUpdatedAt) || text(asRecord(rawSnapshot).sourceUpdatedAt)

  return {
    sourceUpdatedAt: sourceUpdatedAt || undefined,
    boardPayload: {
      rows,
      normalSummaryData: summary.normalSummaryData,
      reworkSummaryData: summary.reworkSummaryData,
    },
  }
}
