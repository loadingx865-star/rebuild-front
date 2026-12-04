import { request } from './http'

export interface DashboardCatalogEntry {
  portalCode: string
  dashboardCode: string
  portalName: string
  scopeId?: string
  moduleActive?: boolean
}

export interface PortalDirectory { directoryId: string; name: string; sortNo: number }
export interface PortalDashboard { dashboardCode: string; directoryId: string; sortNo: number; displayName: string | null }

export const listPortalDirectories = () => request<PortalDirectory[]>({ url: '/v1/directories', method: 'GET' })
export const listPortalDashboards = () => request<PortalDashboard[]>({ url: '/v1/dashboards', method: 'GET' })

export async function fetchDashboardCatalogEntry(
  portalCode: string,
): Promise<DashboardCatalogEntry | null> {
  const response = await request<DashboardCatalogEntry>({
    url: `/v1/dashboard-catalog/${encodeURIComponent(portalCode)}`,
    method: 'GET',
  })
  if (!response.success || !response.data) return null
  return response.data
}
