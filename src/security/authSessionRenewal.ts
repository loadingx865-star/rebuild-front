import { AUTH_CREDENTIALS_STORAGE_KEY } from '@/config/auth'
import { pinia } from '@/store'
import { useAuthStore } from '@/store/auth'

export function clearLoginCredentials(): void {
  if (typeof window === 'undefined') return
  localStorage.removeItem(AUTH_CREDENTIALS_STORAGE_KEY)
}

export function startAuthSessionRenewal(): void {
  // 旧版本曾把明文密码保存在 localStorage 用于续签；永久服务端会话不再需要。
  clearLoginCredentials()
}

/** 清除浏览器端认证状态；服务端注销由调用方先完成。 */
export function clearAuthSession(): void {
  clearLoginCredentials()
  const authStore = useAuthStore(pinia)
  authStore.clearAuth()
}
