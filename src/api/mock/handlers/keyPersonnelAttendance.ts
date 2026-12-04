import { registerMockHandler } from '../registry'
import type { MockReply, MockRequestContext } from '../types'
import {
  KEY_PERSONNEL_MOCK_ROUTES,
  buildKeyPersonnelMockSnapshot,
} from '../data/keyPersonnelAttendance'

const PREFIX = '/v1/dashboards/KEY_POSITION_ATTENDANCE'

/**
 * KBN-08 关键岗位人员看板（KEY_POSITION_ATTENDANCE）Mock。
 * 覆盖 routes / snapshot；映射走生产代码 `fetchKeyPersonnelAttendanceSnapshot`。
 */
export function registerKeyPersonnelMockHandlers(): void {
  registerMockHandler((ctx: MockRequestContext): MockReply | undefined => {
    if (ctx.method !== 'GET') return undefined
    if (!ctx.path.startsWith(PREFIX)) return undefined

    if (ctx.path === `${PREFIX}/routes`) {
      return { status: 200, data: KEY_PERSONNEL_MOCK_ROUTES }
    }
    if (/\/factories\/[^/]+\/departments$/.test(ctx.path)) {
      return { status: 200, data: ['制造三部'] }
    }

    const snapshotMatch = ctx.path.match(/^\/v1\/dashboards\/KEY_POSITION_ATTENDANCE\/routes\/([^/]+)\/snapshot$/)
    if (snapshotMatch) {
      const routeId = decodeURIComponent(snapshotMatch[1])
      if (!KEY_PERSONNEL_MOCK_ROUTES.some((route) => route.routeId === routeId)) {
        return {
          status: 404,
          data: { code: 'ROUTE_NOT_FOUND', message: `[mock] 未注册的关键岗位路由：${routeId}`, timestamp: new Date().toISOString() },
        }
      }
      return {
        status: 200,
        data: buildKeyPersonnelMockSnapshot(),
        headers: { ETag: `mock-KEY_POSITION_ATTENDANCE-${routeId}` },
      }
    }

    return undefined
  })
}
