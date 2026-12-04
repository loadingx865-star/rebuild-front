import { registerMockHandler } from '../registry'
import type { MockReply, MockRequestContext } from '../types'
import {
  BOARD_TEST_MOCK_BIG_LINES,
  BOARD_TEST_MOCK_FACTORIES,
  BOARD_TEST_MOCK_LINES,
  BOARD_TEST_MOCK_MODES,
  BOARD_TEST_MOCK_ROUTES,
  BOARD_TEST_MOCK_STATION_FILTERS,
  BOARD_TEST_MOCK_WORKSHOPS,
  buildBoardTestMockSnapshot,
} from '../data/boardTest'

const PREFIX = '/v1/dashboards/BOARD_TEST_STATUS_MONITOR'

function ok(data: unknown): MockReply {
  return { status: 200, data }
}

/**
 * 板测制程段测试状态监控看板（BOARD_TEST_STATUS_MONITOR）Mock。
 *
 * 覆盖 discovery 级联（modes/factories/big-lines/workshops/lines/station-filters）
 * + 路由目录 + 9 组件快照。快照映射仍走生产代码 `fetchBoardTestStatusSnapshot`。
 */
export function registerBoardTestMockHandlers(): void {
  registerMockHandler((ctx: MockRequestContext): MockReply | undefined => {
    if (ctx.method !== 'GET') return undefined
    if (!ctx.path.startsWith(PREFIX)) return undefined

    // 路由目录
    if (ctx.path === `${PREFIX}/routes`) {
      return ok(BOARD_TEST_MOCK_ROUTES)
    }

    // 快照（routeId = `hz~23T05`，factoryAnchor~SSCODE）
    const snapshotMatch = ctx.path.match(/^\/v1\/dashboards\/BOARD_TEST_STATUS_MONITOR\/routes\/([^/]+)\/snapshot$/)
    if (snapshotMatch) {
      const routeId = decodeURIComponent(snapshotMatch[1])
      if (!routeId.includes('~')) {
        return {
          status: 404,
          data: { code: 'ROUTE_NOT_FOUND', message: `[mock] 未注册的板测路由：${routeId}`, timestamp: new Date().toISOString() },
        }
      }
      return {
        status: 200,
        data: buildBoardTestMockSnapshot(),
        headers: { ETag: `mock-BOARD_TEST_STATUS_MONITOR-${routeId}` },
      }
    }

    // discovery 级联
    if (ctx.path === `${PREFIX}/modes`) {
      return ok(BOARD_TEST_MOCK_MODES)
    }

    if (ctx.path === `${PREFIX}/factories`) {
      return ok(BOARD_TEST_MOCK_FACTORIES)
    }

    const bigLinesMatch = ctx.path.match(/^\/v1\/dashboards\/BOARD_TEST_STATUS_MONITOR\/factories\/([^/]+)\/big-lines$/)
    if (bigLinesMatch) {
      return ok(BOARD_TEST_MOCK_BIG_LINES)
    }

    const workshopsMatch = ctx.path.match(/^\/v1\/dashboards\/BOARD_TEST_STATUS_MONITOR\/factories\/[^/]+\/big-lines\/[^/]+\/workshops$/)
    if (workshopsMatch) {
      return ok(BOARD_TEST_MOCK_WORKSHOPS)
    }

    const linesMatch = ctx.path.match(/^\/v1\/dashboards\/BOARD_TEST_STATUS_MONITOR\/factories\/[^/]+\/big-lines\/[^/]+\/workshops\/[^/]+\/lines$/)
    if (linesMatch) {
      return ok(BOARD_TEST_MOCK_LINES)
    }

    const stationFiltersMatch = ctx.path.match(/^\/v1\/dashboards\/BOARD_TEST_STATUS_MONITOR\/factories\/[^/]+\/lines\/[^/]+\/station-filters$/)
    if (stationFiltersMatch) {
      return ok(BOARD_TEST_MOCK_STATION_FILTERS)
    }

    return undefined
  })
}
