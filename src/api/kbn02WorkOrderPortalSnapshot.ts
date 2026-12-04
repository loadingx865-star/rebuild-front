/**

 * KBN-02 在制工单 Portal 快照级联筛选。

 *

 * 车间来自 snapshot.segments（旧 GetSegData：segName 展示，segCode 过滤）。

 * rows.segCode 仅作 segments 缺失时的回退，并尽量用 segments 映射中文名。

 */



import type { DashboardFilterOptions } from '@/types/filterOptions'



export type WorkOrderSnapshotRow = {

  segCode?: unknown

  segName?: unknown

  sscode?: unknown

  matModel?: unknown

  mocode?: unknown

  username?: unknown

  itemCode?: unknown

  processSection?: unknown

}



export type WorkOrderSnapshotSegment = {

  segCode?: unknown

  segName?: unknown

}



export type WorkOrderSnapshotPayload = {

  segments?: WorkOrderSnapshotSegment[]

  rows?: WorkOrderSnapshotRow[]

  sourceUpdatedAtEstimated?: boolean

  /** 后端按上限截断了行（此时 rows.length < totalOpenMoCount）。 */
  rowsTruncated?: boolean

  /** 截断上限（后端 maxDisplayRows）。 */
  maxDisplayRows?: number

  /** 后端统计的全量在制工单数（含未过站等未下发明细的工单，通常大于 rows.length）。 */
  totalOpenMoCount?: number

  truncationNotice?: string | null

  payload?: {

    segments?: WorkOrderSnapshotSegment[]

    rows?: WorkOrderSnapshotRow[]

    rowsTruncated?: boolean

    maxDisplayRows?: number

    totalOpenMoCount?: number

    truncationNotice?: string | null

  }

}



export type SegmentCatalog = {

  /** segCode -> 展示名（优先 segName） */

  labelByCode: Map<string, string>

  /** 归一化后的 segName/segCode -> segCode */

  codeByAlias: Map<string, string>

}



const SNAPSHOT_CASCADE_FIELDS = [

  'workshop',

  'processSection',

  'line',

  'project',

  'workOrder',

  'leader',

  'partNumber',

] as const



function text(value: unknown): string {

  return typeof value === 'string' || typeof value === 'number' ? String(value).trim() : ''

}



function normalized(value: unknown): string {

  return text(value).toLowerCase()

}



function unique(values: unknown[]): string[] {

  return [...new Set(values.map(text).filter(Boolean))]

}



export function unwrapWorkOrderSnapshotPayload(value: unknown): WorkOrderSnapshotPayload {

  if (!value || typeof value !== 'object') return {}

  const root = value as WorkOrderSnapshotPayload & {

    components?: Record<string, unknown>

    manifest?: unknown

  }

  if (root.components && typeof root.components === 'object') {

    const component = root.components.workOrderWip

      ?? root.components.WORK_ORDER_WIP

      ?? root.components['work-order-wip']

    if (component && typeof component === 'object') {

      const payload = (component as WorkOrderSnapshotPayload).payload ?? component

      if (payload && typeof payload === 'object') {

        const value = payload as WorkOrderSnapshotPayload

        return {

          segments: value.segments,

          rows: value.rows,

          rowsTruncated: value.rowsTruncated,

          maxDisplayRows: value.maxDisplayRows,

          totalOpenMoCount: value.totalOpenMoCount,

          truncationNotice: value.truncationNotice,

        }

      }

    }

  }

  if (root.payload && typeof root.payload === 'object') {

    return {

      segments: root.payload.segments ?? root.segments,

      rows: root.payload.rows ?? root.rows,

      rowsTruncated: root.payload.rowsTruncated,

      maxDisplayRows: root.payload.maxDisplayRows,

      totalOpenMoCount: root.payload.totalOpenMoCount,

      truncationNotice: root.payload.truncationNotice,

    }

  }

  return root

}



