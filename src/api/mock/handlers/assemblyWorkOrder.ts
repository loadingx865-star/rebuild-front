import { registerMockHandler } from '../registry'
import type { MockReply, MockRequestContext } from '../types'
import {
  ASSEMBLY_WORK_ORDER_MOCK_DISCOVERY,
  ASSEMBLY_WORK_ORDER_MOCK_ROUTES,
  buildAssemblyWorkOrderMockSnapshot,
  buildAssemblyWorkOrderWipDetail,
} from '../data/assemblyWorkOrder'

const PREFIX = '/v1/dashboards/HMI_WORK_ORDER_WIP'

/**
 * KBN-13 HMI 在制工单看板（HMI_WORK_ORDER_WIP）Mock。
 * 覆盖 routes / discovery / snapshot / 工单WIP明细；映射走生产代码 `mapHmiWorkOrderViewModel`。
 */
export function registerAssemblyWorkOrderMockHandlers(): void {
  registerMockHandler((ctx: MockRequestContext): MockReply | undefined => {
    if (ctx.method !== 'GET') return undefined
    if (!ctx.path.startsWith(PREFIX)) return undefined

    if (ctx.path === `${PREFIX}/routes`) {
      return { status: 200, data: ASSEMBLY_WORK_ORDER_MOCK_ROUTES }
    }

    const discoveryMatch = ctx.path.match(/^\/v1\/dashboards\/HMI_WORK_ORDER_WIP\/routes\/([^/]+)\/discovery$/)
    if (discoveryMatch) {
      return { status: 200, data: ASSEMBLY_WORK_ORDER_MOCK_DISCOVERY }
    }

    const snapshotMatch = ctx.path.match(/^\/v1\/dashboards\/HMI_WORK_ORDER_WIP\/routes\/([^/]+)\/snapshot$/)
    if (snapshotMatch) {
      const routeId = decodeURIComponent(snapshotMatch[1])
      if (!ASSEMBLY_WORK_ORDER_MOCK_ROUTES.some((route) => route.routeId === routeId)) {
        return {
          status: 404,
          data: { code: 'ROUTE_NOT_FOUND', message: `[mock] 未注册的在制工单路由：${routeId}`, timestamp: new Date().toISOString() },
        }
      }
      return {
        status: 200,
        data: buildAssemblyWorkOrderMockSnapshot(),
        headers: { ETag: `mock-HMI_WORK_ORDER_WIP-${routeId}` },
      }
    }

    const detailMatch = ctx.path.match(/^\/v1\/dashboards\/HMI_WORK_ORDER_WIP\/routes\/([^/]+)\/work-orders\/([^/]+)\/wip-detail$/)
    if (detailMatch) {
      const routeId = decodeURIComponent(detailMatch[1])
      const moCode = decodeURIComponent(detailMatch[2])
      if (!ASSEMBLY_WORK_ORDER_MOCK_ROUTES.some((route) => route.routeId === routeId)) {
        return { status: 404, data: { code: 'ROUTE_NOT_FOUND', message: `[mock] 未注册的在制工单路由：${routeId}` } }
      }
      const data = buildAssemblyWorkOrderWipDetail(moCode)
      return data
        ? { status: 200, data }
        : { status: 404, data: { code: 'WORK_ORDER_NOT_FOUND', message: '[mock] 当前路由范围内无此工单' } }
    }

    return undefined
  })
}
