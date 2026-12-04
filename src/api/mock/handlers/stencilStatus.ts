import { registerMockHandler } from '../registry'
import type { MockReply, MockRequestContext } from '../types'
import {
  STENCIL_STATUS_MOCK_BIG_LINES,
  STENCIL_STATUS_MOCK_LINES,
  STENCIL_STATUS_MOCK_ROUTES,
  STENCIL_STATUS_MOCK_STATUSES,
  STENCIL_STATUS_MOCK_WORKSHOP_LINES,
  STENCIL_STATUS_MOCK_WORKSHOPS,
  buildStencilStatusMockSnapshot,
  buildStencilStatusMockDetailsPage,
} from '../data/stencilStatus'

const PREFIX = '/v1/dashboards/STENCIL_STATUS'

/**
 * KBN-12 钢网状态看板（STENCIL_STATUS）Mock。
 * 覆盖 routes / snapshot / statuses / big-lines / workshops / lines discovery。
 */
export function registerStencilStatusMockHandlers(): void {
  registerMockHandler((ctx: MockRequestContext): MockReply | undefined => {
    if (ctx.method !== 'GET') return undefined
    if (!ctx.path.startsWith(PREFIX)) return undefined

    if (ctx.path === `${PREFIX}/routes`) {
      return { status: 200, data: STENCIL_STATUS_MOCK_ROUTES }
    }

    const snapshotMatch = ctx.path.match(/^\/v1\/dashboards\/STENCIL_STATUS\/routes\/([^/]+)\/snapshot$/)
    if (snapshotMatch) {
      const routeId = decodeURIComponent(snapshotMatch[1])
      return {
        status: 200,
        data: buildStencilStatusMockSnapshot(),
        headers: { ETag: `mock-STENCIL_STATUS-${routeId}` },
      }
    }

    const detailsMatch = ctx.path.match(/^\/v1\/dashboards\/STENCIL_STATUS\/routes\/([^/]+)\/details$/)
    if (detailsMatch) {
      const routeId = decodeURIComponent(detailsMatch[1])
      const page = Number(ctx.query.get('page') || 1)
      const pageSize = Number(ctx.query.get('pageSize') || 20)
      return {
        status: 200,
        data: buildStencilStatusMockDetailsPage(page, pageSize, ctx.query.getAll('sort')),
        headers: { ETag: `mock-STENCIL_STATUS-details-${routeId}` },
      }
    }

    const statusesMatch = ctx.path.match(/^\/v1\/dashboards\/STENCIL_STATUS\/factories\/[^/]+\/statuses$/)
    if (statusesMatch) {
      return { status: 200, data: STENCIL_STATUS_MOCK_STATUSES }
    }

    const bigLinesMatch = ctx.path.match(/^\/v1\/dashboards\/STENCIL_STATUS\/factories\/[^/]+\/big-lines$/)
    if (bigLinesMatch) {
      return { status: 200, data: STENCIL_STATUS_MOCK_BIG_LINES }
    }

    const workshopsMatch = ctx.path.match(/^\/v1\/dashboards\/STENCIL_STATUS\/factories\/[^/]+\/big-lines\/[^/]+\/workshops$/)
    if (workshopsMatch) {
      return { status: 200, data: STENCIL_STATUS_MOCK_WORKSHOPS }
    }

    const workshopLinesMatch = ctx.path.match(/^\/v1\/dashboards\/STENCIL_STATUS\/factories\/[^/]+\/big-lines\/[^/]+\/workshops\/[^/]+\/lines(?:\?.*)?$/)
    if (workshopLinesMatch) {
      return { status: 200, data: STENCIL_STATUS_MOCK_WORKSHOP_LINES }
    }

    const linesMatch = ctx.path.match(/^\/v1\/dashboards\/STENCIL_STATUS\/factories\/[^/]+\/lines(?:\?.*)?$/)
    if (linesMatch) {
      return { status: 200, data: STENCIL_STATUS_MOCK_LINES }
    }

    return undefined
  })
}
