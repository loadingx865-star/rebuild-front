import { registerMockHandler } from '../registry'
import type { MockReply, MockRequestContext } from '../types'
import { ZERO_DEFECT_MOCK_ROUTES, buildZeroDefectMockSnapshot } from '../data/zeroDefect'

const PREFIX = '/v1/dashboards/ZERO_DEFECT'
export function registerZeroDefectMockHandlers(): void {
  registerMockHandler((ctx: MockRequestContext): MockReply | undefined => {
    if (ctx.method !== 'GET' || !ctx.path.startsWith(PREFIX)) return undefined
    if (ctx.path === `${PREFIX}/routes`) return { status: 200, data: ZERO_DEFECT_MOCK_ROUTES }
    if (ctx.path === `${PREFIX}/factories`) return { status: 200, data: [{ factoryCode: 'LCT_MESSMT', displayName: '惠州-制造-制造三部【二期】', routeId: ZERO_DEFECT_MOCK_ROUTES[0].routeId }] }
    if (/\/factories\/[^/]+\/departments$/.test(ctx.path)) return { status: 200, data: ['惠州-制造-制造三部【二期】'] }
    if (/\/departments\/[^/]+\/segments$/.test(ctx.path)) return { status: 200, data: ['SMT'] }
    if (/\/segments\/[^/]+\/lines$/.test(ctx.path)) return { status: 200, data: ['24S04'] }
    const snapshot = ctx.path.match(/^\/v1\/dashboards\/ZERO_DEFECT\/routes\/([^/]+)\/snapshot$/)
    if (snapshot) return { status: 200, data: buildZeroDefectMockSnapshot(), headers: { ETag: `mock-ZERO_DEFECT-${snapshot[1]}` } }
    return undefined
  })
}
