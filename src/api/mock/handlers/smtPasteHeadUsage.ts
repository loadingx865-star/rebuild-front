import { registerMockHandler } from '../registry'
import type { MockReply, MockRequestContext } from '../types'
import {
  SMT_SUCTION_NOZZLE_MOCK_DEPARTMENTS,
  SMT_SUCTION_NOZZLE_MOCK_DEPARTMENT_ROUTES,
  buildSmtPasteHeadUsageMockSnapshot,
} from '../data/smtPasteHeadUsage'

const PREFIX = '/v1/dashboards/SMT_SUCTION_NOZZLE_USAGE'
export function registerSmtPasteHeadUsageMockHandlers(): void {
  registerMockHandler((ctx: MockRequestContext): MockReply | undefined => {
    if (ctx.method !== 'GET' || !ctx.path.startsWith(PREFIX)) return undefined
    if (ctx.path === `${PREFIX}/routes`) return { status: 200, data: SMT_SUCTION_NOZZLE_MOCK_DEPARTMENTS }
    const departmentRoutes = ctx.path.match(/^\/v1\/dashboards\/SMT_SUCTION_NOZZLE_USAGE\/departments\/([^/]+)\/routes$/)
    if (departmentRoutes) {
      const departmentCode = decodeURIComponent(departmentRoutes[1])
      return {
        status: 200,
        data: SMT_SUCTION_NOZZLE_MOCK_DEPARTMENT_ROUTES.filter((route) => route.departmentCode === departmentCode),
      }
    }
    if (ctx.path.includes('/factories/') && ctx.path.endsWith('/departments')) return { status: 200, data: [{ departmentCode: 'SMT一车间' }] }
    const snapshot = ctx.path.match(/^\/v1\/dashboards\/SMT_SUCTION_NOZZLE_USAGE\/routes\/([^/]+)\/snapshot$/)
    if (snapshot) return { status: 200, data: buildSmtPasteHeadUsageMockSnapshot(), headers: { ETag: `mock-SMT_SUCTION_NOZZLE_USAGE-${snapshot[1]}` } }
    return undefined
  })
}
