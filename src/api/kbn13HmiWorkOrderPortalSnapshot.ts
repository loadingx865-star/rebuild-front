/**
 * KBN-13 HMI 在制工单快照解包与 Portal 级联选项。
 */

import type { DashboardFilterOptions } from '@/types/filterOptions'

type RecordValue = Record<string, unknown>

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

function unique(values: unknown[]): string[] {
  return [...new Set(values.map(text).filter(Boolean))]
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

export function unwrapHmiWorkOrderSnapshotPayload(value: unknown): RecordValue {
  const root = asRecord(value)
  const components = asRecord(root.components)
  const componentPayload = asRecord(components.hmiWorkOrder)
  if (Object.keys(componentPayload).length > 0) return componentPayload

  if (root.header && root.workOrderTable) return root

  const payload = asRecord(root.payload)
  return Object.keys(payload).length > 0 ? payload : root
}

export function extractHmiWorkshopLabels(rawSnapshot: unknown): string[] {
  const body = unwrapHmiWorkOrderSnapshotPayload(rawSnapshot)
  const header = asRecord(body.header)
  const fromHeader = unique([
    header.segDisplayName,
    header.segDesc,
    header.segName,
    header.workshopName,
    header.workshop,
    header.mfgDeptName,
  ])
  if (fromHeader.length > 0) return fromHeader

  const segments = asArray(body.segments)
  const fromSegments = unique(segments.flatMap((segment) => [
    segment.segDisplayName,
    segment.segDesc,
    segment.segName,
    segment.segCode,
  ]))
  return fromSegments
}

export function extractHmiWorkshopLabel(rawSnapshot: unknown): string {
  return extractHmiWorkshopLabels(rawSnapshot)[0] ?? ''
}

function readStringList(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return unique(value)
}

export function cascadeHmiWorkOrderSnapshotFilterOptions(
  rawSnapshot: unknown,
  query: Record<string, unknown> = {},
): DashboardFilterOptions {
  const body = unwrapHmiWorkOrderSnapshotPayload(rawSnapshot)
  const header = asRecord(body.header)
  const table = asRecord(body.workOrderTable)
  const rows = asArray(table.rows)

  const workshops = extractHmiWorkshopLabels(body)
  const linesFromRows = unique(rows.map((row) => text(row.sscode)))
  const linesFromHeader = readStringList(header.sscodeSet)
  const allLines = unique([...linesFromRows, ...linesFromHeader])
  const projects = unique(rows.map((row) => text(row.projectCode)))

  const selectedWorkshop = text(query.workshop)
  const selectedLine = text(query.line)
  const sscodeScope = querySscodeValues(query)
  const isSmt = normalized(table.kind) === 'smt' || normalized(header.processVariant) === 'smt'
  const missingSmtScope = isSmt && !sscodeScope.present
  const authoritativeScope = sscodeScope.present || missingSmtScope

  // 本级候选只由父级决定（线体←车间，项目←线体）：不再按本字段/下游字段的
  // 已选值过滤，否则选完线体后线体下拉只剩已选那一个（2026-10-18 全看板审计）。
  const baseRows = rows.filter((row) => {
    return (!missingSmtScope)
      && (!sscodeScope.present || rawRowMatchesSscodeScope(row, sscodeScope))
  })
  const lineRows = baseRows
  const projectRows = baseRows.filter((row) =>
    !selectedLine || normalized(text(row.sscode)) === normalized(selectedLine))

  const lineOptions = selectedWorkshop || authoritativeScope
    ? unique(lineRows.map((row) => text(row.sscode)))
    : allLines
  const projectOptions = selectedLine || authoritativeScope
    ? unique(projectRows.map((row) => text(row.projectCode)))
    : projects

  return {
    workshop: workshops,
    // An explicit source scope is authoritative. Never repopulate the
    // complete route after a scoped SMT query has no matching rows.
    line: authoritativeScope
      ? lineOptions
      : (lineOptions.length > 0 ? lineOptions : allLines),
    project: authoritativeScope
      ? projectOptions
      : (projectOptions.length > 0 ? projectOptions : projects),
  }
}

export function emptyHmiWorkOrderSnapshotFilterOptions(): DashboardFilterOptions {
  return {
    workshop: [],
    line: [],
    project: [],
  }
}
