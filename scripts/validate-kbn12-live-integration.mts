import { installDiagnosticFailureHandler, requireDiagnosticSecret, safeDiagnostic } from './safe-diagnostics.mts'
installDiagnosticFailureHandler('validate-kbn12-live-integration.mts')
const diagnosticPassword = requireDiagnosticSecret('KBN12_LOCAL_PASSWORD')
import assert from 'node:assert/strict'

const API_BASE = process.env.KBN12_API_BASE || 'http://127.0.0.1:8080'
const ACCOUNT = process.env.KBN12_LOCAL_USER || 'admin'
const PASSWORD = diagnosticPassword

async function requestJson(path: string, token?: string, init: RequestInit = {}): Promise<{ status: number; body: unknown; headers: Headers }> {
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
  return { status: response.status, body, headers: response.headers }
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

function stencilDetailCount(body: unknown): number {
  if (!body || typeof body !== 'object') return 0
  const components = (body as Record<string, unknown>).components
  if (!components || typeof components !== 'object') return 0
  const stencilStatus = (components as Record<string, unknown>).stencilStatus
  if (!stencilStatus || typeof stencilStatus !== 'object') return 0
  const details = (stencilStatus as Record<string, unknown>).details
  return Array.isArray(details) ? details.length : 0
}

async function waitForSnapshot(path: string, token: string, label: string): Promise<{ status: number; body: unknown }> {
  const delays = [0, 1500, 3000, 5000, 8000, 12000, 18000, 25000]
  let last = { status: 503, body: null as unknown }
  for (const delayMs of delays) {
    if (delayMs > 0) await new Promise((resolve) => setTimeout(resolve, delayMs))
    last = await requestJson(path, token)
    const code = errorCode(last.body)
    if (last.status === 200 && code !== 'DATA_WARMING_UP' && code !== 'REFRESH_QUEUE_BUSY') {
      safeDiagnostic('validate-kbn12-live-integration.mts:62', [`${label}: HTTP 200`])
      return last
    }
    safeDiagnostic('validate-kbn12-live-integration.mts:65', [`${label}: retry (${last.status}${code ? ` ${code}` : ''})`])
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

const routesRes = await requestJson('/api/v1/dashboards/STENCIL_STATUS/routes', token)
assert.equal(routesRes.status, 200, `routes failed: ${JSON.stringify(routesRes.body)}`)
const routes = routesRes.body as Array<Record<string, unknown>>
assert.ok(routes.length > 0, 'STENCIL_STATUS returned no routes')

const factoryRoute = routes.find((route) => route.routeId === 'KBN12_LCT_MESSMT')
  || routes.find((route) => String(route.sscode || '') === 'ALL_LINES')
assert.ok(factoryRoute, 'missing factory ALL_LINES route')

const lineRoutes = routes
  .map((route) => String(route.routeId || ''))
  .filter((routeId) => routeId.includes('~') && routeId.startsWith('KBN12_LCT_MESSMT~'))
  .slice(0, 2)
assert.ok(lineRoutes.length >= 2, 'need at least two discovered LCT_MESSMT line routes for multi-line test')

const factorySnapshot = await waitForSnapshot(
  `/api/v1/dashboards/STENCIL_STATUS/routes/${encodeURIComponent(String(factoryRoute.routeId))}/snapshot`,
  token,
  'factory ALL_LINES',
)
assert.equal(factorySnapshot.status, 200, `factory snapshot failed: ${JSON.stringify(factorySnapshot.body)}`)

const multiLineSnapshots = await Promise.all(
  lineRoutes.map((routeId) => waitForSnapshot(
    `/api/v1/dashboards/STENCIL_STATUS/routes/${encodeURIComponent(routeId)}/snapshot`,
    token,
    `line ${routeId}`,
  )),
)
for (const snapshot of multiLineSnapshots) {
  assert.equal(snapshot.status, 200, `line snapshot failed: ${JSON.stringify(snapshot.body)}`)
}

safeDiagnostic('validate-kbn12-live-integration.mts:111', ['KBN-12 live integration passed', {
  routes: routes.length,
  factoryRouteId: factoryRoute.routeId,
  multiLineRoutes: lineRoutes,
  factoryRows: stencilDetailCount(factorySnapshot.body),
  multiLineRows: multiLineSnapshots.map((snapshot) => stencilDetailCount(snapshot.body)),
}])
