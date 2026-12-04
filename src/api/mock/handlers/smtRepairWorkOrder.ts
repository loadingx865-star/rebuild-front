import { registerMockHandler } from '../registry'
import type { MockReply, MockRequestContext } from '../types'
import { SMT_REPAIR_WORK_ORDER_MOCK_ROUTES, buildSmtRepairWorkOrderMockSnapshot } from '../data/smtRepairWorkOrder'

const PREFIX = '/v1/dashboards/SMT_REPAIR_WORK_ORDER'
export function registerSmtRepairWorkOrderMockHandlers(): void {
  registerMockHandler((ctx: MockRequestContext): MockReply | undefined => {
    if (ctx.method !== 'GET' || !ctx.path.startsWith(PREFIX)) return undefined
    if (ctx.path === `${PREFIX}/routes`) return { status: 200, data: SMT_REPAIR_WORK_ORDER_MOCK_ROUTES }
    if (ctx.path.includes('/factories/') && ctx.path.endsWith('/workshops')) return { status: 200, data: [{ segcode: 'TS', segDesc: '三部SMT维修车间' }] }
    const snapshot = ctx.path.match(/^\/v1\/dashboards\/SMT_REPAIR_WORK_ORDER\/routes\/([^/]+)\/snapshot$/)
    if (snapshot) return { status: 200, data: buildSmtRepairWorkOrderMockSnapshot(), headers: { ETag: `mock-SMT_REPAIR_WORK_ORDER-${snapshot[1]}` } }
    return undefined
  })
}
