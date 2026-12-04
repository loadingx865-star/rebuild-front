import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

function source(relativePath) {
  return readFileSync(new URL(`../${relativePath}`, import.meta.url), 'utf8')
}

const dashboardMode = source('src/api/dashboardMode.ts')
const smtProduction = source('src/api/smtProduction.ts')
const smtStore = source('src/store/smtProduction.ts')
const filterOptions = source('src/api/filterOptions.ts')
const login = source('src/views/Login.vue')
const authStore = source('src/store/auth.ts')
const router = source('src/router/index.ts')
const portal = source('src/views/Portal.vue')
const pasteHeadUsage = source('src/api/pasteHeadUsage.ts')
const filterPanel = source('src/components/portal/FilterPanel.vue')
const snapshotHook = source('src/hooks/useDashboardSnapshot.ts')
const snapshotDisplay = source('src/composables/useDashboardSnapshotDisplay.ts')
const snapshotBanner = source('src/components/dashboard/DashboardSnapshotStatusBanner.vue')

assert.match(dashboardMode, /return 'api'/)
assert.doesNotMatch(dashboardMode, /VITE_DASHBOARD_DATA_SOURCE/)

assert.match(smtProduction, /function getSmtDataSourceMode\(\): SmtDataSourceMode \{\s*return 'api'/s)
assert.doesNotMatch(smtProduction, /buildMockSmtProductionResponse/)
assert.doesNotMatch(smtStore, /buildMockSmtProductionResponse/)
assert.doesNotMatch(smtStore, /getSmtDataSourceMode\(\) === 'mock'/)

assert.doesNotMatch(filterOptions, /fetchMockFilterOptions/)
assert.match(filterOptions, /return fetchRealDashboardFilterOptions\(dashboardCode\)/)
assert.match(filterOptions, /function getDataSourceMode\(\): 'real' \{\s*return 'real'/s)

assert.doesNotMatch(login, /mock-token|ensureMockProfile|isMockMode/)
assert.doesNotMatch(authStore, /createMockProfile|ensureMockProfile/)
assert.doesNotMatch(portal, /@\/api\/mock|fetchMockSmt|ensureMockProfile/)
assert.doesNotMatch(portal, /dataSourceMode\.value\s*(===|!==)\s*'mock'/)
assert.doesNotMatch(portal, /getSmtDataSourceMode/)
assert.doesNotMatch(
  portal,
  /REAL_CONTRACT_DASHBOARDS/,
  'API mode must not apply a second dashboard whitelist to the portal catalog'
)
assert.match(
  portal,
  /\.portal-sidebar\s*\{[\s\S]*?min-height:\s*0;[\s\S]*?display:\s*flex;[\s\S]*?flex-direction:\s*column;[\s\S]*?overflow:\s*hidden;/,
  'portal sidebar must reserve bounded flex space for the navigation list'
)
assert.match(
  portal,
  /\.category-nav\s*\{[\s\S]*?flex:\s*1;[\s\S]*?min-height:\s*0;[\s\S]*?overflow-y:\s*auto;/,
  'dashboard navigation must scroll vertically when its entries exceed the viewport'
)
assert.match(
  portal,
  /filterOptionsLoading\[activeSelectedDashboard\.code\]/,
  'query modal must show the existing API filter-options loading state'
)
assert.match(snapshotHook, /const warmingRetryCount = ref\(0\)/)
assert.match(snapshotHook, /const refreshCount = ref\(0\)/)
assert.match(snapshotHook, /const lastHttpStatus = ref<number \| null>\(null\)/)
assert.match(
  portal,
  /department: value, workshop: ''/,
  'paste-head department changes must reset the dependent workshop'
)
assert.doesNotMatch(
  portal,
  /department: value, workshop: '', dashboardType: ''/,
  'paste-head department changes must retain the independently selected dashboard type'
)
assert.match(filterPanel, /请先选择\$\{parentField\?\.label \|\| '上级条件'\}/)
assert.match(filterPanel, />[\s\n]*清空[\s\n]*</)
assert.match(portal, /clearFilterPanelValues/)
assert.match(portal, /@clear="clearFilterPanelValues"/)
assert.match(snapshotDisplay, /isRefreshQueueBusy/)
assert.match(snapshotBanner, /snapshot-loading-overlay/)

for (const dashboardView of [
  'BoardTestStatusDashboard',
  'CentralControlDashboard',
  'EquipmentMaintenanceDashboard',
  'FeederMaintenanceDashboard',
  'PasteHeadUsageDashboard',
  'SMTMaterialDeductionDashboard',
  'SmtPasteHeadUsageDashboard',
  'StencilStatusDashboard',
  'WorkOrderQueryDashboard',
]) {
  const view = source(`src/views/dashboard/${dashboardView}.vue`)
  assert.match(view, /useDashboardSnapshotDisplay\(apiSnapshot/)
  assert.match(view, /<DashboardSnapshotStatusBanner\s+v-if="apiDisplay\.showBanner\.value"/)
}
assert.doesNotMatch(pasteHeadUsage, /mock\/filterOptions|getDashboardDataSourceMode\(\)\s*===\s*'mock'/)

assert.match(router, /const DIRECT_DASHBOARD_META = \{\s*requiresAuth: true,/s)
const authGuardIndex = router.indexOf('if (requiresAuth && !isLoggedIn)')
const directGuardIndex = router.indexOf('if (isDirectDashboard)')
assert.ok(authGuardIndex >= 0, 'router must authenticate protected routes')
assert.ok(directGuardIndex >= 0, 'router must recognize direct dashboard routes')
assert.ok(authGuardIndex < directGuardIndex, 'direct dashboard validation must run after authentication')

process.stdout.write('API-only Portal guard passed\n')
