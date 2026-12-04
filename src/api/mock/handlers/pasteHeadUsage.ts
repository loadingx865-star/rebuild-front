import { registerMockHandler } from '../registry'
import type { MockReply, MockRequestContext } from '../types'
import { PASTE_HEAD_USAGE_MOCK_ROUTES, buildPasteHeadUsageMockSnapshot } from '../data/pasteHeadUsage'

const PREFIX = '/v1/dashboards/SMT_PASTE_HEAD_USAGE'
export function registerPasteHeadUsageMockHandlers(): void {
  registerMockHandler((ctx: MockRequestContext): MockReply | undefined => {
    if (ctx.method !== 'GET' || !ctx.path.startsWith(PREFIX)) return undefined
    if (ctx.path === `${PREFIX}/routes`) return { status: 200, data: PASTE_HEAD_USAGE_MOCK_ROUTES }
    if (ctx.path.includes('/factories/') && ctx.path.endsWith('/departments')) return { status: 200, data: [{ departmentCode: 'SMT一车间' }] }
    const snapshot = ctx.path.match(/^\/v1\/dashboards\/SMT_PASTE_HEAD_USAGE\/routes\/([^/]+)\/snapshot$/)
    if (snapshot) return { status: 200, data: buildPasteHeadUsageMockSnapshot(), headers: { ETag: `mock-SMT_PASTE_HEAD_USAGE-${snapshot[1]}` } }
    return undefined
  })
}
