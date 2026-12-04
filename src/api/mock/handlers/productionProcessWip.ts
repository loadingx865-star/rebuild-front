import { registerMockHandler } from '../registry'
import type { MockReply, MockRequestContext } from '../types'
import { encodeRouteId } from '../../routeIdPath'
import {
  PRODUCTION_PROCESS_WIP_MOCK_ROUTES,
  PRODUCTION_PROCESS_WIP_MOCK_LINE_OPTIONS,
  buildProductionProcessWipMockSnapshot,
  buildProductionProcessWipOperationDetail,
} from '../data/productionProcessWip'

const PREFIX = '/v1/dashboards/PRODUCTION_PROCESS_WIP'
export function registerProductionProcessWipMockHandlers(): void {
  registerMockHandler((ctx: MockRequestContext): MockReply | undefined => {
    if (ctx.method !== 'GET' || !ctx.path.startsWith(PREFIX)) return undefined
    if (ctx.path === `${PREFIX}/routes`) return { status: 200, data: PRODUCTION_PROCESS_WIP_MOCK_ROUTES }
    if (ctx.path === `${PREFIX}/bases`) return { status: 200, data: [{ baseCode: 'hz', displayName: '惠州' }] }
    if (ctx.path === `${PREFIX}/departments`) return { status: 200, data: [{ baseCode: 'hz', factoryCode: 'LCT_MESSMT', displayName: '惠州-制造-制造三部【二期】', routeId: PRODUCTION_PROCESS_WIP_MOCK_ROUTES[0].routeId }] }
    if (/\/departments\/[^/]+\/workshops$/.test(ctx.path)) return { status: 200, data: [{ workshopName: 'SMT2' }] }
    if (/\/departments\/[^/]+\/workshops\/[^/]+\/process-sections$/.test(ctx.path)) return { status: 200, data: [{ processSection: '贴片' }] }
    if (/\/departments\/[^/]+\/workshops\/[^/]+\/process-sections\/[^/]+\/lines$/.test(ctx.path)) return {
      status: 200,
      data: PRODUCTION_PROCESS_WIP_MOCK_LINE_OPTIONS,
    }
    const snapshot = ctx.path.match(/^\/v1\/dashboards\/PRODUCTION_PROCESS_WIP\/routes\/([^/]+)\/snapshot$/)
    if (snapshot && snapshot[1] === PRODUCTION_PROCESS_WIP_MOCK_ROUTES[0].routeId) return { status: 200, data: buildProductionProcessWipMockSnapshot(), headers: { ETag: `mock-PRODUCTION_PROCESS_WIP-${snapshot[1]}` } }
    const detail = ctx.path.match(/^\/v1\/dashboards\/PRODUCTION_PROCESS_WIP\/routes\/([^/]+)\/wip-details$/)
    if (detail) {
      const route = PRODUCTION_PROCESS_WIP_MOCK_ROUTES.find((route) => encodeRouteId(route.routeId) === detail[1])
      if (!route) return { status: 404, data: { code: 'ROUTE_NOT_FOUND', message: '[mock] 未注册的生产工序WIP路由' } }
      const data = buildProductionProcessWipOperationDetail(route.routeId, {
        lineCode: ctx.query.get('lineCode') ?? '',
        moCode: ctx.query.get('moCode') ?? '',
        productCode: ctx.query.get('productCode') ?? '',
        operation: ctx.query.get('operation') ?? '',
        opSeq: Number(ctx.query.get('opSeq') ?? 0) || undefined,
        page: Number(ctx.query.get('page') ?? 1) || 1,
        size: Number(ctx.query.get('size') ?? 20) || 20,
        export: ctx.query.get('export') === 'true',
      })
      return data
        ? { status: 200, data }
        : { status: 404, data: { code: 'WIP_DETAIL_NOT_FOUND', message: '[mock] 当前线体、工单、料号或工序不存在' } }
    }
    return undefined
  })
}
