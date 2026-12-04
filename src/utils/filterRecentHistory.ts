import type { InjectionKey } from 'vue'
import type { AuthSnapshot } from '@/types/auth'

const STORAGE_KEY = 'portal-filter-recent-v1'
const AUTH_STORAGE_KEY = 'mioc-auth-snapshot'
const MAX_ENTRIES_PER_SCOPE = 12

interface RecentEntry {
  value: string
  lastSuccessAt: number
}

type RecentStore = Record<string, RecentEntry[]>

export interface FilterRecentField {
  key: string
  dependsOn?: string
  fieldType?: 'text' | 'number' | 'date' | 'select' | 'combobox' | 'checkbox'
  options?: string[]
  preserveConfiguredOptions?: boolean
}

export interface PortalFilterRecentRecorder {
  recordSuccess: () => void
}

export const PORTAL_FILTER_RECENT_KEY: InjectionKey<PortalFilterRecentRecorder> = Symbol('portalFilterRecent')

/** 按登录用户 + 数据范围隔离；不同 userId/account 互不可见。 */
export function getPortalStorageNamespace(): string {
  if (typeof localStorage === 'undefined') return 'anonymous'
  const raw = localStorage.getItem(AUTH_STORAGE_KEY)
  if (!raw) return 'anonymous'
  try {
    const snapshot = JSON.parse(raw) as AuthSnapshot
    const userKey = snapshot.userProfile?.userId
      || snapshot.userProfile?.account
      || snapshot.token
      || 'anonymous'
    return `${userKey}:${JSON.stringify(snapshot.activeScope || {})}`
  } catch {
    return 'anonymous'
  }
}

function readStore(): RecentStore {
  if (typeof localStorage === 'undefined') return {}
  const raw = localStorage.getItem(STORAGE_KEY)
  if (!raw) return {}
  try {
    const parsed = JSON.parse(raw) as RecentStore
    return parsed && typeof parsed === 'object' ? parsed : {}
  } catch {
    return {}
  }
}

function writeStore(store: RecentStore): void {
  if (typeof localStorage === 'undefined') return
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(store))
  } catch {
    // ignore quota / private mode
  }
}

function normalizeScopeValue(value: string | undefined): string {
  return String(value ?? '').trim()
}

function collectAncestorKeys(field: FilterRecentField, allFields: FilterRecentField[]): string[] {
  const keys: string[] = []
  let dependsOn = field.dependsOn
  const visited = new Set<string>()
  while (dependsOn && !visited.has(dependsOn)) {
    visited.add(dependsOn)
    keys.unshift(dependsOn)
    dependsOn = allFields.find((item) => item.key === dependsOn)?.dependsOn
  }
  return keys
}

export function buildFilterFieldScopeKey(
  dashboardCode: string,
  field: FilterRecentField,
  allFields: FilterRecentField[],
  filterValues: Record<string, string>,
): string {
  const ancestors = collectAncestorKeys(field, allFields)
  const scopeParts = ancestors.map((key) => `${key}=${normalizeScopeValue(filterValues[key])}`)
  return `${dashboardCode}:${field.key}:${scopeParts.join('&')}`
}

function shouldTrackField(field: FilterRecentField): boolean {
  if (field.preserveConfiguredOptions) return false
  const fieldType = field.fieldType ?? 'text'
  if (fieldType === 'date' || fieldType === 'number' || fieldType === 'text') return false
  return fieldType === 'select' || fieldType === 'combobox'
}

export function recordFilterRecentSuccess(params: {
  dashboardCode: string
  filterValues: Record<string, string>
  fields: FilterRecentField[]
}): void {
  const namespace = getPortalStorageNamespace()
  const store = readStore()
  const now = Date.now()

  for (const field of params.fields) {
    if (!shouldTrackField(field)) continue
    const value = normalizeScopeValue(params.filterValues[field.key])
    if (!value) continue

    const scopeKey = `${namespace}::${buildFilterFieldScopeKey(
      params.dashboardCode,
      field,
      params.fields,
      params.filterValues,
    )}`
    const entries = store[scopeKey] ?? []
    const nextEntries = [
      { value, lastSuccessAt: now },
      ...entries.filter((entry) => entry.value !== value),
    ].slice(0, MAX_ENTRIES_PER_SCOPE)
    store[scopeKey] = nextEntries
  }

  writeStore(store)
}

export function sortOptionsByRecentHistory(
  options: string[],
  dashboardCode: string,
  field: FilterRecentField,
  allFields: FilterRecentField[],
  filterValues: Record<string, string>,
): string[] {
  if (options.length <= 1) return options

  const namespace = getPortalStorageNamespace()
  const scopeKey = `${namespace}::${buildFilterFieldScopeKey(dashboardCode, field, allFields, filterValues)}`
  const recentEntries = readStore()[scopeKey] ?? []
  if (recentEntries.length === 0) return options

  const optionSet = new Set(options)
  const rank = new Map<string, number>()
  recentEntries
    .slice()
    .sort((left, right) => right.lastSuccessAt - left.lastSuccessAt)
    .forEach((entry, index) => {
      if (optionSet.has(entry.value) && !rank.has(entry.value)) {
        rank.set(entry.value, index)
      }
    })

  if (rank.size === 0) return options

  return [...options].sort((left, right) => {
    const leftRank = rank.get(left)
    const rightRank = rank.get(right)
    if (leftRank !== undefined && rightRank !== undefined) return leftRank - rightRank
    if (leftRank !== undefined) return -1
    if (rightRank !== undefined) return 1
    return left.localeCompare(right, 'zh-CN')
  })
}

export function sortFilterFieldsByRecentHistory(
  dashboardCode: string,
  fields: FilterRecentField[],
  filterValues: Record<string, string>,
): FilterRecentField[] {
  return fields.map((field) => {
    if (!field.options?.length || !shouldTrackField(field)) return field
    const sortedOptions = sortOptionsByRecentHistory(
      field.options,
      dashboardCode,
      field,
      fields,
      filterValues,
    )
    if (sortedOptions === field.options) return field
    return { ...field, options: sortedOptions }
  })
}
