import { resolveProcessSectionFromKanbanType } from '@/api/smtPortalFilters'
import { normalizeKbn01RoutesBigsscode } from '@/api/kbn01RoutesScope'
import { registerMockHandler } from '../registry'
import type { MockReply, MockRequestContext } from '../types'
import { KBN01_MOCK_ROUTES, buildKbn01MockSnapshot, findKbn01MockRoute } from '../data/kbn01'

/**
 * 线体看板（KBN-01 / 05 / 18）Mock：
 * - `GET /v1/kbn01/routes`
 * - `GET /v1/kbn01/snapshots/{routeId}`
 *
 * 注意与 `/v1/dashboards/**` 分开：线体家族走的是 KBN-01 专有前缀（见 kbn01.ts）。
 */
export function registerKbn01MockHandlers(): void {
  registerMockHandler((ctx: MockRequestContext): MockReply | undefined => {
    if (ctx.method !== 'GET') return undefined

    if (ctx.path === '/v1/kbn01/routes') {
      return { status: 200, data: KBN01_MOCK_ROUTES }
    }

    // 筛选恢复与逐级选择共享同一份路由目录，避免目录接口缺失产生 404。
    const catalogMatch = ctx.path.match(/^\/v1\/kbn01\/factories\/([^/]+)\/filter-catalog$/)
    if (catalogMatch) {
      // 后端 filter-catalog 的路径参数是逐级账套代号（`dep3` / `dep6`…）；本仓库的路由目录里
      // 二阶段 SMT 仍写作 MES 账套名 `LCT_MESSMT`，两者在 C# `DalBase.GetConn/GetDBCode` 里是
      // 同一个库（见 `kbn01RoutesScope.normalizeKbn01RoutesBigsscode`），这里按同一口径对齐。
      const bigsscode = normalizeKbn01RoutesBigsscode(decodeURIComponent(catalogMatch[1]))
      const routes = KBN01_MOCK_ROUTES.filter(
        (route) => normalizeKbn01RoutesBigsscode(route.bigsscode) === bigsscode,
      )
      const aliases = [...new Set(routes.map((route) => route.paramAlias))]
      // A workshop code is not unique across manufacturing departments: line groups are keyed by
      // (paramAlias, segcode), matching the backend filter-catalog v2 contract.
      const lineGroups = new Map<string, { paramAlias: string; segcode: string; sscodes: Set<string> }>()
      for (const route of routes) {
        const key = `${route.paramAlias}\u0000${route.segcode}`
        const group = lineGroups.get(key) ?? {
          paramAlias: route.paramAlias,
          segcode: route.segcode,
          sscodes: new Set<string>(),
        }
        if (route.sscode) group.sscodes.add(route.sscode)
        lineGroups.set(key, group)
      }
      return {
        status: 200,
        data: {
          bigLines: aliases.map((paramAlias) => ({ paramCode: paramAlias, paramAlias })),
          workshopsByAlias: aliases.map((paramAlias) => ({
            paramAlias,
            options: [...new Map(routes.filter((route) => route.paramAlias === paramAlias)
              .map((route) => [route.segcode, { segcode: route.segcode, segdesc: route.segDesc ?? route.segcode }])).values()],
          })),
          linesBySegcode: [...lineGroups.values()].map((group) => ({
            paramAlias: group.paramAlias,
            segcode: group.segcode,
            options: [...group.sscodes].map((sscode) => ({ sscode })),
          })),
        },
      }
    }

    const snapshotMatch = ctx.path.match(/^\/v1\/kbn01\/snapshots\/(.+)$/)
    if (snapshotMatch) {
      const routeId = decodeURIComponent(snapshotMatch[1])
      const route = findKbn01MockRoute(routeId)
      if (!route) {
        return {
          status: 404,
          data: {
            code: 'ROUTE_NOT_FOUND',
            message: `[mock] 未注册的线体路由：${routeId}`,
            timestamp: new Date().toISOString(),
          },
        }
      }
      const processSection = resolveProcessSectionFromKanbanType(route.kanbanType, route.sscode)
      if (!processSection) {
        return {
          status: 422,
          data: {
            code: 'ROUTE_NOT_CONFIGURED',
            message: `[mock] 无法从 kanbanType=${route.kanbanType} 推导制程段`,
            timestamp: new Date().toISOString(),
          },
        }
      }
      const date = ctx.query.get('date') || new Date().toISOString().slice(0, 10)
      return { status: 200, data: buildKbn01MockSnapshot(processSection, route.sscode, date) }
    }

    return undefined
  })
}
