import { installDiagnosticFailureHandler, requireDiagnosticSecret, safeDiagnostic } from './safe-diagnostics.mts'
installDiagnosticFailureHandler('validate-kbn02-live-integration.mts')
const diagnosticPassword = requireDiagnosticSecret('KBN02_LOCAL_PASSWORD')
import assert from 'node:assert/strict'

const API_BASE = process.env.KBN02_API_BASE || 'http://127.0.0.1:8080'
const ACCOUNT = process.env.KBN02_LOCAL_USER || 'admin'
const PASSWORD = diagnosticPassword

const EXPECTED_ROUTE_IDS = [
  'KBN02_LCT_MESSMT',
  'KBN02_LCT_MESNCSMT',
  'KBN02_LCT_MES01',
  'KBN02_LCT_MESProd',
  'KBN02_LCT_MES05',
  'KBN02_LCT_MESNCSHR',
  'KBN02_LCT_MESNC',
  'KBN02_LCT_MESAE',
]

async function requestJson(path: string, token?: string, init: RequestInit = {}): Promise<{ status: number; body: unknown }> {
  const headers = new Headers(init.headers)
  headers.set('Accept', 'application/json')
  if (token) headers.set('Authorization', `Bearer ${token}`)
  if (init.body && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json')
  const response = await fetch(`${API_BASE}${path}`, { ...init, headers })
  const text = await response.text()
  let body: unknown = null
  if (text) {
    try {
      body = JSON.parse(text)
    } catch {
      body = text
    }
  }
  return { status: response.status, body }
}

function unwrapSnapshot(body: unknown): { segments: unknown[]; rows: unknown[] } {
  if (!body || typeof body !== 'object') return { segments: [], rows: [] }
  const root = body as Record<string, unknown>
  const components = root.components
  if (components && typeof components === 'object') {
    const component = (components as Record<string, unknown>).workOrderWip
    if (component && typeof component === 'object') {
      const payload = (component as Record<string, unknown>).payload ?? component
      if (payload && typeof payload === 'object') {
        return {
          segments: Array.isArray((payload as Record<string, unknown>).segments) ? (payload as Record<string, unknown>).segments as unknown[] : [],
          rows: Array.isArray((payload as Record<string, unknown>).rows) ? (payload as Record<string, unknown>).rows as unknown[] : [],
        }
      }
    }
  }
  const payload = root.payload && typeof root.payload === 'object' ? root.payload as Record<string, unknown> : root
  return {
    segments: Array.isArray(payload.segments) ? payload.segments : [],
    rows: Array.isArray(payload.rows) ? payload.rows : [],
  }
}

const login = await requestJson('/api/v1/auth/token', undefined, {
  method: 'POST',
  body: JSON.stringify({ account: ACCOUNT, password: PASSWORD }),
})
assert.equal(login.status, 200, `login failed: ${JSON.stringify(login.body)}`)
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
const token = unwrapAccessToken(login.body)
assert.ok(token, `missing accessToken in ${JSON.stringify(login.body)}`)

const routesRes = await requestJson('/api/v1/dashboards/WORK_ORDER_WIP_GENERAL/routes', token)
assert.equal(routesRes.status, 200, `routes failed: ${JSON.stringify(routesRes.body)}`)
const routes = routesRes.body as Array<{ routeId: string; factoryCode: string }>
const routeIds = routes.map((route) => route.routeId).sort()
safeDiagnostic('validate-kbn02-live-integration.mts:83', ['routes:', routeIds.join(', ')])
assert.equal(routeIds.length, EXPECTED_ROUTE_IDS.length, `expected ${EXPECTED_ROUTE_IDS.length} routes, got ${routeIds.length}`)
for (const expected of EXPECTED_ROUTE_IDS) {
  assert.ok(routeIds.includes(expected), `missing route ${expected}`)
}

let snapshotOk = false
for (let attempt = 0; attempt < 40; attempt += 1) {
  const snapshotRes = await requestJson('/api/v1/dashboards/WORK_ORDER_WIP_GENERAL/routes/KBN02_LCT_MESSMT/snapshot', token)
  if (snapshotRes.status === 200) {
    const payload = unwrapSnapshot(snapshotRes.body)
    safeDiagnostic('validate-kbn02-live-integration.mts:94', [`snapshot: segments=${payload.segments.length} rows=${payload.rows.length}`])
    assert.ok(payload.segments.length > 0 || payload.rows.length > 0, '惠州SMT snapshot has no segments/rows')
    const workshopOptions = [...new Set(payload.rows.flatMap((row) => {
      const record = row as Record<string, unknown>
      const segName = typeof record.segName === 'string' ? record.segName.trim() : ''
      const segCode = typeof record.segCode === 'string' ? record.segCode.trim() : ''
      return [segName, segCode].filter(Boolean)
    }))]
    if (payload.segments.length === 0) {
      assert.ok(workshopOptions.length > 0, '惠州SMT snapshot rows should expose workshop seg codes')
    }
    snapshotOk = true
    break
  }
  if (snapshotRes.status === 503 && (snapshotRes.body as { code?: string }).code === 'DATA_WARMING_UP') {
    await new Promise((resolve) => setTimeout(resolve, 3000))
    continue
  }
  throw new Error(`snapshot failed: ${snapshotRes.status} ${JSON.stringify(snapshotRes.body)}`)
}
assert.ok(snapshotOk, 'snapshot never warmed up')

safeDiagnostic('validate-kbn02-live-integration.mts:116', ['✓ KBN-02 live integration validation passed'])
