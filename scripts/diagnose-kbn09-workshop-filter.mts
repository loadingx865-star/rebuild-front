import { installDiagnosticFailureHandler, requireDiagnosticSecret, safeDiagnostic } from './safe-diagnostics.mts'
installDiagnosticFailureHandler('diagnose-kbn09-workshop-filter.mts')
const diagnosticPassword = requireDiagnosticSecret('KBN09_LOCAL_PASSWORD')
/**
 * Diagnose KBN-09 workshop filter: compare AMS snapshot SSCODEs vs MES TBLSS lines.
 */
import {
  mapEquipmentMaintenanceLineRows,
  filterEquipmentMaintenanceTreeByProcessSection,
} from '../src/api/kbn09EquipmentMaintenanceMapping.ts'
import { normalizeEquipmentMaintenanceSscode } from '../src/api/kbn09EquipmentMaintenanceMesDiscovery.ts'

const API_BASE = process.env.KBN09_API_BASE || 'http://127.0.0.1:8080'
const ACCOUNT = process.env.KBN09_LOCAL_USER || 'admin'
const PASSWORD = diagnosticPassword
const FACTORY = process.env.KBN09_FACTORY || 'HZ'
const DEPARTMENT_ID = process.env.KBN09_DEPARTMENT_ID || '3'
const ROUTE_ID = process.env.KBN09_ROUTE_ID || `kbn09-hz-dept${DEPARTMENT_ID}-day`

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
  const components = root.components
  if (!components || typeof components !== 'object') return []
  const dayWeek = (components as Record<string, unknown>).dayWeekStatus
  if (!dayWeek || typeof dayWeek !== 'object') return []
  const lines = (dayWeek as Record<string, unknown>).lines
  return Array.isArray(lines) ? lines.filter((x): x is Record<string, unknown> => Boolean(x && typeof x === 'object')) : []
}

function workshopLabel(item: unknown): string {
  if (typeof item === 'string' || typeof item === 'number') return String(item).trim()
  if (item && typeof item === 'object') {
    const r = item as Record<string, unknown>
    return String(r.workshop ?? r.label ?? r.name ?? '').trim()
  }
  return ''
}

function normalizeTblssLine(raw: Record<string, unknown>) {
  const sscode = String(raw.sscode ?? raw.SSCODE ?? '').trim()
  const processSection = String(raw.processSection ?? raw.processSectionName ?? '').trim()
  const workshop = String(raw.workshop ?? raw.bigsscode ?? raw.BIGSSCODE ?? '').trim()
  if (!sscode) return null
  return { sscode, processSection, workshop }
}

const login = await requestJson('/api/v1/auth/token', undefined, {
  method: 'POST',
  body: JSON.stringify({ account: ACCOUNT, password: PASSWORD }),
})
if (login.status !== 200) {
  safeDiagnostic('diagnose-kbn09-workshop-filter.mts:84', ['LOGIN_FAILED', login.status, login.body])
  process.exit(1)
}
const token = unwrapAccessToken(login.body)
if (!token) {
  safeDiagnostic('diagnose-kbn09-workshop-filter.mts:89', ['NO_TOKEN', login.body])
  process.exit(1)
}

const snapshotRes = await requestJson(
  `/api/v1/dashboards/EQUIPMENT_MAINTENANCE/routes/${encodeURIComponent(ROUTE_ID)}/snapshot`,
  token,
)
safeDiagnostic('diagnose-kbn09-workshop-filter.mts:97', ['SNAPSHOT', ROUTE_ID, 'status', snapshotRes.status])
const rawLines = snapshotLines(snapshotRes.body)
const tree = mapEquipmentMaintenanceLineRows(rawLines) as Array<{ id: string; name: string }>
const treeSscodes = tree.map((line) => normalizeEquipmentMaintenanceSscode(line.id || line.name)).filter(Boolean)
safeDiagnostic('diagnose-kbn09-workshop-filter.mts:101', ['AMS tree lines', tree.length, 'sample', treeSscodes.slice(0, 15)])

const workshopsRes = await requestJson(
  `/api/v1/dashboards/EQUIPMENT_MAINTENANCE/departments/${FACTORY}/${DEPARTMENT_ID}/workshops`,
  token,
)
const workshops = unwrapArray(workshopsRes.body).map(workshopLabel).filter(Boolean)
safeDiagnostic('diagnose-kbn09-workshop-filter.mts:108', ['MES workshops', workshopsRes.status, workshops])

