import { registerMockHandler } from '../registry'
import type { MockReply, MockRequestContext } from '../types'

type SnapshotBuilder = (routeId: string, query: URLSearchParams) => unknown

interface DashboardMock {
  /** `/v1/dashboards/{dashboardCode}/routes` 返回的路由目录。 */
  routes: Array<Record<string, unknown>>
  /** 路由 → 快照。返回 `undefined` 时回落到「按 routeId 生成通用快照」。 */
  snapshot?: SnapshotBuilder
}

/**
 * 各看板的 Mock 目录（`/v1/dashboards/**` 系列）。
 *
 * 线体家族不在这里 —— 它们走 `/v1/kbn01/**`，见 `handlers/kbn01.ts`。
 * 未列入的看板会返回 404，便于在浏览器里一眼看出「哪个看板还没补 mock 数据」。
 */
const DASHBOARDS: Record<string, DashboardMock> = {}

export function registerDashboardRoutes(dashboardCode: string, mock: DashboardMock): void {
  DASHBOARDS[dashboardCode] = mock
}

function notImplemented(dashboardCode: string, detail: string): MockReply {
  return {
    status: 501,
    data: {
      code: 'MOCK_NOT_IMPLEMENTED',
      message: `[mock] ${dashboardCode} 的 ${detail} 尚未补全`,
      timestamp: new Date().toISOString(),
    },
  }
}

/** 通用 `/v1/dashboards/{code}/routes` + `.../snapshot` 分发。 */
export function registerDashboardMockHandlers(): void {
  registerMockHandler((ctx: MockRequestContext): MockReply | undefined => {
    const routesMatch = ctx.path.match(/^\/v1\/dashboards\/([^/]+)\/routes$/)
    if (ctx.method === 'GET' && routesMatch) {
      const code = decodeURIComponent(routesMatch[1])
      const mock = DASHBOARDS[code]
      if (!mock) return notImplemented(code, '路由目录')
      return { status: 200, data: mock.routes }
    }

    const snapshotMatch = ctx.path.match(/^\/v1\/dashboards\/([^/]+)\/routes\/([^/]+)\/snapshot$/)
    if (ctx.method === 'GET' && snapshotMatch) {
      const code = decodeURIComponent(snapshotMatch[1])
      const routeId = decodeURIComponent(snapshotMatch[2])
      const mock = DASHBOARDS[code]
      if (!mock) return notImplemented(code, '快照')
      const data = mock.snapshot?.(routeId, ctx.query)
      if (data === undefined) return notImplemented(code, `快照(${routeId})`)
      return { status: 200, data, headers: { ETag: `mock-${code}-${routeId}` } }
    }

    return undefined
  })
}
