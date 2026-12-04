import { registerMockHandler } from '../registry'
import type { MockReply, MockRequestContext } from '../types'
import {
  EQUIPMENT_MAINTENANCE_MOCK_ROUTES,
  buildEquipmentMaintenanceMockSnapshot,
} from '../data/equipmentMaintenance'

const PREFIX = '/v1/dashboards/EQUIPMENT_MAINTENANCE'

/**
 * KBN-09 设备保养看板（EQUIPMENT_MAINTENANCE）Mock。
 * 覆盖 routes / snapshot；映射走生产代码 `mapEquipmentMaintenanceLineRows`。
 */
export function registerEquipmentMaintenanceMockHandlers(): void {
  registerMockHandler((ctx: MockRequestContext): MockReply | undefined => {
    if (ctx.method !== 'GET') return undefined
    if (!ctx.path.startsWith(PREFIX)) return undefined

    if (ctx.path === `${PREFIX}/routes`) {
      return { status: 200, data: EQUIPMENT_MAINTENANCE_MOCK_ROUTES }
    }
    if (/\/departments\/[^/]+\/[^/]+\/workshops$/.test(ctx.path)) return { status: 200, data: [{ workshop: 'SMT2', bigsscode: '6' }] }
    if (/\/departments\/[^/]+\/[^/]+\/process-sections$/.test(ctx.path)) return { status: 200, data: [{ processSection: '贴片' }] }
    if (/\/departments\/[^/]+\/[^/]+\/tblss-lines$/.test(ctx.path)) return { status: 200, data: [{ sscode: '23S03', processSection: '贴片', workshop: 'SMT2' }] }

    const snapshotMatch = ctx.path.match(/^\/v1\/dashboards\/EQUIPMENT_MAINTENANCE\/routes\/([^/]+)\/snapshot$/)
    if (snapshotMatch) {
      const routeId = decodeURIComponent(snapshotMatch[1])
      return {
        status: 200,
        data: buildEquipmentMaintenanceMockSnapshot(),
        headers: { ETag: `mock-EQUIPMENT_MAINTENANCE-${routeId}` },
      }
    }

    return undefined
  })
}
