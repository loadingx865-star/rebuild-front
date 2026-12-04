import { registerMockHandler } from '../registry'
import type { MockReply, MockRequestContext } from '../types'
import {
  MATERIAL_DEDUCTION_MOCK_ROUTES,
  buildMaterialDeductionMockSnapshot,
} from '../data/materialDeduction'

const PREFIX = '/v1/dashboards/SMT_MATERIAL_DEDUCTION'

/**
 * KBN-04 SMT扣料看板（SMT_MATERIAL_DEDUCTION）Mock。
 * 覆盖 routes / snapshot；映射走生产代码 `mapMaterialDeduction`。
 */
export function registerMaterialDeductionMockHandlers(): void {
  registerMockHandler((ctx: MockRequestContext): MockReply | undefined => {
    if (ctx.method !== 'GET') return undefined
    if (!ctx.path.startsWith(PREFIX)) return undefined

    if (ctx.path === `${PREFIX}/routes`) {
      return { status: 200, data: MATERIAL_DEDUCTION_MOCK_ROUTES }
    }

    const snapshotMatch = ctx.path.match(/^\/v1\/dashboards\/SMT_MATERIAL_DEDUCTION\/routes\/([^/]+)\/snapshot$/)
    if (snapshotMatch) {
      const routeId = decodeURIComponent(snapshotMatch[1])
      return {
        status: 200,
        data: buildMaterialDeductionMockSnapshot(routeId),
        headers: { ETag: `mock-SMT_MATERIAL_DEDUCTION-${routeId}` },
      }
    }

    return undefined
  })
}
