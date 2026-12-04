import { installDiagnosticFailureHandler, requireDiagnosticSecret, safeDiagnostic } from './safe-diagnostics.mts'
installDiagnosticFailureHandler('probe-kbn09-workshop-scoped.mts')
const diagnosticPassword = requireDiagnosticSecret('KBN09_LOCAL_PASSWORD')
const API_BASE = process.env.KBN09_API_BASE || 'http://127.0.0.1:8080'

async function requestJson(path: string, token?: string, init: RequestInit = {}) {
  const headers = new Headers(init.headers)
  headers.set('Accept', 'application/json')
  if (token) headers.set('Authorization', `Bearer ${token}`)
  if (init.body && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json')
  const response = await fetch(`${API_BASE}${path}`, { ...init, headers })
  const body = await response.json().catch(() => ({}))
  return { status: response.status, body }
}

function unwrapArray(body: unknown): unknown[] {
  if (Array.isArray(body)) return body
  if (body && typeof body === 'object' && Array.isArray((body as Record<string, unknown>).data)) {
    return (body as Record<string, unknown>).data as unknown[]
  }
  return []
}

function sscodes(lines: unknown[]): string[] {
  return lines
    .filter((x): x is Record<string, unknown> => Boolean(x && typeof x === 'object'))
    .map((x) => String(x.sscode ?? '').trim())
    .filter(Boolean)
}

const login = await requestJson('/api/v1/auth/token', undefined, {
  method: 'POST',
  body: JSON.stringify({ account: process.env.KBN09_LOCAL_USER || 'admin', password: diagnosticPassword }),
})
const loginBody = login.body as Record<string, unknown>
const token = String(loginBody.accessToken ?? (loginBody.data as Record<string, unknown> | undefined)?.accessToken ?? '')
if (!token) {
  safeDiagnostic('probe-kbn09-workshop-scoped.mts:35', ['LOGIN_FAILED', login.status, login.body])
  process.exit(1)
}

function workshopLabel(item: unknown): string {
  if (typeof item === 'string' || typeof item === 'number') return String(item).trim()
  if (item && typeof item === 'object') {
    const r = item as Record<string, unknown>
    return String(r.workshop ?? r.label ?? r.name ?? '').trim()
  }
  return ''
}

const workshopsRes = await requestJson('/api/v1/dashboards/EQUIPMENT_MAINTENANCE/departments/HZ/3/workshops', token)
const workshops = unwrapArray(workshopsRes.body).map(workshopLabel).filter(Boolean)
safeDiagnostic('probe-kbn09-workshop-scoped.mts:50', ['workshops', workshops])

const allRes = await requestJson('/api/v1/dashboards/EQUIPMENT_MAINTENANCE/departments/HZ/3/tblss-lines', token)
safeDiagnostic('probe-kbn09-workshop-scoped.mts:53', ['all tblss-lines status', allRes.status, 'body type', Array.isArray(allRes.body) ? 'array' : typeof allRes.body])
const allLines = unwrapArray(allRes.body)
safeDiagnostic('probe-kbn09-workshop-scoped.mts:55', ['all tblss-lines raw sample', JSON.stringify(allLines.slice(0, 2))])
safeDiagnostic('probe-kbn09-workshop-scoped.mts:56', ['all tblss-lines count', allLines.length, 'sscodes', sscodes(allLines).slice(0, 20)])

for (const workshop of workshops.slice(0, 4)) {
  const scopedRes = await requestJson(
    `/api/v1/dashboards/EQUIPMENT_MAINTENANCE/departments/HZ/3/tblss-lines?workshop=${encodeURIComponent(workshop)}`,
    token,
  )
  const scoped = unwrapArray(scopedRes.body)
  safeDiagnostic('probe-kbn09-workshop-scoped.mts:64', [`workshop=${workshop} count=${scoped.length} sscodes=${sscodes(scoped).join(',')}`])
}
