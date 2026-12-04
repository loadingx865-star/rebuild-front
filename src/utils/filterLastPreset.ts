import { getPortalStorageNamespace } from './filterRecentHistory'

const STORAGE_KEY = 'portal-filter-last-preset-v1'

export const ZERO_DEFECT_FAMILY_DASHBOARD_CODES = [
  'zero_defect',
  'personnel_qualification',
] as const

export type ZeroDefectFamilyDashboardCode = (typeof ZERO_DEFECT_FAMILY_DASHBOARD_CODES)[number]

function isZeroDefectFamilyDashboardCode(code: string): code is ZeroDefectFamilyDashboardCode {
  return (ZERO_DEFECT_FAMILY_DASHBOARD_CODES as readonly string[]).includes(code)
}

export interface FilterLastPreset {
  filterValues: Record<string, string>
  savedAt: number
}

type FilterLastPresetStore = Record<string, FilterLastPreset>

function readStore(): FilterLastPresetStore {
  if (typeof localStorage === 'undefined') return {}
  const raw = localStorage.getItem(STORAGE_KEY)
  if (!raw) return {}
  try {
    const parsed = JSON.parse(raw) as FilterLastPresetStore
    return parsed && typeof parsed === 'object' ? parsed : {}
  } catch {
    return {}
  }
}

function writeStore(store: FilterLastPresetStore): void {
  if (typeof localStorage === 'undefined') return
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(store))
  } catch {
    // ignore quota / private mode
  }
}

function normalizeFilterValues(values: Record<string, string>): Record<string, string> {
  const normalized: Record<string, string> = {}
  for (const [key, value] of Object.entries(values)) {
    normalized[key] = String(value ?? '').trim()
  }
  return normalized
}

export function buildFilterLastPresetStorageKey(dashboardCode: string): string {
  return `${getPortalStorageNamespace()}::${dashboardCode}`
}

export function readFilterLastPreset(dashboardCode: string): FilterLastPreset | null {
  const code = dashboardCode.trim()
  if (!code) return null
  const entry = readStore()[buildFilterLastPresetStorageKey(code)]
  if (!entry?.filterValues || typeof entry.filterValues !== 'object') return null
  return {
    filterValues: normalizeFilterValues(entry.filterValues),
    savedAt: Number(entry.savedAt) || 0,
  }
}

export function saveFilterLastPreset(
  dashboardCode: string,
  filterValues: Record<string, string>,
): void {
  const code = dashboardCode.trim()
  if (!code) return

  const normalized = normalizeFilterValues(filterValues)
  if (Object.values(normalized).every((value) => !value)) return

  const store = readStore()
  const entry = {
    filterValues: normalized,
    savedAt: Date.now(),
  }
  if (isZeroDefectFamilyDashboardCode(code)) {
    for (const familyCode of ZERO_DEFECT_FAMILY_DASHBOARD_CODES) {
      store[buildFilterLastPresetStorageKey(familyCode)] = entry
    }
  } else {
    store[buildFilterLastPresetStorageKey(code)] = entry
  }
  writeStore(store)
}

/** 在默认值之上覆盖上次保存的字段值（仅覆盖已有 key）。 */
export function applyFilterLastPreset(
  dashboardCode: string,
  defaults: Record<string, string>,
): Record<string, string> {
  if (isZeroDefectFamilyDashboardCode(dashboardCode.trim())) {
    let merged = { ...defaults }
    for (const familyCode of ZERO_DEFECT_FAMILY_DASHBOARD_CODES) {
      const last = readFilterLastPreset(familyCode)
      if (last) merged = { ...merged, ...last.filterValues }
    }
    return merged
  }

  const last = readFilterLastPreset(dashboardCode)
  if (!last) return { ...defaults }
  return {
    ...defaults,
    ...last.filterValues,
  }
}

export function hasFilterLastPreset(dashboardCode: string): boolean {
  return readFilterLastPreset(dashboardCode) !== null
}
