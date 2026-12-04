import { installDiagnosticFailureHandler, requireDiagnosticSecret, safeDiagnostic } from './safe-diagnostics.mts'
installDiagnosticFailureHandler('probe-kbn09-discovery-raw.mts')
const diagnosticPassword = requireDiagnosticSecret('KBN09_LOCAL_PASSWORD')
const API_BASE = process.env.KBN09_API_BASE || 'http://127.0.0.1:8080'

async function requestJson(path: string, token?: string, init: RequestInit = {}) {
  const headers = new Headers(init.headers)
  headers.set('Accept', 'application/json')
  if (token) headers.set('Authorization', `Bearer ${token}`)
  if (init.body && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json')
  const response = await fetch(`${API_BASE}${path}`, { ...init, headers })
  const text = await response.text()
  let body: unknown = text
  try { body = JSON.parse(text) } catch { /* keep text */ }
  return { status: response.status, body }
}

const login = await requestJson('/api/v1/auth/token', undefined, {
  method: 'POST',
  body: JSON.stringify({
    account: process.env.KBN09_LOCAL_USER || 'admin',
    password: diagnosticPassword,
  }),
})
const loginBody = login.body as Record<string, unknown>
const token = String(
  loginBody.accessToken
  ?? (loginBody.data as Record<string, unknown> | undefined)?.accessToken
  ?? '',
)
safeDiagnostic('probe-kbn09-discovery-raw.mts:28', ['login', login.status, token ? 'ok' : login.body])

const endpoints = [
  '/api/v1/dashboards/EQUIPMENT_MAINTENANCE/departments/HZ/3/workshops',
  '/api/v1/dashboards/EQUIPMENT_MAINTENANCE/departments/HZ/3/tblss-lines',
  '/api/v1/dashboards/EQUIPMENT_MAINTENANCE/departments/HZ/3/process-sections',
  '/api/v1/dashboards/EQUIPMENT_MAINTENANCE/routes',
]

for (const path of endpoints) {
  const res = await requestJson(path, token)
  safeDiagnostic('probe-kbn09-discovery-raw.mts:39', ['\n===', path, 'status', res.status])
  safeDiagnostic('probe-kbn09-discovery-raw.mts:40', [JSON.stringify(res.body, null, 2).slice(0, 1200)])
}
