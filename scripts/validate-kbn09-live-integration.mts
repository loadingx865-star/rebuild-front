import { installDiagnosticFailureHandler, requireDiagnosticSecret, safeDiagnostic } from './safe-diagnostics.mts'
installDiagnosticFailureHandler('validate-kbn09-live-integration.mts')
const diagnosticPassword = requireDiagnosticSecret('KBN09_LOCAL_PASSWORD')
import assert from 'node:assert/strict'
import {
  cascadeEquipmentMaintenanceFilterOptions,
  resolveEquipmentMaintenanceRouteId,
} from '../src/api/kbn09EquipmentMaintenancePortal.ts'

const API_BASE = process.env.KBN09_API_BASE || 'http://127.0.0.1:8080'
const ACCOUNT = process.env.KBN09_LOCAL_USER || 'admin'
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

function errorCode(body: unknown): string {
  if (!body || typeof body !== 'object') return ''
  const root = body as Record<string, unknown>
  return typeof root.code === 'string' ? root.code : ''
}

function dayWeekLineCount(body: unknown): number {
  if (!body || typeof body !== 'object') return 0
  const root = body as Record<string, unknown>
  const components = root.components
  if (!components || typeof components !== 'object') return 0
  const dayWeek = (components as Record<string, unknown>).dayWeekStatus
  if (!dayWeek || typeof dayWeek !== 'object') return 0
  const lines = (dayWeek as Record<string, unknown>).lines
  return Array.isArray(lines) ? lines.length : 0
}

async function waitForSnapshot(path: string, token: string, label: string): Promise<{ status: number; body: unknown }> {
  const delays = [0, 2000, 4000, 6000, 10000, 15000, 20000, 30000, 45000, 60000]
  let last = { status: 503, body: null as unknown }
  for (const delayMs of delays) {
    if (delayMs > 0) await new Promise((resolve) => setTimeout(resolve, delayMs))
    last = await requestJson(path, token)
    const code = errorCode(last.body)
    const warming = last.status === 503 || code === 'DATA_WARMING_UP' || code === 'REFRESH_QUEUE_BUSY'
    if (last.status === 200 && !warming) {
      safeDiagnostic('validate-kbn09-live-integration.mts:69', [`${label}: HTTP 200`])
      return last
    }
    safeDiagnostic('validate-kbn09-live-integration.mts:72', [`${label}: retry (${last.status}${code ? ` ${code}` : ''})`])
  }
  return last
}

const login = await requestJson('/api/v1/auth/token', undefined, {
  method: 'POST',
  body: JSON.stringify({ account: ACCOUNT, password: PASSWORD }),
})
assert.equal(login.status, 200, `login failed: ${JSON.stringify(login.body)}`)
const token = unwrapAccessToken(login.body)
assert.ok(token, 'missing accessToken')

const routesRes = await requestJson('/api/v1/dashboards/EQUIPMENT_MAINTENANCE/routes', token)
assert.equal(routesRes.status, 200, `routes failed: ${JSON.stringify(routesRes.body)}`)
const routes = routesRes.body as Array<Record<string, unknown>>
assert.ok(routes.length > 0, 'EQUIPMENT_MAINTENANCE returned no routes')
assert.equal(routes.length % 3, 0, `route count should be departments × 3 kanban types, got ${routes.length}`)

const dayRoutes = routes
  .map((route) => String(route.routeId || ''))
  .filter((routeId) => routeId.endsWith('-day'))
  .sort()
assert.equal(dayRoutes.length, routes.length / 3, `expected day routes = total/3, got ${dayRoutes.length}`)

const departmentsByBase = new Map<string, Set<string>>()
for (const route of routes) {
  const factory = String(route.factoryCode || '').toUpperCase()
  const base = factory === 'HZ' ? '惠州' : factory === 'NC' ? '南昌' : factory
  const department = String(route.departmentName || '')
  if (!department) continue
  if (!departmentsByBase.has(base)) departmentsByBase.set(base, new Set())
  departmentsByBase.get(base)!.add(department)
}

for (const [base, departments] of departmentsByBase) {
  const options = cascadeEquipmentMaintenanceFilterOptions(routes, { base })
  assert.deepEqual(new Set(options.department), departments,
    `${base} must retain every latest AMS department without MES account-set filtering`)
  for (const department of departments) {
    const routeId = resolveEquipmentMaintenanceRouteId(routes, { base, department })
    assert.ok(routeId, `missing routeId for ${base}/${department}`)
    assert.match(routeId!, /-day$/, `default route should be day variant: ${routeId}`)
  }
}

const snapshotResults: Array<{ routeId: string; lines: number }> = []
for (const routeId of dayRoutes) {
  const snapshot = await waitForSnapshot(
    `/api/v1/dashboards/EQUIPMENT_MAINTENANCE/routes/${encodeURIComponent(routeId)}/snapshot`,
    token,
    routeId,
  )
  const code = errorCode(snapshot.body)
  assert.equal(
    snapshot.status,
    200,
    `${routeId} snapshot failed (${code || 'no code'}): ${JSON.stringify(snapshot.body)}`,
  )
  assert.notEqual(code, 'DATA_WARMING_UP', `${routeId} still warming up`)
  const lines = dayWeekLineCount(snapshot.body)
  snapshotResults.push({ routeId, lines })
  await new Promise((resolve) => setTimeout(resolve, 500))
}

const withData = snapshotResults.filter((item) => item.lines > 0)
assert.ok(withData.length > 0, `no day routes returned dayWeekStatus lines: ${JSON.stringify(snapshotResults)}`)

safeDiagnostic('validate-kbn09-live-integration.mts:147', ['KBN-09 live integration passed', {
  routes: routes.length,
  departmentsByBase: Object.fromEntries(
    [...departmentsByBase.entries()].map(([base, departments]) => [base, [...departments].sort()]),
  ),
  dayRoutes: dayRoutes.length,
  routesWithDayData: withData.length,
  lineCounts: snapshotResults,
}])
