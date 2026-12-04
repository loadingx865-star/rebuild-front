import { installDiagnosticFailureHandler, requireDiagnosticSecret, safeDiagnostic } from './safe-diagnostics.mts'
installDiagnosticFailureHandler('probe-kbn15-live-rates.mts')
const diagnosticPassword = requireDiagnosticSecret('KBN15_LOCAL_PASSWORD')
import assert from 'node:assert/strict'

const API_BASE = process.env.KBN15_API_BASE || 'http://127.0.0.1:5173/api'
const ACCOUNT = process.env.KBN15_LOCAL_USER || 'admin'
const PASSWORD = diagnosticPassword
const ROUTE_ID = process.env.KBN15_ROUTE_ID || 'KBN15_LCT_MESNCSMT~N4SMT02'

async function requestJson(path: string, token?: string, init: RequestInit = {}) {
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

const login = await requestJson('/v1/auth/token', undefined, {
  method: 'POST',
  body: JSON.stringify({ account: ACCOUNT, password: PASSWORD }),
})
assert.equal(login.status, 200, `login failed: ${JSON.stringify(login.body)}`)
const token = unwrapAccessToken(login.body)
assert.ok(token, 'missing accessToken')

const snapshot = await requestJson(
  `/v1/dashboards/BOARD_TEST_STATUS_MONITOR/routes/${encodeURIComponent(ROUTE_ID)}/snapshot`,
  token,
)
if (snapshot.status !== 200) {
  safeDiagnostic('probe-kbn15-live-rates.mts:52', [`snapshot unavailable (${snapshot.status}): ${JSON.stringify(snapshot.body)}`])
  process.exit(0)
}

const components = (snapshot.body as Record<string, unknown>).components as Record<string, unknown>
const stationRows = (
  ((components.stationStatus as Record<string, unknown>)?.values as Record<string, unknown>)?.rows
) as Array<Record<string, unknown>> | undefined
const consumableRows = (
  ((components.consumables as Record<string, unknown>)?.values as Record<string, unknown>)?.rows
) as Array<Record<string, unknown>> | undefined

assert.ok(Array.isArray(stationRows) && stationRows.length > 0, 'stationStatus rows missing')

const withRates = stationRows.filter((row) =>
  row.rfHeadUsageRate != null || row.thimbleUsageRate != null,
)
const sample = stationRows.find((row) => String(row.resourceCode || '').includes('AOI1A')) || stationRows[0]

safeDiagnostic('probe-kbn15-live-rates.mts:71', ['KBN-15 live rate probe', {
  routeId: ROUTE_ID,
  stationRows: stationRows.length,
  consumableRows: consumableRows?.length ?? 0,
  rowsWithNonNullRates: withRates.length,
  sampleResource: sample.resourceCode,
  sampleRates: {
    rfHeadUsageRate: sample.rfHeadUsageRate,
    thimbleUsageRate: sample.thimbleUsageRate,
  },
}])

if (withRates.length === 0) {
  safeDiagnostic('probe-kbn15-live-rates.mts:84', ['WARN: snapshot exposes rfHeadUsageRate/thimbleUsageRate but all values are null; SQL5 cross-DB consumables join must be fixed on backend.'])
}
