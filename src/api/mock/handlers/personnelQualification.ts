import { registerMockHandler } from '../registry'
import type { MockReply, MockRequestContext } from '../types'
import {
  PERSONNEL_QUALIFICATION_MOCK_ROUTES,
  buildPersonnelQualificationMockSnapshot,
} from '../data/personnelQualification'

const PREFIX = '/v1/dashboards/ZERO_DEFECT_STAFF_QUALIFICATION'

/**
 * KBN-07 人员资质看板（ZERO_DEFECT_STAFF_QUALIFICATION）Mock。
 * 覆盖 routes / snapshot；映射走生产代码 `mapStaffQualificationLineStaffs`。
 */
export function registerPersonnelQualificationMockHandlers(): void {
  registerMockHandler((ctx: MockRequestContext): MockReply | undefined => {
    if (ctx.method !== 'GET') return undefined
    if (!ctx.path.startsWith(PREFIX)) return undefined

    if (ctx.path === `${PREFIX}/routes`) {
      return { status: 200, data: PERSONNEL_QUALIFICATION_MOCK_ROUTES }
    }
    if (ctx.path === `${PREFIX}/factories`) {
      return {
        status: 200,
        data: [{
          factoryCode: 'LCT_MESSMT',
          displayName: '惠州-制造-制造三部【二期】',
          routeId: PERSONNEL_QUALIFICATION_MOCK_ROUTES[0].routeId,
        }],
      }
    }
    if (/\/factories\/[^/]+\/departments$/.test(ctx.path)) {
      return { status: 200, data: ['惠州-制造-制造三部【二期】'] }
    }
    if (/\/factories\/[^/]+\/departments\/[^/]+\/segments$/.test(ctx.path)) {
      return { status: 200, data: ['SMT'] }
    }
    if (/\/factories\/[^/]+\/departments\/[^/]+\/segments\/[^/]+\/lines$/.test(ctx.path)) {
      return { status: 200, data: ['24S04'] }
    }

    const snapshotMatch = ctx.path.match(/^\/v1\/dashboards\/ZERO_DEFECT_STAFF_QUALIFICATION\/routes\/([^/]+)\/snapshot$/)
    if (snapshotMatch) {
      const routeId = decodeURIComponent(snapshotMatch[1])
      return {
        status: 200,
        data: buildPersonnelQualificationMockSnapshot(),
        headers: { ETag: `mock-ZERO_DEFECT_STAFF_QUALIFICATION-${routeId}` },
      }
    }

    return undefined
  })
}
