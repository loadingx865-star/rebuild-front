import assert from 'node:assert/strict'
import {
  fetchDashboardRoutes,
  type DashboardRouteRecord,
} from '../src/api/dashboardSnapshots.ts'
import { normalizeRouteDepartmentSet } from '../src/api/dashboardSnapshotScope.ts'
import { httpClient } from '../src/utils/request.ts'

type CatalogReport = {
  dashboardCode: string
  routeCount: number
  departmentCount: number
}

function asAuthSnapshot(raw: string | null): { token?: string | null; activeScope?: unknown } | null {
  if (!raw) return null
  try {
    return JSON.parse(raw) as { token?: string | null; activeScope?: unknown }
  } catch {
    return null
  }
}

function installSessionFromEnv(): void {
  const raw = process.env.KANBAN_AUTH_SNAPSHOT
  if (!raw) return
  window.localStorage.setItem('mioc-auth-snapshot', raw)
}

installSessionFromEnv()
httpClient.defaults.baseURL = process.env.KANBAN_API_BASE_URL || 'http://127.0.0.1:8080/api'

const snapshot = asAuthSnapshot(window.localStorage.getItem('mioc-auth-snapshot'))
if (!snapshot?.token) {
  process.stdout.write('KBN-10 catalog reconcile skipped: no local login session available\n')
  process.exit(2)
}

const pasteHeadRoutes = await fetchDashboardRoutes('SMT_PASTE_HEAD_USAGE', true)
const suctionRoutes = await fetchDashboardRoutes('SMT_SUCTION_NOZZLE_USAGE', true)

function summarize(dashboardCode: string, routes: DashboardRouteRecord[]): CatalogReport {
  return {
    dashboardCode,
    routeCount: routes.length,
    departmentCount: normalizeRouteDepartmentSet(routes).length,
  }
}

const pasteHeadDepartments = new Set(normalizeRouteDepartmentSet(pasteHeadRoutes))
const suctionDepartments = new Set(normalizeRouteDepartmentSet(suctionRoutes))
const onlyPasteHead = [...pasteHeadDepartments].filter((item) => !suctionDepartments.has(item))
const onlySuction = [...suctionDepartments].filter((item) => !pasteHeadDepartments.has(item))
const equal = onlyPasteHead.length === 0 && onlySuction.length === 0

process.stdout.write(`${JSON.stringify({
  pasteHead: summarize('SMT_PASTE_HEAD_USAGE', pasteHeadRoutes),
  suction: summarize('SMT_SUCTION_NOZZLE_USAGE', suctionRoutes),
  pasteHeadDepartmentCount: pasteHeadDepartments.size,
  suctionDepartmentCount: suctionDepartments.size,
  equal,
  differenceCount: onlyPasteHead.length + onlySuction.length,
})}\n`)

if (!equal) {
  process.stdout.write('KBN-10 shared department catalog mismatch; stopping for product decision. Filter order and paste_head_usage alias were not changed.\n')
  process.exit(3)
}

assert.equal(equal, true)
process.stdout.write('KBN-10 shared department catalog sets match\n')
