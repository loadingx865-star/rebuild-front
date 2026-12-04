import type { DashboardFilterOptions } from '@/types/filterOptions'

type RecordValue = Record<string, unknown>

function text(value: unknown): string {
  return typeof value === 'string' || typeof value === 'number' ? String(value).trim() : ''
}

function asRecord(value: unknown): RecordValue | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as RecordValue : null
}

function asArray(value: unknown): RecordValue[] {
  return Array.isArray(value) ? value.filter((item) => asRecord(item)) as RecordValue[] : []
}

function asStringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.map((item) => text(item)).filter(Boolean) : []
}

function unique(values: string[]): string[] {
  return [...new Set(values.filter(Boolean))]
}

function unwrapMainboardRepairSnapshotPayload(rawSnapshot: unknown): RecordValue {
  const root = asRecord(rawSnapshot)
  if (!root) return {}
  const payload = asRecord(root.payload) ?? {}
  const data = asRecord(root.data) ?? {}
  const base = Object.keys(payload).length > 0
    ? payload
    : Object.keys(data).length > 0
      ? data
      : root
  const components = asRecord(base.components ?? root.components) ?? {}
  const componentPayload = asRecord(components.mainboardRepair)
  if (componentPayload && Object.keys(componentPayload).length > 0) {
    return componentPayload
  }
  return base
}

const ALL_PROJECT_LABELS = new Set(['', 'all', '全部'])

export function isMainboardRepairAllProject(value: unknown): boolean {
  return ALL_PROJECT_LABELS.has(text(value).toLowerCase())
}

export function cascadeMainboardRepairSnapshotFilterOptions(
  rawSnapshot: unknown,
): Pick<DashboardFilterOptions, 'project'> {
  const root = unwrapMainboardRepairSnapshotPayload(rawSnapshot)
  const projectOptions = asRecord(root.projectOptions)
  const wip = asRecord(root.wip)
  const rows = asArray(wip?.rows)

  const projects = unique([
    ...asStringArray(projectOptions?.options),
    ...rows
      .map((row) => text(row.projectCodeRaw) || text(row.projectCode))
      .filter((value) => value && !isMainboardRepairAllProject(value)),
  ]).sort((left, right) => left.localeCompare(right, 'zh-CN'))

  return {
    project: ['全部', ...projects],
  }
}

export function emptyMainboardRepairSnapshotFilterOptions(): Pick<DashboardFilterOptions, 'project'> {
  return {
    project: [],
  }
}
