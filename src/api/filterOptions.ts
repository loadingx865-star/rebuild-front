import type { DashboardFilterOptions } from '@/types/filterOptions'
import { fetchRealDashboardFilterOptions } from './dashboardFilters'
import { getDashboardDataSourceMode } from './dashboardMode'
import { MOCK_FILTER_OPTIONS } from './mock/filterOptions'

/**
 * API mode intentionally has no mock fallback. A route catalog failure must
 * remain visible so a deployment cannot appear healthy with fabricated filters.
 */
export async function fetchFilterOptions(dashboardCode: string): Promise<DashboardFilterOptions> {
  if (getDashboardDataSourceMode() === 'mock') {
    // These panels use route/discovery cascades. Static legacy choices can be
    // selected but cannot resolve a snapshot route in the mock catalog.
    if ([
      'production_process_wip', 'assembly_work_order', 'board_test_status',
      'motherboard_repair', 'equipment_maintenance', 'personnel_qualification',
      'smt_material_deduction',
    ].includes(dashboardCode)) {
      return fetchRealDashboardFilterOptions(dashboardCode)
    }
    const options = MOCK_FILTER_OPTIONS[dashboardCode]
    if (options) return options
    throw new Error(`未配置 ${dashboardCode} 的模拟筛选条件`)
  }
  return fetchRealDashboardFilterOptions(dashboardCode)
}

export async function fetchMultipleFilterOptions(
  dashboardCodes: string[],
): Promise<Record<string, DashboardFilterOptions>> {
  const entries = await Promise.all(
    dashboardCodes.map(async (code) => [code, await fetchFilterOptions(code)] as const),
  )
  return Object.fromEntries(entries)
}

export function getDataSourceMode(): 'real' | 'mock' {
  return getDashboardDataSourceMode() === 'mock' ? 'mock' : 'real'
}
