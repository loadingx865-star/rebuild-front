import { registerMockHandler } from '../registry'
import type { MockReply, MockRequestContext } from '../types'

/** Portal / 看板编码 → 后端 dashboardCode 契约（与 `src/api/dashboardCatalog.ts` 对齐）。 */
const CATALOG: Record<string, { portalCode: string; dashboardCode: string; portalName: string }> = {
  key_personnel_attendance: {
    portalCode: 'key_personnel_attendance',
    dashboardCode: 'KEY_POSITION_ATTENDANCE',
    portalName: '关键岗位人员看板',
  },
}

/**
 * `GET /v1/dashboard-catalog/{portalCode}`。
 * 目前只有 KBN-08 会调用（见 kbn08KeyPersonnelAttendancePortal.ts）。
 */
export function registerCatalogMockHandlers(): void {
  registerMockHandler((ctx: MockRequestContext): MockReply | undefined => {
    if (ctx.method !== 'GET') return undefined
    const match = ctx.path.match(/^\/v1\/dashboard-catalog\/(.+)$/)
    if (!match) return undefined
    const entry = CATALOG[decodeURIComponent(match[1])]
    if (!entry) {
      return { status: 404, data: { code: 'CATALOG_NOT_FOUND', message: '[mock] 未配置的 portalCode' } }
    }
    return { status: 200, data: { ...entry, moduleActive: true } }
  })
}
