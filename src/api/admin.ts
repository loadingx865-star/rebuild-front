import { request, type HttpResponse } from './http'

export interface AdminApiError {
  code?: string
  message?: string
  traceId?: string
  timestamp?: string
  retryAfterMillis?: number | null
}

export interface PageResult<T> { items: T[]; page: number; size: number; total: number }
export interface AdminUser {
  userId: string; account: string; displayName: string; employmentStatus: string | null
  accountType: 'personal' | 'shared'; localEnabled: boolean; accessState: 'ok' | 'expired' | 'locked'
  expiresAt: string | null; lastLoginAt: string | null; roleNames: string[]
  dataPermission: { visibleDashboards: number; configuredDashboards: number }
  iamSubjectId?: string | null; roleIds?: string[]; createdAt?: string; updatedAt?: string
}
export interface Role {
  roleId: string; name: string; description: string | null; permissionKeys: string[]
  builtin: boolean; enabled: boolean; userCount: number
}
export type AdminUserDetail = Omit<AdminUser, 'dataPermission'>
export interface PermissionPoint { key: string; label: string; group: 'view' | 'create' | 'edit' | 'admin' }
export interface GrantDashboard { dashboardCode: string; view: boolean; create: boolean; edit: boolean }
export interface GrantDirectory { directoryId: string; view: boolean; edit: boolean; dashboards: GrantDashboard[] }
export interface RoleGrants { directories: GrantDirectory[]; systemPermissions: string[] }
export interface DataPermissionUser { userId: string; account: string; displayName: string; roleNames: string[]; visibleDashboards: number; configuredDashboards: number }
export interface DataPermissionDashboard {
  dashboardCode: string; displayName: string | null; directoryId: string; configured: boolean
  dimensions: { level: string; values: { code: string; label: string }[] }[]
}
export interface ScopeDimensions { lastRefreshedAt: string | null; levels: { level: string; label: string; options: { value: string; label: string }[] }[] }
/** Per-board reachable upper/lower combinations, from the same mapping the write validation uses. */
export interface ScopeDimensionHierarchy {
  dashboardCode: string
  available: boolean
  levels: string[]
  combinations: Record<string, string>[]
}
export interface UserScopePayload { dimensions: { level: string; values: { code: string; label: string }[] }[] }
export interface SsoConfig {
  enabled: boolean; issuer: string | null; authorizationEndpoint: string | null; tokenEndpoint: string | null
  clientId: string | null; redirectUri: string | null; accountClaim: string | null; nameClaim: string | null
  buttonLabel: string | null; clientSecretSet: boolean; revision: number; updatedAt: string
}
export interface SsoRevision extends Omit<SsoConfig, 'updatedAt'> { changedAt: string }
export interface SessionPolicy { personalIdleMinutes: number; exemptSharedAccounts: boolean; revision: number; updatedAt: string }
export interface IamSyncStatus {
  configured: boolean; running: boolean; stale: boolean; lastSyncedAt: string | null
  total: number; upserted: number; failed: number; runStatus: 'SUCCEEDED' | 'PARTIAL' | 'FAILED' | 'INTERRUPTED' | 'RUNNING' | null
  lastAttemptedAt: string | null; lastCompletedAt: string | null; failureCode: string | null
}
export interface UserPasswordMetadata {
  userId: string; passwordConfigured: boolean; credentialVersion: number; changedAt: string | null
}
export interface AdminDirectory { directoryId: string; name: string; description: string | null; sortNo: number; dashboardCount: number }
export interface AdminDashboard {
  dashboardCode: string; directoryId: string | null; displayName: string | null; note: string | null
  status: 'draft' | 'published'; sortNo: number; updatedAt: string
}
export interface AdminDashboardDetail extends AdminDashboard { visibleUserCount: number; unconfiguredDataPermissionCount: number }

const admin = <T>(config: Parameters<typeof request<T>>[0]): Promise<HttpResponse<T>> => request<T>(config)

