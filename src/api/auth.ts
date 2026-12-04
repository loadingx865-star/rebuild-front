import { httpClient, request, type HttpResponse } from './http'
import type { AllowedScopes, UserProfile } from '@/types/auth'

export interface LoginPayload {
  account: string
  password: string
}

export const SSO_HANDOFF_HASH_KEYS = {
  token: 'sso_token',
  expiresAt: 'sso_expires_at',
} as const

export interface SsoHandoffParams {
  token: string
  expiresAt: string | null
}

/**
 * 解析后端 SSO 回调追加在 URL fragment 中的会话交接参数：
 * `#sso_token=<会话 JWT>&sso_expires_at=<ISO-8601>`。
 * fragment 不会发送到服务端；调用方读取后必须立即从地址栏清除。
 */
export function parseSsoHandoffHash(hash: string): SsoHandoffParams | null {
  const raw = hash.startsWith('#') ? hash.slice(1) : hash
  if (!raw) return null
  const params = new URLSearchParams(raw)
  const token = params.get(SSO_HANDOFF_HASH_KEYS.token)?.trim()
  if (!token) return null
  return {
    token,
    expiresAt: params.get(SSO_HANDOFF_HASH_KEYS.expiresAt)?.trim() || null,
  }
}

export const fetchSsoAvailability = () => request<{ enabled: boolean; buttonLabel?: string }>({ url: '/v1/auth/sso', method: 'GET' })
export function startSsoLogin(): void { window.location.assign('/api/v1/auth/sso/login') }

/**
 * POST /api/v1/auth/token 登录
 * 后端返回 accessToken + 用户信息（含角色权限）
 */
export function login(payload: LoginPayload): Promise<HttpResponse<{
  accessToken: string
  tokenType: string
  expiresIn: number | null
  expiresAt: string | null
  account: string
  displayName: string
  userId: string
  roleCodes: string[]
  permissions: string[]
}>> {
  return request({
    url: '/v1/auth/token',
    method: 'POST',
    data: payload,
  })
}

/** POST /api/v1/auth/logout：注销当前服务端会话。 */
export async function logoutSession(): Promise<void> {
  const response = await httpClient.post('/v1/auth/logout')
  if (response.status !== 204) {
    throw new Error('Logout was not confirmed by the server')
  }
}

/**
 * GET /api/v1/auth/me 获取当前登录用户信息
 */
export function fetchUserProfile(): Promise<HttpResponse<UserProfile>> {
  return request<UserProfile>({
    url: '/v1/auth/me',
    method: 'GET',
  })
}

/** 修改成功后所有旧令牌立即失效，调用方须清理会话并引导重新登录。 */
export function changePassword(payload: { oldPassword: string; newPassword: string }): Promise<HttpResponse<void>> {
  return request<void>({
    url: '/v1/auth/password',
    method: 'PUT',
    data: payload,
  })
}

/** Report a real user interaction to keep the server-side idle session alive. */
export async function reportActivity(): Promise<void> {
  const response = await httpClient.post('/v1/auth/activity')
  if (response.status !== 204) throw new Error('Activity was not accepted by the server')
}

/**
 * 获取用户数据范围
 * 
 * 注意：后端无此接口。数据范围是前端 Portal 页本地维护的功能，
 * 由用户手动选择工厂/车间/线体/班次。
 * 此处直接返回空数据，由 Portal 页的 catch 分支触发 mock profile。
 */
export async function fetchAllowedScopes(): Promise<HttpResponse<AllowedScopes>> {
  const empty: AllowedScopes = { factories: [], workshops: [], lines: [], shifts: [] }
  return { success: false, code: -1, message: '后端未提供 scopes 接口，使用前端本地数据', data: empty }
}
