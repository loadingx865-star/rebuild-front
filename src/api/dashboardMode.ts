export type DashboardDataSourceMode = 'api' | 'mock'

/** Mock is opt-in; the default production path always uses the real API. */
export function getDashboardDataSourceMode(): DashboardDataSourceMode {
  const configured = String(import.meta.env.VITE_DATA_SOURCE ?? import.meta.env.VITE_DASHBOARD_DATA_SOURCE ?? '').trim().toLowerCase()
  return configured === 'mock' ? 'mock' : 'api'
}

export function isDashboardApiMode(): boolean {
  // Mock adapter implements the same HTTP routes and snapshot contracts as the
  // real backend, so dashboards must use the API code path in both modes.
  return true
}