export function buildSegmentCatalog(payload: WorkOrderSnapshotPayload): SegmentCatalog {

  const labelByCode = new Map<string, string>()

  const codeByAlias = new Map<string, string>()

  const segments = Array.isArray(payload.segments) ? payload.segments : []

  for (const segment of segments) {

    const segCode = text(segment.segCode)

    const segName = text(segment.segName)

    if (!segCode) continue

    const label = segName || segCode

    labelByCode.set(segCode, label)

    codeByAlias.set(normalized(segCode), segCode)

    if (segName) codeByAlias.set(normalized(segName), segCode)

  }

  const rows = Array.isArray(payload.rows) ? payload.rows : []

  for (const row of rows) {

    const segCode = text(row.segCode)

    const segName = text(row.segName)

    if (!segCode) continue

    if (!labelByCode.has(segCode)) {

      labelByCode.set(segCode, segName || segCode)

    }

    codeByAlias.set(normalized(segCode), segCode)

    const label = labelByCode.get(segCode) || segCode

    if (label) codeByAlias.set(normalized(label), segCode)

    if (segName) codeByAlias.set(normalized(segName), segCode)

  }

  return { labelByCode, codeByAlias }

}



function workshopDisplayLabel(catalog: SegmentCatalog, segCode: string, segName = ''): string {

  const code = text(segCode)

  if (!code) return text(segName)

  return catalog.labelByCode.get(code) || text(segName) || code

}



function resolveWorkshopSegCode(catalog: SegmentCatalog, selectedWorkshop: unknown): string {

  const selected = normalized(selectedWorkshop)

  if (!selected) return ''

  return catalog.codeByAlias.get(selected) || ''

}



/** 车间来自 seg；制程段来自 PROCESSSECTIONGROUP 参数维。 */

function cascadeParentFields(field: typeof SNAPSHOT_CASCADE_FIELDS[number]): string[] {

  const parents = SNAPSHOT_CASCADE_FIELDS.slice(0, SNAPSHOT_CASCADE_FIELDS.indexOf(field))

  return parents

}



function rowSegmentValues(row: WorkOrderSnapshotRow, catalog: SegmentCatalog): string[] {

  const segCode = text(row.segCode)

  const segName = text(row.segName)

  const label = workshopDisplayLabel(catalog, segCode, segName)

  return unique([label, segName, segCode])

}



/**
 * 行 ↔ 选中值的唯一匹配实现（Portal 级联候选与看板行过滤共用）。
 *
 * ⚠️ 车间维度按 **label / segName / segCode 三个别名** 匹配：快照的 `segments` 可能为空
 * （此时 Portal 的车间候选来自行本身），只比 segCode 会把整批行静默丢掉。
 * 两端口径必须一致，否则会出现「Portal 有车间可选、看板却 0 行」。
 */
export function rowMatchesSelection(

  row: WorkOrderSnapshotRow,

  catalog: SegmentCatalog,

  field: string,

  selectedValue: unknown,

): boolean {

  const selected = normalized(selectedValue)

  if (!selected) return true

  if (field === 'workshop') {

    return rowSegmentValues(row, catalog).some((value) => normalized(value) === selected)

  }

  if (field === 'processSection') return normalized(row.processSection) === selected

  if (field === 'line') return normalized(row.sscode) === selected

  if (field === 'project') return normalized(row.matModel) === selected

  if (field === 'workOrder') return normalized(row.mocode) === selected

  if (field === 'leader') return normalized(row.username) === selected

  if (field === 'partNumber') return normalized(row.itemCode) === selected

  return true

}



function filteredRows(

  payload: WorkOrderSnapshotPayload,

  catalog: SegmentCatalog,

  query: Record<string, unknown>,

): WorkOrderSnapshotRow[] {

  const rows = Array.isArray(payload.rows) ? payload.rows : []

  const effectiveQuery = { ...query }

  // Old snapshots did not expose PROCESSSECTIONGROUP and reused segCode for this control.
  // New generic-WIP snapshots publish processSection explicitly, so a workshop must not be
  // rewritten into a process-section predicate.
  if (rows.every((row) => !text(row.processSection))
    && normalized(effectiveQuery.workshop) && !normalized(effectiveQuery.processSection)) {

    const segCode = resolveWorkshopSegCode(catalog, effectiveQuery.workshop)

    if (segCode) effectiveQuery.processSection = segCode

  }

  return rows.filter((row) =>

    ['workshop', 'processSection', 'line', 'project', 'workOrder', 'leader', 'partNumber']

      .every((field) => rowMatchesSelection(row, catalog, field, effectiveQuery[field])),

  )

}



