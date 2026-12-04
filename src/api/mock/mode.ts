/**
 * Mock 数据源开关。
 *
 * 只有显式设置 `VITE_DATA_SOURCE=mock` 时才启用。默认（未设置）走真实后端，
 * 因此本模块对生产/联调环境零影响 —— 这正是「不得影响已过审看板」的前提。
 *
 * 启动方式见 `scripts/dev-mock.mjs` 与 README「Mock 模式」。
 */
export function isMockDataSource(): boolean {
  try {
    // VITE_DATA_SOURCE is the current switch and must override the legacy
    // VITE_DASHBOARD_DATA_SOURCE value when both are present (for example
    // `VITE_DATA_SOURCE=real` while a developer .env still says mock).
    const configured = import.meta.env?.VITE_DATA_SOURCE ?? import.meta.env?.VITE_DASHBOARD_DATA_SOURCE
    return String(configured ?? '').trim().toLowerCase() === 'mock'
  } catch {
    return false
  }
}

/** Mock 登录返回的固定 token；不参与任何真实鉴权。 */
export const MOCK_ACCESS_TOKEN = 'mock-access-token'

export const MOCK_USER = {
  account: 'mock',
  displayName: '联调演示账号',
  userId: 'mock-user-0001',
  roleCodes: ['ADMIN'],
  permissions: ['admin:user:manage', 'dashboard:view:all'],
} as const
