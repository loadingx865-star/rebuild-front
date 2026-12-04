import { installDiagnosticFailureHandler, requireDiagnosticSecret, safeDiagnostic } from './safe-diagnostics.mts'
installDiagnosticFailureHandler('validate-kbn07-live-integration.mts')
const diagnosticPassword = requireDiagnosticSecret('KBN07_LOCAL_PASSWORD')
import assert from 'node:assert/strict'
import {
  cascadePersonnelQualificationFilterOptions,
  syncPersonnelQualificationFilterValues,
  resolvePersonnelQualificationRouteId,
} from '../src/api/kbn07StaffQualificationPortal.ts'
import { resolveWorkOrderRouteId, cascadeWorkOrderFilterOptions } from '../src/api/kbn02WorkOrderPortalFilters.ts'

const API_BASE = process.env.KBN07_API_BASE || 'http://127.0.0.1:8080'
const ACCOUNT = process.env.KBN07_LOCAL_USER || 'admin'
const PASSWORD = diagnosticPassword

async function requestJson(path: string, token?: string, init: RequestInit = {}): Promise<{ status: number; body: unknown }> {
  const headers = new Headers(init.headers)
  headers.set('Accept', 'application/json')
  if (token) headers.set('Authorization', `Bearer ${token}`)
  if (init.body && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json')
  const response = await fetch(`${API_BASE}${path}`, { ...init, headers })
  const text = await response.text()
  let body: unknown = text
  if (text) {
    try {
      body = JSON.parse(text)
    } catch {
      body = text
    }
  }
  return { status: response.status, body }
}

function unwrapAccessToken(body: unknown): string {
  if (!body || typeof body !== 'object') return ''
  const root = body as Record<string, unknown>
  const direct = root.accessToken
  if (typeof direct === 'string' && direct.trim()) return direct.trim()
  const data = root.data
  if (data && typeof data === 'object') {
    const nested = (data as Record<string, unknown>).accessToken
    if (typeof nested === 'string' && nested.trim()) return nested.trim()
  }
  return ''
}

function personnelCount(body: unknown): number {
  if (!body || typeof body !== 'object') return 0
  const components = (body as Record<string, unknown>).components
  if (!components || typeof components !== 'object') return 0
  const lineStaffs = (components as Record<string, unknown>).lineStaffs
  if (!lineStaffs || typeof lineStaffs !== 'object') return 0
  const personnel = (lineStaffs as Record<string, unknown>).personnel
  return Array.isArray(personnel) ? personnel.length : 0
}

const login = await requestJson('/api/v1/auth/token', undefined, {
  method: 'POST',
  body: JSON.stringify({ account: ACCOUNT, password: PASSWORD }),
})
assert.equal(login.status, 200, `login failed: ${JSON.stringify(login.body)}`)
const token = unwrapAccessToken(login.body)
assert.ok(token, 'missing accessToken')

const routesRes = await requestJson('/api/v1/dashboards/ZERO_DEFECT_STAFF_QUALIFICATION/routes', token)
assert.equal(routesRes.status, 200, `routes failed: ${JSON.stringify(routesRes.body)}`)
const routes = routesRes.body as Array<Record<string, unknown>>
assert.ok(routes.length > 0, 'ZERO_DEFECT_STAFF_QUALIFICATION returned no routes')

const k02Res = await requestJson('/api/v1/dashboards/WORK_ORDER_WIP_GENERAL/routes', token)
assert.equal(k02Res.status, 200, `KBN-02 routes failed: ${JSON.stringify(k02Res.body)}`)
const k02Routes = k02Res.body as Array<Record<string, unknown>>

const cascadeEmpty = cascadePersonnelQualificationFilterOptions(routes)
safeDiagnostic('validate-kbn07-live-integration.mts:72', ['filter options (empty query):', {
  base: cascadeEmpty.base?.length,
  department: cascadeEmpty.department?.length,
  workshop: cascadeEmpty.workshop?.length,
  processSection: cascadeEmpty.processSection?.length,
  line: cascadeEmpty.line?.length,
}])
assert.ok((cascadeEmpty.base?.length ?? 0) > 0, 'base options empty')
assert.ok((cascadeEmpty.department?.length ?? 0) > 0, 'department options empty')
assert.ok((cascadeEmpty.line?.length ?? 0) > 0, 'line options empty')

const synced = syncPersonnelQualificationFilterValues(routes, {
  base: '',
  department: '',
  workshop: '',
  processSection: '',
  line: '',
  taktMinutes: '',
})
const wipRouteId = resolveWorkOrderRouteId(k02Routes, {
  ...synced,
  ...cascadeWorkOrderFilterOptions(k02Routes, synced),
})
safeDiagnostic('validate-kbn07-live-integration.mts:95', ['synced filters:', synced])
safeDiagnostic('validate-kbn07-live-integration.mts:96', ['KBN-02 snapshot routeId:', wipRouteId])

const routeId = resolvePersonnelQualificationRouteId(routes, synced)
assert.ok(routeId, `cannot resolve KBN-07 routeId for synced filters: ${JSON.stringify(synced)}`)
safeDiagnostic('validate-kbn07-live-integration.mts:100', ['resolved KBN-07 routeId:', routeId])

let snapshotBody: unknown = null
let snapshotStatus = 0
for (let attempt = 0; attempt < 30; attempt += 1) {
  const snapshotRes = await requestJson(
    `/api/v1/dashboards/ZERO_DEFECT_STAFF_QUALIFICATION/routes/${encodeURIComponent(routeId)}/snapshot`,
    token,
  )
  snapshotStatus = snapshotRes.status
  snapshotBody = snapshotRes.body
  const code = snapshotBody && typeof snapshotBody === 'object'
    ? (snapshotBody as Record<string, unknown>).code
    : undefined
  if (snapshotStatus === 200 && code !== 'DATA_WARMING_UP' && code !== 'REFRESH_QUEUE_BUSY') break
  await new Promise((resolve) => setTimeout(resolve, 2000))
}
assert.equal(snapshotStatus, 200, `snapshot failed: ${JSON.stringify(snapshotBody)}`)
const count = personnelCount(snapshotBody)
safeDiagnostic('validate-kbn07-live-integration.mts:119', ['snapshot personnel count:', count])
if (count === 0) {
  safeDiagnostic('validate-kbn07-live-integration.mts:121', ['WARN: snapshot warmed but personnel array is empty (Oracle TBLONBUTYLOG may have no rows for this line/shift today)'])
}

const na3f12 = routes.filter((route) => route.sscode === 'NA3F12')
safeDiagnostic('validate-kbn07-live-integration.mts:125', ['NA3F12 routes in catalog:', na3f12.length])
if (na3f12.length === 0) {
  safeDiagnostic('validate-kbn07-live-integration.mts:127', ['WARN: NA3F12 is not in /routes — use a registered line from the dropdown (e.g. NA3F04, NB3F02)'])
}

safeDiagnostic('validate-kbn07-live-integration.mts:130', ['KBN-07 live integration validation passed'])