function workshopOptions(payload: WorkOrderSnapshotPayload, catalog: SegmentCatalog): string[] {

  const segments = Array.isArray(payload.segments) ? payload.segments : []

  const fromSegments = unique(segments.map((segment) => {

    const segCode = text(segment.segCode)

    const segName = text(segment.segName)

    return workshopDisplayLabel(catalog, segCode, segName)

  }))

  if (fromSegments.length > 0) {

    return fromSegments.sort((a, b) => a.localeCompare(b, 'zh-CN'))

  }

  const rows = Array.isArray(payload.rows) ? payload.rows : []

  const fromRows = unique(rows.map((row) => workshopDisplayLabel(catalog, text(row.segCode), text(row.segName))))

  return fromRows.sort((a, b) => a.localeCompare(b, 'zh-CN'))

}



export type WorkOrderSnapshotFilterOptions = {

  /** 仅通用在制工单允许跳过线体；已选线体仍参与候选过滤。 */

  allowProjectWithoutLine?: boolean

}



function optionsForField(

  payload: WorkOrderSnapshotPayload,

  catalog: SegmentCatalog,

  query: Record<string, unknown>,

  field: typeof SNAPSHOT_CASCADE_FIELDS[number],

  options: WorkOrderSnapshotFilterOptions,

): string[] {

  const parentFields = cascadeParentFields(field).filter((parent) =>

    parent !== 'line' || !options.allowProjectWithoutLine,

  )

  if (parentFields.some((parent) => !normalized(query[parent]))) return []



  if (field === 'workshop') {

    return workshopOptions(payload, catalog)

  }



  // 本级候选只由父级（链上更靠前的字段）决定：清掉本字段及所有下游字段的
  // 已选值再过滤行，否则「选完制程段后制程段下拉只剩已选那一个」——
  // 与线体看板逐级级联同类的选项塌陷（2026-10-18 全看板审计）。
  const fieldIndex = SNAPSHOT_CASCADE_FIELDS.indexOf(field)

  const effectiveQuery = { ...query }

  for (const key of SNAPSHOT_CASCADE_FIELDS.slice(fieldIndex)) effectiveQuery[key] = ''

  const rows = filteredRows(payload, catalog, effectiveQuery)

  if (field === 'processSection') return unique(rows.map((row) => row.processSection))

  if (field === 'line') return unique(rows.map((row) => row.sscode))

  if (field === 'project') return unique(rows.map((row) => row.matModel))

  if (field === 'workOrder') return unique(rows.map((row) => row.mocode))

  if (field === 'leader') return unique(rows.map((row) => row.username))

  if (field === 'partNumber') return unique(rows.map((row) => row.itemCode))

  return []

}



export function cascadeWorkOrderSnapshotFilterOptions(

  rawSnapshot: unknown,

  query: Record<string, unknown> = {},

  options: WorkOrderSnapshotFilterOptions = {},

): Pick<DashboardFilterOptions, typeof SNAPSHOT_CASCADE_FIELDS[number]> {

  const payload = unwrapWorkOrderSnapshotPayload(rawSnapshot)

  const catalog = buildSegmentCatalog(payload)

  return {

    workshop: optionsForField(payload, catalog, query, 'workshop', options),

    processSection: optionsForField(payload, catalog, query, 'processSection', options),

    line: optionsForField(payload, catalog, query, 'line', options),

    project: optionsForField(payload, catalog, query, 'project', options),

    workOrder: optionsForField(payload, catalog, query, 'workOrder', options),

    leader: optionsForField(payload, catalog, query, 'leader', options),

    partNumber: optionsForField(payload, catalog, query, 'partNumber', options),

  }

}



export function emptyWorkOrderSnapshotFilterOptions(): Pick<DashboardFilterOptions, typeof SNAPSHOT_CASCADE_FIELDS[number]> {

  return {

    workshop: [],

    processSection: [],

    line: [],

    project: [],

    workOrder: [],

    leader: [],

    partNumber: [],

  }

}


