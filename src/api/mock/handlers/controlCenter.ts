import { registerMockHandler } from '../registry'
import type { MockReply, MockRequestContext } from '../types'
import {
  CONTROL_CENTER_MOCK_FACTORIES,
  CONTROL_CENTER_MOCK_ROUTES,
  buildControlCenterMockSnapshot,
  buildControlCenterMockWorkshops,
  findControlCenterMockRoute,
} from '../data/controlCenter'

/**
 * 中控家族的两个后端代号。
 *
 * 真实后端把「中控看板-HMI」（门户入口 `packaging_production`）与「通用-中控看板」
 * （`central_control`）拆成两个 dashboardCode：前者 `CONTROL_CENTER_HMI`，后者
 * `CONTROL_CENTER_GENERAL`（见 `src/api/dashboardFilters.ts` 的
 * `DASHBOARD_ROUTE_CODES`）。两者共用同一份 mock 数据，靠 route 的 `paramGroupCode`
 * 区分（`zkkbsscode` 示例客户定制 / `zkkbsscode_longcheer` 制造通用）。
 *
 * 历史坑（2026-11-05 修）：这里原来只认 `CONTROL_CENTER_GENERAL`，于是
 * 「中控看板-HMI」的筛选弹窗请求 `/v1/dashboards/CONTROL_CENTER_HMI/routes` 时落进
 * `handlers/dashboards.ts` 的通用兜底，返回 501 `MOCK_NOT_IMPLEMENTED`，
 * 界面上只显示「筛选加载失败，请重试」（真因只在 console：
 * `[dashboard-routes] status=501 — CONTROL_CENTER_HMI`）。HMI 看板快照同样 501。
 *
 * 覆盖端点（两个代号各一套）：
 * - `GET /v1/dashboards/{code}/routes`
 * - `GET /v1/dashboards/{code}/routes/{routeId}/snapshot`
 * - `GET /v1/dashboards/{code}/factories`
 * - `GET /v1/dashboards/{code}/factories/{bigsscode}/workshops?paramGroupCode=`
 */
const DASHBOARD_CODE_PATTERN = 'CONTROL_CENTER_(?:GENERAL|HMI)'

const DEFAULT_PARAM_GROUP_BY_CODE: Record<string, string> = {
  CONTROL_CENTER_GENERAL: 'zkkbsscode_longcheer',
  CONTROL_CENTER_HMI: 'zkkbsscode',
}

function notFound(message: string): MockReply {
  return {
    status: 404,
    data: {
      code: 'ROUTE_NOT_FOUND',
      message: `[mock] ${message}`,
      timestamp: new Date().toISOString(),
    },
  }
}

/**
 * 该代号下的路由目录。
 *
 * `CONTROL_CENTER_HMI` 只返回示例客户参数组那条（真实后端按 URI 判定归属，
 * HMI 目录不会把制造通用参数组的线体列出来）；`CONTROL_CENTER_GENERAL` 保持全量，
 * 通用-中控看板靠 `paramGroupCode` 自己挑。
 */
function routesForDashboardCode(dashboardCode: string): Array<Record<string, unknown>> {
  if (dashboardCode !== 'CONTROL_CENTER_HMI') return CONTROL_CENTER_MOCK_ROUTES
  return CONTROL_CENTER_MOCK_ROUTES.filter((route) => route.paramGroupCode === 'zkkbsscode')
}

export function registerControlCenterMockHandlers(): void {
  registerMockHandler((ctx: MockRequestContext): MockReply | undefined => {
    if (ctx.method !== 'GET') return undefined

    const routesMatch = ctx.path.match(
      new RegExp(`^/v1/dashboards/(${DASHBOARD_CODE_PATTERN})/routes$`),
    )
    if (routesMatch) {
      const dashboardCode = routesMatch[1]
      return { status: 200, data: routesForDashboardCode(dashboardCode) }
    }

    const snapshotMatch = ctx.path.match(
      new RegExp(`^/v1/dashboards/(${DASHBOARD_CODE_PATTERN})/routes/([^/]+)/snapshot$`),
    )
    if (snapshotMatch) {
      const dashboardCode = snapshotMatch[1]
      const requestedRouteId = decodeURIComponent(snapshotMatch[2])
      // Portal 在 mock 模式下会为入口确认生成 `mock-{portalCode}` 占位 routeId。
      // 将占位 ID 解析到对应的演示路由，保持真实 API 的 opaque routeId 规则不变。
      const routeId = requestedRouteId === 'mock-central_control'
        ? CONTROL_CENTER_MOCK_ROUTES.find((route) => route.paramGroupCode === 'zkkbsscode_longcheer')?.routeId
        : requestedRouteId === 'mock-packaging_production'
          ? CONTROL_CENTER_MOCK_ROUTES.find((route) => route.paramGroupCode === 'zkkbsscode')?.routeId
          : requestedRouteId
      const resolvedRouteId = typeof routeId === 'string' ? routeId : ''
      const route = resolvedRouteId ? findControlCenterMockRoute(resolvedRouteId) : undefined
      if (!route) return notFound(`未注册的中控路由：${resolvedRouteId}`)
      return {
        status: 200,
        data: buildControlCenterMockSnapshot(resolvedRouteId),
        headers: { ETag: `mock-${dashboardCode}-${requestedRouteId}` },
      }
    }

    const factoriesMatch = ctx.path.match(
      new RegExp(`^/v1/dashboards/(${DASHBOARD_CODE_PATTERN})/factories$`),
    )
    if (factoriesMatch) {
      return { status: 200, data: CONTROL_CENTER_MOCK_FACTORIES }
    }

    const workshopsMatch = ctx.path.match(
      new RegExp(`^/v1/dashboards/(${DASHBOARD_CODE_PATTERN})/factories/([^/]+)/workshops$`),
    )
    if (workshopsMatch) {
      const dashboardCode = workshopsMatch[1]
      const bigsscode = decodeURIComponent(workshopsMatch[2])
      const paramGroupCode =
        ctx.query.get('paramGroupCode') || DEFAULT_PARAM_GROUP_BY_CODE[dashboardCode] || 'zkkbsscode_longcheer'
      return { status: 200, data: buildControlCenterMockWorkshops(bigsscode, paramGroupCode) }
    }

    return undefined
  })
}
