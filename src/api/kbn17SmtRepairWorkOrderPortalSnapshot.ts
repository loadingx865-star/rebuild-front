import type { DashboardFilterOptions } from '@/types/filterOptions'
import { splitSmtRepairFilterSelection } from './kbn17SmtRepairWorkOrderMapping.ts'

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

function unwrapSmtRepairWorkOrderSnapshotPayload(rawSnapshot: unknown): RecordValue {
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
  const componentPayload = asRecord(components.smtRepairWorkOrder)
  if (componentPayload && Object.keys(componentPayload).length > 0) {
    return componentPayload
  }
  if (Object.keys(components).length > 0) {
    return { ...base, ...components }
  }
  return base
}

/**
 * Project / customer / work-order candidates from the current workshop's complete detail rows.
 * The three columns are related (a project owns customers, a customer owns work orders); they
 * are not three independent full-domain de-duplications. The account-set-wide project directory
 * stays the base project candidate set when no customer is selected.
 */
export function cascadeSmtRepairWorkOrderSnapshotFilterOptions(
  rawSnapshot: unknown,
  query: Record<string, unknown> = {},
): Pick<DashboardFilterOptions, 'project' | 'customer' | 'workOrder'> {
  const root = unwrapSmtRepairWorkOrderSnapshotPayload(rawSnapshot)
  const projectOptions = asRecord(root.projectOptions)
  const moAge = asRecord(root.moAge)
  const rows = asArray(moAge?.rows)

  const selectedProjects = splitSmtRepairFilterSelection(query.project)
  const selectedCustomers = splitSmtRepairFilterSelection(query.customer)

  const rowProject = (row: RecordValue) => text(row.projectCodeRaw)
  const rowCustomer = (row: RecordValue) => text(row.customProjectCode)
  const rowWorkOrder = (row: RecordValue) => text(row.moCode)
  const usable = (value: string) => Boolean(value) && value !== 'ALL'

  // A selected customer narrows projects to the ones that actually occur with it in this
  // workshop; otherwise the account-set-wide pending-repair project list remains visible.
  const projects = unique([
    ...(selectedCustomers.length > 0
      ? rows.filter((row) => selectedCustomers.includes(rowCustomer(row))).map(rowProject)
      : asStringArray(projectOptions?.options)),
    ...(selectedCustomers.length > 0 ? [] : rows.map(rowProject)),
  ].filter(usable))

  const customers = unique(
    rows
      .filter((row) => selectedProjects.length === 0 || selectedProjects.includes(rowProject(row)))
      .map(rowCustomer)
      .filter(usable),
  )

  const workOrders = unique(
    rows
      .filter((row) => selectedProjects.length === 0 || selectedProjects.includes(rowProject(row)))
      .filter((row) => selectedCustomers.length === 0 || selectedCustomers.includes(rowCustomer(row)))
      .map(rowWorkOrder)
      .filter(usable),
  )

  return {
    project: projects.sort((left, right) => left.localeCompare(right, 'zh-CN')),
    customer: customers.sort((left, right) => left.localeCompare(right, 'zh-CN')),
    workOrder: workOrders.sort((left, right) => left.localeCompare(right, 'zh-CN')),
  }
}

export function emptySmtRepairWorkOrderSnapshotFilterOptions(): Pick<
  DashboardFilterOptions,
  'project' | 'customer' | 'workOrder'
> {
  return {
    project: [],
    customer: [],
    workOrder: [],
  }
}
