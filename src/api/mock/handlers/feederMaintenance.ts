import { registerMockHandler } from '../registry'
import type { MockReply, MockRequestContext } from '../types'
import { FEEDER_MAINTENANCE_MOCK_ROUTES, buildFeederMaintenanceMockSnapshot } from '../data/feederMaintenance'

const PREFIX = '/v1/dashboards/FEEDER_MAINTENANCE_WARNING'
export function registerFeederMaintenanceMockHandlers(): void {
  registerMockHandler((ctx: MockRequestContext): MockReply | undefined => {
    if (ctx.method !== 'GET' || !ctx.path.startsWith(PREFIX)) return undefined
    if (ctx.path === `${PREFIX}/routes`) return { status: 200, data: FEEDER_MAINTENANCE_MOCK_ROUTES }
    const snapshot = ctx.path.match(/^\/v1\/dashboards\/FEEDER_MAINTENANCE_WARNING\/routes\/([^/]+)\/snapshot$/)
    if (snapshot) return { status: 200, data: buildFeederMaintenanceMockSnapshot(), headers: { ETag: `mock-FEEDER_MAINTENANCE_WARNING-${snapshot[1]}` } }
    return undefined
  })
}
