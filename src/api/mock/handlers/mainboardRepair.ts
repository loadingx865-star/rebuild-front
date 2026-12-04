import { registerMockHandler } from '../registry'
import type { MockReply, MockRequestContext } from '../types'
import {
  MAINBOARD_REPAIR_MOCK_ROUTES,
  buildMainboardRepairMockSnapshot,
} from '../data/mainboardRepair'

const PREFIX = '/v1/dashboards/SMT_MAINBOARD_REPAIR'

/**
 * KBN-16 SMT主板维修看板（SMT_MAINBOARD_REPAIR）Mock。
 * 覆盖 routes / snapshot；映射走生产代码 `mapMainboardRepairSnapshot`。
 */
export function registerMainboardRepairMockHandlers(): void {
  registerMockHandler((ctx: MockRequestContext): MockReply | undefined => {
    if (ctx.method !== 'GET') return undefined
    if (!ctx.path.startsWith(PREFIX)) return undefined

    if (ctx.path === `${PREFIX}/routes`) {
      return { status: 200, data: MAINBOARD_REPAIR_MOCK_ROUTES }
    }
    if (ctx.path.includes('/factories/') && ctx.path.endsWith('/workshops')) {
      return { status: 200, data: [{ segcode: 'TS', segDesc: 'SMT维修车间' }] }
    }

    const snapshotMatch = ctx.path.match(/^\/v1\/dashboards\/SMT_MAINBOARD_REPAIR\/routes\/([^/]+)\/snapshot$/)
    if (snapshotMatch) {
      const routeId = decodeURIComponent(snapshotMatch[1])
      if (!MAINBOARD_REPAIR_MOCK_ROUTES.some((route) => route.routeId === routeId)) return undefined
      return {
        status: 200,
        data: buildMainboardRepairMockSnapshot(),
        headers: { ETag: `mock-SMT_MAINBOARD_REPAIR-${routeId}` },
      }
    }

    return undefined
  })
}