const allLinesRes = await requestJson(
  `/api/v1/dashboards/EQUIPMENT_MAINTENANCE/departments/${FACTORY}/${DEPARTMENT_ID}/tblss-lines`,
  token,
)
const allRaw = unwrapArray(allLinesRes.body)
const allLines = allRaw
  .filter((x): x is Record<string, unknown> => Boolean(x && typeof x === 'object'))
  .map(normalizeTblssLine)
  .filter((x): x is NonNullable<typeof x> => x !== null)
safeDiagnostic('diagnose-kbn09-workshop-filter.mts:119', ['MES all tblss-lines', allLinesRes.status, 'count', allLines.length, 'sample', allLines.slice(0, 3)])

const treeSet = new Set(treeSscodes)
const mesSet = new Set(allLines.map((l) => normalizeEquipmentMaintenanceSscode(l.sscode)))
const intersection = treeSscodes.filter((code) => mesSet.has(code))
safeDiagnostic('diagnose-kbn09-workshop-filter.mts:124', ['SSCODE intersection AMS∩MES (all)', intersection.length, intersection.slice(0, 20)])

for (const workshop of workshops.slice(0, 6)) {
  const scopedRes = await requestJson(
    `/api/v1/dashboards/EQUIPMENT_MAINTENANCE/departments/${FACTORY}/${DEPARTMENT_ID}/tblss-lines?workshop=${encodeURIComponent(workshop)}`,
    token,
  )
  const scopedRaw = unwrapArray(scopedRes.body)
  const scopedLines = scopedRaw
    .filter((x): x is Record<string, unknown> => Boolean(x && typeof x === 'object'))
    .map(normalizeTblssLine)
    .filter((x): x is NonNullable<typeof x> => x !== null)
  const scopedSscodes = scopedLines.map((l) => normalizeEquipmentMaintenanceSscode(l.sscode))
  const filtered = filterEquipmentMaintenanceTreeByProcessSection(
    tree as never[],
    '',
    scopedLines,
    '',
    { workshopAlreadyScoped: true, fullTblssLines: allLines },
  )
  const overlap = scopedSscodes.filter((code) => treeSet.has(code))
  safeDiagnostic('diagnose-kbn09-workshop-filter.mts:145', ['--- workshop:', workshop])
  safeDiagnostic('diagnose-kbn09-workshop-filter.mts:146', ['  API status', scopedRes.status, 'MES lines', scopedLines.length, 'workshop field sample', scopedLines.slice(0, 2).map((l) => l.workshop)])
  safeDiagnostic('diagnose-kbn09-workshop-filter.mts:147', ['  overlap with AMS', overlap.length, overlap.slice(0, 10)])
  safeDiagnostic('diagnose-kbn09-workshop-filter.mts:148', ['  filtered tree rows', filtered.length])
}

// AMS-first lookup: for each AMS sscode, find in full MES list
const mesBySscode = new Map(allLines.map((line) => [normalizeEquipmentMaintenanceSscode(line.sscode), line]))
safeDiagnostic('diagnose-kbn09-workshop-filter.mts:153', ['\nAMS-first MES lookup:'])
for (const code of treeSscodes) {
  const mes = mesBySscode.get(code)
  safeDiagnostic('diagnose-kbn09-workshop-filter.mts:156', [' ', code, mes ? `→ workshop=${mes.workshop} section=${mes.processSection}` : '→ NOT IN MES TBLSS'])
}

// Scan all HZ MES pools for AMS code patterns
const hzDepts = ['1', '3', '5', '6', '7', '8', '9']
for (const otherDept of hzDepts) {
  const otherRes = await requestJson(
    `/api/v1/dashboards/EQUIPMENT_MAINTENANCE/departments/HZ/${otherDept}/tblss-lines`,
    token,
  )
  const otherLines = unwrapArray(otherRes.body)
    .filter((x): x is Record<string, unknown> => Boolean(x && typeof x === 'object'))
    .map(normalizeTblssLine)
    .filter((x): x is NonNullable<typeof x> => x !== null)
  const otherSet = new Set(otherLines.map((l) => normalizeEquipmentMaintenanceSscode(l.sscode)))
  const found = treeSscodes.filter((c) => otherSet.has(c))
  const s23 = otherLines.filter((l) => l.sscode.includes('23S'))
  safeDiagnostic('diagnose-kbn09-workshop-filter.mts:173', [`dept ${otherDept}: mesLines=${otherLines.length} amsOverlap=${found.length} 23S*=${s23.length}`, found.slice(0, 5)])
}