export const listAdminUsers = (params: { keyword?: string; page?: number; size?: number } = {}) => admin<PageResult<AdminUser>>({ url: '/v1/admin/users', method: 'GET', params })
export const getAdminUser = (userId: string) => admin<AdminUserDetail>({ url: `/v1/admin/users/${encodeURIComponent(userId)}`, method: 'GET' })
export const createAdminUser = (data: { account: string; displayName: string; accountType?: 'personal' | 'shared'; expiresAt?: string | null; roleIds?: string[]; initialPassword?: string }) => admin<{ userId: string }>({ url: '/v1/admin/users', method: 'POST', data })
export const updateAdminUser = (userId: string, data: { roleIds?: string[]; expiresAt?: string | null; localEnabled?: boolean }) => admin<AdminUserDetail>({ url: `/v1/admin/users/${encodeURIComponent(userId)}`, method: 'PATCH', data })
export const deleteAdminUser = (userId: string) => admin<void>({ url: `/v1/admin/users/${encodeURIComponent(userId)}`, method: 'DELETE' })
export const unlockAdminUser = (userId: string) => admin<void>({ url: `/v1/admin/users/${encodeURIComponent(userId)}/unlock`, method: 'POST' })
export const getAdminUserPassword = (userId: string) => admin<UserPasswordMetadata>({ url: `/v1/admin/users/${encodeURIComponent(userId)}/password`, method: 'GET' })
export const resetAdminUserPassword = (userId: string, password: string, ifMatch: string) => admin<void>({
  url: `/v1/admin/users/${encodeURIComponent(userId)}/password`, method: 'PUT', data: { password }, headers: { 'If-Match': ifMatch },
})

export const listAdminRoles = () => admin<Role[]>({ url: '/v1/admin/roles', method: 'GET' })
export const listRoleUsers = (roleId: string, params: { keyword?: string; page?: number; size?: number } = {}) => admin<PageResult<AdminUser>>({ url: `/v1/admin/roles/${encodeURIComponent(roleId)}/users`, method: 'GET', params })
export const createAdminRole = (data: { name: string; description?: string }) => admin<{ roleId: string }>({ url: '/v1/admin/roles', method: 'POST', data })
export const updateAdminRole = (roleId: string, data: { name?: string; description?: string | null; enabled?: boolean }) => admin<void>({ url: `/v1/admin/roles/${encodeURIComponent(roleId)}`, method: 'PATCH', data })
export const deleteAdminRole = (roleId: string) => admin<void>({ url: `/v1/admin/roles/${encodeURIComponent(roleId)}`, method: 'DELETE' })
export const listPermissionPoints = () => admin<PermissionPoint[]>({ url: '/v1/admin/permission-points', method: 'GET' })
export const getRoleGrants = (roleId: string) => admin<RoleGrants>({ url: `/v1/admin/roles/${encodeURIComponent(roleId)}/grants`, method: 'GET' })
export const putRoleGrants = (roleId: string, data: RoleGrants) => admin<RoleGrants>({ url: `/v1/admin/roles/${encodeURIComponent(roleId)}/grants`, method: 'PUT', data })

export const listDataPermissionUsers = (params: { roleId?: string; keyword?: string; page?: number; size?: number } = {}) => admin<PageResult<DataPermissionUser>>({ url: '/v1/admin/data-permissions/users', method: 'GET', params })
export const getUserDataPermissions = (userId: string) => admin<{ dashboards: DataPermissionDashboard[] }>({ url: `/v1/admin/data-permissions/${encodeURIComponent(userId)}`, method: 'GET' })
export const putUserDataPermission = (userId: string, dashboardCode: string, data: UserScopePayload) => admin<DataPermissionDashboard>({ url: `/v1/admin/data-permissions/${encodeURIComponent(userId)}/${encodeURIComponent(dashboardCode)}`, method: 'PUT', data })
export const clearUserDataPermission = (userId: string, dashboardCode: string) => admin<void>({ url: `/v1/admin/data-permissions/${encodeURIComponent(userId)}/${encodeURIComponent(dashboardCode)}`, method: 'DELETE' })
export const getScopeDimensions = () => admin<ScopeDimensions>({ url: '/v1/admin/scope-dimensions', method: 'GET' })
export const getScopeDimensionHierarchy = (dashboardCode: string) => admin<ScopeDimensionHierarchy>({ url: '/v1/admin/scope-dimensions/hierarchy', method: 'GET', params: { dashboardCode } })
export const refreshScopeDimensions = () => admin<ScopeDimensions>({ url: '/v1/admin/scope-dimensions/refresh', method: 'POST' })

