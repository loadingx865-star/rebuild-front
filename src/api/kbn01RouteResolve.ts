/**
 * Server-side KBN-01 route resolution.
 *
 * The browser sends the selected dimensions and receives one opaque routeId.
 * A structured code distinguishes "no such route", "ambiguous match", "not
 * authorized" and "scope not ready"; the full 31k-route list is only fetched
 * when the endpoint is not deployed (404 without a structured code).
 */
import { request } from './http'
import { SMT_PROCESS_BACKEND_ROUTE_MAP } from '@/config/smtProduction'
import { legacyKbn01ProcessSection } from './kbn01ProcessSections'
import { resolveKbn01BaseCode, resolveKbn01CascadeDepartmentBigsscode } from './kbn01CascadeDiscovery'
import type { Kbn01RouteOption } from '@/types/kbn01'
import type { SmtProductionQuery } from '@/types/smtProduction'

export type Kbn01RouteResolveCode =
  | 'NO_ROUTE'
  | 'AMBIGUOUS_ROUTE'
  | 'NOT_AUTHORIZED'
  | 'SCOPE_NOT_READY'
  | 'AUTHENTICATION_REQUIRED'
  | 'NOT_DEPLOYED'
  | 'REQUEST_FAILED'

export interface Kbn01RouteResolveResult {
  status: number
  routeId?: string
  route?: Partial<Kbn01RouteOption>
  code?: Kbn01RouteResolveCode
  matchCount?: number
  /** True only for a 404 without a structured code: callers may use the legacy list fallback. */
  notDeployed?: boolean
}

type ResolveRouteFields = Pick<
  SmtProductionQuery,
  'processSection' | 'line' | 'base' | 'department' | 'workshop'
>

function text(value: unknown): string {
  return typeof value === 'string' || typeof value === 'number' ? String(value).trim() : ''
}

function recordOf(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' ? value as Record<string, unknown> : {}
}

function matchCountOf(payload: Record<string, unknown>, message: string): number | undefined {
  const direct = payload.matchCount
  if (typeof direct === 'number' && Number.isFinite(direct)) return direct
  const nested = recordOf(payload.data).matchCount
  if (typeof nested === 'number' && Number.isFinite(nested)) return nested
  const matched = message.match(/matchCount\s*[=:]\s*(\d+)/i)
  return matched ? Number(matched[1]) : undefined
}

function routeFields(payload: Record<string, unknown>): Partial<Kbn01RouteOption> | undefined {
  const source = Object.keys(recordOf(payload.route)).length > 0
    ? recordOf(payload.route)
    : Object.keys(recordOf(payload.data)).length > 0
      ? recordOf(payload.data)
      : payload
  const routeId = text(source.routeId)
  if (!routeId) return undefined
  const route: Partial<Kbn01RouteOption> = { routeId }
  const assignText = (key: keyof Kbn01RouteOption, value: unknown): void => {
    const parsed = text(value)
    if (parsed) (route as Record<string, unknown>)[key as string] = parsed
  }
  assignText('factoryCode', source.factoryCode)
  assignText('bigsscode', source.bigsscode)
  assignText('paramAlias', source.paramAlias)
  assignText('segcode', source.segcode)
  assignText('segDesc', source.segDesc)
  assignText('sscode', source.sscode)
  assignText('kanbanType', source.kanbanType)
  assignText('sourceSystemCode', source.sourceSystemCode)
  assignText('processSectionCode', source.processSectionCode)
  assignText('processSectionName', source.processSectionName)
  if (typeof source.esdApplicable === 'boolean') route.esdApplicable = source.esdApplicable
  return route
}

/**
 * GET /v1/kbn01/routes/resolve. Never throws for a normal HTTP outcome; the
 * caller decides whether a legacy list fallback is safe.
 */
export async function resolveKbn01Route(
  query: ResolveRouteFields,
  options: { signal?: AbortSignal } = {},
): Promise<Kbn01RouteResolveResult> {
  const line = text(query.line)
  if (!line) return { status: 200, code: 'NO_ROUTE', matchCount: 0 }

  const base = resolveKbn01BaseCode(text(query.base))
  const department = text(query.department)
  const bigsscode = resolveKbn01CascadeDepartmentBigsscode(base, department) || department
  const processSection = text(query.processSection)
  const expected = SMT_PROCESS_BACKEND_ROUTE_MAP[legacyKbn01ProcessSection(processSection)]
    ?? SMT_PROCESS_BACKEND_ROUTE_MAP[processSection]
  const params = new URLSearchParams()
  if (bigsscode) params.set('bigsscode', bigsscode)
  const segcode = text(query.workshop)
  if (segcode) params.set('segcode', segcode)
  params.set('sscode', line)
  if (expected?.kanbanType) params.set('kanbanType', expected.kanbanType)

  const response = await request<unknown>({
    url: `/v1/kbn01/routes/resolve?${params.toString()}`,
    method: 'GET',
    signal: options.signal,
  })
  if (options.signal?.aborted) {
    return { status: 0, code: 'REQUEST_FAILED' }
  }

  const payload = recordOf(response.data)
  const route = routeFields(payload)
  const code = (response.errorCode ?? text(payload.code)).toUpperCase()
  const matchCount = matchCountOf(payload, response.message)

  if (response.success && route?.routeId) {
    return { status: response.code || 200, routeId: route.routeId, route }
  }
  if (code === 'NO_ROUTE') return { status: 404, code: 'NO_ROUTE', matchCount: matchCount ?? 0 }
  if (code === 'AMBIGUOUS_ROUTE') return { status: 409, code: 'AMBIGUOUS_ROUTE', matchCount }
  if (code === 'NOT_AUTHORIZED' || response.code === 403) {
    return { status: 403, code: 'NOT_AUTHORIZED' }
  }
  if (code === 'SCOPE_NOT_READY' || code === 'DATA_WARMING_UP' || response.code === 503 || response.code === 202) {
    return { status: response.code || 503, code: 'SCOPE_NOT_READY' }
  }
  if (response.code === 401) return { status: 401, code: 'AUTHENTICATION_REQUIRED' }
  if (response.code === 404 && !code) {
    // Old backend: endpoint absent. Only this case may fall back to the full list.
    return { status: 404, code: 'NOT_DEPLOYED', notDeployed: true }
  }
  return { status: response.code || 0, code: 'REQUEST_FAILED', matchCount }
}
