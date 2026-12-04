import { installDiagnosticFailureHandler, requireDiagnosticSecret, safeDiagnostic } from './safe-diagnostics.mts'
installDiagnosticFailureHandler('probe-kbn09-ams-sscode-in-mes.mts')
const diagnosticPassword = requireDiagnosticSecret('KBN09_LOCAL_PASSWORD')
/**
 * Probe: can AMS enabled SSCODEs for HZ dept3 be found in MES TBLSS (any workshop)?
 */
const API_BASE = process.env.KBN09_API_BASE || 'http://127.0.0.1:8080'
const ACCOUNT = process.env.KBN09_LOCAL_USER || 'admin'
const PASSWORD = diagnosticPassword

async function requestJson(path: string, token?: string, init: RequestInit = {}) {
  const headers = new Headers(init.headers)
  headers.set('Accept', 'application/json')
  if (token) headers.set('Authorization', `Bearer ${token}`)
  if (init.body && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json')
  const response = await fetch(`${API_BASE}${path}`, { ...init, headers })
  const text = await response.text()
  let body: unknown = text
  if (text) {
    try { body = JSON.parse(text) } catch { body = text }
  }
  return { status: response.status, body }
}

function unwrapAccessToken(body: unknown): string {
  if (!body || typeof body !== 'object') return ''
  const root = body as Record<string, unknown>
  if (typeof root.accessToken === 'string' && root.accessToken.trim()) return root.accessToken.trim()
  const data = root.data
  if (data && typeof data === 'object') {
    const nested = (data as Record<string, unknown>).accessToken
    if (typeof nested === 'string' && nested.trim()) return nested.trim()
  }
  return ''
}

function unwrapArray(body: unknown): unknown[] {
  if (Array.isArray(body)) return body
  if (body && typeof body === 'object' && Array.isArray((body as Record<string, unknown>).data)) {
    return (body as Record<string, unknown>).data as unknown[]
  }
  return []
}

function snapshotLines(body: unknown): Record<string, unknown>[] {
  if (!body || typeof body !== 'object') return []
  const root = body as Record<string, unknown>
  const components = root.components ?? (root.data as Record<string, unknown> | undefined)?.components
  if (!components || typeof components !== 'object') return []
  const dayWeek = (components as Record<string, unknown>).dayWeekStatus
  if (!dayWeek || typeof dayWeek !== 'object') return []
  const lines = (dayWeek as Record<string, unknown>).lines
  return Array.isArray(lines) ? lines.filter((x): x is Record<string, unknown> => Boolean(x && typeof x === 'object')) : []
}

function norm(value: unknown): string {
  return String(value ?? '').trim().toUpperCase()
}

async function main(): Promise<void> {
  const login = await requestJson('/api/v1/auth/token', undefined, {
    method: 'POST',
    body: JSON.stringify({ account: ACCOUNT, password: PASSWORD }),
  })
  const token = unwrapAccessToken(login.body)
  if (!token) {
    safeDiagnostic('probe-kbn09-ams-sscode-in-mes.mts:64', ['LOGIN_FAILED', login.status])
    process.exit(1)
  }

  const snap = await requestJson(
    '/api/v1/dashboards/EQUIPMENT_MAINTENANCE/routes/kbn09-hz-dept3-day/snapshot',
    token,
  )
  const amsSscodes = snapshotLines(snap.body)
    .map((line) => String(line.sscode ?? '').trim())
    .filter(Boolean)

  const mesRes = await requestJson(
    '/api/v1/dashboards/EQUIPMENT_MAINTENANCE/departments/HZ/3/tblss-lines',
    token,
  )
  const mesRows = unwrapArray(mesRes.body)
    .filter((x): x is Record<string, unknown> => Boolean(x && typeof x === 'object'))
    .map((row) => ({
      sscode: String(row.sscode ?? '').trim(),
      workshop: String(row.workshop ?? row.bigsscode ?? '').trim(),
      processSection: String(row.processSection ?? row.processSectionName ?? '').trim(),
    }))

  const mesByCode = new Map<string, typeof mesRows>()
  for (const row of mesRows) {
    const key = norm(row.sscode)
    if (!key) continue
    const bucket = mesByCode.get(key) ?? []
    bucket.push(row)
    mesByCode.set(key, bucket)
  }

  const workshopsInPool = [...new Set(mesRows.map((r) => r.workshop).filter(Boolean))].sort()
  const mes23s = mesRows.filter((r) => /23S/i.test(r.sscode))
  const mesDept3Label = mesRows.filter((r) => /制造三部|HZ-MD3|dep3/i.test(r.workshop))

  safeDiagnostic('probe-kbn09-ams-sscode-in-mes.mts:101', ['=== AMS 制造三部 (BIGSSCODE=3) 启用线体 ==='])
  safeDiagnostic('probe-kbn09-ams-sscode-in-mes.mts:102', ['count', amsSscodes.length])
  safeDiagnostic('probe-kbn09-ams-sscode-in-mes.mts:103', ['sscodes', amsSscodes])

  safeDiagnostic('probe-kbn09-ams-sscode-in-mes.mts:105', ['\n=== MES 库 (LCT_MESProd / HZ dept3 池) TBLSS 发现结果 ==='])
  safeDiagnostic('probe-kbn09-ams-sscode-in-mes.mts:106', ['tblss-lines API count', mesRows.length])
  safeDiagnostic('probe-kbn09-ams-sscode-in-mes.mts:107', ['distinct workshops (TBLSS.BIGSSCODE)', workshopsInPool])
  safeDiagnostic('probe-kbn09-ams-sscode-in-mes.mts:108', ['rows with 23S* sscode', mes23s.length, mes23s.slice(0, 5)])
  safeDiagnostic('probe-kbn09-ams-sscode-in-mes.mts:109', ['rows with workshop ~制造三部', mesDept3Label.length, mesDept3Label.slice(0, 5)])

  safeDiagnostic('probe-kbn09-ams-sscode-in-mes.mts:111', ['\n=== 逐条 AMS → MES 匹配 (SSCODE 精确) ==='])
  let hit = 0
  for (const ams of amsSscodes) {
    const mes = mesByCode.get(norm(ams)) ?? []
    if (mes.length > 0) {
      hit += 1
      safeDiagnostic('probe-kbn09-ams-sscode-in-mes.mts:117', ['MATCH', ams, '→', mes.map((m) => `[车间=${m.workshop || '(空)'} 制程段=${m.processSection || '(空)'}]`).join(', ')])
    } else {
      safeDiagnostic('probe-kbn09-ams-sscode-in-mes.mts:119', ['MISS', ams, '→ NOT IN tblss-lines API'])
    }
  }
  safeDiagnostic('probe-kbn09-ams-sscode-in-mes.mts:122', ['\nSUMMARY matched', hit, '/', amsSscodes.length])
}

main().catch((error) => {
  safeDiagnostic('probe-kbn09-ams-sscode-in-mes.mts:126', [error])
  process.exit(1)
})