export const getSystemSso = () => admin<SsoConfig>({ url: '/v1/admin/system/sso', method: 'GET' })
export const putSystemSso = (data: {
  enabled: boolean; issuer: string; authorizationEndpoint: string; tokenEndpoint: string
  clientId: string; redirectUri: string; accountClaim: string; nameClaim: string; buttonLabel?: string; clientSecret?: string
}) => admin<SsoConfig>({ url: '/v1/admin/system/sso', method: 'PUT', data })
export const listSystemSsoRevisions = () => admin<SsoRevision[]>({ url: '/v1/admin/system/sso/revisions', method: 'GET' })
export const restoreSystemSsoRevision = (revisionNo: number) => admin<SsoConfig>({ url: `/v1/admin/system/sso/revisions/${revisionNo}/restore`, method: 'POST' })
export const getSessionPolicy = () => admin<SessionPolicy>({ url: '/v1/admin/system/session-policy', method: 'GET' })
export const putSessionPolicy = (data: { personalIdleMinutes: number; exemptSharedAccounts: boolean }) => admin<SessionPolicy>({ url: '/v1/admin/system/session-policy', method: 'PUT', data })
export const getIamSyncStatus = () => admin<IamSyncStatus>({ url: '/v1/admin/system/iam-sync', method: 'GET' })
export const triggerIamSync = () => admin<IamSyncStatus>({ url: '/v1/admin/system/iam-sync', method: 'POST' })

export const listAdminDirectories = () => admin<AdminDirectory[]>({ url: '/v1/admin/directories', method: 'GET' })
export const createAdminDirectory = (data: { name: string; description?: string }) => admin<{ directoryId: string }>({ url: '/v1/admin/directories', method: 'POST', data })
export const updateAdminDirectory = (id: string, data: { name?: string; description?: string | null }) => admin<void>({ url: `/v1/admin/directories/${encodeURIComponent(id)}`, method: 'PATCH', data })
export const deleteAdminDirectory = (id: string) => admin<void>({ url: `/v1/admin/directories/${encodeURIComponent(id)}`, method: 'DELETE' })
export const orderAdminDirectories = (orderedIds: string[]) => admin<void>({ url: '/v1/admin/directories/order', method: 'PATCH', data: { orderedIds } })
export const listAdminDashboards = () => admin<AdminDashboard[]>({ url: '/v1/admin/dashboards', method: 'GET' })
export const getAdminDashboard = (code: string) => admin<AdminDashboardDetail>({ url: `/v1/admin/dashboards/${encodeURIComponent(code)}`, method: 'GET' })
export const updateAdminDashboard = (code: string, data: { displayName?: string | null; directoryId?: string | null; note?: string | null }) => admin<AdminDashboard>({ url: `/v1/admin/dashboards/${encodeURIComponent(code)}`, method: 'PATCH', data })
export const publishAdminDashboard = (code: string) => admin<AdminDashboard>({ url: `/v1/admin/dashboards/${encodeURIComponent(code)}/publish`, method: 'POST', data: { acknowledgeUnlimitedData: true } })
export const unpublishAdminDashboard = (code: string) => admin<AdminDashboard>({ url: `/v1/admin/dashboards/${encodeURIComponent(code)}/unpublish`, method: 'POST' })
export const orderAdminDashboards = (directoryId: string | null, orderedCodes: string[]) => admin<AdminDashboard[]>({ url: '/v1/admin/dashboards/order', method: 'PATCH', data: { directoryId, orderedCodes } })
export const batchDirectoryAdminDashboards = (codes: string[], directoryId: string) => admin<AdminDashboard[]>({ url: '/v1/admin/dashboards/batch-directory', method: 'POST', data: { codes, directoryId } })
