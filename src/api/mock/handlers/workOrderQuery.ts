import { registerMockHandler } from '../registry'
import type { MockReply, MockRequestContext } from '../types'
import { WORK_ORDER_QUERY_MOCK_ROUTES, buildWorkOrderQueryMockSnapshot } from '../data/workOrderQuery'

const PREFIX = '/v1/dashboards/WORK_ORDER_WIP_GENERAL'

export function registerWorkOrderQueryMockHandlers(): void {
  registerMockHandler((ctx: MockRequestContext): MockReply | undefined => {
    if (ctx.method !== 'GET' || !ctx.path.startsWith(PREFIX)) return undefined
    if (ctx.path === `${PREFIX}/routes`) return { status: 200, data: WORK_ORDER_QUERY_MOCK_ROUTES }
    const segments = ctx.path.match(/^\/v1\/dashboards\/WORK_ORDER_WIP_GENERAL\/routes\/([^/]+)\/segments$/)
    if (segments) return { status: 200, data: [{ segCode: 'ASSEMBLY', segName: '组装一车间' }] }
    const snapshot = ctx.path.match(/^\/v1\/dashboards\/WORK_ORDER_WIP_GENERAL\/routes\/([^/]+)\/snapshot$/)
    if (snapshot) return { status: 200, data: buildWorkOrderQueryMockSnapshot(), headers: { ETag: `mock-WORK_ORDER_WIP_GENERAL-${snapshot[1]}` } }
    return undefined
  })
}
