import { registerMockHandler } from '../registry'
import type { MockReply, MockRequestContext } from '../types'

/**
 * 兼容尚未迁移到专用 mock handler 的旧看板接口。
 * Portal mock 模式使用本地筛选条件，但保留真实 API 的 routes/snapshot 形状，
 * 便于直接打开旧看板或联调请求抓包时仍得到稳定的演示数据。
 */
const CODES = [
  'WORK_ORDER_WIP_GENERAL',
  'FEEDER_MAINTENANCE_WARNING',
  'SMT_PASTE_HEAD_USAGE',
  'SMT_SUCTION_NOZZLE_USAGE',
  'SMT_REPAIR_WORK_ORDER',
  'ZERO_DEFECT',
] as const

const updatedAt = '2026-09-29T14:30:00+08:00'

function routes(code: string) {
  return [{ routeId: `MOCK_${code}_HZ_24S04`, factoryCode: 'LCT_MESSMT', bigsscode: 'LCT_MESSMT', workshopName: 'SMT一车间', sscode: '24S04', processSection: 'SMT' }]
}

function snapshot(code: string): Record<string, unknown> {
  const routeId = `MOCK_${code}_HZ_24S04`
  return {
    sourceUpdatedAt: updatedAt,
    routeId,
    generatedAt: updatedAt,
    components: {
      [code === 'ZERO_DEFECT' ? 'summary' : code === 'WORK_ORDER_WIP_GENERAL' ? 'workOrderWip' : code === 'FEEDER_MAINTENANCE_WARNING' ? 'feederMaintenanceWarning' : code === 'SMT_REPAIR_WORK_ORDER' ? 'smtRepairWorkOrder' : code === 'SMT_PASTE_HEAD_USAGE' || code === 'SMT_SUCTION_NOZZLE_USAGE' ? 'pasteHeadUsage' : 'dashboard']: {
        sourceUpdatedAt: updatedAt,
        rows: [{ line: '24S04', project: '演示项目', orderNo: 'MOCK-20260929', status: '正常', value: 96 }],
      },
    },
  }
}

export function registerFallbackDashboardMockHandlers(): void {
  registerMockHandler((ctx: MockRequestContext): MockReply | undefined => {
    if (ctx.method !== 'GET') return undefined
    const routesMatch = ctx.path.match(/^\/v1\/dashboards\/([^/]+)\/routes$/)
    if (routesMatch && CODES.includes(decodeURIComponent(routesMatch[1]) as typeof CODES[number])) {
      return { status: 200, data: routes(decodeURIComponent(routesMatch[1])) }
    }
    const snapshotMatch = ctx.path.match(/^\/v1\/dashboards\/([^/]+)\/routes\/([^/]+)\/snapshot$/)
    if (!snapshotMatch) return undefined
    const code = decodeURIComponent(snapshotMatch[1])
    if (!CODES.includes(code as typeof CODES[number])) return undefined
    return { status: 200, data: snapshot(code), headers: { ETag: `mock-${code}-${snapshotMatch[2]}` } }
  })
}
