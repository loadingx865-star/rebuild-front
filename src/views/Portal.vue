<script setup lang="ts">
import { ref, computed, onMounted, onUnmounted, watch, shallowRef, nextTick, provide, type Component } from 'vue'
import { useRouter, useRoute } from 'vue-router'
import { useAuthStore } from '@/store'
import { getAuthCacheNamespace, onAuthCacheSessionChange } from '@/security/authCacheSession'
import type { ActiveScope } from '@/types/auth'
import { fetchAllowedScopes, logoutSession } from '@/api/auth'
import { isDashboardApiMode } from '@/api/dashboardMode'
import { isMockDataSource } from '@/api/mock/mode'
import { isPortalEntry, portalDashboardNeedsRouteId } from '@/config/portalEntries'
import { SMT_CASCADE_DATA } from '@/api/mock/filterOptions'
import FilterPanel from '@/components/portal/FilterPanel.vue'
import {
  applyPlainPlaceholder,
  buildClearedFilterPanelValues,
  hasClearableFilterPanelValues,
} from '@/components/portal/filterPanelBehavior'
import DateField from '@/components/common/DateField.vue'
import MultiCombobox from '@/components/common/MultiCombobox.vue'
import { retainBoardTestStationSelection } from '@/api/kbn15StationFilters'
import { dashboardComponentMap, dashboardTitleMap } from '@/config/dashboardComponents'
import { PORTAL_FIXED_CHROME_TITLES, resolveFixedPortalChromeTitle } from '@/config/portalChromeTitle'
import { useDetailTableRowSnapAll } from '@/composables/useDetailTableRowSnap'
import { dashboardMap } from '@/config/dashboards'
import { hasPermission } from '@/security/permission'
import { fetchFilterOptions } from '@/api/filterOptions'
import {
  buildStencilAccountScopeKey,
  buildStencilFilterScopeKey,
  clearStencilStatusOracleCatalog,
  stencilAccountScopeMatches,
  defaultStencilStatusFilterValue,
  displayStencilStatusFilterOptions,
  sanitizeStencilStatusFilterValue,
  loadStencilStatusCascadeOptions as loadStencilStatusOracleCascade,
  loadStencilStatusLineCascadeOptions,
  readStencilFilterOptionsCache,
  writeStencilFilterOptionsCache,
  resolveStencilStatusRouteIds,
} from '@/api/kbn12StencilPortal'
import {
  buildStencilModelScopeKey,
  loadStencilStatusModelCascadeOptions,
} from '@/api/kbn12StencilModelOptions'
import {
  filterCanonicalAccountSetLabels,
  isCanonicalAccountSetLabel,
  sameStringSequence,
  sortAccountSetLabelsByUnifiedOrder,
  toUnifiedAccountSetLabel,
} from '@/api/accountSetCatalog'
import {
  getRealDashboardFilterOptions,
  getCachedDashboardRoutes,
  ensureDashboardRouteCatalog,
  getRealDashboardRouteId,
  getWorkOrderWipRouteId,
  isRouteFilterDashboard,
  clearDashboardRouteCatalog,
  getDashboardRouteCatalogState,
  isDashboardRouteCatalogExpired,
  resolveRouteFilterDashboardCode,
  resolveCentralControlBigsscode,
  resolveCentralControlCustomerMode,
  setCentralControlDiscoveredFactories,
  setCentralControlDiscoveredWorkshops,
  normalizeCentralControlQuery,
} from '@/api/dashboardFilters'
import {
  isAssemblyLineDashboard,
  mapAssemblyLineSnapshotOptions,
  toWorkOrderSnapshotQuery,
} from '@/api/assemblyLinePortalFilters'
import {
  buildZeroDefectPortalQuery,
  defaultZeroDefectTaktMinutes,
  intersectZeroDefectLineOptions,
  listMissingZeroDefectRequiredFilters,
  listRegisteredZeroDefectLines,
  mergeZeroDefectOracleCascade,
  resolveZeroDefectProcessSectionDisplay,
  sanitizeZeroDefectFilterValues,
  ZERO_DEFECT_FILTER_CASCADE,
  type ZeroDefectOracleCascadeOptions,
  type ZeroDefectRouteRecord,
} from '@/api/kbn06ZeroDefectPortalFilters'
import {
  clearZeroDefectNavigationCache,
  fetchZeroDefectDepartments,
  fetchZeroDefectFactories,
  fetchZeroDefectLines,
  fetchZeroDefectSegments,
  resolveZeroDefectFactoryCode,
  type ZeroDefectFactoryOption,
} from '@/api/kbn06ZeroDefectDiscovery'
import {
  buildPersonnelQualificationPortalQuery,
  syncPersonnelQualificationFilterValues,
  intersectPersonnelQualificationLineOptions,
} from '@/api/kbn07StaffQualificationPortal'
import {
  mergeKeyPersonnelAttendanceSnapshotOptions,
  mergeKeyPersonnelAttendanceOracleCascade,
  resolveKeyPersonnelAttendanceBusinessDateLabel,
  scopedKeyPersonnelAttendanceProcessSections,
  syncKeyPersonnelAttendanceFilterValues,
  toKeyPersonnelAttendanceWorkOrderQuery,
  type KeyPersonnelAttendanceOracleCascadeOptions,
} from '@/api/kbn08KeyPersonnelAttendancePortal'
import {
  clearKeyPersonnelAttendanceDepartmentCache,
  fetchKeyPersonnelAttendanceDepartments,
  fetchKeyPersonnelAttendanceWorkshops,
} from '@/api/kbn08KeyPersonnelAttendanceDiscovery'
import { fetchKeyPersonnelAttendanceSnapshot } from '@/api/legacyDashboardSnapshots'
import { fetchCentralControlFactories, fetchCentralControlWorkshops } from '@/api/kbn03CentralControlDiscovery'
import {
  cascadeWorkOrderSnapshotFilterOptions,
  emptyWorkOrderSnapshotFilterOptions,
} from '@/api/kbn02WorkOrderPortalSnapshot'
import { fetchWorkOrderWipSegments, fetchWorkOrderWipSegmentsWithRetry, workOrderSegmentErrorHint } from '@/api/kbn02WorkOrderSegments'
import {
  cascadeHmiWorkOrderSnapshotFilterOptions,
  emptyHmiWorkOrderSnapshotFilterOptions,
} from '@/api/kbn13HmiWorkOrderPortalSnapshot'
import { isHmiWorkOrderPortalCode } from '@/api/kbn13HmiWorkOrderPortal'
import {
  isWorkOrderManufacturerDashboard,
  workOrderManufacturerOptions,
} from '@/api/kbn02WorkOrderPortalFilters'
import {
  cascadeHmiWorkOrderWorkshopOptions,
  clearHmiWorkOrderDiscovery,
  fetchHmiWorkOrderDiscoveryWithFallback,
  resolveHmiWorkOrderProcessSectionOptions,
  resolveHmiWorkOrderFactoryCode,
  resolveHmiWorkOrderDiscoveryRouteIds,
  resolveHmiWorkOrderRouteIdsForWorkshop,
  resolveHmiWorkOrderSourceSelection,
  setHmiWorkOrderDiscovery,
  type HmiWorkOrderRouteRecord,
} from '@/api/kbn13HmiWorkOrderPortal'
import {
  buildHmiWorkOrderFilterHint,
  formatHmiWorkOrderTerminalError,
  isHmiWorkOrderOracleLiveRoute,
  isHmiWorkOrderTerminalErrorCode,
} from '@/api/kbn13HmiWorkOrderPortalMeta'
import {
  emptyEquipmentMaintenanceMesFilterOptions,
  // loadEquipmentMaintenanceProcessSectionOptions,
  loadEquipmentMaintenanceLineOptions,
} from '@/api/kbn09EquipmentMaintenancePortalSnapshot'
import { clearEquipmentMaintenanceTblssLineCache } from '@/api/kbn09EquipmentMaintenanceMesApi'
import { EQUIPMENT_MAINTENANCE_SHIFTS, withEquipmentMaintenanceShiftDefault } from '@/api/kbn09EquipmentMaintenanceMapping'
import {
  equipmentMaintenanceBoardLineScope,
  equipmentMaintenanceBoardLineScopeFor,
  pruneEquipmentMaintenanceBoardLineValue,
  withEquipmentMaintenanceBoardLineOptions,
} from '@/api/kbn09BoardLineScope'
import {
  cascadeSmtRepairWorkOrderSnapshotFilterOptions,
  emptySmtRepairWorkOrderSnapshotFilterOptions,
} from '@/api/kbn17SmtRepairWorkOrderPortalSnapshot'
import {
  cascadeMainboardRepairSnapshotFilterOptions,
  emptyMainboardRepairSnapshotFilterOptions,
} from '@/api/kbn16MainboardRepairPortalSnapshot'
import { fetchSmtRepairWorkOrderWorkshops } from '@/api/kbn17SmtRepairWorkOrderDiscovery'
import {
  formatSmtRepairWorkOrderRouteMismatch,
  preferredSmtRepairWorkOrderWorkshopDisplay,
  resolveSmtRepairWorkOrderFactoryCode,
  resolveSmtRepairWorkOrderSegcode,
} from '@/api/kbn17SmtRepairWorkOrderPortal'
import { fetchMainboardRepairWorkshops } from '@/api/kbn16MainboardRepairDiscovery'
import { clearMainboardRepairWorkshopCache } from '@/api/kbn16MainboardRepairWorkshopCache'
import { clearDashboardDirectoryCache } from '@/api/dashboardDirectory'
import {
  resolveMainboardRepairFactoryCode,
} from '@/api/kbn16MainboardRepairPortal'
import {
  fetchDashboardSnapshot,
  isSnapshotRetryable,
  type DashboardRouteRecord,
  type DashboardSnapshotResult,
} from '@/api/dashboardSnapshots'
import {
  DEFAULT_SNAPSHOT_RETRY_BUDGET_MS,
  snapshotRetryBudgetExpired,
  snapshotRetryDelayMs,
  waitForBrowserSafeTimeout,
} from '@/utils/dashboardSnapshotRetry'
import {
  PORTAL_FILTER_RECENT_KEY,
  recordFilterRecentSuccess,
  type PortalFilterRecentRecorder,
} from '@/utils/filterRecentHistory'
import {
  applyFilterLastPreset,
  hasFilterLastPreset,
  saveFilterLastPreset,
  ZERO_DEFECT_FAMILY_DASHBOARD_CODES,
} from '@/utils/filterLastPreset'
import {
  buildZeroDefectFamilySwitchQuery,
  mergeDashboardSwitchQuery,
  ZERO_DEFECT_FAMILY_SWITCH_KEY,
  type ZeroDefectFamilyRouteName,
  zeroDefectFamilyDashboardCode,
} from '@/utils/zeroDefectFamilySwitch'
import {
  clearKbn15BoardTestCatalog,
  getBoardTestStatusLineRouteId,
  getBoardTestStatusStationFilterState,
  isBoardTestStatusCatalogLoaded,
  isBoardTestStatusLevelResolved,
  KBN15_ROUTE_RESOLUTION_FIELDS,
  loadBoardTestStatusCascadeOptions,
  resolveBoardTestStatusPositionResourceOptions,
  resolveBoardTestStatusProcessOptions,
} from '@/api/kbn15BoardTestPortal'
import {
  clearProductionProcessWipCatalog,
  isProductionProcessWipCatalogReady,
  loadProductionProcessWipCascadeOptions,
} from '@/api/kbn05ProductionProcessWipPortal'
import {
  fetchKbn01Routes,
  fetchKbn01Snapshot,
  invalidateKbn01RoutesCache,
  prefetchKbn01Snapshot,
} from '@/api/kbn01'
import { readKbn01SnapshotProjectOptions } from '@/api/kbn01SnapshotProjectOptions'
import { splitSmtRepairFilterSelection } from '@/api/kbn17SmtRepairWorkOrderMapping'
import {
  getLineDashboardGeneralProcessSections,
  getLineDashboardGeneralWorkshopSections,
  resolveLineDashboardGeneralProcessSection,
  usesLineDashboardGeneralProcessSections,
} from '@/api/lineDashboardGeneralRoutes'
import { prefetchKbn04Snapshot } from '@/api/kbn04SnapshotPrefetch'
import {
  fetchKbn04StepwiseFactories,
  fetchKbn04StepwiseLines,
  resolveKbn04BigsscodeForDepartment,
} from '@/api/kbn04MaterialDeductionDiscovery'
import { prefetchSmtRepairWorkOrderSnapshot } from '@/api/kbn17SnapshotPrefetch'
import { canConfirmKbn04Filters } from '@/api/kbn04PortalFilters'
import {
  clearKbn01PortalCatalog,
  loadKbn01HmiScopedRoutes,
  loadKbn01PortalCascadeOptions,
  loadRestoredKbn01PortalCascadeOptions,
  type Kbn01PortalScopedRoutes,
} from '@/api/kbn01PortalFilters'
import {
  fetchKbn01Bases,
  fetchKbn01Departments,
  fetchKbn01HmiWorkshops,
  resolveKbn01BaseCode,
  resolveKbn01CascadeDepartmentBigsscode,
  type Kbn01BaseOption,
  type Kbn01DepartmentOption,
  type Kbn01HmiWorkshopOption,
} from '@/api/kbn01CascadeDiscovery'
import {
  buildSmtRouteCascadeIndex,
  collectProcessSectionsFromRoutes,
  countAuthorizedPortalDataEntries,
  entryMatchesKeys,
  hasAuthorizedPortalDataInIndex,
  pickAutoProcessSection,
  hasScopedMesProcessSection,
  querySmtCascadeOptions,
  querySmtWorkshopsWithLines,
  type SmtRouteCascadeIndex,
} from '@/api/smtRouteCascadeIndex'
import {
  buildSmtPortalLineDashboardQuery,
  displaySmtA6VariantValue,
  displaySmtVisibilityValue,
  findAuthorizedSmtKbn01Route,
  isKbn01SmtPortalDashboardCode,
  resolveAuthorizedSmtDashboardContext,
  resolveSmtDepartmentBigsscode,
} from '@/api/smtPortalFilters'
import {
  PASTE_HEAD_PORTAL_FIELDS,
  applyPasteHeadFilterChange,
  cascadePasteHeadFilterOptions,
  fetchPasteHeadDepartments,
  fetchSmtSuctionNozzleDepartments,
  getCachedSmtSuctionNozzleDepartments,
  getSmtSuctionNozzleDepartmentCatalogState,
  isSmtSuctionNozzleDepartmentCacheExpired,
  getPasteHeadBackendCode,
  getPasteHeadDashboardTypeConfig,
  isSupportedPasteHeadAccountSet,
  mergePasteHeadWorkshopOptions,
  pasteHeadDashboardCodeForBackend,
  pasteHeadWorkshopsFromRoutes,
  resolvePasteHeadAccountSetCode,
} from '@/api/pasteHeadUsage'
import { clearAuthSession } from '@/security/authSessionRenewal'
import { revokeAndClearSession } from '@/security/logout'
import { SMT_DEFAULT_DISPLAY_VALUES, SMT_A6_VARIANT_DISPLAY, SMT_PROCESS_BACKEND_ROUTE_MAP, getSmtDefaultDate } from '@/config/smtProduction'
import {
  DASHBOARD_PROFILE_RULES,
  getDashboardLines,
  getDashboardProcessSections,
  getDashboardCustomers,
  resolveDashboardContext,
  resolveDashboardRoute,
} from '@/config/smtLayoutProfiles'
import type { DashboardFilterOptions } from '@/types/filterOptions'
import type { Kbn01RouteOption } from '@/types/kbn01'
import { resolveDashboardCanvasProfile, resolveDashboardScale } from '@/config/screen.config'
import { formatUserFacingFilterError, toUserFacingFilterError } from '@/utils/userFacingError'
import {
  clearPortalPreviewSession,
  savePortalPreviewSession,
} from '@/utils/portalPreviewSession'
import { copyRecord } from '@/utils/plainRecord'
import { normalizeKbn01RouteValue } from '@/utils/smtRouteMetadata'
import {
  enterDisplayFullscreen,
  exitDisplayFullscreen,
  isDisplayFullscreenActive,
  onDisplayFullscreenChange,
} from '@/utils/displayFullscreen'

const router = useRouter()
const route = useRoute()
const authStore = useAuthStore()
authStore.initialize()

const props = withDefaults(defineProps<{ modalOnly?: boolean }>(), {
  modalOnly: false,
})

const isLoaded = ref(false)
const searchQuery = ref('')
const expandedCategories = ref<Set<string>>(new Set(['production', 'quality', 'equipment', 'personnel']))

const selectedDashboard = ref<Dashboard | null>(null)
const showFieldModal = ref(false)
const showScopeModal = ref(false)
const scopeLoading = ref(false)

const scopeDraft = ref<ActiveScope>({
  factoryId: authStore.activeScope.factoryId || '',
  workshopId: authStore.activeScope.workshopId || '',
  lineId: authStore.activeScope.lineId || '',
  shiftId: authStore.activeScope.shiftId || '',
})

const selectedFields = ref<Set<string>>(new Set())
/** 字段值映射（key → 实际输入值），与筛选面板/模态框双向同步 */
const filterValues = ref<Record<string, string>>({})

const ROUTE_CASCADE_OPTIONS_DEBOUNCE_MS = 120
const routeCascadeOptionsCache = ref<Record<string, DashboardFilterOptions>>({})
let routeCascadeOptionsDebounceTimer: ReturnType<typeof window.setTimeout> | undefined

function refreshRouteCascadeOptions(dashboardCode: string, immediate = false): void {
  const run = () => {
    routeCascadeOptionsCache.value = {
      ...copyRecord(routeCascadeOptionsCache.value),
      [dashboardCode]: getRealDashboardFilterOptions(dashboardCode, filterValues.value),
    }
  }
  if (immediate) {
    if (routeCascadeOptionsDebounceTimer) {
      window.clearTimeout(routeCascadeOptionsDebounceTimer)
      routeCascadeOptionsDebounceTimer = undefined
    }
    run()
    return
  }
  if (routeCascadeOptionsDebounceTimer) window.clearTimeout(routeCascadeOptionsDebounceTimer)
  routeCascadeOptionsDebounceTimer = window.setTimeout(() => {
    routeCascadeOptionsDebounceTimer = undefined
    if (selectedDashboard.value?.code !== dashboardCode) return
    run()
  }, ROUTE_CASCADE_OPTIONS_DEBOUNCE_MS)
}

const showFilterPanel = ref(false)
const filterPanelOpenSnapshot = ref<Record<string, string>>({})
const currentDashboardComponent = shallowRef<Component | null>(null)
const currentDashboardCode = ref<string | null>(null)
/**
 * 当前预览对应的 **Portal 入口 code**（`Dashboard.code`，如 `smt_production_achievement`）。
 *
 * 为什么单独记一个：线体族是「一个入口、七个制程段视图」，确认后 `currentDashboardCode`
 * 会被换成按制程段的路径键（`board-test` 等），仅凭它已无法判断用户点的是哪个入口；
 * 而 #2/#3 需要按**入口**取固定标题（见 `currentDashboardTitle`）。
 * 它只用于取展示标题，不参与任何渲染/请求/比较，因此不会改变既有行为。
 */
const currentDashboardPortalCode = ref<string | null>(null)
const currentFullscreenPath = ref<string | null>(null)
const basePreviewCanvas = computed(() => resolveDashboardCanvasProfile(currentDashboardCode.value ?? undefined))

/**
 * 筛选选项状态管理
 * - filterOptionsMap: 看板编码 → 后端字段选项映射
 * - filterOptionsLoading: 看板编码 → 是否正在加载
 */
const filterOptionsMap = ref<Record<string, DashboardFilterOptions>>({})
/** Oracle TBLSS 原始级联（与 merge 后的 filterOptionsMap 分离，避免线体选项被二次 merge 污染）。 */
/**
 * KBN-06/07 自己的账套列表（`GET /ZERO_DEFECT/factories`）。
 *
 * 基地由 `factoryCode` 派生、账套直接取 `displayName` —— 用**本看板自己的返回**，
 * 不借 KBN-02 的 `WORK_ORDER_ACCOUNT_SETS_BY_BASE`（用户 2026-09-27 指正）。
 */
const zeroDefectFactories = ref<ZeroDefectFactoryOption[]>([])
const zeroDefectOracleRaw = ref<ZeroDefectOracleCascadeOptions>({})
const ZERO_DEFECT_FAMILY_DASHBOARD_SET = new Set<string>(ZERO_DEFECT_FAMILY_DASHBOARD_CODES)

function isZeroDefectFamilyDashboard(code?: string | null): code is ZeroDefectFamilyDashboardCode {
  return Boolean(code && ZERO_DEFECT_FAMILY_DASHBOARD_SET.has(code))
}

type ZeroDefectFamilyDashboardCode = (typeof ZERO_DEFECT_FAMILY_DASHBOARD_CODES)[number]

function alignZeroDefectFamilyFilterValues(values: Record<string, string>): Record<string, string> {
  const aligned = { ...values }
  if (!aligned.process?.trim() && aligned.processSection?.trim()) {
    aligned.process = aligned.processSection.trim()
  }
  delete aligned.processSection
  aligned.taktMinutes = defaultZeroDefectTaktMinutes(aligned.taktMinutes)
  aligned.processSectionDisplay = resolveZeroDefectProcessSectionDisplay(aligned)
  return aligned
}
const keyPersonnelAttendanceOracleRaw = ref<KeyPersonnelAttendanceOracleCascadeOptions>({})
const keyPersonnelAttendanceDepartmentError = ref<string | null>(null)
const keyPersonnelAttendanceDepartmentLoading = ref(false)
const keyPersonnelAttendanceWorkshopLoading = ref(false)
const filterOptionsLoading = ref<Record<string, boolean>>({})
// Keep one request per dashboard while the filter modal is being opened. The
// catalog is requested from several lifecycle paths (startup prefetch,
// dashboard selection, and restoring a saved filter), so a plain loaded check
// still allows concurrent duplicate HTTP calls before the first one resolves.
const filterOptionsInflight = new Map<string, Promise<void>>()
const filterPanelInitInflight = new Map<string, Promise<void>>()
/** KBN-12 线体选项后台预取（不阻塞制造部下拉）。 */
const stencilLineOptionsLoading = ref(false)
const filterOptionsError = ref<Record<string, string>>({})

// Only these route catalogs were verified during the current integration
// round. Other documented dashboards remain visible, but are loaded only
// after the user opens them; a disabled backend must not be queried at Portal
// startup and must be reported in the filter modal when selected.
const VERIFIED_ROUTE_FILTER_DASHBOARDS = new Set([
  'feeder_maintenance',
  'paste_head_usage',
  'stencil_status',
  'assembly_work_order',
])

const BOARD_TEST_STATUS_DASHBOARD_CODE = 'board_test_status'
const BOARD_TEST_STATUS_FILTER_CHAIN = [
  { key: 'base', label: '基地' },
  { key: 'department', label: '账套' },
  { key: 'majorLine', label: '制造部' },
  { key: 'workshop', label: '车间' },
  { key: 'line', label: '线体' },
] as const
const PRODUCTION_PROCESS_WIP_DASHBOARD_CODE = 'production_process_wip'
const WORK_ORDER_FILTER_DASHBOARD_CODES = new Set(['work_order_query'])
const CENTRAL_CONTROL_FAMILY_DASHBOARD_CODES = new Set(['central_control', 'packaging_production'])

function isCentralControlFamilyDashboard(code?: string | null): boolean {
  return Boolean(code && CENTRAL_CONTROL_FAMILY_DASHBOARD_CODES.has(code))
}

function centralControlParamGroupCode(dashboardCode: string): string {
  return dashboardCode === 'packaging_production' ? 'zkkbsscode' : 'zkkbsscode_longcheer'
}

function hasLoadedHmiWorkOrderFilterOptions(dashboardCode: string): boolean {
  return getCachedDashboardRoutes(dashboardCode).length > 0
}

function isHmiWorkOrderFilterDashboard(code?: string | null): boolean {
  return Boolean(code && isHmiWorkOrderPortalCode(code))
}

function hasLoadedWorkOrderFilterOptions(dashboardCode: string): boolean {
  const options = filterOptionsMap.value[dashboardCode]
  return Boolean(options?.base?.length) || getCachedDashboardRoutes(dashboardCode).length > 0
}

function hasLoadedAssemblyLineFilterOptions(dashboardCode: string): boolean {
  const options = filterOptionsMap.value[dashboardCode]
  return Boolean(options?.base?.length || options?.department?.length)
    || getCachedDashboardRoutes(dashboardCode).length > 0
}

function hasLoadedZeroDefectFilterOptions(): boolean {
  return getCachedDashboardRoutes('zero_defect').length > 0
}

function hasLoadedKeyPersonnelAttendanceFilterOptions(): boolean {
  return getCachedDashboardRoutes('key_personnel_attendance').length > 0
}

function hasLoadedPersonnelQualificationFilterOptions(): boolean {
  return getCachedDashboardRoutes('personnel_qualification').length > 0
}

function hasLoadedSmtRepairWorkOrderFilterOptions(): boolean {
  return getCachedDashboardRoutes('smt_repair_workorder').length > 0
}

function shouldUseRouteCascadeMerge(code: string): boolean {
  const filterCode = resolveRouteFilterDashboardCode(code)
  return filterCode === 'feeder_maintenance'
    || filterCode === 'stencil_status'
    || filterCode === 'smt_material_deduction'
    || filterCode === 'central_control'
    || filterCode === 'packaging_production'
    || filterCode === 'work_order_query'
    || isHmiWorkOrderPortalCode(filterCode)
    || filterCode === 'equipment_maintenance'
    || filterCode === 'smt_repair_workorder'
    || filterCode === 'motherboard_repair'
    || filterCode === 'production_process_wip'
}

function clearFilterOptionsError(dashboardCode: string): void {
  if (!filterOptionsError.value[dashboardCode]) return
  const nextErrors = { ...copyRecord(filterOptionsError.value) }
  delete nextErrors[dashboardCode]
  filterOptionsError.value = nextErrors
}

/**
 * 确认时「解析不出 routeId」的错误只描述当次选择，用户一改筛选就失效。
 *
 * 面板把 `filterOptionsError` 计入确认禁用条件（`FilterPanel.vue` 的 `isConfirmDisabled`），
 * 若不在改值时撤销，这条旧文案会一直显示、确认按钮一直禁用，用户改任何值都只看到同一条错误。
 * 目录/鉴权加载失败不在此列 —— 它们仍由「重试」或重开面板处理，不能被改值掩盖。
 */
const ROUTE_RESOLUTION_ERROR_MESSAGES: ReadonlySet<string> = new Set([
  '未匹配到看板，请调整筛选条件',
  '请选择工段后再打开看板',
])

function clearStaleRouteResolutionError(dashboardCode: string | undefined): void {
  if (!dashboardCode) return
  if (!ROUTE_RESOLUTION_ERROR_MESSAGES.has(filterOptionsError.value[dashboardCode] ?? '')) return
  clearFilterOptionsError(dashboardCode)
}

async function loadStencilStatusFilterPanelOptions(): Promise<void> {
  const dashboardCode = 'stencil_status'
  const loaded = filterOptionsMap.value[dashboardCode] as Record<string, unknown> | undefined
  if (
    loaded
    && typeof loaded._stencilAccountScope === 'string'
    && !stencilAccountScopeMatches(loaded._stencilAccountScope, filterValues.value)
  ) {
    delete filterOptionsMap.value[dashboardCode]
  }
  const cached = readStencilFilterOptionsCache(filterValues.value)
  if (cached) {
    applyStencilFilterOptionsCache(filterValues.value, cached)
    // A cached panel open has no pending cascade of its own; release any inherited loading.
    filterOptionsLoading.value[dashboardCode] = false
    clearFilterOptionsError(dashboardCode)
    void refreshStencilStatusModelOptions(filterValues.value)
    if (!filterValues.value.workshop?.trim() && cached.line.length === 0) {
      void prefetchStencilStatusLineOptions(
        filterValues.value,
        cached.accountScopeKey,
        cached.lineScopeKey,
        stencilCascadeRequestId,
      )
    }
    return
  }
  const generation = ++stencilCascadeRequestId
  filterOptionsLoading.value[dashboardCode] = true
  clearFilterOptionsError(dashboardCode)
  primeStencilStatusFilterOptions(filterValues.value)
  try {
    await ensureDashboardRouteCatalog(dashboardCode)
  } catch (error) {
    console.warn('[KBN-12] 授权路由预加载失败', error)
  }
  try {
    await refreshStencilStatusFilterOptions(filterValues.value, '', { silent: true })
  } catch (error) {
    console.warn('[KBN-12] 筛选选项加载失败，展示空看板', error)
    clearFilterOptionsError(dashboardCode)
  } finally {
    // The nested refresh owns loading once it starts (and increments the generation). This
    // branch only closes loading when no successor took ownership.
    if (generation === stencilCascadeRequestId) {
      filterOptionsLoading.value[dashboardCode] = false
    }
  }
}

function applyStencilFilterOptionsCache(
  values: Record<string, string>,
  cached: ReturnType<typeof readStencilFilterOptionsCache>,
): void {
  if (!cached) return
  const dashboardCode = 'stencil_status'
  const sync = getRealDashboardFilterOptions(dashboardCode, values)
  filterOptionsMap.value[dashboardCode] = {
    base: sync.base || [],
    accountSet: sync.accountSet || [],
    status: displayStencilStatusFilterOptions(),
    workshop: cached.workshop,
    line: cached.line,
    model: [],
    _stencilAccountScope: cached.accountScopeKey,
    _stencilModelScope: buildStencilModelScopeKey(values),
    _stencilLineScope: cached.lineScopeKey,
    _stencilCachedAt: cached.fetchedAt,
  } as unknown as DashboardFilterOptions
}

/**
 * 异步加载看板的筛选选项
 * 业务代码调用入口: 用户选择某看板后, 立即调用此函数
 * 只从后端 API 读取。失败状态保留给筛选面板呈现，不允许回退到本地数据。
 */
async function loadFilterOptions(dashboardCode: string, force = false): Promise<void> {
  if (!dashboardCode) return
  getAuthCacheNamespace()
  const existing = filterOptionsInflight.get(dashboardCode)
  if (existing) {
    await existing
    return
  }

  const request = loadFilterOptionsInternal(dashboardCode, force)
  filterOptionsInflight.set(dashboardCode, request)
  try {
    await request
  } finally {
    if (filterOptionsInflight.get(dashboardCode) === request) {
      filterOptionsInflight.delete(dashboardCode)
    }
  }
}

async function loadFilterOptionsInternal(dashboardCode: string, force = false): Promise<void> {
  if (!dashboardCode) return
  const namespace = getAuthCacheNamespace()
  if (isDashboardApiMode() && dashboardCode === PRODUCTION_PROCESS_WIP_DASHBOARD_CODE) {
    await loadProductionProcessWipFilterOptions(force)
    return
  }
  if (!isDashboardApiMode()) {
    if (!force && filterOptionsMap.value[dashboardCode]) return
    filterOptionsLoading.value[dashboardCode] = true
    clearFilterOptionsError(dashboardCode)
    try {
      filterOptionsMap.value[dashboardCode] = await fetchFilterOptions(dashboardCode)
    } catch (error) {
      // 显示边界翻译：原始 message（带 ROUTE_NOT_FOUND / 内部代号）只进 console。
      filterOptionsError.value[dashboardCode] = toUserFacingFilterError(error)
    } finally {
      filterOptionsLoading.value[dashboardCode] = false
    }
    return
  }
  // An expired route catalog (or SN summary) marks the cached options as last-known. Reopening
  // the panel must refresh the directory instead of reusing it indefinitely as fresh.
  const routeCatalogExpired = isRouteFilterDashboard(dashboardCode)
    && dashboardCode !== 'stencil_status'
    && dashboardCode !== 'paste_head_usage'
    && isDashboardRouteCatalogExpired(dashboardCode)
  const nozzleSummaryExpired = dashboardCode === 'paste_head_usage'
    && isSmtSuctionNozzleDepartmentCacheExpired()
  if (!force && filterOptionsMap.value[dashboardCode] && !routeCatalogExpired && !nozzleSummaryExpired) {
    if (WORK_ORDER_FILTER_DASHBOARD_CODES.has(dashboardCode) && !hasLoadedWorkOrderFilterOptions(dashboardCode)) {
      delete filterOptionsMap.value[dashboardCode]
    } else if (isHmiWorkOrderFilterDashboard(dashboardCode) && !hasLoadedHmiWorkOrderFilterOptions(dashboardCode)) {
      delete filterOptionsMap.value[dashboardCode]
    } else if (dashboardCode === 'zero_defect' && !hasLoadedZeroDefectFilterOptions()) {
      delete filterOptionsMap.value[dashboardCode]
    } else if (dashboardCode === 'key_personnel_attendance' && !hasLoadedKeyPersonnelAttendanceFilterOptions()) {
      delete filterOptionsMap.value[dashboardCode]
    } else if (dashboardCode === 'personnel_qualification' && !hasLoadedPersonnelQualificationFilterOptions()) {
      delete filterOptionsMap.value[dashboardCode]
    } else if (isAssemblyLineDashboard(dashboardCode) && !hasLoadedAssemblyLineFilterOptions(dashboardCode)) {
      delete filterOptionsMap.value[dashboardCode]
    } else if (dashboardCode === 'stencil_status') {
      const cached = readStencilFilterOptionsCache(filterValues.value)
      if (cached) {
        applyStencilFilterOptionsCache(filterValues.value, cached)
        clearFilterOptionsError(dashboardCode)
        void refreshStencilStatusModelOptions(filterValues.value)
        if (!filterValues.value.workshop?.trim() && cached.line.length === 0) {
          void prefetchStencilStatusLineOptions(
            filterValues.value,
            cached.accountScopeKey,
            cached.lineScopeKey,
            stencilCascadeRequestId,
          )
        }
        return
      }
      delete filterOptionsMap.value[dashboardCode]
    } else {
      // 级联请求失败可能遗留全局错误；选项已缓存时不应继续阻塞面板。
      clearFilterOptionsError(dashboardCode)
      return
    }
  }

  if (dashboardCode === 'stencil_status') {
    await loadStencilStatusFilterPanelOptions()
    return
  }

  let pasteHeadLoadingGeneration = 0
  if (isPasteHeadFilterDashboard(dashboardCode)) {
    // Account-set options for K10 are derived from the selected type's own catalog
    // (PH: /routes, SN: department summary). Load it before deriving options; a failure
    // must stay visible instead of publishing an empty first render.
    filterOptionsLoading.value[dashboardCode] = true
    pasteHeadLoadingGeneration = ++pasteHeadTypeCatalogRequestId
    const backendCode = getPasteHeadBackendCode(dashboardCode, filterValues.value.dashboardType)
    try {
      const completed = backendCode
        ? await loadPasteHeadTypeCatalog(
            pasteHeadDashboardCodeForBackend(backendCode), pasteHeadLoadingGeneration)
        : true
      if (!completed) {
        // The task was invalidated (dashboard left or a newer type task started). Only clear
        // this task's loading flag when no newer task has taken ownership.
        if (
          pasteHeadLoadingGeneration === pasteHeadTypeCatalogRequestId
          && getAuthCacheNamespace() === namespace
        ) {
          filterOptionsLoading.value[dashboardCode] = false
        }
        return
      }
      if (getAuthCacheNamespace() !== namespace) return
    } catch (error) {
      if (
        pasteHeadLoadingGeneration !== pasteHeadTypeCatalogRequestId
        || getAuthCacheNamespace() !== namespace
      ) return
      filterOptionsLoading.value[dashboardCode] = false
      filterOptionsError.value = {
        ...copyRecord(filterOptionsError.value),
        [dashboardCode]: toUserFacingFilterError(error),
      }
      return
    }
  }

  filterOptionsLoading.value[dashboardCode] = true
  clearFilterOptionsError(dashboardCode)
  try {
    // Mock mode exposes the same route/discovery endpoints through the local
    // axios adapter. Populate the shared route cache before deriving cascades,
    // otherwise required fields (notably the ZERO_DEFECT family) have no
    // parent route to match even though the mock data is present.
    if (isMockDataSource() && isRouteFilterDashboard(dashboardCode) && !isHmiWorkOrderFilterDashboard(dashboardCode)) {
      await ensureDashboardRouteCatalog(dashboardCode)
    }
    const [options] = await Promise.all([
      fetchFilterOptions(dashboardCode),
      Promise.all(isCentralControlFamilyDashboard(dashboardCode) ? [
        loadCentralControlFactoryList(dashboardCode as 'central_control' | 'packaging_production'),
        loadCentralControlWorkshopCascade(dashboardCode as 'central_control' | 'packaging_production', { ...copyRecord(filterValues.value) }),
      ] : []),
      isZeroDefectFamilyDashboard(dashboardCode) ? loadZeroDefectFactories() : Promise.resolve(),
      // KBN-04 一级（基地/账套）逐级加载；失败只记 console，字段继续走路由目录取值。
      dashboardCode === 'smt_material_deduction' ? loadKbn04StepwiseFactories() : Promise.resolve(),
    ])
    if (getAuthCacheNamespace() !== namespace) return
    const filterCode = resolveRouteFilterDashboardCode(dashboardCode)
    filterOptionsMap.value[dashboardCode] = filterCode === BOARD_TEST_STATUS_DASHBOARD_CODE
      || filterCode === PRODUCTION_PROCESS_WIP_DASHBOARD_CODE
      || filterCode === 'work_order_query'
      || isHmiWorkOrderPortalCode(filterCode)
      || filterCode === 'central_control'
    || filterCode === 'packaging_production'
      || filterCode === 'zero_defect'
      || filterCode === 'key_personnel_attendance'
      || filterCode === 'personnel_qualification'
      || filterCode === 'smt_repair_workorder'
      || filterCode === 'motherboard_repair'
      || filterCode === 'equipment_maintenance'
      || isAssemblyLineDashboard(filterCode)
      ? (() => {
          const routeOpts = getRealDashboardFilterOptions(dashboardCode, filterValues.value)
          return { ...options, ...routeOpts }
        })()
      : options
    if (dashboardCode === 'zero_defect') {
      const routes = getCachedDashboardRoutes('zero_defect')
      // 先拿本看板自己的账套列表（基地/账套由它派生），再算级联选项。
      if (routes.length > 0) {
        filterValues.value = sanitizeZeroDefectFilterValues(routes, filterValues.value, getZeroDefectOracleCascadeOptions())
      }
      refreshZeroDefectFamilyRouteFilterOptions('zero_defect', filterValues.value)
      if (filterValues.value.department?.trim()) {
        void loadZeroDefectOracleCascade('department', filterValues.value)
      }
    }
    if (dashboardCode === 'personnel_qualification') {
      const routes = getCachedDashboardRoutes('personnel_qualification')
      if (routes.length > 0) {
        filterValues.value = syncPersonnelQualificationFilterValues(
          routes,
          filterValues.value,
          getZeroDefectOracleCascadeOptions(),
        )
      }
      refreshZeroDefectFamilyRouteFilterOptions('personnel_qualification', filterValues.value)
      if (filterValues.value.department?.trim()) {
        void loadZeroDefectOracleCascade('department', filterValues.value)
      }
    }
    if (dashboardCode === 'key_personnel_attendance') {
      workOrderSnapshotLoading.value = {
        ...copyRecord(workOrderSnapshotLoading.value),
        key_personnel_attendance: false,
      }
      const routes = getCachedDashboardRoutes('key_personnel_attendance')
      if (routes.length > 0) {
        filterValues.value = {
          ...copyRecord(filterValues.value),
          ...syncKeyPersonnelAttendanceFilterValues(routes, filterValues.value),
        }
        refreshKeyPersonnelAttendanceRouteFilterOptions(filterValues.value)
      }
    }
  } catch (error) {
    if (getAuthCacheNamespace() !== namespace) return
    filterOptionsError.value = {
      ...copyRecord(filterOptionsError.value),
      [dashboardCode]: toUserFacingFilterError(error),
    }
  } finally {
    const ownsLoading = !pasteHeadLoadingGeneration
      || pasteHeadLoadingGeneration === pasteHeadTypeCatalogRequestId
    if (ownsLoading && getAuthCacheNamespace() === namespace) {
      filterOptionsLoading.value[dashboardCode] = false
      if (shouldUseRouteCascadeMerge(dashboardCode)) {
        refreshRouteCascadeOptions(dashboardCode, true)
      }
    }
  }
}

/**
 * 预加载已验证看板的筛选选项 (Portal 启动时执行)
 * 未启用的后端模块改为用户选中后再显示明确错误，避免启动阶段盲目请求
 */
async function preloadAllFilterOptions(): Promise<void> {
  const codes = Object.keys(dashboardCodeToFields).filter((code) => VERIFIED_ROUTE_FILTER_DASHBOARDS.has(code))
  await Promise.all(codes.map((code) => loadFilterOptions(code)))
}

/**
 * 当前预览查询参数
 * - 选中的字段标记为 '1'（兼容旧逻辑）
 * - 同时携带字段的实际值，便于看板组件读取（如 基地=惠州, 机型=QM254 等）
 *   优先级: 用户在筛选面板/弹窗输入的值 > 字段 defaultValue
 */
const previewQuery = computed<Record<string, string>>(() => {
  const query: Record<string, string> = {}
  const dashboard = selectedDashboard.value
  dashboard?.fields?.forEach((field) => {
    if (!selectedFields.value.has(field.key)) return
    if (dashboard?.code === 'zero_defect' && field.key === 'processSectionDisplay') return
    if (dashboard?.code === 'personnel_qualification' && field.key === 'processSectionDisplay') return
    const userValue = filterValues.value[field.key]
    if (dashboard?.code === 'stencil_status' && field.key === 'status') {
      query.status = userValue !== undefined
        ? userValue.trim()
        : (field.defaultValue?.trim() || defaultStencilStatusFilterValue())
      return
    }
    const value = userValue !== undefined && userValue.trim() !== '' ? userValue.trim() : field.defaultValue?.trim()
    if (value) query[field.key] = value
  })

  // 标准线体看板不再让用户选择客户；客户由制程段 + 线体上下文自动解析。
  // HMI 入口仍固定使用示例客户，且不携带标准看板的区域开关。
  const smtDashboardCode = dashboard?.code
  if (smtDashboardCode && isSmtLineDashboard(smtDashboardCode)) {
    Object.assign(
      query,
      buildSmtPortalLineDashboardQuery(filterValues.value, {
        dashboardCode: smtDashboardCode,
        routes: authorizedSmtRoutes.value,
      }),
    )
  }
  // 通用看板不再让用户切换客户；底层仍保留明确的通用展示上下文。
  if (dashboard?.code === 'work_order_query' || dashboard?.code === 'central_control') query.customer = '通用'
  if (dashboard?.code === 'packaging_production') {
    query.customer = resolveCentralControlCustomerMode('packaging_production', query.customer)
  }
  if (dashboard?.code === 'zero_defect') {
    const routes = getCachedDashboardRoutes('zero_defect')
    if (routes.length > 0) {
      Object.assign(query, buildZeroDefectPortalQuery(routes, { ...copyRecord(filterValues.value), ...query }, getZeroDefectOracleCascadeOptions()))
      return query
    }
    query.taktMinutes = defaultZeroDefectTaktMinutes(query.taktMinutes)
  }
  if (dashboard?.code === 'personnel_qualification') {
    const routes = getCachedDashboardRoutes('personnel_qualification')
    if (routes.length > 0) {
      Object.assign(
        query,
        buildPersonnelQualificationPortalQuery(routes, { ...copyRecord(filterValues.value), ...query }, getZeroDefectOracleCascadeOptions()),
      )
      return query
    }
    query.taktMinutes = defaultZeroDefectTaktMinutes(query.taktMinutes)
  }
  if (dashboard?.code === 'stencil_status') {
    const panelLineOptions = filterOptionsMap.value.stencil_status?.line
    const { routeIds } = resolveStencilStatusRouteIds(
      getCachedDashboardRoutes('stencil_status'),
      query,
      Array.isArray(panelLineOptions) && panelLineOptions.length > 0
        ? { panelLineOptions }
        : {},
    )
    if (routeIds.length === 1) query.routeId = routeIds[0]
  } else {
  if (dashboard && isHmiWorkOrderFilterDashboard(dashboard.code)) {
    const source = resolveHmiWorkOrderSourceSelection(
      getCachedDashboardRoutes(dashboard.code) as HmiWorkOrderRouteRecord[],
      { ...copyRecord(filterValues.value), ...query },
    )
    if (source) {
      query.bigsscode = source.bigsscode
      query.SSCODE = source.sscode
      query.process = source.processName
    }
  }
  const routeId = getRealDashboardRouteId(dashboard?.code || '', { ...copyRecord(filterValues.value), ...query })
  if (routeId) query.routeId = routeId
  }
  return query
})
/** 确认时冻结的预览查询参数，仅在点击「确认」时更新，避免编辑筛选条件时看板实时变化 */
const confirmedPreviewQuery = ref<Record<string, string>>({})
// 每次从看板头部确认筛选都生成新版本。即使筛选值没有变化，也要重新挂载快照看板，
// 这样关闭加载弹窗后再次查询不会沿用已 cancelled 的快照状态。
const dashboardPreviewRevision = ref(0)
/** 确认时冻结的筛选条件值，用于重新打开筛选面板时恢复字段显示 */
const confirmedFilterValues = ref<Record<string, string>>({})
const confirmedDashboard = ref<Dashboard | null>(null)
const BOARD_TEST_DETAIL_MIN_CANVAS_HEIGHT = 1440
const boardTestDetailContentHeight = ref(BOARD_TEST_DETAIL_MIN_CANVAS_HEIGHT)
const isBoardTestDetailPreview = computed(() =>
  confirmedDashboard.value?.code === BOARD_TEST_STATUS_DASHBOARD_CODE
  && confirmedPreviewQuery.value.mode === '明细版',
)
const previewCanvas = computed(() => {
  const base = basePreviewCanvas.value
  if (!isBoardTestDetailPreview.value) return base
  return {
    ...base,
    designHeight: Math.max(BOARD_TEST_DETAIL_MIN_CANVAS_HEIGHT, boardTestDetailContentHeight.value),
  }
})

function handleBoardTestDetailContentHeight(event: Event): void {
  const detail = (event as CustomEvent<{ dashboard?: string; mode?: string; scope?: string; height?: unknown }>).detail
  if (detail?.dashboard !== 'board-test-status' || detail.mode !== '明细版' || !isBoardTestDetailPreview.value) return
  if (detail.scope !== dashboardRenderKey.value) return
  const height = typeof detail.height === 'number' ? Math.ceil(detail.height) : Number.NaN
  if (!Number.isFinite(height) || height < BOARD_TEST_DETAIL_MIN_CANVAS_HEIGHT) return
  if (height === boardTestDetailContentHeight.value) return
  boardTestDetailContentHeight.value = height
  scheduleContainerSizeSync()
}

const portalFilterRecentRecorder: PortalFilterRecentRecorder = {
  recordSuccess() {
    const code = confirmedDashboard.value?.code
    if (!code) return
    recordFilterRecentSuccess({
      dashboardCode: code,
      filterValues: confirmedFilterValues.value,
      fields: dashboardCodeToFields[code] ?? [],
    })
  },
}
provide(PORTAL_FILTER_RECENT_KEY, portalFilterRecentRecorder)
provide(ZERO_DEFECT_FAMILY_SWITCH_KEY, switchZeroDefectFamilyDashboard)
const confirmedSelectedFields = ref<Set<string>>(new Set())
const dashboardRenderKey = computed(() => (
  (currentDashboardCode.value || 'dashboard')
  + ':'
  + dashboardPreviewRevision.value
  + ':'
  + JSON.stringify(confirmedPreviewQuery.value)
))
/*
 * #33/#34 曾把 HMI-在制工单看板的标题做成「{制程段}在制工单查询看板-HMI」（跟随筛选面板里正在选的制程段）。
 * 2026-09-27 用户裁定推翻该动态口径：#2 筛选面板标题（`.panel-dashboard-name`）与 #3 顶部标题
 * （`.dashboard-title`）一律固定为「在制工单查询看板-HMI」，**不随筛选条件变化**（与左侧目录名同值）。
 * 因此这里直接取 `dashboardTitleMap` 的静态值，不再为 `assembly-work-order` 走制程段前缀特例。
 *
 * 2026-09-28 用户裁定（通用线体族，与上同一口径）：线体看板-通用的 #2/#3 固定为入口名
 * 「线体看板-通用」、**不随筛选条件变化**（与左侧目录名同值），**只有看板内部标题**
 * （`ProductionDashboardRenderer.vue` 的 h1，即 #4）继续随制程段切换。
 * 线体族确认后 `currentDashboardCode` 会被换成按制程段的路径键，所以固定标题必须按
 * **入口**（`currentDashboardPortalCode`）查 `PORTAL_FIXED_CHROME_TITLES`，不能按路径键查。
 * ⚠️ 未命中固定表的入口（其余 20 个）行为与改动前**完全一致**。
 * ⚠️ 看板**内部**标题（如 `AssemblyWorkOrderQueryDashboard.vue` 的 h1、线体看板的 h1）不在本次范围。
 */
const currentDashboardTitle = computed(() => {
  const fixed = resolveFixedPortalChromeTitle(currentDashboardPortalCode.value)
  if (fixed) return fixed
  return dashboardTitleMap[currentDashboardCode.value || ''] || currentDashboardCode.value || ''
})

// 当前预览数据范围优先使用筛选面板中用户选择的范围。
// 当前预览数据范围: 优先使用用户在筛选面板/弹窗中选择的范围, 其次使用 authStore 中已激活的范围
const previewScope = computed<ActiveScope>(() => {
  const draft = scopeDraft.value
  const hasDraft = Boolean(draft.factoryId || draft.workshopId || draft.lineId || draft.shiftId)
  if (hasDraft) {
    return { ...draft }
  }
  return { ...(authStore.activeScope || {}) }
})

const containerRef = ref<HTMLElement | null>(null)
useDetailTableRowSnapAll(containerRef)
const portalDisplayRef = ref<HTMLElement | null>(null)
const portalDisplayStageRef = ref<HTMLElement | null>(null)
const portalFilterHostRef = ref<HTMLElement | null>(null)
const filterPanelTeleportTarget = computed(() =>
  portalDisplayStageRef.value ?? portalFilterHostRef.value,
)
const filterPanelTeleportDisabled = computed(() => !filterPanelTeleportTarget.value)
const isPortalDisplayFullscreen = ref(false)
const portalFullscreenHeaderVisible = ref(false)
let suppressPortalHeaderRevealUntilLeave = false
let removePortalDisplayFullscreenListener: (() => void) | undefined

function collapsePortalFullscreenHeader(): void {
  portalFullscreenHeaderVisible.value = false
  suppressPortalHeaderRevealUntilLeave = true
  if (document.activeElement instanceof HTMLElement) {
    document.activeElement.blur()
  }
}

function onPortalHeaderRailEnter(): void {
  if (!isPortalDisplayFullscreen.value) return
  if (suppressPortalHeaderRevealUntilLeave) return
  portalFullscreenHeaderVisible.value = true
}

function onPortalHeaderRailLeave(): void {
  if (!isPortalDisplayFullscreen.value) return
  suppressPortalHeaderRevealUntilLeave = false
  portalFullscreenHeaderVisible.value = false
}

function syncPortalDisplayFullscreenState(): void {
  const active = isDisplayFullscreenActive()
  isPortalDisplayFullscreen.value = active
  if (active) {
    collapsePortalFullscreenHeader()
  } else {
    suppressPortalHeaderRevealUntilLeave = false
    portalFullscreenHeaderVisible.value = false
  }
  scheduleContainerSizeSync()
}

function scheduleContainerSizeSync(): void {
  lastLayoutKey = ''
  nextTick(() => {
    updateContainerSize()
    requestAnimationFrame(() => {
      updateContainerSize()
      requestAnimationFrame(updateContainerSize)
    })
    window.setTimeout(updateContainerSize, 120)
    window.setTimeout(updateContainerSize, 320)
  })
}
const containerSize = ref({ width: 0, height: 0 })
let resizeObserver: ResizeObserver | null = null
let lastLayoutKey = ''

function dispatchDashboardResize() {
  window.dispatchEvent(new CustomEvent('dashboard:scaleChange'))
}

function updateContainerSize() {
  if (containerRef.value) {
    const width = containerRef.value.clientWidth
    const height = containerRef.value.clientHeight
    containerSize.value = { width, height }
    const layoutKey = `${width}:${height}:${dashboardScale.value.scaleX}:${dashboardScale.value.scaleY}`
    if (lastLayoutKey !== layoutKey) {
      lastLayoutKey = layoutKey
      dispatchDashboardResize()
    }
  }
}

const dashboardScale = computed(() =>
  resolveDashboardScale(
    containerSize.value.width,
    containerSize.value.height,
    previewCanvas.value,
    {
      allowUpscale: true,
    },
  ),
)

const isNativePreviewCanvas = computed(() => previewCanvas.value.scaleMode === 'native')

const previewDesignWidth = computed(() =>
  isNativePreviewCanvas.value ? dashboardScale.value.frameWidth : previewCanvas.value.designWidth,
)

const previewDesignHeight = computed(() =>
  isNativePreviewCanvas.value ? dashboardScale.value.frameHeight : previewCanvas.value.designHeight,
)

const screenWrapperStyle = computed(() => ({
  width: '100%',
  height: '100%',
}))

const scaleWrapperStyle = computed(() => {
  if (isNativePreviewCanvas.value) {
    return {
      width: '100%',
      height: '100%',
      transform: 'none',
    }
  }
  return {
    width: `${previewCanvas.value.designWidth}px`,
    height: `${previewCanvas.value.designHeight}px`,
    transform: `scale(${dashboardScale.value.scaleX}, ${dashboardScale.value.scaleY})`,
  }
})

const portalCanvasStyle = computed(() => ({
  '--portal-canvas-width': `${previewDesignWidth.value}px`,
  '--portal-canvas-height': `${previewDesignHeight.value}px`,
}))

function onDashboardResize() {
  nextTick(() => {
    updateContainerSize()
  })
}

const SCOPE_REQUIRED = false

const PERMISSION_FILTER_ENABLED = false

interface Dashboard {
  code: string
  name: string
  path: string
  desc: string
  category?: string
  fields?: DashboardField[]
  permissionKey?: string
}

interface DashboardField {
  key: string
  label: string
  defaultSelected?: boolean
  /** 是否为进入看板所需的业务条件 */
  required?: boolean
  /** 字段类型: text=文本输入, number=数字输入, date=日期, select=下拉单选, combobox=下拉+手动输入 */
  fieldType?: 'text' | 'number' | 'date' | 'select' | 'combobox' | 'checkbox'
  /** 字段默认值（与截图保持一致） */
  defaultValue?: string
  /** 下拉选项（fieldType 为 select/combobox 时使用） */
  options?: string[]
  /** 保留字段自身配置的选项，不注入通用候选数据 */
  preserveConfiguredOptions?: boolean
  /** select 字段是否允许多选（值以逗号分隔传递给看板） */
  multiple?: boolean
  showSelectAll?: boolean
  /** 输入关键字过滤候选选项，单选与多选共用。 */
  searchable?: boolean
  /** MultiCombobox 下拉仅保留全选/清空 */
  compactDropdown?: boolean
  /** 占位提示 */
  placeholder?: string
  /** 是否只读（v3 §4.2: number 字段自动填充后禁止手动编辑） */
  readonly?: boolean
  allowInput?: boolean
  /** 级联前置字段未选择时禁用当前字段 */
  dependsOn?: string
  /**
   * 显式声明「父级必须有值」：父级为空即禁用本字段（详见 `filterPanelBehavior.isCascadeParentBlocking`）。
   *
   * 线体看板的组织链（基地 → 账套 → 制造部 → 车间 → 线体）必须逐级走完：
   * 下一级的候选**由上一级算出**（`querySmtCascadeOptions` 里 `filters.majorLine` 才产出车间、
   * `filters.workshop` 才产出线体），所以只看「父级有没有选项」会把中间层的子字段误判为可用，
   * 出现「可点可输入、但候选恒为空 → 只得到『无匹配选项』→ 工段无候选 → 确认永久置灰」的死角。
   * 本标记让禁用状态与异步选项到达时序解耦（用户 2026-09-27 上报「选完筛选项加载不成功」的根因）。
   */
  requireParentValue?: boolean
  /**
   * 占位提示恒为「请选择{label}」（忽略 `placeholder`，也不随级联/禁用/搜索态变化）。
   *
   * 用户 2026-09-27 报案（设备保养 / 人员资质 / 零缺陷三块看板）：「筛选项的提示 无论在什么情况下
   * 都是 请选择XXX，不要出现技术用语」——改前提示里写着 sourceSystemCode / bigsscode /
   * factoryCode / segcode / sscode /「加载后端路由」这类接户口径，现场看不懂；
   * 父级未选时还会变成「请先选择X」。
   * 纯函数：`filterPanelBehavior.applyPlainPlaceholder`。
   */
  plainPlaceholder?: boolean
  /** 下拉选项加载中（在下拉面板内展示转圈）。 */
  optionsLoading?: boolean
}

const dashboardCodeToCategory: Record<string, string> = {
  smt_production_achievement: 'production',
  smt_material_deduction: 'quality',
  stencil_status: 'equipment',
  board_test_status: 'quality',
  key_personnel_attendance: 'personnel',
  assembly_work_order: 'production',
  paste_head_usage: 'equipment',
  smt_paste_head_usage: 'equipment',
  line_body: 'production',
  line_body_wip: 'production',
  equipment_maintenance: 'equipment',
  personnel_qualification: 'personnel',
  zero_defect: 'production',
  central_control: 'production',
  feeder_maintenance: 'equipment',
  motherboard_repair: 'quality',
  packaging_production: 'production',
  production_process_wip: 'production',
  smt_repair_workorder: 'quality',
  work_order_query: 'production',
  hmi_line_dashboard: 'production',
}

const dashboardCodeToPath: Record<string, string> = {
  smt_production_achievement: '/smt-production',
  smt_material_deduction: '/smt-material-deduction',
  stencil_status: '/stencil-status',
  board_test_status: '/board-test-status',
  key_personnel_attendance: '/key-personnel-attendance',
  assembly_work_order: '/assembly-work-order',
  paste_head_usage: '/paste-head-usage',
  smt_paste_head_usage: '/smt-paste-head-usage',
  line_body: '/line-body',
  line_body_wip: '/smt-production-wip',
  equipment_maintenance: '/equipment-maintenance',
  personnel_qualification: '/personnel-qualification',
  zero_defect: '/zero-defect',
  central_control: '/central-control',
  feeder_maintenance: '/feeder-maintenance',
  motherboard_repair: '/motherboard-repair',
  packaging_production: '/packaging-production',
  production_process_wip: '/production-process-wip',
  smt_repair_workorder: '/smt-repair-workorder',
  work_order_query: '/work-order-query',
  hmi_line_dashboard: '/line-body',
}

const ZERO_DEFECT_FAMILY_FILTER_FIELDS: DashboardField[] = [
  {
    key: 'base',
    label: '基地',
    fieldType: 'combobox',
    allowInput: false,
    options: [],
    defaultSelected: true,
    required: true,
    // 占位提示统一「请选择基地」（原配置写的是接户口径，见 plainPlaceholder 注释）
    plainPlaceholder: true,
  },
  {
    key: 'department',
    label: '账套',
    fieldType: 'combobox',
    defaultSelected: true,
    required: true,
    dependsOn: 'base',
    options: [],
    plainPlaceholder: true,
  },
  {
    key: 'workshop',
    label: '制造部',
    fieldType: 'combobox',
    allowInput: false,
    defaultSelected: true,
    required: true,
    dependsOn: 'department',
    options: [],
    plainPlaceholder: true,
  },
  {
    key: 'process',
    label: '生产车间',
    fieldType: 'combobox',
    allowInput: false,
    defaultSelected: true,
    required: true,
    dependsOn: 'workshop',
    options: [],
    plainPlaceholder: true,
  },
  {
    key: 'line',
    searchable: true,
    label: '线体',
    fieldType: 'combobox',
    allowInput: false,
    defaultSelected: true,
    required: true,
    dependsOn: 'process',
    options: [],
    plainPlaceholder: true,
  },
  {
    key: 'taktMinutes',
    label: '节拍',
    fieldType: 'combobox',
    allowInput: false,
    options: ['5', '10'],
    defaultSelected: true,
    dependsOn: 'line',
    plainPlaceholder: true,
  },
  {
    key: 'processSectionDisplay',
    label: '制程段',
    fieldType: 'text',
    readonly: true,
    defaultSelected: true,
    dependsOn: 'line',
    plainPlaceholder: true,
  },
]

const dashboardCodeToFields: Record<string, DashboardField[]> = {
  // ── 统一线体看板（标准版 + WIP 版） ──
  // 级联: base → department(MES账套) → majorLine(制造部) → workshop → line → processSection(工段) → model；
  // 车间展示 segDesc（TBLSEG.SEGDESC），筛选按 segcode 匹配。
  // options 由级联 watch 动态注入
  smt_production_achievement: [
    {
      key: 'base',
      label: '基地',
      fieldType: 'combobox',
      defaultValue: '',
      defaultSelected: true,
      placeholder: '请选择基地',
      options: [],
    },
    {
      key: 'department',
      label: '账套',
      fieldType: 'combobox',
      defaultValue: '',
      defaultSelected: true,
      dependsOn: 'base',
      requireParentValue: true,
      placeholder: '请选择账套',
      options: [],
    },
    {
      key: 'majorLine',
      label: '制造部',
      fieldType: 'combobox',
      defaultValue: '',
      defaultSelected: true,
      dependsOn: 'department',
      requireParentValue: true,
      placeholder: '请选择制造部',
      options: [],
    },
    {
      key: 'workshop',
      label: '车间',
      fieldType: 'combobox',
      defaultValue: '',
      defaultSelected: true,
      dependsOn: 'majorLine',
      requireParentValue: true,
      placeholder: '请选择车间',
      options: [],
    },
    {
      key: 'line',
      label: '线体',
      fieldType: 'combobox',
      defaultValue: '',
      defaultSelected: true,
      required: true,
      allowInput: false,
      searchable: true,
      dependsOn: 'workshop',
      requireParentValue: true,
      placeholder: '输入线体关键字模糊查询',
      options: [],
    },
    {
      key: 'processSection',
      label: '工段',
      fieldType: 'combobox',
      defaultValue: '',
      defaultSelected: true,
      required: true,
      allowInput: false,
      dependsOn: 'line',
      placeholder: '请选择工段',
      options: [],
    },
    {
      key: 'model',
      label: '项目',
      fieldType: 'combobox',
      defaultValue: '',
      defaultSelected: true,
      dependsOn: 'line',
      placeholder: '留空使用快照项目',
      options: [],
    },
    {
      key: 'date',
      label: '日期',
      fieldType: 'date',
      defaultValue: SMT_DEFAULT_DISPLAY_VALUES.date,
      defaultSelected: true,
      placeholder: '请选择日期',
    },
    {
      key: 'attendance',
      label: '出勤人数',
      fieldType: 'number',
      defaultValue: '',
      defaultSelected: true,
      placeholder: '留空用快照，可手动覆盖',
    },
    {
      key: 'attendanceStandard',
      label: '出勤人数标准',
      fieldType: 'number',
      defaultValue: '',
      defaultSelected: true,
      placeholder: '留空用快照，可手动覆盖',
    },
    {
      key: 'dailyTarget',
      label: '当天目标值',
      fieldType: 'number',
      defaultValue: '',
      defaultSelected: true,
      placeholder: '留空用快照，可手动覆盖',
    },
    {
      key: 'hourlyStandardOutput',
      label: '每小时标准产出',
      fieldType: 'number',
      defaultValue: '',
      defaultSelected: true,
      placeholder: '留空用快照，可手动覆盖',
    },
    {
      key: 'a6Variant',
      label: '区域6展示',
      fieldType: 'select',
      defaultValue: SMT_A6_VARIANT_DISPLAY.WIP,
      defaultSelected: true,
      options: [SMT_A6_VARIANT_DISPLAY.STAFF, SMT_A6_VARIANT_DISPLAY.WIP],
      placeholder: '请选择区域6展示内容',
    },
    {
      key: 'showDeploymentPoint',
      label: '设备点检',
      fieldType: 'select',
      defaultValue: '显示',
      defaultSelected: true,
      options: ['显示', '不显示'],
      placeholder: '请选择设备点检是否展示',
    },
    {
      key: 'showEsd',
      label: 'ESD实时监控',
      fieldType: 'select',
      defaultValue: '显示',
      defaultSelected: true,
      options: ['显示', '不显示'],
      placeholder: '请选择ESD实时监控',
    },
    {
      key: 'showEnvironment',
      label: '温湿度',
      fieldType: 'select',
      defaultValue: '显示',
      defaultSelected: true,
      options: ['显示', '不显示'],
      placeholder: '请选择温湿度是否展示',
    },
    {
      key: 'showTop3',
      label: '异常TOP3',
      fieldType: 'select',
      defaultValue: '显示',
      defaultSelected: true,
      options: ['显示', '不显示'],
      placeholder: '请选择异常TOP3是否展示',
    },
  ],
  motherboard_repair: [
    { key: 'base', label: '基地', fieldType: 'combobox', defaultSelected: true, required: true, options: [] },
    { key: 'department', label: '账套', fieldType: 'combobox', defaultSelected: true, required: true, dependsOn: 'base', options: [] },
    { key: 'workshop', label: '车间', fieldType: 'combobox', defaultSelected: true, required: true, dependsOn: 'department', options: [] },
    { key: 'customerType', label: '客户类型', fieldType: 'combobox', defaultSelected: true, required: true, dependsOn: 'department', options: [] },
    { key: 'project', label: '项目', fieldType: 'combobox', defaultSelected: true, dependsOn: 'customerType', options: [], placeholder: '可选，默认全部' },
  ],
  packaging_production: [
    { key: 'base', label: '基地', fieldType: 'combobox', defaultSelected: true, required: true, options: [] },
    {
      key: 'accountSet',
      label: '账套',
      fieldType: 'combobox',
      defaultSelected: true,
      required: true,
      dependsOn: 'base',
      options: [],
    },
    // 中控看板-HMI 暂停制造部筛选，保留原配置便于恢复。
    // {
    //   key: 'department',
    //   label: '制造部',
    //   fieldType: 'combobox',
    //   defaultSelected: true,
    //   required: true,
    //   dependsOn: 'accountSet',
    //   options: [],
    // },
    {
      key: 'workshop',
      label: '车间',
      fieldType: 'combobox',
      defaultSelected: true,
      required: true,
      // dependsOn: 'department',
      dependsOn: 'accountSet',
      options: [],
    },
  ],
  // 在制工单查询看板（KBN-02 通用）。
  // ⚠️ 第二级是**制造部**（本看板自己的口径，见 `workOrderManufacturerOptions`），不是账套。
  // 车间来自 segments，其余级联候选来自快照行；项目与线体同依赖制程段。
  // 未选线体时项目覆盖当前车间/制程段，选定线体后再收窄项目及下游候选。
  work_order_query: [
    { key: 'base', label: '基地', fieldType: 'combobox', defaultSelected: true, required: true, options: [] },
    { key: 'department', label: '账套', fieldType: 'combobox', defaultSelected: true, required: true, dependsOn: 'base', options: [] },
    { key: 'workshop', label: '车间', fieldType: 'combobox', defaultSelected: true, dependsOn: 'department', requireParentValue: true, options: [] },
    { key: 'processSection', label: '制程段', fieldType: 'combobox', defaultSelected: true, dependsOn: 'workshop', requireParentValue: true, options: [] },
    { key: 'line', searchable: true, allowInput: false, label: '线体', fieldType: 'combobox', defaultSelected: true, dependsOn: 'processSection', requireParentValue: true, options: [] },
    { key: 'project', label: '项目', fieldType: 'combobox', defaultSelected: true, dependsOn: 'processSection', requireParentValue: true, options: [] },
    { key: 'workOrder', label: '工单', fieldType: 'combobox', defaultSelected: true, dependsOn: 'project', requireParentValue: true, options: [] },
    { key: 'leader', label: '组长', fieldType: 'combobox', defaultSelected: true, dependsOn: 'workOrder', requireParentValue: true, options: [] },
    { key: 'partNumber', label: '料号', fieldType: 'combobox', defaultSelected: true, dependsOn: 'leader', requireParentValue: true, options: [] },
    {
      key: 'minExecutionHours',
      label: '工单最小执行时长',
      fieldType: 'number',
      defaultValue: '1',
      defaultSelected: true,
      // 自由输入的数字阈值，不属于级联候选（原型里与级联同级并排），不加 requireParentValue。
      placeholder: '请输入最小执行时长',
    },
    {
      key: 'maxExecutionHours',
      label: '工单最大执行时长',
      fieldType: 'number',
      defaultValue: '1000',
      defaultSelected: true,
      placeholder: '请输入最大执行时长',
    },
  ],
  central_control: [
    {
      key: 'base',
      label: '基地',
      fieldType: 'combobox',
      allowInput: false,
      defaultSelected: true,
      required: true,
      options: ['惠州', '南昌'],
    },
    {
      key: 'accountSet',
      label: '账套',
      fieldType: 'combobox',
      defaultSelected: true,
      required: true,
      dependsOn: 'base',
      placeholder: '请选择账套',
      options: [],
    },
    {
      key: 'workshop',
      label: '车间',
      fieldType: 'combobox',
      defaultSelected: true,
      required: true,
      dependsOn: 'accountSet',
      placeholder: '请选择车间',
      options: [],
    },
  ],
  feeder_maintenance: [
    { key: 'base', label: '基地', fieldType: 'combobox', allowInput: false, defaultSelected: true, required: true, options: ['惠州', '南昌'] },
    {
      key: 'department',
      label: '账套',
      fieldType: 'combobox',
      defaultSelected: true,
      required: true,
      dependsOn: 'base',
      placeholder: '请选择账套',
      options: [],
    },
    {
      key: 'workshop',
      label: '车间',
      fieldType: 'combobox',
      defaultSelected: true,
      required: true,
      dependsOn: 'department',
      placeholder: '请选择车间',
      options: [],
    },
    {
      key: 'line',
      searchable: true,
      allowInput: false,
      label: '线体',
      fieldType: 'select',
      multiple: true,
      showSelectAll: true,
      compactDropdown: true,
      defaultSelected: true,
      dependsOn: 'workshop',
      placeholder: '请选择线体',
      options: [],
    },
  ],
  smt_repair_workorder: [
    { key: 'base', label: '基地', fieldType: 'combobox', defaultSelected: true, required: true, options: [] },
    { key: 'department', label: '账套', fieldType: 'combobox', defaultSelected: true, required: true, dependsOn: 'base', options: [] },
    {
      key: 'workshop',
      label: '车间',
      fieldType: 'combobox',
      defaultSelected: true,
      required: true,
      dependsOn: 'department',
      options: [],
      placeholder: '请选择车间',
    },
    {
      key: 'project',
      label: '项目',
      fieldType: 'select',
      multiple: true,
      showSelectAll: true,
      searchable: true,
      compactDropdown: true,
      defaultSelected: true,
      placeholder: '留空表示全部',
      options: [],
    },
    {
      key: 'customer',
      label: '客户',
      fieldType: 'select',
      multiple: true,
      showSelectAll: true,
      searchable: true,
      compactDropdown: true,
      defaultSelected: true,
      placeholder: '留空表示全部',
      options: [],
    },
    {
      key: 'workOrder',
      label: '工单',
      fieldType: 'select',
      multiple: true,
      showSelectAll: true,
      searchable: true,
      compactDropdown: true,
      defaultSelected: true,
      placeholder: '留空表示全部',
      options: [],
    },
  ],
  production_process_wip: [
    { key: 'base', label: '基地', fieldType: 'combobox', defaultSelected: true, required: true, options: [] },
    { key: 'department', label: '账套', fieldType: 'combobox', defaultSelected: true, required: true, dependsOn: 'base', options: [] },
    {
      key: 'workshop',
      label: '车间',
      fieldType: 'combobox',
      defaultSelected: true,
      required: true,
      dependsOn: 'department',
      options: [],
      placeholder: '请选择车间',
    },
    {
      key: 'processSection',
      label: '制程段',
      fieldType: 'combobox',
      defaultSelected: true,
      required: true,
      dependsOn: 'workshop',
      options: [],
      placeholder: '请选择制程段',
    },
    {
      key: 'line',
      searchable: true,
      label: '线体',
      fieldType: 'select',
      multiple: true,
      showSelectAll: true,
      compactDropdown: true,
      defaultSelected: true,
      dependsOn: 'processSection',
      options: [],
      placeholder: '请选择线体',
    },
  ],
  smt_material_deduction: [
    { key: 'base', label: '基地', fieldType: 'combobox', defaultSelected: true, required: true, options: [] },
    { key: 'department', label: '账套', fieldType: 'combobox', defaultSelected: true, required: true, dependsOn: 'base', options: [] },
    { key: 'lineCode', searchable: true, allowInput: false, label: '线体', fieldType: 'combobox', defaultSelected: true, required: true, dependsOn: 'department', options: [] },
    { key: 'track', label: '轨道', fieldType: 'combobox', defaultSelected: true, dependsOn: 'lineCode', options: [] },
  ],
  stencil_status: [
    {
      key: 'base',
      label: '基地',
      fieldType: 'combobox',
      allowInput: false,
      defaultSelected: true,
      required: true,
      options: [],
    },
    {
      key: 'accountSet',
      label: '账套',
      fieldType: 'combobox',
      allowInput: false,
      defaultSelected: true,
      required: true,
      dependsOn: 'base',
      options: [],
    },
    {
      key: 'workshop',
      label: '制造部',
      fieldType: 'combobox',
      allowInput: false,
      defaultSelected: true,
      required: false,
      dependsOn: 'accountSet',
      placeholder: '不选则默认全部制造部',
      options: [],
    },
    {
      key: 'line',
      label: '线体',
      fieldType: 'select',
      multiple: true,
      showSelectAll: true,
      searchable: true,
      compactDropdown: true,
      defaultSelected: true,
      required: false,
      dependsOn: 'accountSet',
      placeholder: '不选则默认全部线体',
      options: [],
    },
    {
      key: 'model',
      label: '机型',
      fieldType: 'select',
      multiple: true,
      showSelectAll: true,
      searchable: true,
      compactDropdown: true,
      defaultSelected: true,
      required: false,
      // R28：机型必须「独立可选」——不挂 dependsOn（契约见 validate-kbn12-stencil-portal.mts:138），
      // 否则未选账套时整条下拉被禁用，现场表现为「钢网看板没有机型筛选框」。
      // 候选值本身来自当前上游范围（账套 → 制造部 → 线体）的快照明细（见 kbn12StencilModelOptions.ts），
      // 未选账套时候选为空；选定账套后 refreshStencilStatusModelOptions 会回填候选。
      placeholder: '请选择机型',
      options: [],
    },
    {
      key: 'status',
      label: '状态',
      fieldType: 'select',
      multiple: true,
      showSelectAll: true,
      defaultSelected: true,
      required: false,
      placeholder: '不选则展示全部数据',
      options: displayStencilStatusFilterOptions(),
    },
  ],
  board_test_status: [
    { key: 'base', label: '基地', fieldType: 'combobox', defaultSelected: true, required: true, options: [] },
    {
      key: 'department',
      label: '账套',
      fieldType: 'combobox',
      defaultSelected: true,
      required: true,
      dependsOn: 'base',
      options: [],
    },
    {
      key: 'majorLine',
      label: '制造部',
      fieldType: 'combobox',
      defaultSelected: true,
      required: true,
      dependsOn: 'department',
      options: [],
    },
    {
      key: 'workshop',
      label: '车间',
      fieldType: 'combobox',
      defaultSelected: true,
      required: true,
      dependsOn: 'majorLine',
      options: [],
    },
    {
      key: 'line',
      searchable: true,
      allowInput: false,
      label: '线体',
      fieldType: 'combobox',
      defaultSelected: true,
      required: true,
      dependsOn: 'workshop',
      options: [],
    },
    {
      key: 'mode',
      label: '模式（看板类型）',
      fieldType: 'combobox',
      defaultValue: '明细版',
      defaultSelected: true,
      preserveConfiguredOptions: true,
      placeholder: '请选择展示模式',
      options: ['简化版', '明细版'],
    },
    /*
     * 岗位资源 / 工序是**选填**条件，但必须默认可选。
     *
     * FilterPanel 已不再提供字段勾选开关（`selectedFields` 只在选看板时由 `defaultSelected`
     * 生成），所以 `defaultSelected: false` 的后果不是「默认不参与查询」，而是**控件永久禁用** ——
     * 现场就是这两个下拉框点不开、什么也选不了。选填由「值为空即不进查询」表达（好过禁用）：
     * `previewQuery` 只收非空值，不选时查询范围与之前完全一致。
     */
    {
      key: 'positionResource',
      label: '岗位资源',
      fieldType: 'select',
      multiple: true,
      showSelectAll: true,
      searchable: true,
      allowInput: false,
      compactDropdown: true,
      defaultSelected: true,
      dependsOn: 'line',
      options: [],
    },
    {
      key: 'process',
      label: '工序',
      fieldType: 'select',
      multiple: true,
      showSelectAll: true,
      searchable: true,
      allowInput: false,
      compactDropdown: true,
      defaultSelected: true,
      dependsOn: 'line',
      options: [],
    },
  ],
  key_personnel_attendance: [
    {
      key: 'base',
      label: '基地',
      fieldType: 'combobox',
      defaultSelected: true,
      required: true,
      options: [],
      placeholder: '惠州 / 南昌',
    },
    {
      key: 'accountSet',
      label: '账套',
      fieldType: 'combobox',
      defaultSelected: true,
      required: true,
      dependsOn: 'base',
      options: [],
      placeholder: '选择基地后加载账套',
    },
    {
      key: 'department',
      label: '制造部',
      fieldType: 'combobox',
      defaultSelected: true,
      required: false,
      dependsOn: 'accountSet',
      options: [],
      placeholder: '选填，选账套后加载',
    },
    {
      key: 'workshop',
      label: '车间',
      fieldType: 'combobox',
      defaultSelected: true,
      dependsOn: 'department',
      options: [],
      placeholder: '选填，选制造部后加载',
    },
    {
      key: 'processSection',
      label: '制程段',
      fieldType: 'combobox',
      defaultSelected: true,
      dependsOn: 'accountSet',
      allowInput: true,
      options: [],
      placeholder: '选填，选账套后加载',
    },
    // The KBN-08 snapshot is scoped to the route's business date and does not accept a date
    // query. Show it read-only instead of a date picker that can never change the result.
    {
      key: 'date',
      label: '业务日期',
      fieldType: 'text',
      readonly: true,
      defaultSelected: true,
      placeholder: '当前业务日（只读）',
    },
  ],
  assembly_work_order: [
    {
      key: 'base',
      label: '基地',
      fieldType: 'combobox',
      defaultValue: '惠州',
      defaultSelected: true,
      required: true,
      options: [],
      placeholder: '惠州 / 南昌',
    },
    {
      key: 'department',
      label: '账套',
      fieldType: 'combobox',
      defaultSelected: true,
      required: true,
      dependsOn: 'base',
      options: [],
      placeholder: '请选择账套',
    },
    {
      key: 'workshop',
      label: '车间',
      fieldType: 'combobox',
      defaultSelected: true,
      required: true,
      dependsOn: 'department',
      requireParentValue: true,
      options: [],
      placeholder: '请选择车间',
    },
    {
      key: 'processSection',
      label: '制程段',
      fieldType: 'combobox',
      defaultSelected: true,
      required: true,
      dependsOn: 'workshop',
      requireParentValue: true,
      options: [],
      // 候选与快照路由一一对应：只能选到底层真有快照的制程段（见 resolveHmiWorkOrderProcessSectionOptions）。
      placeholder: '请选择制程段',
    },
    {
      key: 'line',
      searchable: true,
      allowInput: false,
      label: '线体',
      fieldType: 'combobox',
      defaultSelected: true,
      dependsOn: 'processSection',
      requireParentValue: true,
      options: [],
      placeholder: '选填，用于过滤表格行',
    },
    {
      key: 'project',
      label: '项目',
      fieldType: 'combobox',
      defaultSelected: true,
      dependsOn: 'line',
      requireParentValue: true,
      options: [],
      placeholder: '选填，用于过滤表格行',
    },
  ],
  paste_head_usage: PASTE_HEAD_PORTAL_FIELDS.map((field) => ({
    ...field,
    fieldType: 'combobox' as const,
    defaultSelected: true,
    options: [] as string[],
  })),
  smt_paste_head_usage: PASTE_HEAD_PORTAL_FIELDS.map((field) => ({
    ...field,
    fieldType: 'combobox' as const,
    defaultSelected: true,
    options: [] as string[],
  })),
  line_body: [
    // HMI 入口与线体看板使用同一组量产筛选字段；实际选项按客户分区注入。
  ],
  line_body_wip: [],
  equipment_maintenance: [
    // 用户 2026-09-27：“筛选项的提示 无论在什么情况下都是 请选择XXX，不要出现技术用语”
    // → 筛选字段均声明 plainPlaceholder（原提示写的是接户口径）。
    { key: 'base', label: '基地', fieldType: 'combobox', defaultSelected: true, required: true, options: [], plainPlaceholder: true },
    {
      key: 'department',
      label: '部门',
      fieldType: 'combobox',
      defaultSelected: true,
      required: true,
      dependsOn: 'base',
      options: [],
      plainPlaceholder: true,
    },
    // 暂停设备保养看板的制程段筛选，保留配置便于恢复。
    // {
    //   key: 'processSection',
    //   label: '制程段',
    //   fieldType: 'combobox',
    //   defaultSelected: true,
    //   dependsOn: 'department',
    //   options: [],
    //   plainPlaceholder: true,
    // },
    {
      key: 'line',
      label: '线体',
      fieldType: 'select',
      multiple: true,
      showSelectAll: true,
      searchable: true,
      compactDropdown: true,
      defaultSelected: true,
      dependsOn: 'department',
      options: [],
      plainPlaceholder: true,
    },
    {
      key: 'shift',
      label: '班次',
      fieldType: 'select',
      multiple: true,
      showSelectAll: true,
      defaultSelected: true,
      options: [...EQUIPMENT_MAINTENANCE_SHIFTS],
      plainPlaceholder: true,
    },
  ],
  zero_defect: ZERO_DEFECT_FAMILY_FILTER_FIELDS,
  personnel_qualification: ZERO_DEFECT_FAMILY_FILTER_FIELDS,
}

// HMI-线体看板固定为示例客户单一入口，不展示客户筛选；制程段决定布局，线体只决定数据范围。
const HMI_LINE_DASHBOARD_CODES = new Set(['line_body', 'hmi_line_dashboard'])
const HMI_LINE_HIDDEN_FIELD_KEYS = new Set([
        // C# 中控登录页没有独立的「制造部」层级：帐套（bigsscode）选定后直接选
        // zkkbsscode 车间，线体和工段由车间带出。
        'majorLine',
        'customer',
        'attendance',
        'attendanceStandard',
        'dailyTarget',
        'hourlyStandardOutput',
        'date',
        'a6Variant',
        'showDeploymentPoint',
        'showEsd',
        'showEnvironment',
        'showTop3',
])

function isHmiLineDashboard(code?: string | null): boolean {
  return Boolean(code && HMI_LINE_DASHBOARD_CODES.has(code))
}

function buildHmiLineDashboardFields(): DashboardField[] {
  const fields = dashboardCodeToFields.smt_production_achievement
    .filter((field) => !HMI_LINE_HIDDEN_FIELD_KEYS.has(field.key))
  .map((field) => ({
    ...field,
    ...(field.key === 'workshop'
        ? {
            // HMI 没有独立的「制造部」层：车间直接依赖帐套。
            dependsOn: 'department',
          }
      : {}),
    ...(field.key === 'line'
        ? {
            label: '线体',
            searchable: true,
            placeholder: '输入线体关键字模糊查询',
          }
      : {}),
      ...(field.key === 'processSection'
        ? { label: '工段', dependsOn: 'line', placeholder: '请选择工段' }
        : {}),
    ...(field.key === 'model' ? {
      label: '机型',
      // 用户 2026-11-03：HMI 机型要像钢网看板机型一样支持多选 + 模糊查询。
      // 复用 FilterPanel 的多选分支（MultiCombobox）：多选、全选、清空，
      // 以及点右侧键盘 icon 后按关键字包含过滤（`searchable` → `needsOnDemandKeyboard`）。
      // 机型在 HMI 只是身份标签（快照按 routeId 取数，见 `fetchSmtProductionData`），
      // 多选只改变头部「机型」的展示值、不改数据范围；写回链接仍是逗号拼接的 `model`。
      fieldType: 'select',
      multiple: true,
      searchable: true,
      showSelectAll: true,
      compactDropdown: true,
      placeholder: '请选择机型',
    } as const : {}),
    options: field.options ? [...field.options] : undefined,
  }))

  /**
   * #13（0926）：新增「维修专属样式」勾选。勾选后**不改数据来源**（快照仍取当前线体），
   * 只把展示 Profile 切为维修版：A9 维修明细表 + A10 仅 ESD 矩阵。
   *
   * ⚠️ **只挂在 HMI-线体看板**：维修明细表（`.hmi-repair-table`）目前只在 HMI 模板里实现，
   * 通用模板的 A9 区没有 `v-else` 维修分支 —— 在通用看板勾选会渲染出一个空面板，
   * 属于「引入新的前端问题」（用户约束 4）。如果客户也要求在通用线体看板提供该选项，
   * 需要先把维修明细表补齐到通用模板，再把这个字段移到 `smt_production_achievement`。
   *
   * `dependsOn: 'line'` —— 需求原文是「按当前线体展示维修版」，未选线体时无可展示对象。
   */
  fields.push({
    key: 'repairStyle',
    label: '维修专属样式',
    fieldType: 'checkbox',
    defaultValue: '',
    defaultSelected: true,
    dependsOn: 'line',
    options: undefined,
    placeholder: '勾选后展示维修版布局',
  })
  return fields
}

dashboardCodeToFields.line_body = buildHmiLineDashboardFields()
dashboardCodeToFields.hmi_line_dashboard = buildHmiLineDashboardFields()

dashboardCodeToFields.line_body_wip = dashboardCodeToFields.smt_production_achievement.map((field) => ({
  ...field,
  options: field.options ? [...field.options] : undefined,
}))

const SMT_LINE_DASHBOARD_CODES = new Set(['smt_production_achievement', 'line_body', 'line_body_wip', 'hmi_line_dashboard'])

function isSmtLineDashboard(code?: string | null): boolean {
  return Boolean(code && SMT_LINE_DASHBOARD_CODES.has(code))
}

/**
 * SMT 线体看板面板显示值折算（打开/重开面板、从链接恢复时都必须走一遍）：
 * - 可见性开关：链接/预设里是 `true`/`false`/`隐藏`，面板文案是「显示/不显示」；
 * - 区域6展示：链接与快照请求存后端枚举（`STAFF`/`WIP`），面板文案是中文，
 *   不折算会在筛选框里显示英文 STAFF（用户 2026-11-03 反馈）；
 * - 日期：通用线体看板按工单业务日期（=当天）出数，链接里昨天的 date 只是历史残留，
 *   留着会出现「数据是当天的、日期还是昨天」；早于今天的日期一律折回今天。
 */
function restoreSmtVisibilityFilterValues(): void {
  if (!isSmtLineDashboard(selectedDashboard.value?.code)) return
  const values = copyRecord(filterValues.value)
  for (const key of ['showDeploymentPoint', 'showEsd', 'showEnvironment', 'showTop3']) {
    if (key in values) {
      const displayValue = displaySmtVisibilityValue(values[key])
      values[key] = displayValue === '隐藏' ? '不显示' : displayValue
    }
  }
  if ('a6Variant' in values) {
    values.a6Variant = displaySmtA6VariantValue(values.a6Variant)
  }
  if (values.date) {
    const today = getSmtDefaultDate()
    if (values.date.trim() < today) values.date = today
  }
  filterValues.value = values
}

/**
 * 标准线体看板不再暴露客户维度；制程段 + 线体负责解析真实客户上下文。
 * HMI-线体看板仍只允许示例客户，避免两个入口互相改变范围。
 */
function getSmtProfileRulesForDashboard(code = selectedDashboard.value?.code): typeof DASHBOARD_PROFILE_RULES {
  const targetCode = code || 'smt_production_achievement'
  return isHmiLineDashboard(targetCode)
    ? DASHBOARD_PROFILE_RULES.filter((rule) => rule.customer === '示例客户')
    : DASHBOARD_PROFILE_RULES
}

function getSmtCustomersForDashboard(code = selectedDashboard.value?.code): string[] {
  const rules = getSmtProfileRulesForDashboard(code)
  return getDashboardCustomers().filter((customer) => rules.some((rule) => rule.customer === customer))
}

/**
 * 合并字段配置 + 加载的选项数据
 * 将 filterOptionsMap 中的选项注入到字段的 options 属性
 * 后续切换到真实接口时, 业务代码无需任何改动
 */
function mergeFieldsWithOptionsRaw(code: string, fields: DashboardField[]): DashboardField[] {
  if (code === 'smt_material_deduction' && isMockDataSource()) {
    const cascade = getRealDashboardFilterOptions(code, filterValues.value)
    return fields.map((field) => ({ ...field, options: cascade[field.key] || [] }))
  }
  if (!isDashboardApiMode()) {
    const options = filterOptionsMap.value[code] || {}
    const smtMock = code === 'smt_production_achievement' || code === 'line_body' || code === 'hmi_line_dashboard' || code === 'line_body_wip'
      ? {
          base: SMT_CASCADE_DATA.bases,
          department: SMT_CASCADE_DATA.departments,
          majorLine: SMT_CASCADE_DATA.departments,
          workshop: SMT_CASCADE_DATA.workshops,
          processSection: options.processSection || getDashboardProcessSections(code === 'hmi_line_dashboard' ? '示例客户' : undefined),
          line: options.line || getDashboardLines('', code === 'hmi_line_dashboard' ? '示例客户' : undefined),
        }
      : {}
    return fields.map((field) => {
      const choices = options[field.key] || smtMock[field.key as keyof typeof smtMock]
      return Array.isArray(choices) && choices.length > 0 ? { ...field, options: choices } : field
    })
  }
  if (isPasteHeadFilterDashboard(code)) {
    // The selected dashboard type owns the directory: PH and SN publish different departments
    // and routes for the same account set. Never fall back to the entry's original type.
    void pasteHeadCatalogRevision.value
    const backendCode = getPasteHeadBackendCode(code, filterValues.value.dashboardType)
    const targetIsNozzle = backendCode === 'SMT_SUCTION_NOZZLE_USAGE'
    const routeSource = targetIsNozzle
      ? getCachedSmtSuctionNozzleDepartments()
      : getCachedDashboardRoutes(pasteHeadDashboardCodeForBackend('SMT_PASTE_HEAD_USAGE'))
    const fromRoutes = pasteHeadWorkshopsFromRoutes(routeSource, filterValues.value)
    const cachedWorkshops = filterOptionsMap.value[code]?.workshop
    const workshops = cachedWorkshops?.length ? cachedWorkshops : fromRoutes
    const cascade = cascadePasteHeadFilterOptions(
      filterValues.value,
      workshops,
      routeSource,
    )
    const accountSetSelected = isSupportedPasteHeadAccountSet(filterValues.value.department)
    return fields.map((field) => {
      const fieldOptions = cascade[field.key as keyof typeof cascade]
      const optionsLoading = pasteHeadWorkshopLoading.value
        && accountSetSelected
        && field.key === 'workshop'
      if (optionsLoading) {
        return {
          ...field,
          options: Array.isArray(fieldOptions) ? fieldOptions : [],
          optionsLoading: true,
        }
      }
      return fieldOptions ? { ...field, options: fieldOptions } : field
    })
  }

  if (code === PRODUCTION_PROCESS_WIP_DASHBOARD_CODE) {
    // A parent change must immediately stop showing candidates from the previous
    // factory, including while its replacement discovery request is still pending.
    // The discovery catalog itself is a plain Map. Track its scoped publication
    // so computed dashboard fields refresh when an async response populates it.
    void filterOptionsMap.value[code]
    const cascade = getRealDashboardFilterOptions(code, filterValues.value)
    return fields.map((field) => ({
      ...field,
      options: Array.isArray(cascade[field.key]) ? cascade[field.key] : [],
    }))
  }

  if (code === BOARD_TEST_STATUS_DASHBOARD_CODE) {
    const loaded = filterOptionsMap.value[code] || {}
    const cascade = getRealDashboardFilterOptions(code, filterValues.value)
    // The station-filter catalog owns the (resource, process) pair relation. A loaded snapshot
    // from the previous resource must not overwrite its narrowed candidates with an empty list.
    const merged = isBoardTestStatusCatalogLoaded()
      ? { ...loaded, ...cascade }
      : { ...cascade, ...loaded }
    const loading = Boolean(filterOptionsLoading.value[code]) || boardTestStatusCascadeLoading.value
    return fields.map((field) => {
      if (field.preserveConfiguredOptions) return field
      const fieldOptions = merged[field.key]
      if (loading && (!Array.isArray(fieldOptions) || fieldOptions.length === 0)) {
        return {
          ...field,
          options: [],
          optionsLoading: true,
        }
      }
      return Array.isArray(fieldOptions) ? { ...field, options: fieldOptions } : field
    })
  }

  if (code === 'stencil_status') {
    const cascade = getRealDashboardFilterOptions(code, filterValues.value)
    const loaded = filterOptionsMap.value[code] as Record<string, unknown> || {}
    const accountScopeKey = buildStencilAccountScopeKey(filterValues.value)
    const lineScopeKey = buildStencilFilterScopeKey(filterValues.value)
    const accountScopeMatches = stencilAccountScopeMatches(loaded._stencilAccountScope, filterValues.value)
    const lineScopeMatches = loaded._stencilLineScope === lineScopeKey
    const modelScopeMatches = loaded._stencilModelScope === buildStencilModelScopeKey(filterValues.value)
    const merged: Record<string, string[]> = {
      base: cascade.base?.length ? cascade.base : [],
      accountSet: cascade.accountSet?.length ? cascade.accountSet : [],
      status: displayStencilStatusFilterOptions(),
      model: modelScopeMatches && Array.isArray(loaded.model)
        ? loaded.model as string[]
        : [],
      workshop: [],
      line: [],
    }
    if (filterValues.value.accountSet?.trim()) {
      if (accountScopeMatches && Array.isArray(loaded.workshop) && loaded.workshop.length > 0) {
        merged.workshop = loaded.workshop as string[]
      }
      if (lineScopeMatches && Array.isArray(loaded.line) && loaded.line.length > 0) {
        merged.line = loaded.line as string[]
      } else if (
        !filterValues.value.workshop?.trim()
        && accountScopeMatches
        && Array.isArray(loaded.line)
        && loaded.line.length > 0
      ) {
        merged.line = loaded.line as string[]
      }
    }
    const stencilLoading = Boolean(filterOptionsLoading.value.stencil_status)
      || stencilModelOptionsLoading.value
    const accountSetSelected = Boolean(filterValues.value.accountSet?.trim())
    return fields.map((field) => {
      const fieldOptions = merged[field.key]
      const optionsLoading = stencilLoading
        && accountSetSelected
        && (field.key === 'workshop' || field.key === 'line' || field.key === 'model')
      if (optionsLoading) {
        return {
          ...field,
          options: Array.isArray(fieldOptions) ? fieldOptions : [],
          optionsLoading: true,
        }
      }
      if (Array.isArray(fieldOptions) && fieldOptions.length > 0) {
        return { ...field, options: fieldOptions, optionsLoading: false }
      }
      return field
    })
  }

  if (code === 'smt_material_deduction') {
    /**
     * KBN-04 逐级选项（基地/账套/线体）优先于路由目录取值，轨道仍由路由目录派生。
     * 逐级列表为空（接口失败 / 端点未部署）时完全保持改动前的行为。
     * 线体只在「取回它的那个账套仍是当前选中账套」时生效，避免上一账套的线体串档。
     */
    const loaded = filterOptionsMap.value[code] || {}
    const cascade = routeCascadeOptionsCache.value[code] || getRealDashboardFilterOptions(code, filterValues.value)
    const merged: Record<string, string[]> = {}
    for (const [key, values] of Object.entries(loaded)) {
      if (Array.isArray(values) && values.length > 0) merged[key] = values
    }
    for (const [key, values] of Object.entries(cascade)) {
      if (Array.isArray(values) && values.length > 0) merged[key] = values
    }
    const stepwise = kbn04StepwiseOptions.value
    if (stepwise.base.length > 0) merged.base = stepwise.base
    // 账套必须按当前选中基地取用：此前把全量扁平列表无条件塞入，导致
    // 选惠州看到南昌账套、选南昌看到惠州账套（跨基地串档）。
    const selectedBase = filterValues.value.base?.trim()
    if (selectedBase) {
      merged.department = stepwise.departmentsByBase[selectedBase] ?? []
    } else if (stepwise.department.length > 0) {
      merged.department = stepwise.department
    }
    if (
      stepwise.lineCode.length > 0
      && kbn04StepwiseLineScope.value
      && filterValues.value.department?.trim() === kbn04StepwiseLineScope.value
    ) {
      merged.lineCode = stepwise.lineCode
    }
    return fields.map((field) => {
      const fieldOptions = merged[field.key]
      if (kbn04LineLoading.value && field.key === 'lineCode') {
        return { ...field, options: Array.isArray(fieldOptions) ? fieldOptions : [], optionsLoading: true }
      }
      return fieldOptions && fieldOptions.length > 0 ? { ...field, options: fieldOptions } : field
    })
  }

  if (shouldUseRouteCascadeMerge(code)) {
    const loaded = filterOptionsMap.value[code] || {}
    const cascade = routeCascadeOptionsCache.value[code] || getRealDashboardFilterOptions(code, filterValues.value)
    const merged: Record<string, string[]> = {}
    for (const [key, values] of Object.entries(loaded)) {
      if (Array.isArray(values) && values.length > 0) merged[key] = values
    }
    for (const [key, values] of Object.entries(cascade)) {
      if (Array.isArray(values) && values.length > 0) merged[key] = values
    }
    if (
      code === 'motherboard_repair'
      || code === 'smt_repair_workorder'
      || code === 'work_order_query'
      || isHmiWorkOrderFilterDashboard(code)
    ) {
      const live = getRealDashboardFilterOptions(code, filterValues.value)
      if (Array.isArray(live.base) && live.base.length > 0) {
        merged.base = live.base
      }
      const strictDepartmentByBase = (
        code === 'smt_repair_workorder'
        || code === 'work_order_query'
        || isHmiWorkOrderFilterDashboard(code)
      ) && filterValues.value.base?.trim()
      /**
       * 在制工单两块看板（通用 / HMI）的「账套」= **本看板路由目录 + 全仓统一展示名**。
       *
       * 2026-09-28（用户新要求）：字段名由「制造部」改为「账套」，取值走
       * `workOrderManufacturerOptions` → `workOrderManufacturerLabel` →
       * `accountSetLabelFromFactoryCode(factoryCode)`（客户表 12 统称），
       * 与线体族/扣料/中控/零缺陷等看板一致；级联仍按基地过滤。
       * （历史：2026-09-27 曾按当时要求改为后端短名，现已按新要求改回统称。）
       */
      const manufacturerOptions = isWorkOrderManufacturerDashboard(code)
        ? workOrderManufacturerOptions(
            getCachedDashboardRoutes(code) as Parameters<typeof workOrderManufacturerOptions>[0],
            filterValues.value.base,
          )
        : null
      if (manufacturerOptions && manufacturerOptions.length > 0) {
        merged.department = manufacturerOptions
      } else if (strictDepartmentByBase) {
        merged.department = Array.isArray(live.department) ? live.department : []
      } else if (Array.isArray(live.department) && live.department.length > 0) {
        merged.department = live.department
      }
      const cachedWorkshops = filterOptionsMap.value[code]?.workshop
      if (
        (code === 'work_order_query' || isHmiWorkOrderFilterDashboard(code))
        && Array.isArray(cachedWorkshops)
        && cachedWorkshops.length > 0
      ) {
        merged.workshop = cachedWorkshops
      } else if (Array.isArray(live.workshop) && live.workshop.length > 0) {
        merged.workshop = live.workshop
      }
    }
    const snapshotFilterKeys = new Set(['project', 'customer', 'workOrder'])
    const snapshotFiltersLoading = code === 'smt_repair_workorder'
      && smtRepairWorkOrderSnapshotLoading.value
      && Boolean(filterValues.value.workshop?.trim())
      && Boolean(getRealDashboardRouteId(code, filterValues.value))
    const mesCascadeLoading = code === 'equipment_maintenance'
      && equipmentMaintenanceMesCascadeLoading.value
      && Boolean(filterValues.value.department?.trim())
    const mesCascadeFieldKeys = new Set(['processSection', 'line'])
    const workOrderWorkshopLoading = (
      code === 'work_order_query' || isHmiWorkOrderFilterDashboard(code)
    )
      && Boolean(workOrderSnapshotLoading.value[code])
      && Boolean(filterValues.value.department?.trim())
    return fields.map((field) => {
      const fieldOptions = merged[field.key]
      if (workOrderWorkshopLoading && field.key === 'workshop') {
        return {
          ...field,
          options: Array.isArray(fieldOptions) ? fieldOptions : [],
          optionsLoading: true,
        }
      }
      if (snapshotFiltersLoading && snapshotFilterKeys.has(field.key)) {
        return {
          ...field,
          options: Array.isArray(fieldOptions) ? fieldOptions : [],
          optionsLoading: (fieldOptions?.length ?? 0) === 0,
        }
      }
      if (mesCascadeLoading && mesCascadeFieldKeys.has(field.key)) {
        return {
          ...field,
          options: Array.isArray(fieldOptions) ? fieldOptions : [],
          optionsLoading: (fieldOptions?.length ?? 0) === 0,
        }
      }
      return fieldOptions && fieldOptions.length > 0 ? { ...field, options: fieldOptions } : field
    })
  }

  // SMT 贴片生产达成看板: 使用级联选项替代静态选项
  if (isSmtLineDashboard(code)) {
    const cascade = smtCascadeOptions.value
    const cascadeMap: Record<string, string[]> = {
      customer: cascade.customers,
      base: cascade.bases,
      department: cascade.departments,
      majorLine: cascade.majorLines,
      workshop: cascade.workshops,
      processSection: cascade.processSections,
      line: cascade.lines,
      model: cascade.models,
    }
    return fields.map((field) => {
      const fieldOptions = cascadeMap[field.key]
      if (fieldOptions) {
        return { ...field, options: fieldOptions }
      }
      return field
    })
  }

  if (code === 'zero_defect' || code === 'personnel_qualification') {
    const routes = getCachedDashboardRoutes(code) as ZeroDefectRouteRecord[]
    const merged = routes.length > 0
      ? mergeZeroDefectOracleCascade(routes, filterValues.value, getZeroDefectOracleCascadeOptions())
      : (getRealDashboardFilterOptions(code, filterValues.value) as Record<string, string[]>)
    return fields.map((field) => {
      if (field.key === 'taktMinutes' && field.options?.length) return field
      const fieldOptions = merged[field.key]
      return fieldOptions && fieldOptions.length > 0 ? { ...field, options: fieldOptions } : field
    })
  }

  if (code === 'key_personnel_attendance') {
    const routeOptions = getKeyPersonnelAttendanceFilterOptions(filterValues.value)
    const merged: Record<string, string[]> = {}
    const loaded = filterOptionsMap.value[code] || {}
    for (const [key, values] of Object.entries(loaded)) {
      if (Array.isArray(values) && values.length > 0) merged[key] = values
    }
    for (const [key, values] of Object.entries(routeOptions)) {
      if (Array.isArray(values) && values.length > 0) merged[key] = values
    }
    for (const key of KEY_PERSONNEL_ATTENDANCE_SNAPSHOT_UNION_KEYS) {
      const routeValues = routeOptions[key]
      const loadedValues = loaded[key]
      if (routeValues?.length && loadedValues?.length) {
        merged[key] = [...new Set([...routeValues, ...loadedValues])]
      }
    }
    const accountSetSelected = Boolean(filterValues.value.accountSet?.trim())
    return fields.map((field) => {
      const fieldOptions = merged[field.key]
      const optionsLoading = keyPersonnelAttendanceDepartmentLoading.value
        && accountSetSelected
        && field.key === 'department'
      const workshopOptionsLoading = keyPersonnelAttendanceWorkshopLoading.value
        && accountSetSelected
        && Boolean(filterValues.value.department?.trim())
        && field.key === 'workshop'
      if (optionsLoading || workshopOptionsLoading) {
        return {
          ...field,
          options: Array.isArray(fieldOptions) ? fieldOptions : [],
          optionsLoading: true,
          required: field.key === 'department' ? false : field.required,
        }
      }
      if (field.key === 'department') {
        return {
          ...field,
          required: false,
          placeholder: '选填，选账套后加载',
          ...(fieldOptions && fieldOptions.length > 0 ? { options: fieldOptions } : {}),
        }
      }
      return fieldOptions && fieldOptions.length > 0 ? { ...field, options: fieldOptions } : field
    })
  }

  if (isAssemblyLineDashboard(code)) {
    const loaded = filterOptionsMap.value[code] || {}
    const routeOptions = getRealDashboardFilterOptions(code, filterValues.value)
    const merged: Record<string, string[]> = {}
    for (const [key, values] of Object.entries(routeOptions)) {
      if (Array.isArray(values) && values.length > 0) merged[key] = values
    }
    for (const [key, values] of Object.entries(loaded)) {
      if (Array.isArray(values) && values.length > 0) merged[key] = values
    }
    return fields.map((field) => {
      if (field.preserveConfiguredOptions) return field
      if (field.key === 'taktMinutes' && field.options?.length) return field
      const fieldOptions = merged[field.key]
      return fieldOptions && fieldOptions.length > 0 ? { ...field, options: fieldOptions } : field
    })
  }

  const options = filterOptionsMap.value[code]
  if (!options) return fields
  return fields.map((field) => {
    if (field.preserveConfiguredOptions) return field
    const fieldOptions = options[field.key]
    if (fieldOptions && fieldOptions.length > 0) {
      // 返回新对象, 避免修改原始配置
      return { ...field, options: fieldOptions }
    }
    return field
  })
}

/**
 * 各看板的**账套字段 key**。
 *
 * ⚠️ 必须逐看板显式声明，**不能用 `{accountSet, department}` 一刀切**：
 * `packaging_production` 与 `key_personnel_attendance` 的 `department` 是账套的**下级「制造部」**
 * （见各自字段定义 `dependsOn: 'accountSet'`），一刀切会把它们的制造部下拉按账套名过滤到空。
 *
 * `equipment_maintenance` 的部门来自 AMS 实时目录，不按 MES 帐套映射或统一帐套名单裁剪。
 *
 * ⚠️ `work_order_query` / `assembly_work_order`（在制工单 通用 + HMI）**故意不在表内**（2026-09-27）：
 * 这两块看板的第二个筛选是「制造部」而不是账套（用户报案：「这 2 个本来就没有账套，但是确统一了」）。
 * 它们的选项直接来自本看板路由目录（`workOrderManufacturerOptions`），
 * 若仍按客户表 12 统称过滤，会把从这些选项全部当成「表外」杀掉（实测：下拉变成空）。
 */
const ACCOUNT_SET_FIELD_KEY_BY_DASHBOARD: Readonly<Record<string, string>> = {
  // 线体族（KBN-01 / line_body / HMI 线体）共用同一组量产筛选字段
  smt_production_achievement: 'department',
  line_body: 'department',
  line_body_wip: 'department',
  hmi_line_dashboard: 'department',
  smt_material_deduction: 'department',
  stencil_status: 'accountSet',
  board_test_status: 'department',
  key_personnel_attendance: 'accountSet',
  paste_head_usage: 'department',
  smt_paste_head_usage: 'department',
  // KBN-06/07（零缺陷 / 人员资质）的账套取值来自本看板自己的 `GET /ZERO_DEFECT/factories`，
  // 但展示名过全仓统一口径 `accountSetLabelFromFactoryCode()` → 客户表 12 统称，
  // 因此与其它看板共用同一套可见性收口（表外代号不下发）。
  //
  // ⚠️ 这两条在 `d1d9cce`（0928 归档）里被**误删**（注释留下来了、条目没了），
  // 导致这两块看板既不收口也不排序（2026-09-29 用户报「零缺陷 / 人员资质账套顺序没改好」发现）。
  // 它们的账套字段 key 是 `department`（= `ZERO_DEFECT_FAMILY_FILTER_FIELDS`，非 `accountSet`）。
  zero_defect: 'department',
  personnel_qualification: 'department',
  central_control: 'accountSet',
  feeder_maintenance: 'department',
  motherboard_repair: 'department',
  packaging_production: 'accountSet',
  smt_repair_workorder: 'department',
  // 2026-09-28（用户新要求）：以下 4 个看板的第二级筛选**就是「账套」**（字段名也从「制造部」改成「账套」）：
  //   · `work_order_query` / `assembly_work_order`（在制工单 通用 + HMI）
  //   · `production_process_wip`（生产工序WIP）
  //   · `smt_repair_workorder`（SMT维修工单，本就在表内）
  // 它们的 routes 只下发真 MES `factoryCode`（无 `sourceSystemCode`），展示名统一走
  // `accountSetLabelFromFactoryCode(factoryCode)` → 客户表 12 统称，因此与其它看板共用同一套可见性收口。
  work_order_query: 'department',
  assembly_work_order: 'department',
  production_process_wip: 'department',
}

/**
 * 账套可见性的**唯一收口点** —— 所有看板的筛选字段都经 `mergeFieldsWithOptions` 注入选项，
 * 所以在这一处过滤即可覆盖全部看板，不必逐个看板去改各自的选项构建函数
 * （那样既容易漏，也会让同一条规则散成十来份实现）。
 *
 * 规则（用户 2026-09-23）：「只显示客户表 12 条，表外一律不显示」。
 * 规则（用户 2026-09-29）：「账套值按客户表最后一列『顺序』排」——
 * 后端下发的路由顺序不再决定下拉顺序，各看板统一同序（见 `sortAccountSetLabelsByUnifiedOrder`）。
 *
 * ⚠️ 展示名的**产出**不在这里 —— 由各看板的值函数调用 `accountSetLabelFromRoute()`
 * 把统称放在第 0 位（见 `accountSetCatalog.ts` 文件头）。这里只做**最后一道可见性兜底**：
 * 万一某条路径仍吐出旧展示名/裸代号，也不让它出现在下拉里。
 *
 * ⚠️ 这里排的只是**筛选下拉的展示顺序**，不改任何菜单 / 路由 / 匹配所用数组的顺序
 * （`field.options` 仅用于渲染下拉），也不会改动各看板值函数的返回值。
 *
 * ⚠️ 只过滤**筛选下拉的选项**。各看板的展示名映射表**不得删除表外条目** ——
 * 它们还要把已渲染的数据与历史链接解析回正确代号（`departmentKeys` 等匹配键仍保留 legacy 值）。
 */
function applyAccountSetVisibilityFilter(code: string, fields: DashboardField[]): DashboardField[] {
  const accountSetKey = ACCOUNT_SET_FIELD_KEY_BY_DASHBOARD[code]
  if (!accountSetKey) return fields

  return fields.map((field) => {
    if (field.key !== accountSetKey) return field
    if (!Array.isArray(field.options) || field.options.length === 0) return field
    const filtered = filterCanonicalAccountSetLabels(field.options)
    // 顺序：按客户《筛选项统一.xlsx》「顺序」列排（2026-09-29 用户裁定）。
    // 放在可见性过滤**之后**：过滤已保证只剩表内 12 条统称，排序只需按表内下标即可；
    // 万一还有非表内值（旧展示名 / 裸代号），它们排在表内之后且保持原有相对顺序。
    const ordered = sortAccountSetLabelsByUnifiedOrder(filtered)
    if (sameStringSequence(ordered, field.options)) return field
    if (import.meta.env.DEV && filtered.length !== field.options.length) {
      const hidden = field.options.filter((option) => !isCanonicalAccountSetLabel(option))
      console.info(`[账套] ${code}.${field.key} 隐藏表外 ${hidden.length} 项：`, hidden)
    }
    return { ...field, options: ordered }
  })
}

function mergeFieldsWithOptions(code: string, fields: DashboardField[]): DashboardField[] {
  if (!isDashboardApiMode()) return mergeFieldsWithOptionsRaw(code, fields)
  // 筛选项值一律保持**默认排序**（值函数/后端下发的顺序），不再按「最近使用」把
  // 上次选过的值提到最前。
  //
  // 背景（用户 2026-09-28 裁定）：「记住上一次筛选」保留（`filterLastPreset`），
  // 但再次打开筛选面板时，**选项顺序不得变化**，且所有看板 / 所有筛选字段统一口径。
  // 本函数是所有看板筛选字段的唯一收口点，故在这里去掉重排即可覆盖全部看板；
  // 各看板值函数产出的顺序（账套「统称在第 0 位 + legacy 别名」等）是该看板的默认口径，
  // 必须原样保留，不能改成字母序。**唯一例外是账套字段**：它的下拉顺序由客户表
  // 「顺序」列统一裁定（2026-09-29），在下游 `applyAccountSetVisibilityFilter` 里统一排序，
  // 各看板值函数的返回值本身仍不改动。
  return applyAccountSetVisibilityFilter(code, mergeFieldsWithOptionsRaw(code, fields))
}

/**
 * 增强版 buildDashboardList
 * 在原配置基础上, 动态注入已加载的筛选选项
 * 使用 computed 而非一次性计算, 以便选项加载完成后自动响应
 */
const dashboards = computed<Dashboard[]>(() => {
  void filterOptionsMap.value
  void filterOptionsLoading.value
  void stencilLineOptionsLoading.value
  const list: Dashboard[] = []
  for (const [code, config] of Object.entries(dashboardMap)) {
    if (config.portalVisible === false) continue
    if (PERMISSION_FILTER_ENABLED && config.permissionKey && !hasPermission(config.permissionKey)) {
      continue
    }
    const path = dashboardCodeToPath[code] || `/${code.replace(/_/g, '-')}`
    const baseFields = dashboardCodeToFields[code] || []
    list.push({
      code,
      name: code === 'paste_head_usage' ? '贴片头-吸嘴看板' : config.name,
      path,
      desc: config.description || '',
      category: dashboardCodeToCategory[code] || 'production',
      fields: baseFields,
      permissionKey: config.permissionKey,
    })
  }
  return list
})

/**
 * 筛选面板标题（#2 `.panel-dashboard-name`）与看板顶部标题（#3 `.dashboard-title`）**必须同源**。
 *
 * 之前只对 `assembly_work_order` 做了动态特例、其余一律用 `base.name`（配置里的静态名），
 * 而线体族（通用/WIP）的 #3 会随「制程段」变化（`previewSelectedDashboard` 把 `currentDashboardCode`
 * 换成按制程段的路径键，如 `board-test`）→ 出现「面板写『贴片生产达成看板』、顶部写『板测生产达成看板』」的不一致。
 *
 * 修法：按看板类型取 #3 的同一来源，而不是配置静态名。
 *   ① 固定 chrome 的入口（线体族：通用/WIP）：直接取 `PORTAL_FIXED_CHROME_TITLES` 里的入口固定名
 *      （= 侧栏 #1 名）。2026-09-27 / 2026-09-28 两次用户裁定后，这些入口的 #2/#3 一律**不随
 *      筛选条件变化**，所以这里既不读制程段、也不读 `dashboardTitleMap`；面板里改工段时 #2 保持不变。
 *   ② HMI 在制工单（`assembly_work_order`）：2026-09-27 用户裁定**固定**为「在制工单查询看板-HMI」，
 *      不随制程段变化；因此它不再需要特例，与 ③ 同路（`currentDashboardTitle` 与配置名本就同值）。
 *   ③ 其余看板：#3 是常量（`dashboardTitleMap[path]`），因此在「面板对应看板 == 已确认预览的看板」时
 *      直接用 `currentDashboardTitle`；否则回落到配置名（此时页面上没有 h2，不会产生不一致）。
 */
function resolvePanelDashboardName(base: Dashboard): string {
  const fixed = resolveFixedPortalChromeTitle(base.code)
  if (fixed) return fixed
  return isCurrentDashboard(base) && currentDashboardTitle.value ? currentDashboardTitle.value : base.name
}

const activeSelectedDashboard = computed<Dashboard | null>(() => {
  const current = selectedDashboard.value
  if (!current) return null
  const base = dashboards.value.find((dashboard) => dashboard.code === current.code) || current
  void filterValues.value
  void filterOptionsMap.value
  void filterOptionsLoading.value
  void stencilLineOptionsLoading.value
  void routeCascadeOptionsCache.value
  void smtCascadeOptions.value
  void smtRepairWorkOrderSnapshotLoading.value
  void keyPersonnelAttendanceOracleRaw.value
  void keyPersonnelAttendanceDepartmentLoading.value
  void keyPersonnelAttendanceWorkshopLoading.value
  void boardTestStatusCascadeLoading.value
  void kbn04StepwiseOptions.value
  void kbn04StepwiseLineScope.value
  void kbn04LineLoading.value
  return {
    ...base,
    // #2/#3 同源（详见 resolvePanelDashboardName 注释）。
    name: resolvePanelDashboardName(base),
    fields: mergeFieldsWithOptions(base.code, dashboardCodeToFields[base.code] || base.fields || []),
  }
})

const categories = [
  { id: 'production', name: '生产监控', icon: 'chart', color: '#00d4ff' },
  { id: 'quality', name: '质量管控', icon: 'shield', color: '#22c55e' },
  { id: 'equipment', name: '设备管理', icon: 'settings', color: '#f59e0b' },
  { id: 'personnel', name: '人员管理', icon: 'users', color: '#ec4899' },
]

// 仅覆盖门户导航文案，保留看板内部标题与配置名称。
const portalDashboardNameOverrides: Readonly<Record<string, string>> = {
  paste_head_usage: '贴片头-吸嘴看板',
  // 线体族（通用/WIP）：入口名**就是** chrome 名（#1 = #2 = #3），故与固定 chrome 标题表同源展开，
  // 避免「侧栏一个名字、面板/顶部另一个名字」在同一文件里各写一份而分叉。
  ...PORTAL_FIXED_CHROME_TITLES,
  hmi_line_dashboard: '线体看板-HMI',
  zero_defect: '零缺陷看板',
  central_control: '中控看板',
  packaging_production: '中控看板-HMI',
  production_process_wip: '生产工序WIP看板',
  work_order_query: '在制工单查询看板',
  assembly_work_order: '在制工单查询看板-HMI',
}

/**
 * R35①（2026-09-24 用户裁定）：左侧目录里线体看板条目的名称**固定不变**。
 *
 * 历史：昨天的 #14 让该条目的标签跟随所选制程段（例如显示「组装线体看板」），
 * 目的是与当时看板内那个同样跟随制程段的标题保持同步。R35 把口径改成
 * 「菜单栏名称为『线体看板-通用』固定不变；看板中的标题才是『XX生产达成看板』」，
 * 即：**入口名稳定、视图名随制程段变**。所以这里不再做任何动态改写，
 * 直接取覆盖表里的固定名（`smt_production_achievement → 线体看板-通用`、
 * `hmi_line_dashboard → 线体看板-HMI`）。
 *
 * ⚠️ 不要在这里重新引入「跟随制程段」的逻辑：那会让菜单名与看板内标题再次分叉，
 * 而且 R35 明确要求它固定。
 */
function getPortalDashboardName(dashboard: Dashboard): string {
  return portalDashboardNameOverrides[dashboard.code] ?? dashboard.name
}

// 生产监控固定按现场使用流程展示；未列入的条目仍保持配置注册顺序。
const productionNavigationPriority = new Map([
  ['smt_production_achievement', 0],
  ['hmi_line_dashboard', 1],
  ['zero_defect', 2],
  ['central_control', 3],
  ['packaging_production', 4],
  ['production_process_wip', 5],
  ['work_order_query', 6],
  ['assembly_work_order', 7],
])

const sidebarDashboards = computed(() => {
  let result = dashboards.value
  if (searchQuery.value.trim()) {
    const query = searchQuery.value.toLowerCase()
    result = result.filter((d) => d.name.toLowerCase().includes(query) || d.desc.toLowerCase().includes(query))
  }
  return result
})

const dashboardCountByCategory = computed(() => {
  const counts: Record<string, number> = {}
  for (const category of categories) {
    counts[category.id] = dashboards.value.filter((dashboard) => dashboard.category === category.id).length
  }
  return counts
})

function sortProductionDashboards(items: Dashboard[]): Dashboard[] {
  return [...items].sort((left, right) => (
    (productionNavigationPriority.get(left.code) ?? Number.MAX_SAFE_INTEGER)
    - (productionNavigationPriority.get(right.code) ?? Number.MAX_SAFE_INTEGER)
  ))
}

function getSidebarDashboards(categoryId: string): Dashboard[] {
  const items = sidebarDashboards.value.filter((dashboard) => dashboard.category === categoryId)
  if (categoryId === 'production') {
    return sortProductionDashboards(items)
  }
  return items
}

function toggleCategory(categoryId: string): void {
  if (expandedCategories.value.has(categoryId)) {
    expandedCategories.value.delete(categoryId)
  } else {
    expandedCategories.value.add(categoryId)
  }
}

function toggleField(fieldKey: string): void {
  if (selectedFields.value.has(fieldKey)) {
    selectedFields.value.delete(fieldKey)
  } else {
    selectedFields.value.add(fieldKey)
  }
}

function validateSelectedDashboardFilters(): boolean {
  const dashboard = selectedDashboard.value
  if (!dashboard || selectedFields.value.size === 0) return false
  if (dashboard.code === PRODUCTION_PROCESS_WIP_DASHBOARD_CODE && productionProcessWipCascadeLoading.value) return false
  const filterError = filterOptionsError.value[dashboard.code]
  if (
    filterError
    && isRouteFilterDashboard(dashboard.code)
    && dashboard.code !== 'stencil_status'
  ) {
    alert(`看板 ${dashboard.name} 的筛选选项暂不可用：${filterError}`)
    return false
  }
  if (dashboard.code === BOARD_TEST_STATUS_DASHBOARD_CODE) {
    // KBN-15 has a fixed 基地→账套→制造部→车间→线体 chain; report the first missing level
    // with its own name instead of the generic required-field list.
    const missingLevel = BOARD_TEST_STATUS_FILTER_CHAIN.find((item) => !filterValues.value[item.key]?.trim())
    if (missingLevel) {
      alert(`请先选择${missingLevel.label}`)
      return false
    }
  }
  const missing = dashboard.fields?.filter(
    (field) => field.required && (!selectedFields.value.has(field.key) || !filterValues.value[field.key]?.trim()),
  ) ?? []
  if (missing.length > 0) {
    alert('请先完成必填查询条件：' + missing.map((field) => field.label).join('、'))
    return false
  }
  if (!isDashboardApiMode()) return true
  if (dashboard.code === 'work_order_query') {
    const minHours = Number(filterValues.value.minExecutionHours)
    const maxHours = Number(filterValues.value.maxExecutionHours)
    if (
      filterValues.value.minExecutionHours?.trim()
      && filterValues.value.maxExecutionHours?.trim()
      && Number.isFinite(minHours)
      && Number.isFinite(maxHours)
      && minHours > maxHours
    ) {
      alert('工单最小执行时长不能大于工单最大执行时长')
      return false
    }
  }
  if (isCentralControlFamilyDashboard(dashboard.code)) {
    const routeId = getRealDashboardRouteId(dashboard.code, {
      ...copyRecord(filterValues.value),
      customer: resolveCentralControlCustomerMode(dashboard.code),
    })
    if (!routeId) {
      const isHmi = dashboard.code === 'packaging_production'
      alert(
        isHmi
          ? '当前基地/账套/车间在后端没有匹配的示例客户中控看板路由。请确认后端 KBN-03 已为该账套配置 zkkbsscode 工厂锚点并完成 Oracle 车间发现，然后重启后端。'
          : '当前基地/账套/车间在后端没有匹配的中控看板路由。请换一个车间，或确认后端 KBN-03 已为该账套完成 Oracle 车间发现。',
      )
      return false
    }
  }
  if (dashboard.code === 'stencil_status') {
    const panelLineOptions = filterOptionsMap.value.stencil_status?.line
    const { routeIds } = resolveStencilStatusRouteIds(
      getCachedDashboardRoutes('stencil_status'),
      filterValues.value,
      Array.isArray(panelLineOptions) && panelLineOptions.length > 0
        ? { panelLineOptions }
        : {},
    )
    if (routeIds.length === 0) {
      alert('请先选择账套')
      return false
    }
  }
  if (dashboard.code === 'smt_material_deduction') {
    const routes = getCachedDashboardRoutes('smt_material_deduction')
    const catalogReady = routes.length > 0 && !filterOptionsLoading.value[dashboard.code]
    if (!canConfirmKbn04Filters(routes, filterValues.value, catalogReady)) {
      alert('请补全上级筛选条件')
      return false
    }
  }
  if (dashboard.code === 'motherboard_repair') {
    const routeId = getRealDashboardRouteId('motherboard_repair', filterValues.value)
    if (!routeId) {
      alert('请补全上级筛选条件')
      return false
    }
  }
  if (dashboard.code === 'smt_repair_workorder') {
    const routes = getCachedDashboardRoutes('smt_repair_workorder')
    const routeId = getRealDashboardRouteId('smt_repair_workorder', filterValues.value)
    if (!routeId) {
      alert(formatSmtRepairWorkOrderRouteMismatch(routes, filterValues.value))
      return false
    }
  }
  if (dashboard.code === 'production_process_wip') {
    const routeId = getRealDashboardRouteId('production_process_wip', filterValues.value)
    if (!routeId) {
      alert('请补全上级筛选条件')
      return false
    }
  }
  if (dashboard.code === 'zero_defect') {
    const missingRequired = listMissingZeroDefectRequiredFilters(filterValues.value)
    if (missingRequired.length > 0) {
      alert('请补全筛选条件：' + missingRequired.join('、'))
      return false
    }
    const routes = getCachedDashboardRoutes('zero_defect') as ZeroDefectRouteRecord[]
    if (routes.length === 0) {
      // 排障细节只进控制台：alert 里不得出现接口路径 / 后端脚本名。
      console.warn('[zero-defect] 路由目录为空（/ZERO_DEFECT/routes）')
      alert('看板暂不可用，请稍后重试')
      return false
    }
    const query = buildZeroDefectPortalQuery(routes, filterValues.value, getZeroDefectOracleCascadeOptions())
    filterValues.value = { ...copyRecord(filterValues.value), ...query }
    const routeId = query.routeId || getRealDashboardRouteId('zero_defect', filterValues.value)
    if (!routeId) {
      const dept = filterValues.value.department?.trim() || '（未选）'
      const line = filterValues.value.line?.trim() || '（未选）'
      const registeredLines = dept !== '（未选）'
        ? listRegisteredZeroDefectLines(routes, dept)
        : []
      const lineHint = line !== '（未选）' && registeredLines.length > 0
        && !registeredLines.some((item) => item.toLowerCase() === line.toLowerCase())
        ? `\n线体 ${line} 未在该账套的路由目录中注册；${dept} 可选线体示例：${registeredLines.slice(0, 6).join('、')}${registeredLines.length > 6 ? '…' : ''}。`
        : ''
      // 界面只留用户能用的信息（选了什么 + 该账套下可选的线体示例）；
      // 脚本路径 / 内部代号 / 连接说明全部只进控制台。
      console.warn(
        `[zero-defect] 未匹配到路由：账套=${dept} 线体=${line} 路由目录=${routes.length} 条`,
      )
      alert(
        '当前账套与线体未匹配到看板。'
        + `\n账套：${dept}；线体：${line}。`
        + lineHint
        + '\n请调整筛选条件后重试。',
      )
      return false
    }
  }
  if (dashboard.code === 'personnel_qualification') {
    const missingRequired = listMissingZeroDefectRequiredFilters(filterValues.value)
    if (missingRequired.length > 0) {
      alert('请补全筛选条件：' + missingRequired.join('、'))
      return false
    }
    const routes = getCachedDashboardRoutes('personnel_qualification') as ZeroDefectRouteRecord[]
    if (routes.length === 0) {
      console.warn('[personnel-qualification] 路由目录为空（/ZERO_DEFECT_STAFF_QUALIFICATION/routes）')
      alert('看板暂不可用，请稍后重试')
      return false
    }
    const query = buildPersonnelQualificationPortalQuery(routes, filterValues.value, getZeroDefectOracleCascadeOptions())
    filterValues.value = { ...copyRecord(filterValues.value), ...query }
    const routeId = query.routeId || getRealDashboardRouteId('personnel_qualification', filterValues.value)
    if (!routeId) {
      const dept = filterValues.value.department?.trim() || '（未选）'
      const line = filterValues.value.line?.trim() || '（未选）'
      const registeredLines = dept !== '（未选）'
        ? listRegisteredZeroDefectLines(routes, dept)
        : []
      const lineHint = line !== '（未选）' && registeredLines.length > 0
        && !registeredLines.some((item) => item.toLowerCase() === line.toLowerCase())
        ? `\n线体 ${line} 未在该账套的路由目录中注册；${dept} 可选线体示例：${registeredLines.slice(0, 6).join('、')}${registeredLines.length > 6 ? '…' : ''}。`
        : ''
      alert(
        '当前账套与线体在后端没有匹配的人员资质看板路由（KBN-07）。'
        + `\n账套：${dept}；线体：${line}（路由目录 ${routes.length} 条）。`
        + lineHint,
      )
      return false
    }
  }
  if (dashboard.code === 'key_personnel_attendance') {
    const routes = getCachedDashboardRoutes('key_personnel_attendance')
    if (routes.length === 0) {
      alert('看板暂不可用，请稍后重试')
      return false
    }
    filterValues.value = {
      ...copyRecord(filterValues.value),
      ...syncKeyPersonnelAttendanceFilterValues(routes, filterValues.value),
    }
    refreshKeyPersonnelAttendanceRouteFilterOptions(filterValues.value)
    const routeId = getRealDashboardRouteId('key_personnel_attendance', filterValues.value)
    if (!routeId) {
      const dept = filterValues.value.department?.trim()
      alert(
        dept
          ? `所选制造部「${dept}」无可用看板，请换选`
          : '当前基地与账套未匹配到看板，请重选',
      )
      return false
    }
  }
  if (isHmiWorkOrderFilterDashboard(dashboard.code)) {
    const routeId = getRealDashboardRouteId(dashboard.code, filterValues.value)
    if (!routeId) {
      alert('请补全上级筛选条件')
      return false
    }
  }
  if (dashboard.code === BOARD_TEST_STATUS_DASHBOARD_CODE) {
    const routeId = getRealDashboardRouteId(dashboard.code, filterValues.value)
    if (!routeId) {
      const values = filterValues.value
      alert(
        '当前选择未匹配到已授权的线体路由。'
        + `\n基地：${values.base}；账套：${values.department}；制造部：${values.majorLine}；车间：${values.workshop}；线体：${values.line}。`
        + '\n请检查该线体是否在当前账套/车间的目录中，或联系管理员确认数据范围。',
      )
      return false
    }
  }
  if (dashboard.code === 'feeder_maintenance') {
    const routeId = getRealDashboardRouteId(dashboard.code, filterValues.value)
    if (!routeId) {
      alert(
        '当前基地、账套与车间在后端没有匹配的 Feeder 保养预警路由（KBN-11）。'
        + '请确认已选车间；若同名车间有多个，请选择带线体或 ID 后缀的完整选项。',
      )
      return false
    }
  }
  return true
}

function confirmFieldSelection(): void {
  if (!validateSelectedDashboardFilters()) return

  if (!authStore.scopeSelected) {
    if (SCOPE_REQUIRED) {
      showFieldModal.value = false
      showScopeModal.value = true
    } else {
      navigateToDashboard()
    }
  } else {
    navigateToDashboard()
  }
}

function navigateToDashboard(): void {
  if (!selectedDashboard.value) return
  if (!previewSelectedDashboard()) return
  showFieldModal.value = false
  showScopeModal.value = false
}

function previewSelectedDashboard(): boolean {
  if (!selectedDashboard.value) return false

  const dashboardCode = selectedDashboard.value.path.replace('/', '')

  if (isSmtLineDashboard(selectedDashboard.value.code)) {
    const isHmi = isHmiLineDashboard(selectedDashboard.value.code)
    const enteredProcessSection = filterValues.value.processSection?.trim() || ''
    const enteredLine = filterValues.value.line?.trim() || ''
    const processSection = enteredProcessSection
    const line = enteredLine
    if (!processSection || !line) {
      alert(isHmi ? '请先选择制程段和示例客户线体' : '制程段和线体需要同时选择')
      return false
    }

    if (isDashboardApiMode() && !isCurrentSmtPortalCombinationSelectable(processSection, line)) {
      alert(`当前筛选下没有「${processSection} + ${line}」的授权路由，请重新选择`)
      return false
    }

    const context = resolveSmtPortalDashboardContext(processSection, line, isHmi)
    if (!context) {
      return false
    }

    if (dashboardCode === 'smt-production' || dashboardCode === 'smt-production-wip') {
      const targetRoute = resolveDashboardRoute(processSection)
      const targetCode = targetRoute.replace('/', '')
      currentDashboardCode.value = targetCode
      currentDashboardComponent.value = dashboardComponentMap[targetCode] || null
      currentFullscreenPath.value = targetRoute
    } else {
      currentDashboardCode.value = dashboardCode
      currentDashboardComponent.value = dashboardComponentMap[dashboardCode] || null
      currentFullscreenPath.value = `/${dashboardCode}`
    }
  } else if (isPasteHeadFilterDashboard(selectedDashboard.value.code)) {
    const dashboardType = getPasteHeadDashboardTypeConfig(filterValues.value.dashboardType)
    if (!dashboardType) {
      alert('请先选择看板类型：贴片头看板或吸嘴看板')
      return false
    }
    currentDashboardCode.value = dashboardType.componentKey
    currentDashboardComponent.value = dashboardComponentMap[dashboardType.componentKey] || null
    currentFullscreenPath.value = dashboardType.routePath
  } else {
    currentDashboardCode.value = dashboardCode
    currentDashboardComponent.value = dashboardComponentMap[dashboardCode] || null
    currentFullscreenPath.value = `/${dashboardCode}`
  }

  // 只在**预览成功后**记录入口：上面每个失败分支都会提前 return 且不改动当前预览，
  // 若在这里之前赋值，#3 会在校验失败时抢跑到新入口的标题。
  currentDashboardPortalCode.value = selectedDashboard.value.code
  onDashboardResize()
  return true
}
async function reloadScopes(): Promise<void> {
  scopeLoading.value = true
  try {
    const resp = await fetchAllowedScopes()
    if (resp.success && resp.data && authStore.userProfile) {
      authStore.setUserProfile({
        ...authStore.userProfile,
        allowedScopes: resp.data,
      })
    }
  } catch {
    // Scope loading is a real authentication/API failure; preserve the
    // existing profile and let the scope dialog expose the failure state.
  } finally {
    scopeLoading.value = false
  }
}

function confirmScope(): void {
  const hasSelected = Boolean(
    scopeDraft.value.factoryId || scopeDraft.value.workshopId || scopeDraft.value.lineId || scopeDraft.value.shiftId,
  )
  if (!hasSelected) return

  authStore.setActiveScope({
    factoryId: scopeDraft.value.factoryId || undefined,
    workshopId: scopeDraft.value.workshopId || undefined,
    lineId: scopeDraft.value.lineId || undefined,
    shiftId: scopeDraft.value.shiftId || undefined,
  })
  showScopeModal.value = false
  if (selectedDashboard.value) {
    navigateToDashboard()
  }
}

function skipScopeSelection(): void {
  showScopeModal.value = false
  authStore.clearScope()
  navigateToDashboard()
}

async function logout(): Promise<void> {
  await revokeAndClearSession(
    logoutSession,
    clearAuthSession,
    () => router.replace('/login'),
  )
}

function closeModals(): void {
  cancelPortalSnapshotRetry()
  cancelSmtSnapshotPrefetch()
  cancelKbn04SnapshotPrefetch()
  showFieldModal.value = false
  showScopeModal.value = false
  selectedDashboard.value = null
  selectedFields.value.clear()
}

function isCurrentDashboard(dashboard: Dashboard): boolean {
  return Boolean(currentDashboardComponent.value && confirmedDashboard.value?.path === dashboard.path)
}

function isSidebarDashboardSelected(dashboard: Dashboard): boolean {
  return selectedDashboard.value?.path === dashboard.path
    || (!selectedDashboard.value && isCurrentDashboard(dashboard))
}

function captureFilterPanelSnapshot(): void {
  filterPanelOpenSnapshot.value = { ...copyRecord(filterValues.value) }
}

function dismissFilterPanel(): void {
  cancelWorkOrderSegments()
  // Closing the panel invalidates every async confirmation/type-catalog task started by this
  // panel instance. Reopening is a new lifecycle, even when the cached candidates are reused.
  pasteHeadTypeCatalogRequestId += 1
  pasteHeadDepartmentRequestId += 1
  pasteHeadWorkshopLoading.value = false
  invalidateBoardTestStatusPanelRequests()
  for (const code of ['paste_head_usage', 'smt_paste_head_usage']) {
    filterOptionsLoading.value[code] = false
  }
  filterValues.value = { ...copyRecord(filterPanelOpenSnapshot.value) }
  showFilterPanel.value = false
  if (props.modalOnly && route.query.editDashboard) {
    const query = { ...route.query }
    delete query.editDashboard
    void router.replace({ path: route.path, query })
  }
}

async function toggleFilterPanel(): Promise<void> {
  if (showFilterPanel.value) {
    dismissFilterPanel()
    return
  }
  await reopenFilterPanel()
}

/**
 * R29：KBN-12 状态的恢复值收敛。
 * - 空值原样返回 —— 空选 = 不按状态过滤，是合法且需要被记住的选择；
 * - 非空值归一到固定七个聚合状态，兼容旧别名并移除不在选项内的值。
 */
function resolveRestoredStencilStatusValue(value?: string): string {
  const raw = value || ''
  if (!raw.trim()) return raw
  return sanitizeStencilStatusFilterValue(raw) || defaultStencilStatusFilterValue()
}

function restoreWorkOrderExecutionHoursDefaults(): void {
  if (selectedDashboard.value?.code !== 'work_order_query') return
  const values = { ...copyRecord(filterValues.value) }
  for (const field of selectedDashboard.value.fields ?? []) {
    if (['minExecutionHours', 'maxExecutionHours'].includes(field.key) && !values[field.key]?.trim()) {
      values[field.key] = field.defaultValue ?? ''
    }
  }
  filterValues.value = values
}

async function selectDashboard(dashboard: Dashboard, restoredValues?: Record<string, string>): Promise<void> {
  cancelWorkOrderSegments()
  if (isSidebarDashboardSelected(dashboard) && showFilterPanel.value) {
    dismissFilterPanel()
    return
  }
  if (isCurrentDashboard(dashboard)) {
    await reopenFilterPanel()
    return
  }
  invalidateBoardTestStatusPanelRequests()
  pasteHeadTypeCatalogRequestId += 1
  pasteHeadDepartmentRequestId += 1
  pasteHeadWorkshopLoading.value = false
  if (dashboard.code === PRODUCTION_PROCESS_WIP_DASHBOARD_CODE) invalidateProductionProcessWipPanelRequests()
  const productionProcessWipOpenRequestId = dashboard.code === PRODUCTION_PROCESS_WIP_DASHBOARD_CODE
    ? productionProcessWipPanelRequestId
    : undefined
  // 从响应式 dashboards 中重新获取最新字段（含注入的 options）
  const freshDashboard = dashboards.value.find((d) => d.code === dashboard.code)
  selectedDashboard.value = freshDashboard || dashboard
  selectedFields.value = new Set(
    selectedDashboard.value.fields?.filter((f) => f.defaultSelected).map((f) => f.key) || [],
  )
  const nextFilterValues: Record<string, string> = {}
  selectedDashboard.value.fields?.forEach((field) => {
    nextFilterValues[field.key] = field.defaultValue ?? ''
  })
  // KBN-12 状态没有静态 defaultValue，先把运营默认值放进 defaults，
  // 这样「无预设」时它是默认值，「有预设」时会被 applyFilterLastPreset 用上次的选择覆盖（R29）。
  if (selectedDashboard.value.code === 'stencil_status' && !nextFilterValues.status?.trim()) {
    nextFilterValues.status = defaultStencilStatusFilterValue()
  }
  const presetApplied = hasFilterLastPreset(selectedDashboard.value.code)
  const restoredFilterValues = { ...applyFilterLastPreset(selectedDashboard.value.code, nextFilterValues), ...restoredValues }
  // R29：状态改为「记住上次选择」——有上次预设时以它为准，首次进入（无预设）才落运营默认值。
  // 运营默认值仍以字面量写在两个入口（本处与 reopenFilterPanel），契约见
  // validate-kbn12-stencil-portal.mts「filter always displays seven aggregate buckets」。
  const stencilRestoredValues = selectedDashboard.value.code === 'stencil_status' && !presetApplied
    ? { ...restoredFilterValues, status: defaultStencilStatusFilterValue() }
    : restoredFilterValues
  filterValues.value = selectedDashboard.value.code === 'stencil_status'
    ? { ...stencilRestoredValues, status: resolveRestoredStencilStatusValue(stencilRestoredValues.status) }
    : stencilRestoredValues
  if (selectedDashboard.value.code === 'equipment_maintenance') {
    // 恢复的线体若不在看板当前页签（上一个 scope）里，先摈弃再打开面板。
    filterValues.value = withEquipmentMaintenanceShiftDefault(pruneEquipmentMaintenanceBoardLineValue(filterValues.value))
  }
  restoreWorkOrderExecutionHoursDefaults()
  restoreSmtVisibilityFilterValues()
  if (isCentralControlFamilyDashboard(selectedDashboard.value.code)) {
    const normalized = normalizeCentralControlQuery(filterValues.value)
    filterValues.value = {
      ...copyRecord(filterValues.value),
      base: String(normalized.base ?? filterValues.value.base ?? '').trim(),
      accountSet: String(normalized.accountSet ?? '').trim(),
      department: String(normalized.department ?? '').trim(),
    }
  }
  if (
    confirmedDashboard.value
    && isZeroDefectFamilyDashboard(confirmedDashboard.value.code)
    && isZeroDefectFamilyDashboard(selectedDashboard.value.code)
    && Object.keys(confirmedFilterValues.value).length > 0
  ) {
    filterValues.value = alignZeroDefectFamilyFilterValues({
      ...copyRecord(filterValues.value),
      ...copyRecord(confirmedFilterValues.value),
    })
  }
  if (presetApplied) {
    restoringFilters = true
  }
  smtCascadeOptions.value.lines = []
  smtCascadeOptions.value.models = []
  if (restoringFilters) {
    await nextTick()
    restoringFilters = false
  }
  if (productionProcessWipOpenRequestId !== undefined && (
    productionProcessWipOpenRequestId !== productionProcessWipPanelRequestId
    || selectedDashboard.value?.code !== PRODUCTION_PROCESS_WIP_DASHBOARD_CODE
  )) return
  scopeDraft.value = {
    factoryId: authStore.activeScope.factoryId || '',
    workshopId: authStore.activeScope.workshopId || '',
    lineId: authStore.activeScope.lineId || '',
    shiftId: authStore.activeScope.shiftId || '',
  }
  captureFilterPanelSnapshot()
  smtCascadeUserChangedKeys = new Set()
  showFilterPanel.value = true

  // Use the same initialization path for first open and header re-open. The
  // previous branch loaded the catalog/cascades here and then restored saved
  // values below, which issued the same requests twice before the first modal
  // finished opening.
  if (!isDashboardApiMode()) {
    await loadFilterOptions(selectedDashboard.value.code)
  } else {
    await restoreFilterPanelOptions(selectedDashboard.value.code, { ...copyRecord(filterValues.value) })
  }
}

function retryFilterOptions(): void {
  const dashboardCode = selectedDashboard.value?.code
  if (!dashboardCode) return
  if (dashboardCode === 'zero_defect' || dashboardCode === 'motherboard_repair' || dashboardCode === 'equipment_maintenance') {
    const namespace = getAuthCacheNamespace()
    const values = { ...copyRecord(filterValues.value) }
    const retryKey = JSON.stringify(['filter-retry', dashboardCode, namespace])
    const pending = filterOptionsInflight.get(dashboardCode)
    const isCurrent = () => getAuthCacheNamespace() === namespace
      && filterPanelInitInflight.get(retryKey) === request
      && selectedDashboard.value?.code === dashboardCode
      && showFilterPanel.value
      && ['base', 'department', 'workshop', 'process', 'line', 'customerType', 'project']
        .every((key) => values[key] === filterValues.value[key])
    // Let the current catalog load settle before invalidating it; its outer
    // Portal loader has no per-request token. Only the latest retry continues.
    const request = Promise.resolve().then(async () => {
      await pending?.catch(() => undefined)
      if (!isCurrent()) return
      const backendCode = dashboardCode === 'zero_defect' ? 'ZERO_DEFECT'
        : dashboardCode === 'motherboard_repair' ? 'SMT_MAINBOARD_REPAIR' : 'EQUIPMENT_MAINTENANCE'
      clearDashboardRouteCatalog(backendCode)
      if (dashboardCode === 'zero_defect') {
        zeroDefectFactoryRequestId += 1
        zeroDefectOracleRequestId += 1
        clearZeroDefectNavigationCache()
        // Keep displayed last-good options until the refreshed cascade arrives.
      } else if (dashboardCode === 'motherboard_repair') {
        motherboardRepairWorkshopRequestId += 1
        motherboardRepairSnapshotCascadeRequestId += 1
        clearDashboardDirectoryCache('/v1/dashboards/SMT_MAINBOARD_REPAIR/')
        clearMainboardRepairWorkshopCache()
      } else {
        equipmentMaintenanceMesCascadeRequestId += 1
        clearEquipmentMaintenanceTblssLineCache()
      }
      delete filterOptionsMap.value[dashboardCode]
      delete routeCascadeOptionsCache.value[dashboardCode]
      await loadFilterOptions(dashboardCode, true)
      if (!isCurrent() || filterOptionsError.value[dashboardCode]) return
      if (dashboardCode === 'equipment_maintenance') {
        if (values.base?.trim() && values.department?.trim()) {
          await loadEquipmentMaintenanceMesCascade('department', values, { force: true })
        }
        return
      }
      if (dashboardCode === 'zero_defect') {
        if (values.department?.trim()) await loadZeroDefectOracleCascade('department', values)
        return
      }
      if (values.department?.trim()) await loadMainboardRepairWorkshopCascade(values)
      if (!isCurrent() || filterOptionsError.value[dashboardCode]) return
      if (values.workshop?.trim() && values.customerType?.trim()) {
        await restoreMainboardRepairSnapshotFilters(values, { fetchIfMissing: true })
      }
    })
    filterPanelInitInflight.set(retryKey, request)
    void request.catch((error) => {
      if (!isCurrent()) return
      filterOptionsError.value[dashboardCode] = toUserFacingFilterError(error)
      console.warn('[Portal] 筛选选项重试失败', error)
    }).finally(() => {
      if (filterPanelInitInflight.get(retryKey) === request) filterPanelInitInflight.delete(retryKey)
    })
    return
  }
  if (dashboardCode === 'work_order_query') {
    const namespace = getAuthCacheNamespace()
    const values = { ...copyRecord(filterValues.value) }
    cancelWorkOrderSegments()
    const requestId = ++workOrderSnapshotCascadeRequestId
    clearFilterOptionsError(dashboardCode)
    setWorkOrderSnapshotPanelState(dashboardCode, { loading: false, hint: null })
    void loadFilterOptions(dashboardCode, !hasLoadedWorkOrderFilterOptions(dashboardCode)).then(() => {
      if (requestId !== workOrderSnapshotCascadeRequestId || getAuthCacheNamespace() !== namespace
        || selectedDashboard.value?.code !== dashboardCode || !showFilterPanel.value
        || values.base !== filterValues.value.base || values.department !== filterValues.value.department
        || filterOptionsError.value[dashboardCode]) return
      if (values.base?.trim() && values.department?.trim()) {
        return restoreWorkOrderSnapshotFilters(values, { fetchIfMissing: true })
      }
    })
    return
  }
  if (dashboardCode === 'key_personnel_attendance') {
    const namespace = getAuthCacheNamespace()
    const values = { ...copyRecord(filterValues.value) }
    const retryKey = JSON.stringify(['filter-retry', dashboardCode, namespace])
    const pending = filterOptionsInflight.get(dashboardCode)
    const isCurrent = () => getAuthCacheNamespace() === namespace
      && filterPanelInitInflight.get(retryKey) === request
      && selectedDashboard.value?.code === dashboardCode
      && showFilterPanel.value
      && ['base', 'accountSet', 'department', 'workshop', 'processSection']
        .every((key) => (values[key] || '') === (filterValues.value[key] || ''))
    const request = Promise.resolve().then(async () => {
      await pending?.catch(() => undefined)
      if (!isCurrent()) return
      keyPersonnelAttendanceWorkshopRequestId += 1
      keyPersonnelAttendanceProcessSectionRequestId += 1
      keyPersonnelAttendanceWorkshopLoading.value = false
      // Clears the K08 Maps, the shared directory cache and its in-flight requests.
      clearKeyPersonnelAttendanceDepartmentCache()
      clearDashboardRouteCatalog('KEY_POSITION_ATTENDANCE')
      delete filterOptionsMap.value[dashboardCode]
      delete routeCascadeOptionsCache.value[dashboardCode]
      // Reload the route/top-level options and then the failed Oracle/process cascade for the
      // same full scope. A route-only refresh would clear the error without retrying the child.
      await loadFilterOptions(dashboardCode, true)
      if (!isCurrent() || filterOptionsError.value[dashboardCode]) return
      await restoreKeyPersonnelAttendanceSnapshotFilters(
        values, { fetchIfMissing: true, forceRefresh: true })
      if (!isCurrent() || filterOptionsError.value[dashboardCode]) return
      clearFilterOptionsError(dashboardCode)
    }).catch((error) => {
      if (!isCurrent()) return
      filterOptionsError.value[dashboardCode] = toUserFacingFilterError(error)
      console.warn('[KBN-08] 手动重试筛选级联失败', error)
    }).finally(() => {
      if (filterPanelInitInflight.get(retryKey) === request) filterPanelInitInflight.delete(retryKey)
    })
    filterPanelInitInflight.set(retryKey, request)
    return
  }
  if (isSmtLineDashboard(dashboardCode)) {
    invalidateSmtCascadeInitialization()
    invalidateKbn01RoutesCache()
    clearKbn01PortalCatalog()
    smtOracleCascade.value = { majorLines: [], workshops: [], lines: [] }
    void initSmtCascade().catch((error) => {
      console.warn('[SMT] KBN-01D 路由元数据重试失败', error)
    })
    return
  }
  if (dashboardCode === 'board_test_status') {
    // Retrying /modes alone leaves the cascade Maps empty: the selected values stay on screen
    // while `resolveLine` finds nothing, so the next confirm reports "请补全上级筛选条件".
    // Replay the saved chain after the catalog reloads.
    const values = { ...copyRecord(filterValues.value) }
    resetBoardTestStatusHint()
    clearKbn15BoardTestCatalog()
    delete filterOptionsMap.value[dashboardCode]
    void loadFilterOptions(dashboardCode, true).then(async () => {
      if (selectedDashboard.value?.code !== dashboardCode || filterOptionsError.value[dashboardCode]) return
      await restoreBoardTestStatusFilters(values)
    }).catch((error) => {
      console.warn('[KBN-15] 手动重试筛选选项失败', error)
    })
    return
  }
  if (dashboardCode === 'stencil_status') {
    clearStencilStatusOracleCatalog()
    // Fence every in-flight K12 task; clearing module caches alone cannot stop an old task
    // from publishing into the filter-options/model/line caches.
    stencilCascadeRequestId += 1
    stencilLinePrefetchRequestId += 1
    stencilModelOptionsRequestId += 1
    delete filterOptionsMap.value[dashboardCode]
  }
  if (dashboardCode === PRODUCTION_PROCESS_WIP_DASHBOARD_CODE) {
    invalidateProductionProcessWipPanelRequests()
    productionProcessWipCatalogRequestId += 1
    clearProductionProcessWipCatalog()
    filterOptionsInflight.delete(dashboardCode)
    delete filterOptionsMap.value[dashboardCode]
    delete routeCascadeOptionsCache.value[dashboardCode]
    void restoreFilterPanelOptions(dashboardCode, { ...copyRecord(filterValues.value) })
    return
  }
  if (isHmiWorkOrderFilterDashboard(dashboardCode)) {
    clearDashboardRouteCatalog('HMI_WORK_ORDER_WIP')
    clearHmiWorkOrderDiscovery()
    hmiWorkOrderSnapshotCache.clear()
    delete filterOptionsMap.value[dashboardCode]
    void loadFilterOptions(dashboardCode, true).then(() => {
      if (filterValues.value.base?.trim() && filterValues.value.department?.trim()) {
        return loadHmiWorkOrderDiscoveryCascade({ ...copyRecord(filterValues.value) })
      }
      return undefined
    }).catch((error) => {
      console.warn('[KBN-13] 手动重试筛选选项失败', error)
    })
    return
  }
  if (dashboardCode === 'personnel_qualification') {
    clearDashboardRouteCatalog('ZERO_DEFECT_STAFF_QUALIFICATION')
    zeroDefectOracleRaw.value = {}
    delete filterOptionsMap.value[dashboardCode]
  }
  void loadFilterOptions(dashboardCode, true)
}

/** 确认前用已加载的路由目录兜底回填工段，避免异步回填未完成时直接报“未匹配到看板”。 */
function ensureSmtLineProcessSection(): void {
  const code = selectedDashboard.value?.code
  if (!code || !isSmtLineDashboard(code)) return
  if (filterValues.value.processSection?.trim()) return
  if (!filterValues.value.line?.trim()) return
  const section = resolveLineDashboardGeneralProcessSection(
    lineDashboardGeneralRoutes.value,
    filterValues.value,
  )
  if (section) filterValues.value = { ...copyRecord(filterValues.value), processSection: section }
}

/**
 * Refresh an expired route directory before the synchronous confirm validation reads it.
 * A refresh failure keeps the last complete directory (including a stale SN summary); only
 * the "no complete directory at all" case becomes a blocking error.
 */
function isAuthorizationFailure(error: unknown): boolean {
  const detail = error as { status?: number; code?: string }
  return detail?.status === 401
    || detail?.status === 403
    || detail?.code === 'ACCESS_DENIED'
    || detail?.code === 'UNAUTHORIZED'
}

/** The merged K10 entry must refresh the directory of its currently selected type, not the entry code. */
function confirmRouteCatalogTarget(dashboardCode: string): string {
  if (dashboardCode === 'paste_head_usage' || dashboardCode === 'smt_paste_head_usage') {
    const backendCode = getPasteHeadBackendCode(dashboardCode, filterValues.value.dashboardType)
    return backendCode ? pasteHeadDashboardCodeForBackend(backendCode) : dashboardCode
  }
  return dashboardCode
}

async function refreshRouteCatalogBeforeConfirm(
  dashboardCode: string,
  isCurrent?: () => boolean,
): Promise<boolean> {
  if (!isDashboardApiMode() || !isRouteFilterDashboard(dashboardCode)) return true
  const publishError = (error: unknown) => {
    // The caller may have closed/switched while this helper was waiting; its task must not
    // publish an error into the new panel.
    if (isCurrent && !isCurrent()) return false
    filterOptionsError.value = {
      ...copyRecord(filterOptionsError.value),
      [dashboardCode]: toUserFacingFilterError(error),
    }
    return false
  }
  const targetCode = confirmRouteCatalogTarget(dashboardCode)
  // KBN-15 的 `/lines` 已下发线体 routeId。当前选择的线体已有可信线体级 routeId 时，
  // 确认不需要再拉全量 `/routes`；无已知 routeId（含歧义/未知）时仍走原兜底。
  if (
    targetCode === BOARD_TEST_STATUS_DASHBOARD_CODE
    && getBoardTestStatusLineRouteId(filterValues.value)
  ) return true
  try {
    await ensureDashboardRouteCatalog(
      targetCode,
      false,
      targetCode === BOARD_TEST_STATUS_DASHBOARD_CODE
        ? { fields: KBN15_ROUTE_RESOLUTION_FIELDS }
        : {},
    )
    return true
  } catch (error) {
    const detail = error as { code?: string }
    if (detail?.code === 'LOAD_CANCELLED') return false
    // A permission/authentication failure must never be softened into "use the old directory".
    if (isAuthorizationFailure(error)) {
      return publishError(error)
    }
    const hasUsableCatalog = targetCode === 'paste_head_usage'
      ? getCachedSmtSuctionNozzleDepartments().length > 0
        || !isSmtSuctionNozzleDepartmentCacheExpired()
      : getCachedDashboardRoutes(targetCode).length > 0
    if (hasUsableCatalog) {
      console.warn(`[${targetCode}] 路由目录刷新失败，沿用上次完整目录`, error)
      return true
    }
    return publishError(error)
  }
}

async function confirmPanel(): Promise<void> {
  ensureSmtLineProcessSection()
  if (selectedDashboard.value?.code === PRODUCTION_PROCESS_WIP_DASHBOARD_CODE && (
    filterOptionsLoading.value[PRODUCTION_PROCESS_WIP_DASHBOARD_CODE]
    || productionProcessWipCascadeLoading.value
    || filterOptionsError.value[PRODUCTION_PROCESS_WIP_DASHBOARD_CODE]
  )) return
  if (selectedDashboard.value && isPortalEntry(selectedDashboard.value.code)) {
    const confirmDashboard = selectedDashboard.value
    const confirmNamespace = getAuthCacheNamespace()
    const confirmPanelSnapshot = filterPanelOpenSnapshot.value
    // The input object identity changes on every user edit. Validation/builders replace it with
    // a normalized object, which is captured separately after validation and is not treated as
    // a user edit (so the first confirm can add routeId and still navigate).
    const confirmInputValues = filterValues.value
    const isPanelOwned = () => getAuthCacheNamespace() === confirmNamespace
      && selectedDashboard.value?.code === confirmDashboard.code
      && showFilterPanel.value
      && filterPanelOpenSnapshot.value === confirmPanelSnapshot
    const isInputCurrent = () => isPanelOwned() && filterValues.value === confirmInputValues
    if (filterOptionsLoading.value[confirmDashboard.code] || filterOptionsError.value[confirmDashboard.code]) return
    if (!(await refreshRouteCatalogBeforeConfirm(confirmDashboard.code, isInputCurrent))) return
    if (!isInputCurrent()) return
    if (!validateSelectedDashboardFilters()) return
    const normalizedFilterValues = filterValues.value
    const normalizedValues = JSON.stringify(normalizedFilterValues)
    const isConfirmCurrent = () => isPanelOwned()
      && filterValues.value === normalizedFilterValues
      && JSON.stringify(filterValues.value) === normalizedValues
    if (isDashboardApiMode() && confirmDashboard.code === 'stencil_status') {
      try { await ensureDashboardRouteCatalog('stencil_status') }
      catch (error) {
        if (!isConfirmCurrent()) return
        filterOptionsError.value.stencil_status = toUserFacingFilterError(error)
        return
      }
      if (!isConfirmCurrent()) return
    }
    if (!previewSelectedDashboard()) return
    const query = copyRecord(previewQuery.value)
    if (isDashboardApiMode() && portalDashboardNeedsRouteId(confirmDashboard.code) && !query.routeId) {
      filterOptionsError.value[confirmDashboard.code] =
        filterValues.value.line?.trim() && !filterValues.value.processSection?.trim()
          ? '请选择工段后再打开看板'
          : '未匹配到看板，请调整筛选条件'
      return
    }
    if (!isDashboardApiMode() && !query.routeId) query.routeId = `mock-${confirmDashboard.code}`
    if (!isConfirmCurrent()) return
    saveFilterLastPreset(confirmDashboard.code, copyRecord(filterValues.value))
    clearPortalPreviewSession()
    const path = currentFullscreenPath.value || confirmDashboard.path
    // 同条件确认不再强制重挂看板子树：路由 key 未变，已挂载视图继续其 10s 轮询，
    // 数据至多陈旧一个轮询周期（口径：同筛选短期重复查询复用结果，性能优化 A5）。
    currentDashboardComponent.value = null
    await router.push({ path, query })
    // If the panel was dismissed and reopened while navigation was awaiting, this old task
    // must not close the new panel instance.
    if (isPanelOwned()) showFilterPanel.value = false
    return
  }
  cancelSmtSnapshotPrefetch()
  cancelKbn17SnapshotPrefetch()
  cancelKbn04SnapshotPrefetch()
  if (activeSelectedDashboard.value?.code === 'stencil_status') {
    try {
      await ensureDashboardRouteCatalog('stencil_status')
    } catch (error) {
      alert(toUserFacingFilterError(error))
      return
    }
  }
  if (activeSelectedDashboard.value?.code === 'smt_repair_workorder') {
    if (!hasLoadedSmtRepairWorkOrderFilterOptions()) {
      try {
        await loadFilterOptions('smt_repair_workorder', true)
      } catch (error) {
        alert(toUserFacingFilterError(error))
        return
      }
    }
  }
  if (!validateSelectedDashboardFilters()) return

  // 确认后先在 Portal 内预览, 全屏按钮再携带当前筛选条件进入目标路由
  if (!previewSelectedDashboard()) return
  confirmedPreviewQuery.value = {
    ...copyRecord(previewQuery.value),
  }
  dashboardPreviewRevision.value += 1
  confirmedFilterValues.value = { ...copyRecord(filterValues.value) }
  confirmedDashboard.value = activeSelectedDashboard.value || selectedDashboard.value
  confirmedSelectedFields.value = new Set(selectedFields.value)
  if (confirmedDashboard.value?.code) {
    saveFilterLastPreset(confirmedDashboard.value.code, confirmedFilterValues.value)
  }
  showFilterPanel.value = false
  scheduleContainerSizeSync()

  if (confirmedDashboard.value) {
    savePortalPreviewSession({
      currentDashboardCode: currentDashboardCode.value || confirmedDashboard.value.path.replace(/^\//, ''),
      currentFullscreenPath: currentFullscreenPath.value || confirmedDashboard.value.path,
      confirmedPreviewQuery: { ...copyRecord(confirmedPreviewQuery.value) },
      confirmedFilterValues: { ...copyRecord(confirmedFilterValues.value) },
      confirmedDashboardCode: confirmedDashboard.value.code,
      confirmedSelectedFields: [...confirmedSelectedFields.value],
    })
  }

  if (confirmedDashboard.value && isSmtLineDashboard(confirmedDashboard.value.code)) {
    const built = buildSmtPortalLineDashboardQuery(confirmedFilterValues.value, {
      dashboardCode: confirmedDashboard.value.code,
      routes: authorizedSmtRoutes.value,
    })
    if (built.routeId) cancelActiveSmtSnapshotPrefetch = prefetchKbn01Snapshot(built.routeId)
  }
  if (confirmedDashboard.value?.code === 'smt_material_deduction') {
    const routeId = confirmedPreviewQuery.value.routeId?.trim()
    if (routeId) cancelActiveKbn04SnapshotPrefetch = prefetchKbn04Snapshot(routeId)
  }
  if (confirmedDashboard.value?.code === 'smt_repair_workorder') {
    const query = { ...copyRecord(confirmedPreviewQuery.value) }
    const values = { ...copyRecord(confirmedFilterValues.value) }
    cancelActiveKbn17SnapshotPrefetch = prefetchSmtRepairWorkOrderSnapshot(query, {
      onPayload: (payload) => {
        const dashboardCode = 'smt_repair_workorder'
        const routeId = getRealDashboardRouteId(dashboardCode, values)
        if (!routeId) return
        const segcode = resolveSmtRepairWorkOrderSegcode(values, getCachedDashboardRoutes(dashboardCode))
        smtRepairWorkOrderSnapshotCache.set(`${routeId}|${segcode}`, payload)
        if (
          selectedDashboard.value?.code !== dashboardCode
          && confirmedDashboard.value?.code !== dashboardCode
        ) return
        const routeOptions = getRealDashboardFilterOptions(dashboardCode, values)
        filterOptionsMap.value[dashboardCode] = {
          ...routeOptions,
          ...cascadeSmtRepairWorkOrderSnapshotFilterOptions(payload, values),
        }
      },
    })
  }
}

function closePreview(): void {
  clearPortalPreviewSession()
  cancelSmtSnapshotPrefetch()
  cancelKbn04SnapshotPrefetch()
  cancelKbn17SnapshotPrefetch()
  currentDashboardComponent.value = null
  currentDashboardCode.value = null
  currentDashboardPortalCode.value = null
  currentFullscreenPath.value = null
  confirmedPreviewQuery.value = {}
  confirmedFilterValues.value = {}
  confirmedDashboard.value = null
  confirmedSelectedFields.value = new Set()
}

/** 大屏展示：在当前 Portal 预览实例上进入浏览器全屏，避免路由跳转导致看板重新加载。 */
async function openCurrentDashboardFullscreen(): Promise<void> {
  if (!portalDisplayRef.value) return
  if (isPortalDisplayFullscreen.value) {
    await exitPortalDisplayFullscreen()
    return
  }
  const entered = await enterDisplayFullscreen(portalDisplayRef.value)
  if (entered) syncPortalDisplayFullscreenState()
}

async function exitPortalDisplayFullscreen(): Promise<void> {
  await exitDisplayFullscreen()
  syncPortalDisplayFullscreenState()
}

/** 从看板头部「筛选」按钮重新打开面板时，恢复上次确认的筛选条件 */
async function reopenFilterPanel(): Promise<void> {
  // A reopened panel is a new lifecycle even if loadFilterOptions hits the candidate cache.
  pasteHeadTypeCatalogRequestId += 1
  pasteHeadDepartmentRequestId += 1
  invalidateBoardTestStatusPanelRequests()
  const dashboard = confirmedDashboard.value
    || selectedDashboard.value
    || dashboards.value.find((item) => item.path === `/${currentDashboardCode.value ?? ''}`)
    || null
  if (!currentDashboardCode.value || !dashboard) return

  if (dashboard.code === PRODUCTION_PROCESS_WIP_DASHBOARD_CODE) invalidateProductionProcessWipPanelRequests()
  const productionProcessWipOpenRequestId = dashboard.code === PRODUCTION_PROCESS_WIP_DASHBOARD_CODE
    ? productionProcessWipPanelRequestId
    : undefined

  const freshDashboard = dashboards.value.find((item) => item.code === dashboard.code)
  selectedDashboard.value = freshDashboard || dashboard
  selectedFields.value = new Set(
    confirmedSelectedFields.value.size > 0
      ? confirmedSelectedFields.value
      : selectedDashboard.value.fields?.filter((field) => field.defaultSelected).map((field) => field.key) || [],
  )

  const saved = confirmedDashboard.value?.code === selectedDashboard.value.code
    && Object.keys(confirmedFilterValues.value).length > 0
    ? confirmedFilterValues.value
    : applyFilterLastPreset(
      selectedDashboard.value.code,
      Object.fromEntries(
        selectedDashboard.value.fields?.map((field) => [field.key, field.defaultValue ?? '']) ?? [],
      ),
    )
  if (Object.keys(saved).length > 0) {
    restoringFilters = true
    const restoredValues = isZeroDefectFamilyDashboard(selectedDashboard.value.code)
      ? alignZeroDefectFamilyFilterValues({ ...saved })
      : { ...saved }
    // R29：KBN-12 状态改为「记住上次选择」。`saved` 有两个来源 —— 本次会话已确认的值，
    // 或本地上次预设；只要其一存在就以它为准（空值 = 不按状态过滤，同样要记住），
    // 两者都没有才算「首次进入」，此时才落运营默认值。
    const stencilStatusHasSavedSource = selectedDashboard.value.code === 'stencil_status' && Boolean(
      (confirmedDashboard.value && confirmedDashboard.value.code === selectedDashboard.value.code)
        || hasFilterLastPreset(selectedDashboard.value.code),
    )
    const stencilRestoredValues = selectedDashboard.value.code === 'stencil_status' && !stencilStatusHasSavedSource
      ? { ...restoredValues, status: defaultStencilStatusFilterValue() }
      : restoredValues
    filterValues.value = selectedDashboard.value.code === 'stencil_status'
      ? { ...stencilRestoredValues, status: resolveRestoredStencilStatusValue(stencilRestoredValues.status) }
      : stencilRestoredValues
    if (selectedDashboard.value.code === 'equipment_maintenance') {
      filterValues.value = withEquipmentMaintenanceShiftDefault(pruneEquipmentMaintenanceBoardLineValue(filterValues.value))
    }
    restoreWorkOrderExecutionHoursDefaults()
    restoreSmtVisibilityFilterValues()
    await nextTick()
    restoringFilters = false
  }
  if (productionProcessWipOpenRequestId !== undefined && (
    productionProcessWipOpenRequestId !== productionProcessWipPanelRequestId
    || selectedDashboard.value?.code !== PRODUCTION_PROCESS_WIP_DASHBOARD_CODE
  )) return

  // Open immediately so slow cascade APIs never make the button feel dead.
  captureFilterPanelSnapshot()
  smtCascadeUserChangedKeys = new Set()
  showFilterPanel.value = true
  void restoreFilterPanelOptions(selectedDashboard.value.code, { ...copyRecord(filterValues.value) })
}

async function restoreFilterPanelOptions(
  dashboardCode: string,
  values: Record<string, string>,
): Promise<void> {
  const key = JSON.stringify([
    dashboardCode, getAuthCacheNamespace(),
    Object.keys(values).sort().map((field) => [field, values[field]]),
    ...(dashboardCode === 'production_process_wip' ? [productionProcessWipPanelRequestId] : []),
    ...(dashboardCode === 'board_test_status' ? [boardTestStatusPanelEpoch] : []),
    ...(['paste_head_usage', 'smt_paste_head_usage'].includes(dashboardCode)
      ? [pasteHeadTypeCatalogRequestId] : []),
    ...(isSmtLineDashboard(dashboardCode) ? [getAuthCacheNamespace(), smtCascadePanelEpoch] : []),
  ])
  const existing = filterPanelInitInflight.get(key)
  if (existing) return existing
  const request = restoreFilterPanelOptionsInternal(dashboardCode, values)
  filterPanelInitInflight.set(key, request)
  try {
    await request
  } finally {
    if (filterPanelInitInflight.get(key) === request) filterPanelInitInflight.delete(key)
  }
}

async function restoreFilterPanelOptionsInternal(
  dashboardCode: string,
  values: Record<string, string>,
): Promise<void> {
  if (isSmtLineDashboard(dashboardCode)) {
    try {
      await initSmtCascade()
    } catch (error) {
      console.warn('[SMT] KBN-01D 路由元数据重新加载失败，仍打开筛选面板', error)
    }
    return
  }

  if (dashboardCode === BOARD_TEST_STATUS_DASHBOARD_CODE) {
    const epoch = boardTestStatusPanelEpoch
    clearFilterOptionsError(BOARD_TEST_STATUS_DASHBOARD_CODE)
    try {
      if (!filterOptionsMap.value[BOARD_TEST_STATUS_DASHBOARD_CODE]) {
        await loadFilterOptions(BOARD_TEST_STATUS_DASHBOARD_CODE)
      } else {
        clearFilterOptionsError(BOARD_TEST_STATUS_DASHBOARD_CODE)
      }
      if (epoch !== boardTestStatusPanelEpoch || selectedDashboard.value?.code !== dashboardCode) return
      await restoreBoardTestStatusFilters(values)
    } catch (error) {
      console.warn('[KBN-15] 筛选选项恢复失败', error)
    }
    return
  }

  if (dashboardCode === PRODUCTION_PROCESS_WIP_DASHBOARD_CODE) {
    const requestId = ++productionProcessWipCascadeRequestId
    productionProcessWipCascadeLoading.value = true
    clearFilterOptionsError(dashboardCode)
    try {
      if (!isProductionProcessWipCatalogReady()) {
        await loadFilterOptions(dashboardCode)
      }
      if (!isProductionProcessWipPanelRequestCurrent(requestId, values)) return
      if (!isProductionProcessWipCatalogReady()) {
        filterOptionsError.value[dashboardCode] ||= '筛选选项加载失败，请稍后重试'
        return
      }
      publishProductionProcessWipOptions(values)
      await restoreProductionProcessWipFilters(values, requestId)
    } catch (error) {
      if (!isProductionProcessWipPanelRequestCurrent(requestId, values)) return
      filterOptionsError.value[dashboardCode] = toUserFacingFilterError(error)
      console.warn('[KBN-05] 筛选选项恢复失败', error)
    } finally {
      if (requestId === productionProcessWipCascadeRequestId) productionProcessWipCascadeLoading.value = false
    }
    return
  }

  if (WORK_ORDER_FILTER_DASHBOARD_CODES.has(dashboardCode)) {
    await loadFilterOptions(dashboardCode, !hasLoadedWorkOrderFilterOptions(dashboardCode))
    if (values.base?.trim() && values.department?.trim()) {
      try {
        await restoreWorkOrderSnapshotFilters(values, { fetchIfMissing: true })
      } catch (error) {
        console.warn('[KBN-02] 筛选选项恢复失败', error)
      }
    }
    return
  }

  if (isHmiWorkOrderFilterDashboard(dashboardCode)) {
    await loadFilterOptions(dashboardCode, !hasLoadedHmiWorkOrderFilterOptions(dashboardCode))
    if (values.base?.trim() && values.department?.trim()) {
      try {
        await restoreHmiWorkOrderSnapshotFilters(values, { fetchIfMissing: true })
      } catch (error) {
        console.warn('[KBN-13] 筛选选项恢复失败', error)
      }
    }
    return
  }

  if (dashboardCode === 'zero_defect') {
    await loadFilterOptions('zero_defect', !hasLoadedZeroDefectFilterOptions())
    refreshZeroDefectFamilyRouteFilterOptions('zero_defect', values)
    return
  }

  if (dashboardCode === 'personnel_qualification') {
    await loadFilterOptions('personnel_qualification', !hasLoadedPersonnelQualificationFilterOptions())
    refreshZeroDefectFamilyRouteFilterOptions('personnel_qualification', values)
    return
  }

  if (dashboardCode === 'key_personnel_attendance') {
    await loadFilterOptions(dashboardCode, !hasLoadedKeyPersonnelAttendanceFilterOptions())
    if (selectedDashboard.value?.code !== dashboardCode) return
    refreshKeyPersonnelAttendanceRouteFilterOptions(filterValues.value)
    await restoreKeyPersonnelAttendanceSnapshotFilters({ ...copyRecord(filterValues.value) }, { fetchIfMissing: true })
    return
  }

  if (isAssemblyLineDashboard(dashboardCode)) {
    await loadFilterOptions(dashboardCode, !hasLoadedAssemblyLineFilterOptions(dashboardCode))
    if (values.base?.trim() && values.department?.trim()) {
      try {
        await restoreAssemblyLineSnapshotFilters(dashboardCode, values, { fetchIfMissing: true })
      } catch (error) {
        console.warn('[KBN-02] 线体看板筛选选项恢复失败', error)
      }
    }
    return
  }

  if (dashboardCode === 'equipment_maintenance') {
    await loadFilterOptions(dashboardCode)
    if (values.base?.trim() && values.department?.trim()) {
      try {
        await restoreEquipmentMaintenanceSnapshotFilters(values)
      } catch (error) {
        console.warn('[KBN-09] 筛选选项恢复失败', error)
      }
    }
    return
  }

  if (dashboardCode === 'smt_repair_workorder') {
    await loadFilterOptions(dashboardCode)
    try {
      if (values.department?.trim()) await loadSmtRepairWorkOrderWorkshopCascade(values)
      if (values.workshop?.trim()) {
        await restoreSmtRepairWorkOrderSnapshotFilters(values, { fetchIfMissing: true })
      }
    } catch (error) {
      console.warn('[KBN-17] 筛选选项恢复失败', error)
    }
    return
  }

  if (dashboardCode === 'motherboard_repair') {
    await loadFilterOptions(dashboardCode)
    try {
      if (values.department?.trim()) await loadMainboardRepairWorkshopCascade(values)
      if (values.workshop?.trim() && values.customerType?.trim()) {
        await restoreMainboardRepairSnapshotFilters(values, { fetchIfMissing: true })
      }
    } catch (error) {
      console.warn('[KBN-16] 筛选选项恢复失败', error)
    }
    return
  }

  if (isPasteHeadFilterDashboard(dashboardCode)) {
    await loadFilterOptions(dashboardCode)
    if (
      values.department?.trim()
      && isSupportedPasteHeadAccountSet(values.department)
    ) {
      await loadPasteHeadWorkshopsForAccountSet(
        dashboardCode,
        values.department.trim(),
        values.dashboardType?.trim() || '',
      )
    }
    return
  }

  if (dashboardCode === 'smt_material_deduction') {
    // 路由目录仍是 routeId / 轨道（track）的来源，恢复前必须先加载（与改动前一致）。
    await loadFilterOptions(dashboardCode)
    // 逐级：先补一级（基地/账套）映射，再按已选账套取线体；两份请求失败都不阻断恢复。
    try {
      await loadKbn04StepwiseFactories()
      if (values.department?.trim()) {
        await loadKbn04StepwiseLines(values.department.trim())
      }
    } catch (error) {
      console.warn('[KBN-04] 筛选选项恢复失败', error)
    }
    return
  }

  if (isRouteFilterDashboard(dashboardCode) && dashboardCode !== 'stencil_status' && !filterOptionsMap.value[dashboardCode]) {
    await loadFilterOptions(dashboardCode)
  }

  if (dashboardCode === 'stencil_status') {
    await loadStencilStatusFilterPanelOptions()
    return
  }
}

async function clearFilterPanelValues(): Promise<void> {
  const dashboard = selectedDashboard.value
  if (!dashboard?.fields?.length) return
  if (!hasClearableFilterPanelValues(dashboard.fields, filterValues.value)) return

  if (dashboard.code === PRODUCTION_PROCESS_WIP_DASHBOARD_CODE) invalidateProductionProcessWipPanelRequests()

  cancelPortalSnapshotRetry()
  cancelSmtSnapshotPrefetch()
  cancelKbn04SnapshotPrefetch()
  invalidateBoardTestStatusPanelRequests()
  pasteHeadTypeCatalogRequestId += 1
  pasteHeadDepartmentRequestId += 1
  pasteHeadWorkshopLoading.value = false
  filterOptionsLoading.value[dashboard.code] = false
  clearFilterOptionsError(dashboard.code)

  filterValues.value = buildClearedFilterPanelValues(dashboard.fields.map((field) => field.key))
  smtCascadeOptions.value.lines = []
  smtCascadeOptions.value.models = []

  const dashboardCode = dashboard.code
  if (dashboardCode === BOARD_TEST_STATUS_DASHBOARD_CODE) {
    resetBoardTestStatusHint()
    clearBoardTestStatusCascadeOptions('base')
  }
  if (isPasteHeadFilterDashboard(dashboardCode)) {
    filterOptionsMap.value[dashboardCode] = {
      ...(filterOptionsMap.value[dashboardCode] || {}),
      workshop: [],
    }
  }
  if (dashboardCode === 'zero_defect' || dashboardCode === 'personnel_qualification') {
    refreshZeroDefectFamilyRouteFilterOptions(dashboardCode, filterValues.value)
  }
  if (dashboardCode === 'key_personnel_attendance') {
    refreshKeyPersonnelAttendanceRouteFilterOptions(filterValues.value)
  }
  if (dashboardCode === 'stencil_status') {
    primeStencilStatusFilterOptions(filterValues.value)
    await refreshStencilStatusFilterOptions(filterValues.value, '', { silent: true })
    return
  }

  await restoreFilterPanelOptions(dashboardCode, filterValues.value)
}

function handlePanelToggleField(key: string): void {
  if (selectedFields.value.has(key)) {
    selectedFields.value.delete(key)
  } else {
    selectedFields.value.add(key)
  }
}

/** 筛选面板字段值变更（双向绑定） */
const PASTE_HEAD_FILTER_DASHBOARD_CODES = new Set(['paste_head_usage', 'smt_paste_head_usage'])
let pasteHeadDepartmentRequestId = 0
let pasteHeadTypeCatalogRequestId = 0
const pasteHeadWorkshopLoading = ref(false)
/** Bumped after an async type-owned route/account-set catalog resolves; plain module caches are not reactive. */
const pasteHeadCatalogRevision = ref(0)
let boardTestStatusCascadeRequestId = 0
let boardTestStatusPanelEpoch = 0
const boardTestStatusCascadeLoading = ref(false)
/** Non-blocking KBN-15 hint (station pair state / cascade directory warming). */
const boardTestStatusStationHint = ref('')
/** Scope of the last DATA_WARMING_UP; only the same scope's success may clear the warming hint. */
let boardTestStatusWarmingScope = ''
const boardTestStatusWarmingWarnedScopes = new Set<string>()
let boardTestStatusWarmingRetryTimer: ReturnType<typeof window.setTimeout> | undefined
let productionProcessWipCascadeRequestId = 0
let productionProcessWipPanelRequestId = 0
let productionProcessWipCatalogRequestId = 0
const productionProcessWipCascadeLoading = ref(false)
let workOrderSnapshotCascadeRequestId = 0
let hmiWorkOrderSnapshotCascadeRequestId = 0
let hmiWorkOrderDiscoveryRequestId = 0
let equipmentMaintenanceMesCascadeRequestId = 0
const equipmentMaintenanceMesCascadeLoading = ref(false)
let smtRepairWorkOrderSnapshotCascadeRequestId = 0
let smtRepairWorkOrderWorkshopRequestId = 0
let motherboardRepairWorkshopRequestId = 0
let centralControlWorkshopRequestId = 0
let centralControlFactoryRequestId = 0

const workOrderSnapshotCache = new Map<string, unknown>()
const workOrderSnapshotPending = new Map<string, Promise<unknown | null>>()
const workOrderSegmentsCache = new Map<string, Array<{ segCode: string; segName: string }>>()
let workOrderSegmentsController: AbortController | null = null
const workOrderSnapshotLoading = ref<Record<string, boolean>>({})
const workOrderSnapshotHint = ref<Record<string, string | null>>({})
const hmiWorkOrderSnapshotCache = new Map<string, unknown>()
const smtRepairWorkOrderSnapshotCache = new Map<string, unknown>()
const smtRepairWorkOrderSnapshotLoading = ref(false)
const motherboardRepairSnapshotCache = new Map<string, unknown>()
let motherboardRepairSnapshotCascadeRequestId = 0
let portalSnapshotRetryController: AbortController | null = null

function cancelWorkOrderSegments(): void {
  workOrderSegmentsController?.abort()
  workOrderSegmentsController = null
}

function cancelPortalSnapshotRetry(): void {
  workOrderSnapshotPending.clear()
  if (!portalSnapshotRetryController) return
  portalSnapshotRetryController.abort(new Error('Portal 快照请求已取消'))
  portalSnapshotRetryController = null
}

function replacePortalSnapshotRetrySignal(): AbortSignal {
  cancelPortalSnapshotRetry()
  portalSnapshotRetryController = new AbortController()
  return portalSnapshotRetryController.signal
}

function isWorkOrderFilterDashboard(code?: string | null): boolean {
  return Boolean(code && WORK_ORDER_FILTER_DASHBOARD_CODES.has(code))
}

/** KBN-08 筛选项（路由 + Oracle 制造部），供快照级联合并时保留 TBLSS 大线。 */
function getKeyPersonnelAttendanceFilterOptions(
  values: Record<string, string> = filterValues.value,
): DashboardFilterOptions {
  const routes = getCachedDashboardRoutes('key_personnel_attendance')
  return mergeKeyPersonnelAttendanceOracleCascade(
    routes,
    values,
    keyPersonnelAttendanceOracleRaw.value,
  )
}

/** 关键岗位人员看板：路由目录 + Oracle TBLSS 制造部（BIGSSCODE）级联。 */
function refreshKeyPersonnelAttendanceRouteFilterOptions(values: Record<string, string> = filterValues.value): void {
  const routeOptions = getKeyPersonnelAttendanceFilterOptions(values)
  const existing = filterOptionsMap.value.key_personnel_attendance || {}
  filterOptionsMap.value.key_personnel_attendance = {
    ...existing,
    ...routeOptions,
  }
}

function clearKeyPersonnelAttendanceOracleRaw(fromKey: string): void {
  if (fromKey === 'accountSet' || fromKey === 'base') {
    keyPersonnelAttendanceOracleRaw.value = {}
    keyPersonnelAttendanceDepartmentError.value = null
  }
}

let keyPersonnelAttendanceOracleRequestId = 0

async function loadKeyPersonnelAttendanceOracleCascade(
  triggerKey: string,
  values: Record<string, string>,
  forceRefresh = false,
): Promise<void> {
  const accountSet = values.accountSet?.trim()
  if (!accountSet) {
    keyPersonnelAttendanceOracleRaw.value = {}
    keyPersonnelAttendanceDepartmentError.value = null
    keyPersonnelAttendanceDepartmentLoading.value = false
    refreshKeyPersonnelAttendanceRouteFilterOptions(filterValues.value)
    return
  }

  const requestId = ++keyPersonnelAttendanceOracleRequestId
  keyPersonnelAttendanceDepartmentLoading.value = true
  keyPersonnelAttendanceDepartmentError.value = null
  try {
    const departments = await fetchKeyPersonnelAttendanceDepartments(accountSet, forceRefresh)
    if (
      requestId !== keyPersonnelAttendanceOracleRequestId
      || selectedDashboard.value?.code !== 'key_personnel_attendance'
      || filterValues.value.accountSet?.trim() !== accountSet
    ) return

    keyPersonnelAttendanceDepartmentError.value = null
    keyPersonnelAttendanceOracleRaw.value = { department: departments }
    refreshKeyPersonnelAttendanceRouteFilterOptions(filterValues.value)

    const currentDepartment = filterValues.value.department?.trim()
    const selectableDepartments = getKeyPersonnelAttendanceFilterOptions(filterValues.value).department || []
    if (currentDepartment && !selectableDepartments.includes(currentDepartment)) {
      filterValues.value = {
        ...copyRecord(filterValues.value),
        department: '',
      }
      clearRealCascadeDescendants('key_personnel_attendance', 'department')
    }
  } catch (error) {
    if (requestId !== keyPersonnelAttendanceOracleRequestId) return
    const message = toUserFacingFilterError(error)
    console.warn('[KBN-08] Oracle TBLSS 制造部发现失败', error)
    keyPersonnelAttendanceDepartmentError.value = `${message}。仍可仅选「基地 + 账套」进入看板。`
    keyPersonnelAttendanceOracleRaw.value = { discoveryFailed: true }
    refreshKeyPersonnelAttendanceRouteFilterOptions(filterValues.value)
  } finally {
    if (requestId === keyPersonnelAttendanceOracleRequestId) {
      keyPersonnelAttendanceDepartmentLoading.value = false
    }
  }
}

let keyPersonnelAttendanceWorkshopRequestId = 0
let keyPersonnelAttendanceProcessSectionRequestId = 0
let keyPersonnelAttendanceErrorScope = ''
let keyPersonnelAttendanceErrorStep: 'workshop' | 'process' | '' = ''

function keyPersonnelAttendanceScopeOf(values: Record<string, string>): string {
  return ['base', 'accountSet', 'department', 'workshop']
    .map((key) => (values[key] || '').trim())
    .join('|')
}

function clearKeyPersonnelAttendanceStepError(
  dashboardCode: string,
  scope: string,
  step: 'workshop' | 'process',
): void {
  if (!keyPersonnelAttendanceErrorScope) return
  const clear = () => {
    const next = { ...copyRecord(filterOptionsError.value) }
    delete next[dashboardCode]
    filterOptionsError.value = next
  }
  if (keyPersonnelAttendanceErrorScope !== scope) {
    // A previous scope's failure no longer describes the current successful range.
    keyPersonnelAttendanceErrorScope = ''
    keyPersonnelAttendanceErrorStep = ''
    clear()
    return
  }
  // Same scope: only the step that failed may clear its own error.
  if (keyPersonnelAttendanceErrorStep !== step) return
  keyPersonnelAttendanceErrorScope = ''
  keyPersonnelAttendanceErrorStep = ''
  clear()
}

const KEY_PERSONNEL_ATTENDANCE_WORKSHOP_TIMEOUT_MS = 20_000

async function loadKeyPersonnelAttendanceWorkshopCascade(
  values: Record<string, string>,
  forceRefresh = false,
): Promise<void> {
  const dashboardCode = 'key_personnel_attendance'
  const accountSet = values.accountSet?.trim()
  const department = values.department?.trim()
  if (!accountSet || !department) return

  const requestId = ++keyPersonnelAttendanceWorkshopRequestId
  const namespace = getAuthCacheNamespace()
  const base = values.base?.trim() || ''
  const requestScope = keyPersonnelAttendanceScopeOf(values)
  keyPersonnelAttendanceWorkshopLoading.value = true

  // The response is only valid for the exact account-set/department scope that requested it.
  // A requestId plus "same dashboard" is not enough when a parent changes while it is in flight.
  const isCurrent = () =>
    getAuthCacheNamespace() === namespace
    && requestId === keyPersonnelAttendanceWorkshopRequestId
    && selectedDashboard.value?.code === dashboardCode
    && showFilterPanel.value
    && (filterValues.value.base?.trim() || '') === base
    && (filterValues.value.accountSet?.trim() || '') === (accountSet || '')
    && (filterValues.value.department?.trim() || '') === (department || '')

  try {
    let workshops: string[] = []
    let timeoutId: ReturnType<typeof setTimeout> | undefined
    const timeoutPromise = new Promise<string[]>((_, reject) => {
      timeoutId = window.setTimeout(
        () => reject(new Error('车间 Oracle 发现超时（20s），请检查 KBN-06 / ZERO_DEFECT 模块与 Oracle 连通性。')),
        KEY_PERSONNEL_ATTENDANCE_WORKSHOP_TIMEOUT_MS,
      )
    })
    try {
      workshops = await Promise.race([
        fetchKeyPersonnelAttendanceWorkshops(accountSet, department, forceRefresh),
        timeoutPromise,
      ])
    } finally {
      if (timeoutId !== undefined) window.clearTimeout(timeoutId)
    }
    if (!isCurrent()) return

    // Only the KBN-08 authorized TBLSEG directory is authoritative here. Falling back to
    // KBN-02/KBN-06 scopes mixed other boards' permissions and workshop sets into this filter.
    filterOptionsMap.value[dashboardCode] = {
      ...(filterOptionsMap.value[dashboardCode] || {}),
      ...getKeyPersonnelAttendanceFilterOptions(values),
      workshop: workshops,
    }
    clearKeyPersonnelAttendanceStepError(dashboardCode, requestScope, 'workshop')
  } catch (error) {
    if (!isCurrent()) return
    console.warn('[KBN-08] Oracle 车间发现失败', error)
    keyPersonnelAttendanceErrorScope = requestScope
    keyPersonnelAttendanceErrorStep = 'workshop'
    filterOptionsError.value = {
      ...copyRecord(filterOptionsError.value),
      [dashboardCode]: toUserFacingFilterError(error),
    }
  } finally {
    if (requestId === keyPersonnelAttendanceWorkshopRequestId) {
      keyPersonnelAttendanceWorkshopLoading.value = false
    }
  }
}

/** 零缺陷筛选：路由目录 + Oracle TBLSS 级联（C# GetDept/GetFac/GetLine）。 */
function getZeroDefectOracleCascadeOptions(): ZeroDefectOracleCascadeOptions {
  return { ...copyRecord(zeroDefectOracleRaw.value), factories: zeroDefectFactories.value }
}

let zeroDefectFactoryRequestId = 0

/** 拉取 KBN-06 自己的账套列表，并据此刷新基地/账套选项。 */
async function loadZeroDefectFactories(): Promise<void> {
  const namespace = getAuthCacheNamespace()
  const dashboardCode = selectedDashboard.value?.code
  if (!isZeroDefectFamilyDashboard(dashboardCode)) return
  if (dashboardCode === 'personnel_qualification') {
    // KBN-07 has its own authorized route catalog; do not call the KBN-06 factories endpoint.
    // Base/account options are derived from the KBN-07 routes (same shape as KBN-06).
    zeroDefectFactories.value = []
    zeroDefectOracleRaw.value = {}
    refreshZeroDefectFamilyRouteFilterOptions(dashboardCode, filterValues.value)
    return
  }
  const requestId = ++zeroDefectFactoryRequestId
  try {
    const factories = await fetchZeroDefectFactories()
    if (getAuthCacheNamespace() !== namespace || requestId !== zeroDefectFactoryRequestId) return
    if (selectedDashboard.value?.code !== dashboardCode) return
    zeroDefectFactories.value = factories
  } catch (error) {
    if (getAuthCacheNamespace() !== namespace || requestId !== zeroDefectFactoryRequestId) return
    console.warn('[KBN-06/07] 账套列表加载失败，退回路由派生选项', error)
    zeroDefectFactories.value = []
  }
  refreshZeroDefectFamilyRouteFilterOptions(dashboardCode, filterValues.value)
}

function clearZeroDefectOracleRaw(fromKey: string): void {
  if (fromKey === 'department') {
    zeroDefectOracleRaw.value = {}
    return
  }
  if (fromKey === 'workshop') {
    zeroDefectOracleRaw.value = {
      workshop: zeroDefectOracleRaw.value.workshop,
    }
    return
  }
  if (fromKey === 'process') {
    zeroDefectOracleRaw.value = {
      workshop: zeroDefectOracleRaw.value.workshop,
      process: zeroDefectOracleRaw.value.process,
    }
  }
}

function refreshZeroDefectFamilyRouteFilterOptions(
  dashboardCode: ZeroDefectFamilyDashboardCode,
  values: Record<string, string> = filterValues.value,
): void {
  const routes = getCachedDashboardRoutes(dashboardCode) as ZeroDefectRouteRecord[]
  filterOptionsMap.value[dashboardCode] = mergeZeroDefectOracleCascade(
    routes,
    values,
    getZeroDefectOracleCascadeOptions(),
  )
}

let zeroDefectFamilySwitchGeneration = 0

async function switchZeroDefectFamilyDashboard(targetRouteName: ZeroDefectFamilyRouteName): Promise<void> {
  if (!confirmedDashboard.value || !isZeroDefectFamilyDashboard(confirmedDashboard.value.code)) return

  const targetCode = zeroDefectFamilyDashboardCode(targetRouteName)
  const targetDashboard = dashboards.value.find((dashboard) => dashboard.code === targetCode)
  if (!targetDashboard) return

  const sourceDashboardCode = confirmedDashboard.value.code
  const generation = ++zeroDefectFamilySwitchGeneration
  const sourceQuery = mergeDashboardSwitchQuery({}, {
    ...copyRecord(confirmedFilterValues.value),
    ...copyRecord(confirmedPreviewQuery.value),
  })
  try {
    // KBN-07 is intentionally not preloaded at Portal startup. Its catalog is
    // required to translate the preserved family filters into a KBN-07 routeId.
    await ensureDashboardRouteCatalog(targetCode)
  } catch (error) {
    console.warn('[KBN-06/KBN-07] Portal 看板切换前路由目录加载失败，继续使用当前筛选上下文', error)
  }
  if (
    generation !== zeroDefectFamilySwitchGeneration
    || confirmedDashboard.value?.code !== sourceDashboardCode
  ) return

  const nextQuery = buildZeroDefectFamilySwitchQuery(
    targetRouteName,
    sourceQuery,
    getZeroDefectOracleCascadeOptions(),
  )
  const nextFilterValues = alignZeroDefectFamilyFilterValues({
    ...copyRecord(confirmedFilterValues.value),
    base: nextQuery.base ?? confirmedFilterValues.value.base ?? '',
    accountSet: nextQuery.accountSet ?? confirmedFilterValues.value.accountSet ?? '',
    department: nextQuery.department ?? confirmedFilterValues.value.department ?? '',
    workshop: nextQuery.workshop ?? confirmedFilterValues.value.workshop ?? '',
    line: nextQuery.line ?? confirmedFilterValues.value.line ?? '',
    process: nextQuery.process ?? confirmedFilterValues.value.process ?? '',
    taktMinutes: nextQuery.taktMinutes ?? confirmedFilterValues.value.taktMinutes ?? '',
  })

  const pathKey = targetDashboard.path.replace(/^\//, '')
  currentDashboardCode.value = pathKey
  currentDashboardPortalCode.value = targetDashboard.code
  currentDashboardComponent.value = dashboardComponentMap[pathKey] || null
  currentFullscreenPath.value = targetDashboard.path
  confirmedPreviewQuery.value = Object.fromEntries(
    Object.entries(nextQuery).filter(([, value]) => String(value ?? '').trim()),
  ) as Record<string, string>
  confirmedFilterValues.value = { ...nextFilterValues }
  confirmedDashboard.value = targetDashboard
  selectedDashboard.value = targetDashboard
  filterValues.value = { ...nextFilterValues }
  refreshZeroDefectFamilyRouteFilterOptions(targetCode, filterValues.value)
  scheduleContainerSizeSync()
}

let zeroDefectOracleRequestId = 0

async function loadZeroDefectOracleCascade(
  triggerKey: string,
  values: Record<string, string>,
): Promise<void> {
  const namespace = getAuthCacheNamespace()
  const requestId = ++zeroDefectOracleRequestId
  const dashboardCode = selectedDashboard.value?.code
  if (!isZeroDefectFamilyDashboard(dashboardCode)) return
  if (dashboardCode === 'personnel_qualification') {
    // Personnel qualification must expand inside its own KBN-07 permission/scope. Calling the
    // KBN-06 TBLSS/TBLSEG navigation made an otherwise enabled KBN-07 unusable for accounts
    // without a KBN-06 grant, and added candidates that could not resolve to a KBN-07 route.
    zeroDefectOracleRaw.value = {}
    refreshZeroDefectFamilyRouteFilterOptions(dashboardCode, filterValues.value)
    return
  }

  const department = values.department?.trim()
  if (!department) return

  const routes = getCachedDashboardRoutes(dashboardCode) as ZeroDefectRouteRecord[]
  // 优先用本看板自己的账套列表（displayName → factoryCode）；拿不到再退回 KBN-02 的历史映射。
  const factoryCode = zeroDefectFactories.value.find(
    (item) => item.displayName.trim() === department,
  )?.factoryCode || resolveZeroDefectFactoryCode(department, routes.map((route) => ({
    routeId: String(route.routeId ?? ''),
    factoryCode: route.factoryCode,
  })))

  try {
    const workshop = values.workshop?.trim()
    const process = values.process?.trim()
    const [workshops, segments, lines] = await Promise.all([
      fetchZeroDefectDepartments(factoryCode),
      workshop ? fetchZeroDefectSegments(factoryCode, workshop) : Promise.resolve([]),
      workshop && process ? fetchZeroDefectLines(factoryCode, workshop, process) : Promise.resolve([]),
    ])

    if (
      getAuthCacheNamespace() !== namespace
      || requestId !== zeroDefectOracleRequestId
      || selectedDashboard.value?.code !== dashboardCode
      || filterValues.value.department?.trim() !== department
      || filterValues.value.workshop?.trim() !== values.workshop?.trim()
      || filterValues.value.process?.trim() !== values.process?.trim()
    ) return

    zeroDefectOracleRaw.value = {
      workshop: workshops,
      process: segments,
      line: lines,
    }
    filterOptionsMap.value[dashboardCode] = mergeZeroDefectOracleCascade(
      routes,
      filterValues.value,
      zeroDefectOracleRaw.value,
    )
  } catch (error) {
    if (getAuthCacheNamespace() !== namespace || requestId !== zeroDefectOracleRequestId) return
    console.warn('[KBN-06] Oracle TBLSS 级联失败，保留路由级选项', error)
    refreshZeroDefectFamilyRouteFilterOptions(dashboardCode, filterValues.value)
  }
}

type WorkOrderSnapshotCascadeOptions = {
  /** 为 true 时请求后端快照；制造部选定后用于加载车间等级联选项（可能触发首次预热）。 */
  fetchIfMissing?: boolean
  /** Manual retry: bypass both shared directory and snapshot caches for this scope. */
  forceRefresh?: boolean
}

async function loadCentralControlFactoryList(
  dashboardCode: 'central_control' | 'packaging_production',
): Promise<void> {
  const namespace = getAuthCacheNamespace()
  if (dashboardCode !== 'central_control') return
  const requestId = ++centralControlFactoryRequestId
  try {
    const factories = await fetchCentralControlFactories()
    if (
      getAuthCacheNamespace() !== namespace
      || requestId !== centralControlFactoryRequestId
      || selectedDashboard.value?.code !== dashboardCode
    ) return
    setCentralControlDiscoveredFactories(factories.map((item) => ({
      bigsscode: item.bigsscode,
      displayName: item.displayName,
    })))
    filterOptionsMap.value[dashboardCode] = {
      ...(filterOptionsMap.value[dashboardCode] || {}),
      ...getRealDashboardFilterOptions(dashboardCode, filterValues.value),
    }
  } catch (error) {
    if (getAuthCacheNamespace() !== namespace || requestId !== centralControlFactoryRequestId) return
    console.warn('[KBN-03] 账套列表加载失败，保留路由级账套选项', error)
    filterOptionsError.value = {
      ...copyRecord(filterOptionsError.value),
      [dashboardCode]: toUserFacingFilterError(error),
    }
  }
}

async function loadCentralControlWorkshopCascade(
  dashboardCode: 'central_control' | 'packaging_production',
  values: Record<string, string>,
): Promise<void> {
  const namespace = getAuthCacheNamespace()
  const accountSet = values.accountSet?.trim()
  // const department = values.department?.trim()
  const base = values.base?.trim()
  const isGeneralCentralControl = dashboardCode === 'central_control'
  // if (!accountSet || (!isGeneralCentralControl && (!base || !department))) return
  if (!accountSet || (!isGeneralCentralControl && !base)) return

  const customer = resolveCentralControlCustomerMode(dashboardCode)
  const requestId = ++centralControlWorkshopRequestId
  const bigsscode = resolveCentralControlBigsscode(
    accountSet,
    // isGeneralCentralControl ? undefined : department,
  )
  const paramGroupCode = centralControlParamGroupCode(dashboardCode)
  const mergeRouteOptions = () => getRealDashboardFilterOptions(dashboardCode, { ...values, customer })

  if (!bigsscode) {
    filterOptionsMap.value[dashboardCode] = {
      ...(filterOptionsMap.value[dashboardCode] || {}),
      ...mergeRouteOptions(),
    }
    return
  }

  filterOptionsMap.value[dashboardCode] = {
    ...(filterOptionsMap.value[dashboardCode] || {}),
    ...mergeRouteOptions(),
    workshop: [],
  }

  const portalCode = dashboardCode === 'packaging_production'
    ? 'CONTROL_CENTER_HMI' as const
    : 'CONTROL_CENTER_GENERAL' as const
  try {
    const discovered = await fetchCentralControlWorkshops(bigsscode, paramGroupCode, portalCode)
    if (
      getAuthCacheNamespace() !== namespace
      || requestId !== centralControlWorkshopRequestId
      || selectedDashboard.value?.code !== dashboardCode
      || filterValues.value.accountSet?.trim() !== accountSet
      // || (!isGeneralCentralControl && filterValues.value.department?.trim() !== department)
    ) return

    setCentralControlDiscoveredWorkshops(bigsscode, paramGroupCode, discovered, portalCode)
    const routeOptions = mergeRouteOptions()
    const discoveredWorkshops = [...new Set(
      discovered.map((item) => item.paramCode?.trim()).filter(Boolean),
    )]
    const workshops = discoveredWorkshops.length > 0
      ? discoveredWorkshops
      : (routeOptions.workshop ?? [])

    filterOptionsMap.value[dashboardCode] = {
      ...(filterOptionsMap.value[dashboardCode] || {}),
      ...routeOptions,
      workshop: workshops,
    }
  } catch (error) {
    if (getAuthCacheNamespace() !== namespace || requestId !== centralControlWorkshopRequestId) return
    console.warn('[KBN-03] Oracle 车间发现失败，保留路由级车间选项', error)
    const routeOptions = mergeRouteOptions()
    if (routeOptions.workshop?.length) {
      filterOptionsMap.value[dashboardCode] = {
        ...(filterOptionsMap.value[dashboardCode] || {}),
        ...routeOptions,
      }
    }
    filterOptionsError.value = {
      ...copyRecord(filterOptionsError.value),
      [dashboardCode]: toUserFacingFilterError(error),
    }
  }
}

function setWorkOrderSnapshotPanelState(
  dashboardCode: string,
  state: { loading?: boolean; hint?: string | null },
): void {
  if (state.loading !== undefined) {
    workOrderSnapshotLoading.value = {
      ...copyRecord(workOrderSnapshotLoading.value),
      [dashboardCode]: state.loading,
    }
  }
  if (state.hint !== undefined) {
    workOrderSnapshotHint.value = {
      ...copyRecord(workOrderSnapshotHint.value),
      [dashboardCode]: state.hint,
    }
  }
}

function waitForPortalSnapshotRetry(
  delayMs: number,
  isCurrent: () => boolean,
  signal: AbortSignal,
): Promise<boolean> {
  return waitForBrowserSafeTimeout(delayMs, signal, {
    isCancelled: () => !isCurrent(),
  })
}

async function fetchPortalSnapshotWithRetry(
  dashboardCode: string,
  routeId: string,
  isCurrent: () => boolean,
  queryParams?: Record<string, string | undefined>,
): Promise<DashboardSnapshotResult<unknown> | null> {
  const signal = replacePortalSnapshotRetrySignal()
  let retryStartedAtMs: number | null = null
  let retryCount = 0
  const fetchOptions = queryParams && Object.keys(queryParams).length > 0 ? { queryParams } : {}

  try {
    while (true) {
      if (signal.aborted || !isCurrent()) return null
      const response = await fetchDashboardSnapshot<unknown>(dashboardCode, routeId, { ...fetchOptions, signal })
      if (signal.aborted || !isCurrent()) return null
      if (response.data !== null || !response.error || !isSnapshotRetryable(response.error)) return response

      retryStartedAtMs ??= Date.now()
      const nowMs = Date.now()
      if (snapshotRetryBudgetExpired(retryStartedAtMs, nowMs)) return response
      const retryDelayMs = snapshotRetryDelayMs(response.error, retryCount)
      const elapsedMs = Math.max(0, nowMs - retryStartedAtMs)
      const remainingMs = Math.max(0, DEFAULT_SNAPSHOT_RETRY_BUDGET_MS - elapsedMs)
      const completed = await waitForPortalSnapshotRetry(
        Math.min(retryDelayMs, remainingMs),
        isCurrent,
        signal,
      )
      if (!completed || signal.aborted || !isCurrent()) return null
      if (snapshotRetryBudgetExpired(retryStartedAtMs, Date.now())) return response
      retryCount += 1
    }
  } finally {
    if (portalSnapshotRetryController?.signal === signal) {
      portalSnapshotRetryController = null
    }
  }
}

async function fetchWorkOrderSnapshotPayloadForRoute(
  dashboardCode: string,
  snapshotRouteId: string,
  _requestId: number,
): Promise<unknown | null> {
  const namespace = getAuthCacheNamespace()
  const key = JSON.stringify([namespace, dashboardCode, snapshotRouteId])
  const pending = workOrderSnapshotPending.get(key)
  if (pending) return pending
  // The account snapshot covers all its workshops. Switching workshops on that
  // same route shares transport; only the latest cascade may publish its options.
  const isCurrent = () => getAuthCacheNamespace() === namespace
    && showFilterPanel.value
    && selectedDashboard.value?.code === dashboardCode
    && resolveWorkOrderSnapshotRouteId(dashboardCode, filterValues.value) === snapshotRouteId
  const task = (async () => {
    const response = await fetchPortalSnapshotWithRetry(
      'WORK_ORDER_WIP_GENERAL', snapshotRouteId, isCurrent,
    )
    if (!response || !isCurrent()) return null
    if (!response.data) {
      if (isSnapshotRetryable(response.error ?? null)) {
        throw new Error('在制工单数据仍在准备中，请稍后重试。')
      }
      throw new Error('在制工单数据暂时不可用，请稍后重试。')
    }
    return response.data
  })()
  workOrderSnapshotPending.set(key, task)
  try {
    return await task
  } finally {
    if (workOrderSnapshotPending.get(key) === task) workOrderSnapshotPending.delete(key)
  }
}

function isRegisteredLineSnapshotDashboard(code?: string | null): boolean {
  return code === 'key_personnel_attendance'
}

function resolveWorkOrderSnapshotRouteId(dashboardCode: string, values: Record<string, string>): string | null {
  if (dashboardCode === 'key_personnel_attendance') {
    return getWorkOrderWipRouteId(toKeyPersonnelAttendanceWorkOrderQuery(values))
  }
  return getRealDashboardRouteId(dashboardCode, values)
}

function intersectRegisteredLineSnapshotOptions(
  dashboardCode: string,
  snapshotOptions: Record<string, string[]>,
  values: Record<string, string>,
): Record<string, string[]> {
  if (!isRegisteredLineSnapshotDashboard(dashboardCode)) return snapshotOptions
  const registeredLines = getRealDashboardFilterOptions(dashboardCode, values).line || []
  const snapshotLines = snapshotOptions.line || []
  const intersect = dashboardCode === 'personnel_qualification'
    ? intersectPersonnelQualificationLineOptions(registeredLines, snapshotLines)
    : intersectZeroDefectLineOptions(registeredLines, snapshotLines)
  return {
    ...snapshotOptions,
    line: intersect,
  }
}

function isWorkOrderSnapshotDashboard(code?: string | null): boolean {
  return isWorkOrderFilterDashboard(code)
    || isAssemblyLineDashboard(code)
    || isRegisteredLineSnapshotDashboard(code)
}

const PERSONNEL_QUALIFICATION_SNAPSHOT_UNION_KEYS = new Set([
  'workshop',
  'process',
  'line',
])

function mergeRouteAndSnapshotFilterOptions(
  routeOptions: Record<string, string[]>,
  snapshotOptions: Record<string, string[]>,
  unionKeys: Set<string> = PERSONNEL_QUALIFICATION_SNAPSHOT_UNION_KEYS,
): Record<string, string[]> {
  const merged: Record<string, string[]> = {}
  for (const [key, values] of Object.entries(routeOptions)) {
    if (Array.isArray(values) && values.length > 0) merged[key] = values
  }
  for (const [key, values] of Object.entries(snapshotOptions)) {
    if (!Array.isArray(values) || values.length === 0) continue
    if (unionKeys.has(key) && merged[key]?.length) {
      merged[key] = [...new Set([...merged[key], ...values])]
    } else {
      merged[key] = values
    }
  }
  return merged
}

function applyWorkOrderSnapshotFilterOptions(
  dashboardCode: string,
  values: Record<string, string>,
  snapshotRouteId: string,
  snapshotQuery: Record<string, unknown>,
  routeOptions: Record<string, string[]>,
  snapshotPayload: unknown,
): void {
  const snapshotOptions = intersectRegisteredLineSnapshotOptions(
    dashboardCode,
    mapAssemblyLineSnapshotOptions(
      dashboardCode,
      cascadeWorkOrderSnapshotFilterOptions(snapshotPayload, snapshotQuery, {
        allowProjectWithoutLine: dashboardCode === 'work_order_query',
      }),
    ) as Record<string, string[]>,
    values,
  )
  const current = filterOptionsMap.value[dashboardCode] as Record<string, string[] | undefined> | undefined
  const merged = mergeRouteAndSnapshotFilterOptions(
    routeOptions,
    snapshotOptions as Record<string, string[]>,
    dashboardCode === 'key_personnel_attendance'
      ? KEY_PERSONNEL_ATTENDANCE_SNAPSHOT_UNION_KEYS
      : PERSONNEL_QUALIFICATION_SNAPSHOT_UNION_KEYS,
  )
  if ((!merged.workshop || merged.workshop.length === 0) && Array.isArray(current?.workshop) && current.workshop.length > 0) {
    merged.workshop = current.workshop
  }
  filterOptionsMap.value[dashboardCode] = merged
}

async function loadWorkOrderWorkshopSegments(
  dashboardCode: string,
  snapshotRouteId: string,
  requestId: number,
  values: Record<string, string>,
  routeOptions: Record<string, string[]>,
  snapshotQuery: Record<string, unknown>,
): Promise<void> {
  if (dashboardCode === 'key_personnel_attendance') return
  const isKbn02 = dashboardCode === 'work_order_query'
  const namespace = getAuthCacheNamespace()
  const isCurrent = () => getAuthCacheNamespace() === namespace
    && requestId === workOrderSnapshotCascadeRequestId
    && selectedDashboard.value?.code === dashboardCode
    && (!isKbn02 || showFilterPanel.value)
    && resolveWorkOrderSnapshotRouteId(dashboardCode, filterValues.value) === snapshotRouteId
  const controller = isKbn02 ? new AbortController() : null
  if (controller) {
    cancelWorkOrderSegments()
    workOrderSegmentsController = controller
    clearFilterOptionsError(dashboardCode)
  }
  setWorkOrderSnapshotPanelState(dashboardCode, {
    loading: true,
    hint: isKbn02 ? '正在加载车间列表…' : '正在从 Oracle 加载车间列表（TBLSEG，无需等待全量快照）…',
  })
  try {
    let segments = isKbn02 ? undefined : workOrderSegmentsCache.get(snapshotRouteId)
    if (!segments) {
      segments = controller
        ? await fetchWorkOrderWipSegmentsWithRetry(snapshotRouteId, { signal: controller.signal })
        : await fetchWorkOrderWipSegments(snapshotRouteId)
      if (!isCurrent() || controller?.signal.aborted) return
      workOrderSegmentsCache.set(snapshotRouteId, segments)
    }
    if (!isCurrent() || controller?.signal.aborted) return

    const segmentPayload = { segments, rows: [] }
    const snapshotOptions = intersectRegisteredLineSnapshotOptions(
      dashboardCode,
      mapAssemblyLineSnapshotOptions(
        dashboardCode,
        cascadeWorkOrderSnapshotFilterOptions(segmentPayload, snapshotQuery, {
          allowProjectWithoutLine: dashboardCode === 'work_order_query',
        }),
      ) as Record<string, string[]>,
      values,
    )
    const currentOptions = filterOptionsMap.value[dashboardCode] as Record<string, string[]> | undefined
    const workshops = isKbn02 ? (snapshotOptions.workshop || []) : (snapshotOptions.workshop?.length ?? 0) > 0
      ? snapshotOptions.workshop
      : (currentOptions?.workshop || [])
    filterOptionsMap.value[dashboardCode] = mergeRouteAndSnapshotFilterOptions(
      routeOptions,
      {
        ...(currentOptions || {}),
        workshop: workshops,
      } as Record<string, string[]>,
    )
    if (isKbn02) clearFilterOptionsError(dashboardCode)
    setWorkOrderSnapshotPanelState(dashboardCode, { hint: null })
  } catch (error) {
    if (!isCurrent() || controller?.signal.aborted || (error as { code?: string })?.code === 'LOAD_CANCELLED') return
    console.warn('[KBN-02] 车间发现失败', error)
    const hint = isKbn02 ? workOrderSegmentErrorHint(error) : toUserFacingFilterError(error)
    if (isKbn02) filterOptionsError.value[dashboardCode] = hint
    setWorkOrderSnapshotPanelState(dashboardCode, {
      hint,
    })
  } finally {
    if (workOrderSegmentsController === controller) workOrderSegmentsController = null
    if (isCurrent()) {
      setWorkOrderSnapshotPanelState(dashboardCode, { loading: false })
    }
  }
}

function prefetchWorkOrderSnapshotInBackground(
  dashboardCode: string,
  snapshotRouteId: string,
  requestId: number,
  values: Record<string, string>,
  routeOptions: Record<string, string[]>,
  snapshotQuery: Record<string, unknown>,
): void {
  const namespace = getAuthCacheNamespace()
  const isCurrent = () => requestId === workOrderSnapshotCascadeRequestId
    && getAuthCacheNamespace() === namespace
    && selectedDashboard.value?.code === dashboardCode
    && showFilterPanel.value
    && resolveWorkOrderSnapshotRouteId(dashboardCode, filterValues.value) === snapshotRouteId
  if (dashboardCode === 'work_order_query') {
    setWorkOrderSnapshotPanelState(dashboardCode, { loading: true, hint: '正在加载当前车间的筛选数据…' })
  }
  void (async () => {
    try {
      const snapshotPayload = await fetchWorkOrderSnapshotPayloadForRoute(
        dashboardCode, snapshotRouteId, requestId,
      )
      if (!snapshotPayload || !isCurrent()) return
      workOrderSnapshotCache.set(snapshotRouteId, snapshotPayload)
      applyWorkOrderSnapshotFilterOptions(
        dashboardCode, values, snapshotRouteId, snapshotQuery, routeOptions, snapshotPayload,
      )
      setWorkOrderSnapshotPanelState(dashboardCode, { hint: null })
      if (dashboardCode === 'work_order_query') clearFilterOptionsError(dashboardCode)
    } catch (error) {
      if (!isCurrent()) return
      const hint = toUserFacingFilterError(error)
      setWorkOrderSnapshotPanelState(dashboardCode, { hint })
      if (dashboardCode === 'work_order_query') filterOptionsError.value[dashboardCode] = hint
    } finally {
      if (isCurrent()) setWorkOrderSnapshotPanelState(dashboardCode, { loading: false })
    }
  })()
}

async function loadWorkOrderSnapshotCascade(
  changedKey: string,
  values: Record<string, string>,
  options: WorkOrderSnapshotCascadeOptions = {},
): Promise<void> {
  const fetchIfMissing = options.fetchIfMissing === true
  const dashboardCode = selectedDashboard.value?.code
  if (!dashboardCode || !isWorkOrderSnapshotDashboard(dashboardCode)) return

  // A successor owns the panel even when its selection no longer resolves a route.
  const requestId = ++workOrderSnapshotCascadeRequestId
  cancelWorkOrderSegments()
  setWorkOrderSnapshotPanelState(dashboardCode, { loading: false, hint: null })
  if (dashboardCode === 'work_order_query') clearFilterOptionsError(dashboardCode)

  const snapshotQuery = toWorkOrderSnapshotQuery(dashboardCode, values)
  const routeOptions = dashboardCode === 'key_personnel_attendance'
    ? getKeyPersonnelAttendanceFilterOptions(values)
    : getRealDashboardFilterOptions(dashboardCode, values)
  const snapshotRouteId = resolveWorkOrderSnapshotRouteId(dashboardCode, values)
  const accountCascadeKey = dashboardCode === 'key_personnel_attendance' ? 'accountSet' : 'department'
  const emptySnapshotOptions = mapAssemblyLineSnapshotOptions(
    dashboardCode,
    emptyWorkOrderSnapshotFilterOptions(),
  )

  if (!snapshotRouteId) {
    filterOptionsMap.value[dashboardCode] = mergeRouteAndSnapshotFilterOptions(
      routeOptions as Record<string, string[]>,
      emptySnapshotOptions as Record<string, string[]>,
    )
    return
  }

  const unionKeys = dashboardCode === 'key_personnel_attendance'
    ? KEY_PERSONNEL_ATTENDANCE_SNAPSHOT_UNION_KEYS
    : PERSONNEL_QUALIFICATION_SNAPSHOT_UNION_KEYS
  const workshopDiscoveryKeys = dashboardCode === 'key_personnel_attendance'
    ? new Set<string>()
    : new Set(['base', accountCascadeKey])

  if (changedKey === 'base' || changedKey === accountCascadeKey) {
    filterOptionsMap.value[dashboardCode] = mergeRouteAndSnapshotFilterOptions(
      routeOptions as Record<string, string[]>,
      emptySnapshotOptions as Record<string, string[]>,
      unionKeys,
    )
  }

  const snapshotPayload = workOrderSnapshotCache.get(snapshotRouteId)
  if (workshopDiscoveryKeys.has(changedKey) && fetchIfMissing) {
    void loadWorkOrderWorkshopSegments(
      dashboardCode,
      snapshotRouteId,
      requestId,
      values,
      routeOptions as Record<string, string[]>,
      snapshotQuery,
    )
  }

  // KBN-02 的车间来自轻量 TBLSEG 目录；制程段/线体/项目等下游候选只存在于快照行。
  // 只在用户真正选定车间后预取完整快照，既补齐下游级联，又保留账套选择不拉全量快照的既有约束。
  const needsFullSnapshot = dashboardCode !== 'work_order_query' || changedKey === 'workshop'
  if (!snapshotPayload && fetchIfMissing && needsFullSnapshot) {
    prefetchWorkOrderSnapshotInBackground(
      dashboardCode,
      snapshotRouteId,
      requestId,
      values,
      routeOptions as Record<string, string[]>,
      snapshotQuery,
    )
  }

  if (!snapshotPayload) {
    // 车间列表可能已由 TBLSEG 发现写入；快照未就绪时不要用空 workshop 覆盖。
    return
  }

  if (
    requestId !== workOrderSnapshotCascadeRequestId
    || selectedDashboard.value?.code !== dashboardCode
    || resolveWorkOrderSnapshotRouteId(dashboardCode, filterValues.value) !== snapshotRouteId
  ) return
  applyWorkOrderSnapshotFilterOptions(
    dashboardCode,
    values,
    snapshotRouteId,
    snapshotQuery,
    routeOptions as Record<string, string[]>,
    snapshotPayload,
  )
}

async function fetchHmiWorkOrderSnapshotPayloadForRoute(
  dashboardCode: string,
  routeId: string,
  requestId: number,
  values: Record<string, string>,
): Promise<unknown | null> {
  const routes = getCachedDashboardRoutes(dashboardCode) as HmiWorkOrderRouteRecord[]
  const source = resolveHmiWorkOrderSourceSelection(routes, values)
  const queryParams = source
    ? {
      bigsscode: source.bigsscode,
      SSCODE: source.sscode,
      process: source.processName,
    }
    : undefined
  const isCurrent = () => {
    if (requestId !== hmiWorkOrderSnapshotCascadeRequestId) return false
    if (selectedDashboard.value?.code !== dashboardCode) return false
    if (getRealDashboardRouteId(dashboardCode, filterValues.value) !== routeId) return false
    if (!source) return false
    const currentSource = resolveHmiWorkOrderSourceSelection(
      getCachedDashboardRoutes(dashboardCode) as HmiWorkOrderRouteRecord[],
      filterValues.value,
    )
    return currentSource?.bigsscode === source.bigsscode
      && currentSource?.sscode === source.sscode
      && currentSource?.processName === source.processName
  }
  const response = await fetchPortalSnapshotWithRetry(
    'HMI_WORK_ORDER_WIP',
    routeId,
    isCurrent,
    queryParams,
  )
  if (!response) return null
  if (!response?.data) {
    const code = response.error?.code
    if (isHmiWorkOrderTerminalErrorCode(code)) {
      throw new Error(formatHmiWorkOrderTerminalError(code))
    }
    throw new Error('HMI 在制工单数据暂时不可用，请稍后重试。')
  }
  return response.data
}

function hmiWorkOrderSnapshotCacheKey(
  dashboardCode: string,
  routeId: string,
  values: Record<string, string>,
): string {
  const source = resolveHmiWorkOrderSourceSelection(
    getCachedDashboardRoutes(dashboardCode) as HmiWorkOrderRouteRecord[],
    values,
  )
  const sourceKey = source
    ? [source.bigsscode, source.sscode, source.processName].map((value) => encodeURIComponent(value)).join('|')
    : 'unscoped'
  return `${dashboardCode}|${encodeURIComponent(routeId)}|${sourceKey}`
}

/** C# HMI cascade: FACCODE/account-set -> TBLSYSPARAM(zkkbsscode), with no snapshot fallback. */
async function loadHmiWorkOrderDiscoveryCascade(
  values: Record<string, string>,
): Promise<void> {
  const dashboardCode = selectedDashboard.value?.code
  if (!dashboardCode || !isHmiWorkOrderFilterDashboard(dashboardCode)) return
  const routes = getCachedDashboardRoutes(dashboardCode) as HmiWorkOrderRouteRecord[]
  const factoryCode = resolveHmiWorkOrderFactoryCode(routes, values)
  const discoveryRouteIds = resolveHmiWorkOrderDiscoveryRouteIds(routes, values)
  const requestId = ++hmiWorkOrderDiscoveryRequestId
  clearHmiWorkOrderDiscovery()
  filterOptionsError.value = { ...copyRecord(filterOptionsError.value) }
  delete filterOptionsError.value[dashboardCode]
  filterOptionsMap.value[dashboardCode] = {
    ...(filterOptionsMap.value[dashboardCode] || {}),
    ...getRealDashboardFilterOptions(dashboardCode, values),
    workshop: [],
    processSection: [],
  }
  if (!factoryCode || discoveryRouteIds.length === 0) return

  workOrderSnapshotLoading.value[dashboardCode] = true
  try {
    // discovery 是工厂级目录；某制程段事实暂不可用时换同厂其它路由，避免筛选面板被单变体卡死。
    const discovered = await fetchHmiWorkOrderDiscoveryWithFallback(discoveryRouteIds)
    if (
      requestId !== hmiWorkOrderDiscoveryRequestId
      || selectedDashboard.value?.code !== dashboardCode
      || filterValues.value.base?.trim() !== values.base?.trim()
      || filterValues.value.department?.trim() !== values.department?.trim()
    ) return
    setHmiWorkOrderDiscovery(factoryCode, discovered)
    filterOptionsMap.value[dashboardCode] = {
      ...(filterOptionsMap.value[dashboardCode] || {}),
      ...getRealDashboardFilterOptions(dashboardCode, values),
      workshop: cascadeHmiWorkOrderWorkshopOptions(routes, values),
      processSection: resolveHmiWorkOrderProcessSectionOptions(routes, values),
    }
  } catch (error) {
    if (requestId !== hmiWorkOrderDiscoveryRequestId) return
    filterOptionsError.value = {
      ...copyRecord(filterOptionsError.value),
      [dashboardCode]: toUserFacingFilterError(error),
    }
    filterOptionsMap.value[dashboardCode] = {
      ...(filterOptionsMap.value[dashboardCode] || {}),
      workshop: [],
      processSection: [],
    }
  } finally {
    if (requestId === hmiWorkOrderDiscoveryRequestId) {
      workOrderSnapshotLoading.value[dashboardCode] = false
    }
  }
}

function mergeHmiWorkOrderRouteAndWorkshopOptions(
  dashboardCode: string,
  values: Record<string, string>,
): void {
  const routes = getCachedDashboardRoutes(dashboardCode)
  const typedRoutes = routes as HmiWorkOrderRouteRecord[]
  const routeOptions = getRealDashboardFilterOptions(dashboardCode, values)
  const emptySnapshotOptions = emptyHmiWorkOrderSnapshotFilterOptions()
  const workshops = cascadeHmiWorkOrderWorkshopOptions(typedRoutes, values)
  const workshopRouteIds = values.workshop?.trim()
    ? resolveHmiWorkOrderRouteIdsForWorkshop(typedRoutes, values)
    : undefined
  const processSection = resolveHmiWorkOrderProcessSectionOptions(typedRoutes, values, workshopRouteIds)
  filterOptionsMap.value[dashboardCode] = {
    ...emptySnapshotOptions,
    ...routeOptions,
    workshop: workshops,
    processSection,
    // `line` / `project` 是快照级键，默认保留上一次的候选；
    // 但 `line` 另有 route/discovery 来源（`resolveHmiWorkOrderLineOptions`，
    // 按**当前车间 + 制程段**算出），它优先于残留值（后端预热时也能选线体）。
    line: (routeOptions.line?.length ?? 0) > 0
      ? routeOptions.line
      : (filterOptionsMap.value[dashboardCode]?.line ?? []),
    project: filterOptionsMap.value[dashboardCode]?.project ?? [],
  }
}

async function loadHmiWorkOrderSnapshotCascade(
  changedKey: string,
  values: Record<string, string>,
  options: WorkOrderSnapshotCascadeOptions = {},
): Promise<void> {
  const fetchIfMissing = options.fetchIfMissing === true
  const dashboardCode = selectedDashboard.value?.code
  if (!dashboardCode || !isHmiWorkOrderFilterDashboard(dashboardCode)) return

  const routeOptions = getRealDashboardFilterOptions(dashboardCode, values)
  let routeId = getRealDashboardRouteId(dashboardCode, values)
  const emptySnapshotOptions = emptyHmiWorkOrderSnapshotFilterOptions()
  const requestId = ++hmiWorkOrderSnapshotCascadeRequestId
  clearFilterOptionsError(dashboardCode)
  let source = resolveHmiWorkOrderSourceSelection(
    getCachedDashboardRoutes(dashboardCode) as HmiWorkOrderRouteRecord[],
    values,
  )
  let snapshotQuery = source
    ? {
      ...values,
      bigsscode: source.bigsscode,
      SSCODE: source.sscode,
      process: source.processName,
    }
    : values

  if (changedKey === 'base' || changedKey === 'department') {
    await loadHmiWorkOrderDiscoveryCascade(values)
    if (requestId !== hmiWorkOrderSnapshotCascadeRequestId) return
    mergeHmiWorkOrderRouteAndWorkshopOptions(dashboardCode, values)
    // Discovery supplies the PARAMCODE/PARAMALIAS pair used by C# to resolve
    // the workshop. Re-evaluate a restored full selection after that await;
    // resolving before discovery would permanently skip its snapshot load.
    routeId = getRealDashboardRouteId(dashboardCode, values)
    source = resolveHmiWorkOrderSourceSelection(
      getCachedDashboardRoutes(dashboardCode) as HmiWorkOrderRouteRecord[],
      values,
    )
    snapshotQuery = source
      ? {
        ...values,
        bigsscode: source.bigsscode,
        SSCODE: source.sscode,
        process: source.processName,
      }
      : values
  } else {
    // `emptySnapshotOptions` 清的是**快照行级**候选（防上一档残留），
    // 但 `routeOptions.line` 是按当前 车间+制程段 算出的 discovery 线体清单，要保住。
    const routeLine = routeOptions.line ?? []
    filterOptionsMap.value[dashboardCode] = {
      ...(filterOptionsMap.value[dashboardCode] || {}),
      ...routeOptions,
      ...emptySnapshotOptions,
      ...(routeLine.length > 0 ? { line: routeLine } : {}),
    }
  }

  if (!routeId) return

  const selectedRoute = getCachedDashboardRoutes(dashboardCode)
    .find((route) => route.routeId === routeId) as HmiWorkOrderRouteRecord | undefined
  if (selectedRoute && !isHmiWorkOrderOracleLiveRoute(selectedRoute)) {
    // Keep an unrecognized route variant fail-closed. Registered PRE_ASSEMBLY,
    // ASSEMBLY, PACKAGING and SMT routes are admitted by the capability helper;
    // a known unsupported route must not enter a snapshot retry loop.
    mergeHmiWorkOrderRouteAndWorkshopOptions(dashboardCode, values)
    return
  }

  const snapshotCacheKey = hmiWorkOrderSnapshotCacheKey(dashboardCode, routeId, values)
  let snapshotPayload = hmiWorkOrderSnapshotCache.get(snapshotCacheKey)
  if (!snapshotPayload && fetchIfMissing) {
    try {
      snapshotPayload = await fetchHmiWorkOrderSnapshotPayloadForRoute(dashboardCode, routeId, requestId, values)
      if (snapshotPayload) {
        hmiWorkOrderSnapshotCache.set(snapshotCacheKey, snapshotPayload)
      }
    } catch (error) {
      if (
        requestId !== hmiWorkOrderSnapshotCascadeRequestId
        || getRealDashboardRouteId(dashboardCode, filterValues.value) !== routeId
      ) return
      console.warn('[KBN-13] 快照级联筛选加载失败', error)
      filterOptionsError.value = {
        ...copyRecord(filterOptionsError.value),
        [dashboardCode]: toUserFacingFilterError(error),
      }
      mergeHmiWorkOrderRouteAndWorkshopOptions(dashboardCode, values)
      return
    }
  }

  if (!snapshotPayload) return

  const snapshotOptions = cascadeHmiWorkOrderSnapshotFilterOptions(snapshotPayload, snapshotQuery)
  if (
    requestId !== hmiWorkOrderSnapshotCascadeRequestId
    || selectedDashboard.value?.code !== dashboardCode
    || getRealDashboardRouteId(dashboardCode, filterValues.value) !== routeId
  ) return
  filterOptionsMap.value[dashboardCode] = {
    ...(filterOptionsMap.value[dashboardCode] || {}),
    ...routeOptions,
    ...snapshotOptions,
    workshop: filterOptionsMap.value[dashboardCode]?.workshop ?? [],
    processSection: filterOptionsMap.value[dashboardCode]?.processSection ?? [],
  }
}

const REAL_CASCADE_FIELDS: Record<string, readonly string[]> = {
  feeder_maintenance: ['base', 'department', 'workshop', 'line'],
  stencil_status: ['base', 'accountSet', 'workshop', 'line'],
  board_test_status: ['base', 'department', 'majorLine', 'workshop', 'line', 'positionResource', 'process'],
  smt_material_deduction: ['base', 'department', 'lineCode', 'track'],
  central_control: ['base', 'accountSet', 'workshop'],
  packaging_production: ['base', 'accountSet', /* 'department', */ 'workshop'],
  work_order_query: [
    'base',
    'department',
    'workshop',
    'processSection',
    'line',
    'project',
    'workOrder',
    'leader',
    'partNumber',
  ],
  assembly_work_order: ['base', 'department', 'workshop', 'processSection', 'line', 'project'],
  equipment_maintenance: ['base', 'department', 'processSection', 'line'],
  motherboard_repair: ['base', 'department', 'workshop', 'customerType', 'project'],
  smt_repair_workorder: ['base', 'department', 'workshop'],
  production_process_wip: ['base', 'department', 'workshop', 'processSection', 'line'],
  zero_defect: [...ZERO_DEFECT_FILTER_CASCADE],
  key_personnel_attendance: ['base', 'accountSet', 'department', 'workshop', 'processSection'],
  personnel_qualification: [...ZERO_DEFECT_FILTER_CASCADE],
}

const KEY_PERSONNEL_ATTENDANCE_SNAPSHOT_UNION_KEYS = new Set([
  'workshop',
  'processSection',
])

async function loadKeyPersonnelAttendanceSnapshotCascade(
  changedKey: string,
  values: Record<string, string>,
  options: WorkOrderSnapshotCascadeOptions = {},
): Promise<void> {
  const dashboardCode = 'key_personnel_attendance'
  const routes = getCachedDashboardRoutes(dashboardCode)
  if (routes.length > 0) {
    filterValues.value = {
      ...copyRecord(filterValues.value),
      // 同 handlePanelUpdateFieldValue：目录可能是在上一级条件下算好的，
      // 不能因此把用户刚选中的基地/账套改掉或清掉。
      ...syncKeyPersonnelAttendanceFilterValues(
        routes,
        values,
        cascadeKeysUpToChangedKey(dashboardCode, changedKey),
      ),
    }
  }
  refreshKeyPersonnelAttendanceRouteFilterOptions(filterValues.value)
  // The date is a read-only view of the resolved route's business date, not a filter input.
  // AUTO routes declare no configured date; their actual date comes from the snapshot scope,
  // so a scope change must clear the previous scope's date until that snapshot arrives.
  const businessDateLabel = resolveKeyPersonnelAttendanceBusinessDateLabel(routes, filterValues.value)
  if (businessDateLabel) {
    if (filterValues.value.date !== businessDateLabel) {
      filterValues.value = { ...copyRecord(filterValues.value), date: businessDateLabel }
    }
  } else if (
    filterValues.value.date?.trim()
    && ['base', 'accountSet', 'department', 'workshop'].includes(changedKey)
  ) {
    filterValues.value = { ...copyRecord(filterValues.value), date: '' }
  }
  if (changedKey === 'base' || changedKey === 'accountSet') {
    await loadKeyPersonnelAttendanceOracleCascade(
      changedKey, filterValues.value, options.forceRefresh === true)
  }
  if (filterValues.value.accountSet?.trim() && filterValues.value.department?.trim()) {
    const shouldLoadWorkshops = changedKey === 'department'
      || (changedKey === 'accountSet' && filterValues.value.department?.trim())
    if (shouldLoadWorkshops) {
      await loadKeyPersonnelAttendanceWorkshopCascade(
        filterValues.value, options.forceRefresh === true)
    }
  }
  if (dashboardCode !== 'key_personnel_attendance') {
    await loadWorkOrderSnapshotCascade(changedKey, filterValues.value, options)
  } else {
    const kbn08RouteId = getRealDashboardRouteId(dashboardCode, filterValues.value)
    const shouldLoadProcessSections = Boolean(kbn08RouteId) && (
      changedKey === 'department'
      || changedKey === 'accountSet'
      || changedKey === 'workshop'
      || (changedKey === 'base' && filterValues.value.accountSet?.trim())
      || options.fetchIfMissing === true
    )
    if (shouldLoadProcessSections) {
      await loadKeyPersonnelAttendanceProcessSectionCascade(
        filterValues.value, options.forceRefresh === true)
    }
  }

  // 快照级联合并可能覆盖 filterOptionsMap；再次并入 Oracle 制造部。
  const oracleDepartments = keyPersonnelAttendanceOracleRaw.value.department
  if (oracleDepartments?.length) {
    const current = filterOptionsMap.value[dashboardCode] || {}
    const scopedProcessSections = current.processSection
    filterOptionsMap.value[dashboardCode] = {
      ...current,
      ...getKeyPersonnelAttendanceFilterOptions(filterValues.value),
      // Keep the workshop-scoped snapshot list; route options must not widen it again.
      ...(Array.isArray(scopedProcessSections) ? { processSection: scopedProcessSections } : {}),
    }
  }
}

async function loadKeyPersonnelAttendanceProcessSectionCascade(
  values: Record<string, string>,
  forceRefresh = false,
): Promise<void> {
  const dashboardCode = 'key_personnel_attendance'
  const kbn08RouteId = getRealDashboardRouteId(dashboardCode, values)
  if (!kbn08RouteId) return

  const namespace = getAuthCacheNamespace()
  const requestId = ++keyPersonnelAttendanceProcessSectionRequestId
  const workshop = values.workshop?.trim() || ''
  const requestScope = keyPersonnelAttendanceScopeOf(values)
  const isCurrent = () =>
    getAuthCacheNamespace() === namespace
    && requestId === keyPersonnelAttendanceProcessSectionRequestId
    && selectedDashboard.value?.code === dashboardCode
    && getRealDashboardRouteId(dashboardCode, filterValues.value) === kbn08RouteId
    && (filterValues.value.workshop?.trim() || '') === workshop

  try {
    // A 202 / DATA_WARMING_UP response means the snapshot is still being prepared. Treating it
    // as an empty line list would wipe the workshop's process sections and the user's selection.
    const warmingStartedAt = Date.now()
    let snapshot: Awaited<ReturnType<typeof fetchKeyPersonnelAttendanceSnapshot>>
    for (;;) {
      snapshot = await fetchKeyPersonnelAttendanceSnapshot(
        { routeId: kbn08RouteId },
        forceRefresh ? { bypassCache: true } : {},
      )
      if (!isCurrent()) return
      const warming = snapshot.status === 202
        || snapshot.error?.code === 'DATA_WARMING_UP'
      if (!warming) break
      if (Date.now() - warmingStartedAt >= 20_000) {
        throw Object.assign(new Error('数据准备中，请稍后重试'), {
          code: 'DATA_WARMING_UP',
          state: 'SYNCING',
        })
      }
      const delayMs = Math.min(Math.max(snapshot.error?.retryAfterMs ?? 2000, 1000), 10_000)
      await new Promise<void>((resolve) => { window.setTimeout(resolve, delayMs) })
      if (!isCurrent()) return
    }
    if (!snapshot.data) {
      if (snapshot.error?.code === 'LOAD_CANCELLED') return
      throw new Error(snapshot.error?.message || '获取关键岗位人员快照失败')
    }
    // Bind the read-only date to the business date this snapshot actually covers (AUTO routes
    // have no configured date). Do not substitute the browser's today or the previous scope.
    const snapshotBusinessDate = snapshot.data.businessDate?.trim() || ''
    if (snapshotBusinessDate && filterValues.value.date !== snapshotBusinessDate) {
      filterValues.value = { ...copyRecord(filterValues.value), date: snapshotBusinessDate }
    }
    const lines = snapshot.data.lineAttendanceData || []
    // New snapshots carry the TBLSEG workshop of each line. When the dimension is absent
    // (older fact), keep the whole-department behavior instead of emptying the list.
    const processSections = scopedKeyPersonnelAttendanceProcessSections(lines, workshop)
    const routeOptions = getKeyPersonnelAttendanceFilterOptions(filterValues.value)
    const loaded = (filterOptionsMap.value[dashboardCode] || {}) as DashboardFilterOptions
    filterOptionsMap.value[dashboardCode] = mergeKeyPersonnelAttendanceSnapshotOptions(
      routeOptions,
      loaded,
      processSections,
    )
    // Drop a process selection that does not exist in the newly scoped workshop.
    if (filterValues.value.processSection?.trim()
      && !processSections.includes(filterValues.value.processSection.trim())) {
      filterValues.value = { ...copyRecord(filterValues.value), processSection: '' }
    }
    clearKeyPersonnelAttendanceStepError(dashboardCode, requestScope, 'process')
  } catch (error) {
    if (!isCurrent()) return
    console.warn('[KBN-08] 制程段级联加载失败', error)
    keyPersonnelAttendanceErrorScope = requestScope
    keyPersonnelAttendanceErrorStep = 'process'
    filterOptionsError.value = {
      ...copyRecord(filterOptionsError.value),
      [dashboardCode]: toUserFacingFilterError(error),
    }
  }
}

async function restoreKeyPersonnelAttendanceSnapshotFilters(
  values: Record<string, string>,
  options: WorkOrderSnapshotCascadeOptions = {},
): Promise<void> {
  // This cascade already derives departments, workshops and process sections
  // from the full saved scope. Replaying every field re-fetches the same
  // departments and snapshot up to five times.
  await loadKeyPersonnelAttendanceSnapshotCascade('accountSet', values, options)
}

async function restoreAssemblyLineSnapshotFilters(
  dashboardCode: string,
  values: Record<string, string>,
  options: WorkOrderSnapshotCascadeOptions = {},
): Promise<void> {
  const chain = REAL_CASCADE_FIELDS[dashboardCode]
  if (!chain) return
  for (const key of chain) {
    if (!values[key]?.trim() && key !== 'base') break
    await loadWorkOrderSnapshotCascade(key, values, options)
    if ((key === 'base' || key === 'department') && !resolveWorkOrderSnapshotRouteId(dashboardCode, values)) break
  }
}

async function restoreWorkOrderSnapshotFilters(
  values: Record<string, string>,
  options: WorkOrderSnapshotCascadeOptions = {},
): Promise<void> {
  // The snapshot mapper applies all saved values in one pass. Replaying each
  // field invalidates the asynchronous workshop request before it can settle.
  // A restored workshop needs the full snapshot (downstream candidates live only in its rows);
  // without one, keep the light TBLSEG-only directory behavior.
  await loadWorkOrderSnapshotCascade(values.workshop?.trim() ? 'workshop' : 'department', values, options)
}

async function restoreHmiWorkOrderSnapshotFilters(
  values: Record<string, string>,
  options: WorkOrderSnapshotCascadeOptions = {},
): Promise<void> {
  const dashboardCode = selectedDashboard.value?.code
  if (!dashboardCode || !isHmiWorkOrderFilterDashboard(dashboardCode)) return
  // One pass loads discovery, resolves the saved full scope, then maps its
  // snapshot. Replaying base and department used to fetch discovery twice.
  await loadHmiWorkOrderSnapshotCascade('department', values, options)
}

type EquipmentMaintenanceMesCascadeOptions = {
  force?: boolean
}

async function loadEquipmentMaintenanceMesCascade(
  changedKey: string,
  values: Record<string, string>,
  options: EquipmentMaintenanceMesCascadeOptions = {},
): Promise<void> {
  const dashboardCode = 'equipment_maintenance'
  const routeOptions = getRealDashboardFilterOptions(dashboardCode, values)
  const emptyMesOptions = emptyEquipmentMaintenanceMesFilterOptions()
  const requestId = ++equipmentMaintenanceMesCascadeRequestId

  if (!values.base?.trim() || !values.department?.trim()) {
    equipmentMaintenanceMesCascadeLoading.value = false
    filterOptionsMap.value[dashboardCode] = {
      ...(filterOptionsMap.value[dashboardCode] || {}),
      ...routeOptions,
      ...emptyMesOptions,
    }
    return
  }

  // 看板已打开且基地/制造部一致时，线体直接取当前页签的实际线体，不再拉 1+N 的目录并集。
  const boardLineScope = equipmentMaintenanceBoardLineScopeFor(values)
  if (boardLineScope) {
    equipmentMaintenanceMesCascadeLoading.value = false
    filterOptionsMap.value[dashboardCode] = {
      ...(filterOptionsMap.value[dashboardCode] || {}),
      ...routeOptions,
      ...emptyMesOptions,
      line: boardLineScope.lines,
    }
    return
  }

  equipmentMaintenanceMesCascadeLoading.value = true
  clearFilterOptionsError(dashboardCode)

  if (changedKey === 'base' || changedKey === 'department') {
    filterOptionsMap.value[dashboardCode] = {
      ...(filterOptionsMap.value[dashboardCode] || {}),
      ...routeOptions,
      ...emptyMesOptions,
    }
  }

  if (changedKey === 'processSection') {
    filterOptionsMap.value[dashboardCode] = {
      ...(filterOptionsMap.value[dashboardCode] || {}),
      ...routeOptions,
      processSection: filterOptionsMap.value[dashboardCode]?.processSection ?? [],
      line: [],
    }
  }

  try {
    let mesOptions = emptyMesOptions
    // 制程段筛选暂停后，不使用历史预设中的制程段收窄线体。
    const lineQuery = { ...values, processSection: '' }
    if (changedKey === 'base' || changedKey === 'department') {
      // const processSectionOptions = await loadEquipmentMaintenanceProcessSectionOptions(values)
      const lineOptions = await loadEquipmentMaintenanceLineOptions(lineQuery, options)
      mesOptions = {
        ...emptyMesOptions,
        // ...processSectionOptions,
        ...lineOptions,
      }
    } else if (changedKey === 'processSection') {
      mesOptions = {
        processSection: filterOptionsMap.value[dashboardCode]?.processSection ?? [],
        ...(await loadEquipmentMaintenanceLineOptions(lineQuery, options)),
      }
    }

    if (
      requestId !== equipmentMaintenanceMesCascadeRequestId
      || selectedDashboard.value?.code !== dashboardCode
    ) return
    filterOptionsMap.value[dashboardCode] = withEquipmentMaintenanceBoardLineOptions({
      ...routeOptions,
      ...mesOptions,
    }, values)
  } catch (error) {
    if (requestId !== equipmentMaintenanceMesCascadeRequestId) return
    if (selectedDashboard.value?.code !== dashboardCode) return
    filterOptionsError.value[dashboardCode] = toUserFacingFilterError(error)
    console.warn('[KBN-09] MES 级联失败', error)
    filterOptionsMap.value[dashboardCode] = withEquipmentMaintenanceBoardLineOptions({
      ...routeOptions,
      ...emptyMesOptions,
    }, values)
  } finally {
    if (requestId === equipmentMaintenanceMesCascadeRequestId) {
      equipmentMaintenanceMesCascadeLoading.value = false
    }
  }
}

async function restoreEquipmentMaintenanceSnapshotFilters(
  values: Record<string, string>,
  _options: EquipmentMaintenanceMesCascadeOptions = {},
): Promise<void> {
  // 按保存的基地、部门恢复线体选项；制程段筛选暂时停用。
  await loadEquipmentMaintenanceMesCascade('department', values, _options)
  // 恢复/切页签后，看板发布的实际线体可能已变化：无效的已选线体立即摈弃。
  const pruned = pruneEquipmentMaintenanceBoardLineValue(values)
  if (pruned !== values) filterValues.value = { ...filterValues.value, line: pruned.line }
}

/**
 * 看板当前页签线体变化（切日/周/月季年、刷新后线体增减）时：
 * 1) 筛选下拉立即改成看板的实际线体；
 * 2) 已选线体若不在新集合里，清掉待确认值，避免面板显示不存在的选项。
 * 已确认并写进 URL 的线体不清 URL：看板自己会忽略无效线体并显示全部，
 * 切回原页签仍可继续使用该选择。
 */
watch(equipmentMaintenanceBoardLineScope, (scope) => {
  if (!scope || scope.namespace !== getAuthCacheNamespace()) return
  const dashboardCode = 'equipment_maintenance'
  if (
    selectedDashboard.value?.code !== dashboardCode
    && confirmedDashboard.value?.code !== dashboardCode
  ) return
  if (!equipmentMaintenanceBoardLineScopeFor(filterValues.value)) return

  const options = filterOptionsMap.value[dashboardCode] || {}
  if (!sameStringSequence(options.line || [], scope.lines)) {
    filterOptionsMap.value[dashboardCode] = { ...options, line: scope.lines }
  }

  const pruned = pruneEquipmentMaintenanceBoardLineValue(filterValues.value)
  if (pruned !== filterValues.value) filterValues.value = pruned

  const confirmedPruned = pruneEquipmentMaintenanceBoardLineValue(confirmedFilterValues.value)
  if (confirmedPruned !== confirmedFilterValues.value) {
    confirmedFilterValues.value = confirmedPruned
    const nextQuery = { ...confirmedPreviewQuery.value }
    if (confirmedPruned.line) nextQuery.line = confirmedPruned.line
    else delete nextQuery.line
    confirmedPreviewQuery.value = nextQuery
  }
})

type SmtRepairWorkOrderSnapshotCascadeOptions = {
  fetchIfMissing?: boolean
}

async function fetchSmtRepairWorkOrderSnapshotPayloadForRoute(
  routeId: string,
  requestId: number,
): Promise<unknown | null> {
  const routes = getCachedDashboardRoutes('smt_repair_workorder')
  const segcode = resolveSmtRepairWorkOrderSegcode(filterValues.value, routes)
  const queryParams = segcode ? { segcode } : undefined
  const isCurrent = () =>
    requestId === smtRepairWorkOrderSnapshotCascadeRequestId
    && selectedDashboard.value?.code === 'smt_repair_workorder'
    && getRealDashboardRouteId('smt_repair_workorder', filterValues.value) === routeId
  const response = await fetchPortalSnapshotWithRetry(
    'SMT_REPAIR_WORK_ORDER',
    routeId,
    isCurrent,
    queryParams,
  )
  if (!response) return null
  if (!response?.data) {
    throw new Error('SMT 维修工单数据暂时不可用，请稍后重试。')
  }
  return response.data
}

async function loadSmtRepairWorkOrderWorkshopCascade(
  values: Record<string, string>,
): Promise<void> {
  const namespace = getAuthCacheNamespace()
  const dashboardCode = 'smt_repair_workorder'
  const department = values.department?.trim()
  const base = values.base?.trim()
  if (!base || !department) return

  const factoryCode = resolveSmtRepairWorkOrderFactoryCode(values)
  if (!factoryCode) return

  const requestId = ++smtRepairWorkOrderWorkshopRequestId
  const requestedWorkshop = values.workshop?.trim() || ''
  const routeOptions = getRealDashboardFilterOptions(dashboardCode, values)
  filterOptionsMap.value[dashboardCode] = {
    ...(filterOptionsMap.value[dashboardCode] || {}),
    ...routeOptions,
    workshop: routeOptions.workshop || [],
  }

  try {
    await fetchSmtRepairWorkOrderWorkshops(factoryCode)
    if (
      getAuthCacheNamespace() !== namespace
      || requestId !== smtRepairWorkOrderWorkshopRequestId
      || selectedDashboard.value?.code !== dashboardCode
      || filterValues.value.department?.trim() !== department
      || (filterValues.value.workshop?.trim() || '') !== requestedWorkshop
    ) return
    filterOptionsMap.value[dashboardCode] = {
      ...(filterOptionsMap.value[dashboardCode] || {}),
      ...getRealDashboardFilterOptions(dashboardCode, filterValues.value),
    }
    const routes = getCachedDashboardRoutes(dashboardCode)
    const availableWorkshops = getRealDashboardFilterOptions(dashboardCode, filterValues.value).workshop || []
    const currentWorkshop = filterValues.value.workshop?.trim()
    const selectedWorkshopMissing = Boolean(currentWorkshop)
      && !availableWorkshops.some(
        (label) => label.trim().toLowerCase() === currentWorkshop!.toLowerCase(),
      )
    if (selectedWorkshopMissing) {
      // The complete directory no longer contains the selected workshop: clear it and its
      // downstream values instead of keeping a route row that the backend removed.
      const clearedValues = {
        ...copyRecord(filterValues.value),
        workshop: '',
        project: '',
        customer: '',
        workOrder: '',
      }
      filterValues.value = clearedValues
      filterOptionsMap.value[dashboardCode] = {
        ...(filterOptionsMap.value[dashboardCode] || {}),
        ...getRealDashboardFilterOptions(dashboardCode, clearedValues),
        project: [],
        customer: [],
        workOrder: [],
      }
      // An explicitly selected workshop that disappeared blocks the snapshot instead of
      // silently falling back to a different workshop/root parameter.
      filterOptionsError.value = {
        ...copyRecord(filterOptionsError.value),
        [dashboardCode]: '所选车间已不在当前账套的维修车间目录中，请重新选择',
      }
      return
    }
    if (!filterValues.value.workshop?.trim() && availableWorkshops.length > 0) {
      // Defaults may only come from the authoritative directory; an old route's default (for
      // example a removed TS root) must never be written back.
      const routeDefault = preferredSmtRepairWorkOrderWorkshopDisplay(routes, filterValues.value)
      const preferred = availableWorkshops.some(
        (label) => label.trim().toLowerCase() === routeDefault.trim().toLowerCase(),
      ) ? routeDefault : availableWorkshops[0]
      if (preferred) {
        const nextValues = { ...copyRecord(filterValues.value), workshop: preferred }
        filterValues.value = nextValues
        filterOptionsMap.value[dashboardCode] = {
          ...(filterOptionsMap.value[dashboardCode] || {}),
          ...getRealDashboardFilterOptions(dashboardCode, nextValues),
        }
        const fetchIfMissing = Boolean(getRealDashboardRouteId(dashboardCode, nextValues))
        if (fetchIfMissing) {
          void loadSmtRepairWorkOrderSnapshotCascade('workshop', nextValues, { fetchIfMissing: true })
        }
      }
    }
    if (!selectedWorkshopMissing) clearFilterOptionsError(dashboardCode)
  } catch (error) {
    if (getAuthCacheNamespace() !== namespace || requestId !== smtRepairWorkOrderWorkshopRequestId) return
    console.warn('[KBN-17] Oracle 车间发现失败，保留路由级车间选项', error)
    filterOptionsError.value = {
      ...copyRecord(filterOptionsError.value),
      [dashboardCode]: toUserFacingFilterError(error),
    }
  }
}

async function loadMainboardRepairWorkshopCascade(
  values: Record<string, string>,
): Promise<void> {
  const namespace = getAuthCacheNamespace()
  const dashboardCode = 'motherboard_repair'
  const department = values.department?.trim()
  const base = values.base?.trim()
  if (!base || !department) return

  const factoryCode = resolveMainboardRepairFactoryCode(values)
  if (!factoryCode) return

  const requestId = ++motherboardRepairWorkshopRequestId
  const routeOptions = getRealDashboardFilterOptions(dashboardCode, values)
  filterOptionsMap.value[dashboardCode] = {
    ...(filterOptionsMap.value[dashboardCode] || {}),
    ...routeOptions,
    workshop: routeOptions.workshop || [],
  }
  refreshRouteCascadeOptions(dashboardCode, true)

  try {
    await fetchMainboardRepairWorkshops(factoryCode)
    if (
      getAuthCacheNamespace() !== namespace
      || requestId !== motherboardRepairWorkshopRequestId
      || selectedDashboard.value?.code !== dashboardCode
      || filterValues.value.department?.trim() !== department
    ) return
    filterOptionsMap.value[dashboardCode] = {
      ...(filterOptionsMap.value[dashboardCode] || {}),
      ...getRealDashboardFilterOptions(dashboardCode, filterValues.value),
    }
    const availableWorkshops = getRealDashboardFilterOptions(dashboardCode, filterValues.value).workshop || []
    const currentWorkshop = filterValues.value.workshop?.trim()
    if (currentWorkshop
      && !availableWorkshops.some((label) => label.trim().toLowerCase() === currentWorkshop.toLowerCase())) {
      const clearedValues = { ...copyRecord(filterValues.value), workshop: '', project: '' }
      filterValues.value = clearedValues
      filterOptionsMap.value[dashboardCode] = {
        ...(filterOptionsMap.value[dashboardCode] || {}),
        ...getRealDashboardFilterOptions(dashboardCode, clearedValues),
        project: [],
      }
    }
    refreshRouteCascadeOptions(dashboardCode, true)
  } catch (error) {
    if (getAuthCacheNamespace() !== namespace || requestId !== motherboardRepairWorkshopRequestId) return
    console.warn('[KBN-16] Oracle 车间发现失败，保留路由级车间选项', error)
    filterOptionsError.value = {
      ...copyRecord(filterOptionsError.value),
      [dashboardCode]: toUserFacingFilterError(error),
    }
  }
}

type MainboardRepairSnapshotCascadeOptions = {
  fetchIfMissing?: boolean
}

async function fetchMainboardRepairSnapshotPayloadForRoute(
  routeId: string,
  requestId: number,
): Promise<unknown | null> {
  const isCurrent = () =>
    requestId === motherboardRepairSnapshotCascadeRequestId
    && selectedDashboard.value?.code === 'motherboard_repair'
    && getRealDashboardRouteId('motherboard_repair', filterValues.value) === routeId
  const response = await fetchPortalSnapshotWithRetry(
    'SMT_MAINBOARD_REPAIR',
    routeId,
    isCurrent,
  )
  if (!response) return null
  if (!response?.data) {
    throw new Error('SMT 主板维修数据暂时不可用，请稍后重试。')
  }
  return response.data
}

async function loadMainboardRepairSnapshotCascade(
  changedKey: string,
  values: Record<string, string>,
  options: MainboardRepairSnapshotCascadeOptions = {},
): Promise<void> {
  const dashboardCode = 'motherboard_repair'
  const fetchIfMissing = options.fetchIfMissing === true
  const routeOptions = getRealDashboardFilterOptions(dashboardCode, values)
  const routeId = getRealDashboardRouteId(dashboardCode, values)
  const emptySnapshotOptions = emptyMainboardRepairSnapshotFilterOptions()

  if (!routeId) {
    filterOptionsMap.value[dashboardCode] = {
      ...(filterOptionsMap.value[dashboardCode] || {}),
      ...routeOptions,
      ...emptySnapshotOptions,
    }
    return
  }

  const requestId = ++motherboardRepairSnapshotCascadeRequestId
  if (changedKey === 'base' || changedKey === 'department' || changedKey === 'workshop' || changedKey === 'customerType') {
    filterOptionsMap.value[dashboardCode] = {
      ...(filterOptionsMap.value[dashboardCode] || {}),
      ...routeOptions,
      project: filterOptionsMap.value[dashboardCode]?.project || [],
    }
  }

  let snapshotPayload = motherboardRepairSnapshotCache.get(routeId)
  if (!snapshotPayload && fetchIfMissing) {
    try {
      snapshotPayload = await fetchMainboardRepairSnapshotPayloadForRoute(routeId, requestId)
      if (snapshotPayload) {
        motherboardRepairSnapshotCache.set(routeId, snapshotPayload)
      }
    } catch (error) {
      if (
        requestId !== motherboardRepairSnapshotCascadeRequestId
        || getRealDashboardRouteId(dashboardCode, filterValues.value) !== routeId
      ) return
      console.warn('[KBN-16] 项目筛选快照加载失败', error)
      filterOptionsMap.value[dashboardCode] = {
        ...routeOptions,
        ...emptySnapshotOptions,
      }
      filterOptionsError.value = {
        ...copyRecord(filterOptionsError.value),
        [dashboardCode]: toUserFacingFilterError(error),
      }
      return
    }
  }

  if (!snapshotPayload) {
    if (!['base', 'department', 'workshop', 'customerType'].includes(changedKey)) {
      filterOptionsMap.value[dashboardCode] = {
        ...(filterOptionsMap.value[dashboardCode] || {}),
        ...routeOptions,
        ...emptySnapshotOptions,
      }
    }
    return
  }

  const snapshotOptions = cascadeMainboardRepairSnapshotFilterOptions(snapshotPayload)
  if (
    requestId !== motherboardRepairSnapshotCascadeRequestId
    || selectedDashboard.value?.code !== dashboardCode
    || getRealDashboardRouteId(dashboardCode, filterValues.value) !== routeId
  ) return
  filterOptionsMap.value[dashboardCode] = {
    ...routeOptions,
    ...snapshotOptions,
  }
}

async function restoreMainboardRepairSnapshotFilters(
  values: Record<string, string>,
  options: MainboardRepairSnapshotCascadeOptions = {},
): Promise<void> {
  await loadMainboardRepairSnapshotCascade('customerType', values, options)
}

async function loadSmtRepairWorkOrderSnapshotCascade(
  changedKey: string,
  values: Record<string, string>,
  options: SmtRepairWorkOrderSnapshotCascadeOptions = {},
): Promise<void> {
  const dashboardCode = 'smt_repair_workorder'
  const fetchIfMissing = options.fetchIfMissing === true
  const routeOptions = getRealDashboardFilterOptions(dashboardCode, values)
  const routeId = getRealDashboardRouteId(dashboardCode, values)
  const emptySnapshotOptions = emptySmtRepairWorkOrderSnapshotFilterOptions()

  if (!routeId) {
    smtRepairWorkOrderSnapshotLoading.value = false
    filterOptionsMap.value[dashboardCode] = {
      ...(filterOptionsMap.value[dashboardCode] || {}),
      ...routeOptions,
      ...emptySnapshotOptions,
    }
    return
  }

  const requestId = ++smtRepairWorkOrderSnapshotCascadeRequestId
  if (changedKey === 'base' || changedKey === 'department' || changedKey === 'workshop') {
    filterOptionsMap.value[dashboardCode] = {
      ...(filterOptionsMap.value[dashboardCode] || {}),
      ...routeOptions,
      ...emptySnapshotOptions,
    }
  }

  const snapshotCacheKey = `${routeId}|${resolveSmtRepairWorkOrderSegcode(values, getCachedDashboardRoutes(dashboardCode))}`
  let snapshotPayload = smtRepairWorkOrderSnapshotCache.get(snapshotCacheKey)
  const willFetchSnapshot = fetchIfMissing && !snapshotPayload
  if (willFetchSnapshot) {
    smtRepairWorkOrderSnapshotLoading.value = true
  }
  try {
    if (willFetchSnapshot) {
      snapshotPayload = await fetchSmtRepairWorkOrderSnapshotPayloadForRoute(routeId, requestId)
      if (snapshotPayload) {
        smtRepairWorkOrderSnapshotCache.set(snapshotCacheKey, snapshotPayload)
      }
    }
  } catch (error) {
    if (
      requestId !== smtRepairWorkOrderSnapshotCascadeRequestId
      || getRealDashboardRouteId(dashboardCode, filterValues.value) !== routeId
    ) return
    console.warn('[KBN-17] 快照级联筛选加载失败', error)
    filterOptionsMap.value[dashboardCode] = {
      ...routeOptions,
      ...emptySnapshotOptions,
    }
    filterOptionsError.value = {
      ...copyRecord(filterOptionsError.value),
      [dashboardCode]: toUserFacingFilterError(error),
    }
    return
  } finally {
    if (requestId === smtRepairWorkOrderSnapshotCascadeRequestId) {
      smtRepairWorkOrderSnapshotLoading.value = false
    }
  }

  if (!snapshotPayload) {
    if (!['base', 'department', 'workshop'].includes(changedKey)) {
      filterOptionsMap.value[dashboardCode] = {
        ...(filterOptionsMap.value[dashboardCode] || {}),
        ...routeOptions,
        ...emptySnapshotOptions,
      }
    }
    return
  }

  const snapshotOptions = cascadeSmtRepairWorkOrderSnapshotFilterOptions(snapshotPayload, values)
  if (
    requestId !== smtRepairWorkOrderSnapshotCascadeRequestId
    || selectedDashboard.value?.code !== dashboardCode
    || getRealDashboardRouteId(dashboardCode, filterValues.value) !== routeId
  ) return
  filterOptionsMap.value[dashboardCode] = {
    ...routeOptions,
    ...snapshotOptions,
  }
}

async function restoreSmtRepairWorkOrderSnapshotFilters(
  values: Record<string, string>,
  options: SmtRepairWorkOrderSnapshotCascadeOptions = {},
): Promise<void> {
  if (!values.workshop?.trim()) return
  if (!getRealDashboardRouteId('smt_repair_workorder', values)) return
  await loadSmtRepairWorkOrderSnapshotCascade('workshop', values, options)
}

/** Clear descendants immediately; computed route options then follow the new parent. */
/**
 * 「只允许清下游」不变量的公共实现：返回 changedKey 及其在级联链上的**全部祖先**。
 *
 * 用途：传经 `sanitizeZeroDefectFilterValues` / `syncPersonnelQualificationFilterValues` /
 * `syncKeyPersonnelAttendanceFilterValues` 的 `preserveKeys`。
 *
 * 为什么必须有这一层：这几个同步函数的语义是「拿**当下**的候选集校验每个已选值，
 * 对不上就清空」，而候选集（Oracle 级联选项、路由目录）是**异步**来的 ——
 * 点击那一瞬间拿到的可能是**上一级**算出来的候选。于是用户刚点中的上级不在
 * “当下的候选集”里就被静默清掉：界面不报错、输入框变成占位文本、「确认」永远灰着。
 * 现场（Chromium 70/73）异步响应相对点击更晚，命中概率高；快设备上候选恰好已就位 ⇒ 不复现。
 *
 * 保护范围刻意只到 changedKey 自己 + 它的祖先：
 *   · 它们只应由用户自己改，或由 `clearRealCascadeDescendants`（清下游）清掉；
 *   · **不能由一个可能过期的候选集间接决定**；
 *   · 下游依旧按原逻辑校验与清空 ⇒ 不会留下与新上级不匹配的下级值。
 */
function cascadeKeysUpToChangedKey(dashboardCode: string, changedKey: string): string[] {
  const chain = REAL_CASCADE_FIELDS[resolveRouteFilterDashboardCode(dashboardCode)]
  const index = chain?.indexOf(changedKey) ?? -1
  if (!chain || index < 0) return [changedKey]
  return chain.slice(0, index + 1)
}

function clearRealCascadeDescendants(dashboardCode: string, changedKey: string): void {
  const chain = REAL_CASCADE_FIELDS[resolveRouteFilterDashboardCode(dashboardCode)]
  const index = chain?.indexOf(changedKey) ?? -1
  if (index < 0) return
  const nextValues = { ...copyRecord(filterValues.value) }
  let changed = false
  chain.slice(index + 1).forEach((key) => {
    if (nextValues[key]) {
      nextValues[key] = ''
      changed = true
    }
  })
  if (changed) filterValues.value = nextValues
}

function isPasteHeadFilterDashboard(code?: string | null): boolean {
  return Boolean(code && PASTE_HEAD_FILTER_DASHBOARD_CODES.has(code))
}

/**
 * Load the selected K10 type's own route directory and publish it reactively. A partial
 * `SYNCING` directory is re-read a bounded number of times so a factory that finishes its
 * background publication during this panel session appears without re-login.
 */
async function loadPasteHeadTypeCatalog(
  targetCode: string,
  generation = pasteHeadTypeCatalogRequestId,
): Promise<boolean> {
  const selectedCode = selectedDashboard.value?.code
  const isCurrent = () =>
    generation === pasteHeadTypeCatalogRequestId
    && selectedDashboard.value?.code === selectedCode
  for (let attempt = 0; attempt < 3; attempt += 1) {
    if (!isCurrent()) return false
    try {
      await ensureDashboardRouteCatalog(targetCode, attempt > 0)
    } catch (error) {
      if (!isCurrent()) return false
      // A terminal error in any reread belongs to the current task and must reach the shared
      // error branch; only an actually invalidated task resolves false.
      throw error
    }
    if (!isCurrent()) return false
    pasteHeadCatalogRevision.value += 1
    const state = targetCode === 'paste_head_usage'
      ? getSmtSuctionNozzleDepartmentCatalogState()
      : getDashboardRouteCatalogState(targetCode)
    if (state !== 'SYNCING') return true
    await new Promise<void>((resolve) => { window.setTimeout(resolve, 3000) })
  }
  if (!isCurrent()) return false
  // The directory stayed partial after the bounded rereads. Surface a retryable warming state
  // instead of presenting the partial subset as the complete account-set directory.
  throw Object.assign(new Error('筛选目录仍在同步，请稍后重试'), {
    code: 'DATA_WARMING_UP',
    state: 'SYNCING',
  })
}

async function loadPasteHeadWorkshopsForAccountSet(
  dashboardCode: string,
  accountSet: string,
  dashboardType = '',
): Promise<void> {
  const backendCode = getPasteHeadBackendCode(dashboardCode, dashboardType)
  if (!backendCode || !accountSet) return
  if (selectedDashboard.value?.code !== dashboardCode
    || filterValues.value.department !== accountSet
    || (filterValues.value.dashboardType?.trim() || '') !== dashboardType.trim()) return

  const requestId = ++pasteHeadDepartmentRequestId
  const generation = pasteHeadTypeCatalogRequestId
  const namespace = getAuthCacheNamespace()
  const isCurrent = () => requestId === pasteHeadDepartmentRequestId
    && generation === pasteHeadTypeCatalogRequestId
    && getAuthCacheNamespace() === namespace
    && selectedDashboard.value?.code === dashboardCode
    && filterValues.value.department === accountSet
    && (filterValues.value.dashboardType?.trim() || '') === dashboardType.trim()
  pasteHeadWorkshopLoading.value = true
  clearFilterOptionsError(dashboardCode)
  filterOptionsMap.value[dashboardCode] = {
    ...(filterOptionsMap.value[dashboardCode] || {}),
    workshop: [],
  }

  // The selected type owns its own route catalog; make sure it is loaded before deriving the
  // workshop candidates and validating the account set.
  try {
    await ensureDashboardRouteCatalog(pasteHeadDashboardCodeForBackend(backendCode))
  } catch (error) {
    if (!isCurrent()) return
    filterOptionsError.value = {
      ...copyRecord(filterOptionsError.value),
      [dashboardCode]: toUserFacingFilterError(error),
    }
    pasteHeadWorkshopLoading.value = false
    return
  }
  if (!isCurrent()) return
  const query = { ...copyRecord(filterValues.value), department: accountSet, dashboardType }
  const isNozzleBoard = backendCode === 'SMT_SUCTION_NOZZLE_USAGE'
  const routeSource = isNozzleBoard
    ? getCachedSmtSuctionNozzleDepartments()
    : getCachedDashboardRoutes(pasteHeadDashboardCodeForBackend('SMT_PASTE_HEAD_USAGE'))
  // The selected account set must exist in the target type's authorized catalog. When the
  // catalog is still empty we keep the selection for the error/loading state instead of guessing.
  const targetAccountSets = cascadePasteHeadFilterOptions(
    { ...filterValues.value, department: '' }, [], routeSource).department
  const catalogState = isNozzleBoard
    ? getSmtSuctionNozzleDepartmentCatalogState()
    : getDashboardRouteCatalogState(pasteHeadDashboardCodeForBackend(backendCode))
  if (catalogState !== 'SYNCING') {
    const targetCodes = new Set(targetAccountSets.map(
      (label) => resolvePasteHeadAccountSetCode(label).trim().toLowerCase()))
    const selectedCode = resolvePasteHeadAccountSetCode(accountSet).trim().toLowerCase()
    if (selectedCode && !targetCodes.has(selectedCode)) {
      filterValues.value = { ...copyRecord(filterValues.value), department: '', workshop: '' }
      pasteHeadWorkshopLoading.value = false
      return
    }
  }
  const fromRoutes = pasteHeadWorkshopsFromRoutes(routeSource, query)
  let fromOracle: string[] = []
  let apiError: string | null = null

  try {
    // 吸嘴看板：制造部列表直接来自新的部门级摘要（factoryCode + departmentCode）；
    // 贴片头看板保持既有的工厂部门发现接口。
    fromOracle = isNozzleBoard
      ? pasteHeadWorkshopsFromRoutes(await fetchSmtSuctionNozzleDepartments(), query)
      : await fetchPasteHeadDepartments(backendCode, accountSet)
  } catch (error) {
    apiError = toUserFacingFilterError(error)
  }

  const workshops = fromOracle.length > 0
    ? mergePasteHeadWorkshopOptions(fromOracle, fromRoutes)
    : fromRoutes

  if (!isCurrent()) {
    if (requestId === pasteHeadDepartmentRequestId) {
      pasteHeadWorkshopLoading.value = false
    }
    return
  }

  filterOptionsMap.value[dashboardCode] = {
    ...(filterOptionsMap.value[dashboardCode] || {}),
    workshop: workshops,
  }
  // A workshop from the previous type/account set must not survive when the new directory
  // does not contain it.
  const currentWorkshop = filterValues.value.workshop?.trim()
  if (currentWorkshop && !workshops.includes(currentWorkshop)) {
    filterValues.value = { ...copyRecord(filterValues.value), workshop: '' }
  }

  if (workshops.length === 0) {
    filterOptionsError.value = {
      ...copyRecord(filterOptionsError.value),
      [dashboardCode]: apiError
        // 界面只留短提示；路由代号 / 连接说明只进下面的 console.error。
        || '未获取到制造部，请稍后重试',
    }
    console.error(
      `[paste-head filters] ${dashboardCode}/${backendCode}/${resolvePasteHeadAccountSetCode(accountSet) || accountSet} workshop loading failed`,
      apiError,
    )
  }

  pasteHeadWorkshopLoading.value = false
}

function invalidateProductionProcessWipPanelRequests(): void {
  productionProcessWipPanelRequestId += 1
  productionProcessWipCascadeRequestId += 1
  productionProcessWipCascadeLoading.value = false
}

function productionProcessWipFilterScopeKey(values: Record<string, string>): string {
  return JSON.stringify(['base', 'department', 'workshop', 'processSection', 'line'].map((key) => values[key]?.trim() || ''))
}

function isProductionProcessWipPanelRequestCurrent(requestId: number, values: Record<string, string>): boolean {
  return requestId === productionProcessWipCascadeRequestId
    && selectedDashboard.value?.code === PRODUCTION_PROCESS_WIP_DASHBOARD_CODE
    && showFilterPanel.value
    && productionProcessWipFilterScopeKey(values) === productionProcessWipFilterScopeKey(filterValues.value)
}

function publishProductionProcessWipOptions(
  values: Record<string, string>,
  cascade: Partial<DashboardFilterOptions> = {},
): void {
  const dashboardCode = PRODUCTION_PROCESS_WIP_DASHBOARD_CODE
  const options = { ...getRealDashboardFilterOptions(dashboardCode, values), ...cascade }
  filterOptionsMap.value[dashboardCode] = options
  routeCascadeOptionsCache.value[dashboardCode] = options
}

async function loadProductionProcessWipFilterOptions(force = false): Promise<void> {
  const dashboardCode = PRODUCTION_PROCESS_WIP_DASHBOARD_CODE
  if (!force && isProductionProcessWipCatalogReady()) {
    publishProductionProcessWipOptions(filterValues.value)
    clearFilterOptionsError(dashboardCode)
    return
  }
  const requestId = ++productionProcessWipCatalogRequestId
  const panelRequestId = productionProcessWipPanelRequestId
  filterOptionsLoading.value[dashboardCode] = true
  clearFilterOptionsError(dashboardCode)
  try {
    await fetchFilterOptions(dashboardCode)
    if (
      requestId !== productionProcessWipCatalogRequestId
      || panelRequestId !== productionProcessWipPanelRequestId
      || !isProductionProcessWipCatalogReady()
    ) return
    publishProductionProcessWipOptions(filterValues.value)
    clearFilterOptionsError(dashboardCode)
  } catch (error) {
    if (
      requestId !== productionProcessWipCatalogRequestId
      || panelRequestId !== productionProcessWipPanelRequestId
    ) return
    filterOptionsError.value[dashboardCode] = toUserFacingFilterError(error)
  } finally {
    if (requestId === productionProcessWipCatalogRequestId) filterOptionsLoading.value[dashboardCode] = false
  }
}

async function restoreProductionProcessWipFilters(values: Record<string, string>, requestId: number): Promise<void> {
  const chain = ['base', 'department', 'workshop', 'processSection'] as const
  for (const key of chain) {
    if (!isProductionProcessWipPanelRequestCurrent(requestId, values)) return
    if (!values[key]?.trim()) break
    if (!await loadProductionProcessWipCascade(key, values, { requestId, manageLoading: false })) return
  }
}

async function loadProductionProcessWipCascade(
  changedKey: string,
  values: Record<string, string>,
  options: { requestId?: number; manageLoading?: boolean } = {},
): Promise<boolean> {
  const requestId = options.requestId ?? ++productionProcessWipCascadeRequestId
  const dashboardCode = PRODUCTION_PROCESS_WIP_DASHBOARD_CODE
  if (!isProductionProcessWipPanelRequestCurrent(requestId, values)) return false
  const manageLoading = options.manageLoading !== false
  if (manageLoading) productionProcessWipCascadeLoading.value = true
  clearFilterOptionsError(dashboardCode)
  try {
    const cascade = await loadProductionProcessWipCascadeOptions(changedKey, values)
    if (!isProductionProcessWipPanelRequestCurrent(requestId, values)) return false
    publishProductionProcessWipOptions(values, cascade)
    clearFilterOptionsError(dashboardCode)
    return true
  } catch (error) {
    if (!isProductionProcessWipPanelRequestCurrent(requestId, values)) return false
    const message = toUserFacingFilterError(error)
    filterOptionsError.value = {
      ...copyRecord(filterOptionsError.value),
      [dashboardCode]: message,
    }
    console.warn('[KBN-05] 级联筛选选项加载失败，保留已加载的上级选项', error)
    return false
  } finally {
    if (manageLoading && requestId === productionProcessWipCascadeRequestId) productionProcessWipCascadeLoading.value = false
  }
}

function boardTestStatusCascadeScopeKey(
  changedKey: string,
  values: Record<string, string>,
): string {
  return [
    changedKey,
    values.base,
    values.department,
    values.majorLine,
    values.workshop,
    values.line,
    values.positionResource,
    values.process,
  ].map((value) => (value || '').trim().toLowerCase()).join('|')
}

function cancelBoardTestStatusWarmingRetry(): void {
  if (!boardTestStatusWarmingRetryTimer) return
  window.clearTimeout(boardTestStatusWarmingRetryTimer)
  boardTestStatusWarmingRetryTimer = undefined
}

function resetBoardTestStatusHint(): void {
  boardTestStatusStationHint.value = ''
  boardTestStatusWarmingScope = ''
  cancelBoardTestStatusWarmingRetry()
}

function invalidateBoardTestStatusPanelRequests(): void {
  boardTestStatusPanelEpoch += 1
  boardTestStatusCascadeRequestId += 1
  boardTestStatusCascadeLoading.value = false
  resetBoardTestStatusHint()
}

function warnBoardTestStatusWarmingOnce(
  changedKey: string,
  values: Record<string, string>,
): void {
  const scope = boardTestStatusCascadeScopeKey(changedKey, values)
  if (boardTestStatusWarmingWarnedScopes.has(scope)) return
  boardTestStatusWarmingWarnedScopes.add(scope)
  console.warn('[KBN-15] 筛选目录仍在同步，保留已加载选项', changedKey)
}

/**
 * One short background retry after a warming budget exhausted. The retry is non-blocking
 * (`manageLoading:false`) and intentionally stops after one attempt; if it warms again the
 * hint stays visible and the user can retry by changing the selection again.
 */
function scheduleBoardTestStatusWarmingRetry(
  changedKey: string,
  values: Record<string, string>,
  requestId: number,
): void {
  cancelBoardTestStatusWarmingRetry()
  const scope = boardTestStatusCascadeScopeKey(changedKey, values)
  boardTestStatusWarmingRetryTimer = window.setTimeout(() => {
    boardTestStatusWarmingRetryTimer = undefined
    if (requestId !== boardTestStatusCascadeRequestId) return
    if (selectedDashboard.value?.code !== BOARD_TEST_STATUS_DASHBOARD_CODE) return
    if (!showFilterPanel.value) return
    if (boardTestStatusCascadeScopeKey(changedKey, filterValues.value) !== scope) return
    void loadBoardTestStatusCascade(changedKey, { ...copyRecord(values) }, {
      manageLoading: false,
      silent: true,
      retryWarming: false,
    }).catch((error) => {
      console.warn('[KBN-15] 同步后重试筛选目录失败', error)
    })
  }, 3000)
}

function boardTestStatusStationHintFor(values: Record<string, string>): string {
  if (!values.line?.trim()) return ''
  const state = getBoardTestStatusStationFilterState(values)
  const resources = resolveBoardTestStatusPositionResourceOptions(values)
  const processes = resolveBoardTestStatusProcessOptions(values)
  if (resources.length > 0 || processes.length > 0) return ''
  if (state === 'SYNCING') return '岗位资源/工序正在同步，请稍候…'
  if (state === 'FRESH' || state === 'STALE') return '当前线体没有岗位资源/工序数据'
  return ''
}

async function restoreBoardTestStatusFilters(values: Record<string, string>): Promise<void> {
  // Only the parent chain gates the line value. Station filters (`line` key) are optional and
  // can be cold for up to the 20s warming budget; never hold the panel/confirm for them.
  const parentChain = ['base', 'department', 'majorLine', 'workshop'] as const
  const epoch = boardTestStatusPanelEpoch
  const namespace = getAuthCacheNamespace()
  const isCurrent = () => epoch === boardTestStatusPanelEpoch
    && getAuthCacheNamespace() === namespace
    && selectedDashboard.value?.code === BOARD_TEST_STATUS_DASHBOARD_CODE
    && boardTestStatusCascadeScopeKey('restore', values)
      === boardTestStatusCascadeScopeKey('restore', filterValues.value)
  let lastRequestId = boardTestStatusCascadeRequestId
  if (!isCurrent()) return
  resetBoardTestStatusHint()
  boardTestStatusCascadeLoading.value = true
  let chainResolved = true
  try {
    for (let index = 0; index < parentChain.length; index += 1) {
      const key = parentChain[index]!
      if (!values[key]?.trim()) {
        chainResolved = false
        break
      }
      const task = loadBoardTestStatusCascade(key, values, { manageLoading: false })
      lastRequestId = boardTestStatusCascadeRequestId
      await task
      if (!isCurrent()) return
      const nextKey = index + 1 < parentChain.length ? parentChain[index + 1]! : undefined
      if (!nextKey) break
      if (!values[nextKey]?.trim()) {
        chainResolved = false
        break
      }
      // Stop replaying a saved chain at the first level the backend directory no longer has
      // (stale preset or a still-syncing parent). Downstream no-ops must not fake a success.
      if (!isBoardTestStatusLevelResolved(values, nextKey)) {
        chainResolved = false
        break
      }
    }
  } finally {
    if (epoch === boardTestStatusPanelEpoch && lastRequestId === boardTestStatusCascadeRequestId) {
      boardTestStatusCascadeLoading.value = false
    }
  }
  if (
    isCurrent() && chainResolved
    && !boardTestStatusWarmingScope
    && values.line?.trim()
    && parentChain.every((key) => values[key]?.trim())
  ) {
    const stationState = getBoardTestStatusStationFilterState(values)
    if (stationState == null || stationState === 'SYNCING') {
      boardTestStatusStationHint.value = '岗位资源/工序正在同步，请稍候…'
    }
    void loadBoardTestStatusCascade('line', values, { manageLoading: false, silent: true })
  }
}

function clearBoardTestStatusCascadeOptions(changedKey: string): void {
  const chain = REAL_CASCADE_FIELDS[BOARD_TEST_STATUS_DASHBOARD_CODE]
  const index = chain?.indexOf(changedKey) ?? -1
  if (index < 0) return
  const nextOptions = { ...(filterOptionsMap.value[BOARD_TEST_STATUS_DASHBOARD_CODE] || {}) }
  chain.slice(index + 1).forEach((key) => {
    nextOptions[key] = []
  })
  filterOptionsMap.value[BOARD_TEST_STATUS_DASHBOARD_CODE] = nextOptions
}

async function loadBoardTestStatusCascade(
  changedKey: string,
  values: Record<string, string>,
  options: { manageLoading?: boolean; silent?: boolean; retryWarming?: boolean } = {},
): Promise<void> {
  cancelBoardTestStatusWarmingRetry()
  const manageLoading = options.manageLoading !== false
  if (manageLoading) boardTestStatusCascadeLoading.value = true
  const requestId = ++boardTestStatusCascadeRequestId
  const namespace = getAuthCacheNamespace()
  const dashboardCode = BOARD_TEST_STATUS_DASHBOARD_CODE
  const scope = boardTestStatusCascadeScopeKey(changedKey, values)
  const isCurrent = () => requestId === boardTestStatusCascadeRequestId
    && getAuthCacheNamespace() === namespace
    && selectedDashboard.value?.code === dashboardCode
    && scope === boardTestStatusCascadeScopeKey(changedKey, filterValues.value)
  const stationPhase = changedKey === 'line'
    || changedKey === 'positionResource'
    || changedKey === 'process'
  try {
    const cascade = await loadBoardTestStatusCascadeOptions(changedKey, values)
    if (!isCurrent()) return
    filterOptionsMap.value[dashboardCode] = {
      ...(filterOptionsMap.value[dashboardCode] || {}),
      ...cascade,
    }
    // A successfully reloaded parent directory clears the "still syncing" hint. Only the same
    // scope may clear it: downstream no-op levels must not hide a parent's warming state.
    if (
      !stationPhase
      && boardTestStatusWarmingScope === boardTestStatusCascadeScopeKey(changedKey, values)
    ) {
      boardTestStatusStationHint.value = ''
      boardTestStatusWarmingScope = ''
    }
  } catch (error) {
    if (!isCurrent()) return
    const errorCode = (error as { code?: string })?.code
    if (errorCode === 'DATA_WARMING_UP') {
      // Every KBN-15 level treats a still-syncing directory as a non-blocking state: keep the
      // last loaded options, never publish filterOptionsError (which would disable confirm),
      // and show the shared panel hint instead.
      warnBoardTestStatusWarmingOnce(changedKey, values)
      boardTestStatusWarmingScope = boardTestStatusCascadeScopeKey(changedKey, values)
      if (!stationPhase) boardTestStatusStationHint.value = '筛选目录正在同步，请稍候…'
      if (options.retryWarming !== false) {
        scheduleBoardTestStatusWarmingRetry(changedKey, values, requestId)
      }
      return
    }
    console.warn('[KBN-15] 级联筛选选项加载失败，保留已加载的上级选项', error)
    // A cancelled request belongs to a replaced session/scope and must not publish an error.
    if (errorCode === 'LOAD_CANCELLED') return
    filterOptionsError.value = {
      ...copyRecord(filterOptionsError.value),
      [dashboardCode]: toUserFacingFilterError(error),
    }
  } finally {
    if ((manageLoading || stationPhase) && requestId === boardTestStatusCascadeRequestId) {
      boardTestStatusCascadeLoading.value = false
    }
    if (
      stationPhase
      && isCurrent()
      && (!boardTestStatusWarmingScope
        || boardTestStatusWarmingScope === boardTestStatusCascadeScopeKey(changedKey, values))
    ) {
      boardTestStatusStationHint.value = boardTestStatusStationHintFor(values)
      if (boardTestStatusWarmingScope === boardTestStatusCascadeScopeKey(changedKey, values)) {
        boardTestStatusWarmingScope = ''
      }
    }
  }
}

const removeFilterSessionListener = onAuthCacheSessionChange(() => {
  filterOptionsInflight.clear()
  filterPanelInitInflight.clear()
  filterOptionsMap.value = {}
  filterOptionsError.value = {}
  filterOptionsLoading.value = {}
  routeCascadeOptionsCache.value = {}
  zeroDefectFactories.value = []
  zeroDefectOracleRaw.value = {}
  zeroDefectFactoryRequestId += 1
  zeroDefectOracleRequestId += 1
  centralControlFactoryRequestId += 1
  centralControlWorkshopRequestId += 1
  smtRepairWorkOrderWorkshopRequestId += 1
  motherboardRepairWorkshopRequestId += 1
  workOrderSnapshotCascadeRequestId += 1
  hmiWorkOrderSnapshotCascadeRequestId += 1
  motherboardRepairSnapshotCascadeRequestId += 1
  smtRepairWorkOrderSnapshotCascadeRequestId += 1
  keyPersonnelAttendanceWorkshopRequestId += 1
  keyPersonnelAttendanceProcessSectionRequestId += 1
  pasteHeadTypeCatalogRequestId += 1
  pasteHeadDepartmentRequestId += 1
  pasteHeadWorkshopLoading.value = false
  boardTestStatusCascadeRequestId += 1
  stencilCascadeRequestId += 1
  stencilLinePrefetchRequestId += 1
  stencilModelOptionsRequestId += 1
  clearStencilStatusOracleCatalog()
  stencilLineOptionsLoading.value = false
  stencilModelOptionsLoading.value = false
  workOrderSnapshotCache.clear()
  workOrderSnapshotPending.clear()
  workOrderSegmentsCache.clear()
  cancelWorkOrderSegments()
  hmiWorkOrderSnapshotCache.clear()
  motherboardRepairSnapshotCache.clear()
  smtRepairWorkOrderSnapshotCache.clear()
  workOrderSnapshotLoading.value = {}
  workOrderSnapshotHint.value = {}
  smtRepairWorkOrderSnapshotLoading.value = false
  boardTestStatusCascadeLoading.value = false
  resetBoardTestStatusHint()
  cancelPortalSnapshotRetry()
})

let stencilCascadeRequestId = 0
let stencilLinePrefetchRequestId = 0
let stencilModelOptionsRequestId = 0
const stencilModelOptionsLoading = ref(false)

/** Derive model candidates from the current upstream snapshot scope, excluding model itself. */
async function refreshStencilStatusModelOptions(values: Record<string, string>): Promise<void> {
  const requestId = ++stencilModelOptionsRequestId
  const scopeKey = buildStencilModelScopeKey(values)
  const namespace = getAuthCacheNamespace()
  const dashboardCode = 'stencil_status'
  const current = filterOptionsMap.value[dashboardCode] as Record<string, unknown> | undefined

  if (!values.accountSet?.trim()) {
    stencilModelOptionsLoading.value = false
    filterOptionsMap.value[dashboardCode] = {
      ...(current || {}),
      model: [],
      _stencilModelScope: scopeKey,
    } as unknown as DashboardFilterOptions
    return
  }

  stencilModelOptionsLoading.value = true
  try {
    const model = await loadStencilStatusModelCascadeOptions(values)
    if (
      requestId !== stencilModelOptionsRequestId
      || getAuthCacheNamespace() !== namespace
      || selectedDashboard.value?.code !== dashboardCode
      || buildStencilModelScopeKey(filterValues.value) !== scopeKey
    ) return
    const latest = filterOptionsMap.value[dashboardCode] as Record<string, unknown> | undefined
    filterOptionsMap.value[dashboardCode] = {
      ...(latest || {}),
      model,
      _stencilModelScope: scopeKey,
    } as unknown as DashboardFilterOptions
  } catch (error) {
    if (requestId !== stencilModelOptionsRequestId || getAuthCacheNamespace() !== namespace) return
    console.warn('[KBN-12] model filter options failed', error)
    const latest = filterOptionsMap.value[dashboardCode] as Record<string, unknown> | undefined
    // Keep the last successful model candidates for the same scope; only a new scope clears.
    const sameScope = latest?._stencilModelScope === scopeKey
    filterOptionsMap.value[dashboardCode] = {
      ...(latest || {}),
      model: sameScope && Array.isArray(latest?.model) ? latest.model as string[] : [],
      _stencilModelScope: scopeKey,
    } as unknown as DashboardFilterOptions
    filterOptionsError.value = {
      ...copyRecord(filterOptionsError.value),
      [dashboardCode]: toUserFacingFilterError(error),
    }
  } finally {
    if (requestId === stencilModelOptionsRequestId && getAuthCacheNamespace() === namespace) {
      stencilModelOptionsLoading.value = false
    }
  }
}

async function prefetchStencilStatusLineOptions(
  values: Record<string, string>,
  accountScopeKey: string,
  lineScopeKey: string,
  requestId: number,
): Promise<void> {
  if (values.workshop?.trim()) return
  const dashboardCode = 'stencil_status'
  const prefetchId = ++stencilLinePrefetchRequestId
  stencilLineOptionsLoading.value = true
  try {
    const routes = getCachedDashboardRoutes(dashboardCode)
    const line = await loadStencilStatusLineCascadeOptions(values, routes)
    if (
      prefetchId !== stencilLinePrefetchRequestId
      || requestId !== stencilCascadeRequestId
      || selectedDashboard.value?.code !== dashboardCode
    ) return
    if (buildStencilAccountScopeKey(filterValues.value) !== accountScopeKey) return
    if (buildStencilFilterScopeKey(filterValues.value) !== lineScopeKey) return
    if (filterValues.value.workshop?.trim()) return

    const current = filterOptionsMap.value[dashboardCode] as Record<string, unknown> | undefined
    const workshop = Array.isArray(current?.workshop) ? current.workshop as string[] : []
    filterOptionsMap.value[dashboardCode] = {
      ...(current || {}),
      line,
      _stencilAccountScope: accountScopeKey,
      _stencilLineScope: lineScopeKey,
      _stencilCachedAt: Date.now(),
    } as unknown as DashboardFilterOptions
    if (workshop.length > 0) {
      const status = Array.isArray(current?.status) ? current.status as string[] : []
      writeStencilFilterOptionsCache(values, workshop, line, status)
    }
  } catch (error) {
    if (prefetchId !== stencilLinePrefetchRequestId) return
    console.warn('[KBN-12] 线体筛选项预取失败', error)
    filterOptionsError.value = {
      ...copyRecord(filterOptionsError.value),
      [dashboardCode]: toUserFacingFilterError(error),
    }
  } finally {
    if (prefetchId === stencilLinePrefetchRequestId) {
      stencilLineOptionsLoading.value = false
    }
  }
}

function primeStencilStatusFilterOptions(
  values: Record<string, string>,
  changedKey?: string,
): void {
  const dashboardCode = 'stencil_status'
  const sync = getRealDashboardFilterOptions(dashboardCode, values)
  const prev = filterOptionsMap.value[dashboardCode] as Record<string, unknown> | undefined
  const accountScopeKey = buildStencilAccountScopeKey(values)
  const accountUnchanged = stencilAccountScopeMatches(prev?._stencilAccountScope, values)
  const status = displayStencilStatusFilterOptions()
  let workshop: string[] = []
  let line: string[] = []
  if (accountUnchanged) {
    workshop = Array.isArray(prev?.workshop) ? prev.workshop as string[] : []
    if (changedKey !== 'workshop') {
      line = Array.isArray(prev?.line) ? prev.line as string[] : []
    }
  }
  filterOptionsMap.value[dashboardCode] = {
    base: sync.base || [],
    accountSet: sync.accountSet || [],
    status,
    workshop,
    line,
    model: [],
    _stencilAccountScope: accountUnchanged && typeof prev?._stencilAccountScope === 'string'
      ? prev._stencilAccountScope
      : accountScopeKey,
    _stencilLineScope: buildStencilFilterScopeKey(values),
    _stencilModelScope: buildStencilModelScopeKey(values),
  } as unknown as DashboardFilterOptions
}

async function refreshStencilStatusFilterOptions(
  values: Record<string, string>,
  queryPrefix = '',
  options: { silent?: boolean; force?: boolean } = {},
): Promise<void> {
  const requestId = ++stencilCascadeRequestId
  const dashboardCode = 'stencil_status'
  // A line search may take over from a normal cascade. It inherits that cascade's visible
  // loading state and must be the task that releases it when the search completes.
  const inheritedLoading = filterOptionsLoading.value[dashboardCode] === true
  const accountScopeKey = buildStencilAccountScopeKey(values)
  const lineScopeKey = buildStencilFilterScopeKey(values)

  if (!options.force && !queryPrefix.trim()) {
    const cached = readStencilFilterOptionsCache(values)
    if (cached) {
      applyStencilFilterOptionsCache(values, cached)
      clearFilterOptionsError(dashboardCode)
      void refreshStencilStatusModelOptions(values)
      if (!values.workshop?.trim() && cached.line.length === 0) {
        void prefetchStencilStatusLineOptions(
          values,
          cached.accountScopeKey,
          cached.lineScopeKey,
          requestId,
        )
      }
      if (requestId === stencilCascadeRequestId) {
        filterOptionsLoading.value[dashboardCode] = false
      }
      return
    }
  }

  const routes = getCachedDashboardRoutes(dashboardCode)
  const isLineSearch = Boolean(queryPrefix.trim())
  if (!isLineSearch) {
    filterOptionsLoading.value[dashboardCode] = true
  }
  try {
    const result = await loadStencilStatusOracleCascade('accountSet', values, routes, queryPrefix)
    if (requestId !== stencilCascadeRequestId || selectedDashboard.value?.code !== dashboardCode) return
    if (buildStencilAccountScopeKey(filterValues.value) !== accountScopeKey) return
    if (buildStencilFilterScopeKey(filterValues.value) !== lineScopeKey) return
    const workshop = result.options.workshop || []
    const line = result.options.line || []
    const existing = filterOptionsMap.value[dashboardCode] as Record<string, unknown> | undefined
    const existingModel = existing?._stencilModelScope === buildStencilModelScopeKey(values)
      && Array.isArray(existing.model)
      ? existing.model as string[]
      : []
    filterOptionsMap.value[dashboardCode] = {
      base: result.options.base || [],
      accountSet: result.options.accountSet || [],
      status: result.options.status || [],
      workshop,
      line,
      model: existingModel,
      _stencilAccountScope: accountScopeKey,
      _stencilLineScope: lineScopeKey,
      _stencilModelScope: buildStencilModelScopeKey(values),
      _stencilCachedAt: Date.now(),
    } as unknown as DashboardFilterOptions
    if (!queryPrefix.trim() && workshop.length > 0) {
      writeStencilFilterOptionsCache(values, workshop, line, result.options.status || [])
    }
    if (!queryPrefix.trim()) void refreshStencilStatusModelOptions(values)
    clearFilterOptionsError(dashboardCode)
  } catch (error) {
    if (requestId !== stencilCascadeRequestId) return
    console.warn('[KBN-12] 筛选选项加载失败，保留同 scope 旧候选并展示错误', error)
    const sync = getRealDashboardFilterOptions(dashboardCode, filterValues.value)
    const previous = filterOptionsMap.value[dashboardCode] as Record<string, unknown> | undefined
    const sameAccountScope = stencilAccountScopeMatches(previous?._stencilAccountScope, filterValues.value)
    const sameLineScope = previous?._stencilLineScope === lineScopeKey
    filterOptionsMap.value[dashboardCode] = {
      base: sync.base || [],
      accountSet: sync.accountSet || [],
      status: sync.status || [],
      workshop: sameAccountScope && Array.isArray(previous?.workshop) ? previous.workshop as string[] : [],
      line: sameAccountScope && sameLineScope && Array.isArray(previous?.line)
        ? previous.line as string[] : [],
      model: sameAccountScope && previous?._stencilModelScope === buildStencilModelScopeKey(values)
        && Array.isArray(previous?.model) ? previous.model as string[] : [],
      _stencilAccountScope: accountScopeKey,
      _stencilLineScope: lineScopeKey,
      _stencilModelScope: buildStencilModelScopeKey(values),
      _stencilCachedAt: Date.now(),
    } as unknown as DashboardFilterOptions
    filterOptionsError.value = {
      ...copyRecord(filterOptionsError.value),
      [dashboardCode]: toUserFacingFilterError(error),
    }
  } finally {
    // Only the request that still owns the cascade may end its loading state. A line search
    // that inherited an in-flight normal load is allowed to release that inherited state.
    if ((!isLineSearch || inheritedLoading) && requestId === stencilCascadeRequestId) {
      filterOptionsLoading.value[dashboardCode] = false
    }
  }
}

function handleStencilLineSearch(query: string): void {
  if (selectedDashboard.value?.code !== 'stencil_status') return
  // 逐键搜索防抖：用户连续输入时只发最终关键字的请求，stencilCascadeRequestId 守卫丢弃陈旧响应。
  if (stencilLineSearchTimer) clearTimeout(stencilLineSearchTimer)
  stencilLineSearchTimer = setTimeout(() => {
    stencilLineSearchTimer = null
    if (selectedDashboard.value?.code !== 'stencil_status') return
    void refreshStencilStatusFilterOptions(filterValues.value, query)
  }, STENCIL_SEARCH_DEBOUNCE_MS)
}

function preserveWorkOrderSnapshotRequest(key: string, value: string): boolean {
  const code = selectedDashboard.value?.code
  if (code !== 'work_order_query' || key !== 'workshop' || !value.trim()) return false
  const previousRoute = resolveWorkOrderSnapshotRouteId(code, filterValues.value)
  const nextRoute = resolveWorkOrderSnapshotRouteId(code, { ...filterValues.value, [key]: value })
  return Boolean(previousRoute && previousRoute === nextRoute)
}

function handlePanelUpdateFieldValue(
  key: string,
  value: string,
  options: { immediate?: boolean } = {},
): void {
  const dashboardCode = selectedDashboard.value?.code
  if (dashboardCode !== 'work_order_query' || !preserveWorkOrderSnapshotRequest(key, value)) {
    cancelPortalSnapshotRetry()
  }
  cancelWorkOrderSegments()
  // 用户已改选择：上一次确认留下的「解析不出 routeId」文案不再成立，先撤销再重新计算。
  clearStaleRouteResolutionError(dashboardCode)
  if (dashboardCode === 'stencil_status') {
    clearRealCascadeDescendants(dashboardCode, key)
    const nextValues = { ...copyRecord(filterValues.value), [key]: value }
    if (key === 'base') {
      nextValues.accountSet = ''
      nextValues.workshop = ''
      nextValues.line = ''
      nextValues.model = ''
    } else if (key === 'accountSet') {
      nextValues.workshop = ''
      nextValues.line = ''
      nextValues.model = ''
    } else if (key === 'workshop') {
      nextValues.line = ''
      nextValues.model = ''
    } else if (key === 'line') {
      nextValues.model = ''
    }
    filterValues.value = nextValues
    if (key !== 'status' && key !== 'model') {
      primeStencilStatusFilterOptions(nextValues, key)
    }
    if (['base', 'accountSet', 'workshop'].includes(key)) {
      void refreshStencilStatusFilterOptions(nextValues, '', { silent: true })
    } else if (key === 'line') {
      void refreshStencilStatusModelOptions(nextValues)
    }
    return
  }
  if (dashboardCode === BOARD_TEST_STATUS_DASHBOARD_CODE) {
    // Parent/line changes invalidate the previous line's station-directory hint; the new
    // line's background directory read republishes it when it settles.
    if (['base', 'department', 'majorLine', 'workshop', 'line'].includes(key)) {
      resetBoardTestStatusHint()
    }
    // Station resource and process are a (resCode, opCode) pair, not a chain: the generic
    // downstream clear would always wipe a compatible sibling before the pairing check.
    if (key !== 'positionResource' && key !== 'process') {
      clearRealCascadeDescendants(dashboardCode, key)
      clearBoardTestStatusCascadeOptions(key)
    }
    const nextValues = { ...copyRecord(filterValues.value), [key]: value }
    // Station resource and process are a (resCode, opCode) pair, not an independent chain:
    // changing one clears only a sibling value that has no matching pair in the current line.
    if (key === 'positionResource') {
      nextValues.process = retainBoardTestStationSelection(nextValues.process, resolveBoardTestStatusProcessOptions(nextValues))
    } else if (key === 'process') {
      nextValues.positionResource = retainBoardTestStationSelection(nextValues.positionResource, resolveBoardTestStatusPositionResourceOptions(nextValues))
    }
    filterValues.value = nextValues
    if (['base', 'department', 'majorLine', 'workshop', 'line', 'positionResource', 'process'].includes(key)) {
      // Selecting a line only refreshes the optional station-filter pair. That fetch can be
      // cold (up to the 20s warming budget) but the line route is already resolvable, so it
      // must neither disable confirm nor publish a blocking panel error.
      const stationPhase = key === 'line' || key === 'positionResource' || key === 'process'
      if (key === 'line') {
        const stationState = getBoardTestStatusStationFilterState(nextValues)
        if (stationState == null || stationState === 'SYNCING') {
          boardTestStatusStationHint.value = '岗位资源/工序正在同步，请稍候…'
        }
      }
      void loadBoardTestStatusCascade(
        key,
        nextValues,
        stationPhase ? { manageLoading: false, silent: true } : {},
      )
    }
    return
  }
  if (isPasteHeadFilterDashboard(dashboardCode)) {
    const nextValues = applyPasteHeadFilterChange(filterValues.value, key, value)
    if (key === 'dashboardType') {
      // PH and SN have different department/workshop directories. Cancel the old type's
      // discovery and routeId; validate organization after the target directory is ready.
      pasteHeadDepartmentRequestId += 1
      pasteHeadWorkshopLoading.value = false
      nextValues.routeId = ''
      filterOptionsMap.value[dashboardCode!] = {
        ...(filterOptionsMap.value[dashboardCode!] || {}),
        workshop: [],
      }
      filterValues.value = nextValues
      clearFilterOptionsError(dashboardCode!)
      filterOptionsLoading.value[dashboardCode!] = true
      const catalogGeneration = ++pasteHeadTypeCatalogRequestId
      const targetBackendCode = getPasteHeadBackendCode(dashboardCode!, nextValues.dashboardType)
      if (targetBackendCode) {
        // The target type owns a different route catalog; load it before reading its account sets.
        // The catalog cache is a plain module map, so publish a revision the options computed reads.
        void loadPasteHeadTypeCatalog(
          pasteHeadDashboardCodeForBackend(targetBackendCode), catalogGeneration)
          .then(async (completed) => {
            if (!completed || catalogGeneration !== pasteHeadTypeCatalogRequestId
              || selectedDashboard.value?.code !== dashboardCode) return
            if (filterValues.value.department?.trim()) {
              await loadPasteHeadWorkshopsForAccountSet(
                dashboardCode!, filterValues.value.department.trim(),
                nextValues.dashboardType?.trim() || '',
              )
            }
          })
          .catch((error) => {
            if (
              catalogGeneration !== pasteHeadTypeCatalogRequestId
              || selectedDashboard.value?.code !== dashboardCode
            ) return
            filterOptionsError.value = {
              ...copyRecord(filterOptionsError.value),
              [dashboardCode!]: toUserFacingFilterError(error),
            }
          })
          .finally(() => {
            // Only the current type switch may end its own loading state. Leaving the dashboard
            // still ends that old task's loading flag; it just cannot touch a newer task.
            if (catalogGeneration === pasteHeadTypeCatalogRequestId) {
              filterOptionsLoading.value[dashboardCode!] = false
            }
          })
      } else {
        filterOptionsLoading.value[dashboardCode!] = false
      }
      return
    }
    filterValues.value = nextValues
    if (key === 'base') {
      pasteHeadDepartmentRequestId += 1
      pasteHeadWorkshopLoading.value = false
      filterOptionsMap.value[dashboardCode!] = {
        ...(filterOptionsMap.value[dashboardCode!] || {}),
        workshop: [],
      }
      return
    }
    if (key === 'department') {
      pasteHeadDepartmentRequestId += 1
      pasteHeadWorkshopLoading.value = false
      filterOptionsMap.value[dashboardCode!] = {
        ...(filterOptionsMap.value[dashboardCode!] || {}),
        workshop: [],
      }
      void loadPasteHeadWorkshopsForAccountSet(
        dashboardCode!,
        nextValues.department?.trim() || '',
        nextValues.dashboardType?.trim() || '',
      )
    }
    return
  }
  if (isSmtLineDashboard(dashboardCode)) {
    // 用户主动改值：本周期内豁免 prune（见 smtCascadeUserChangedKeys）。
    smtCascadeUserChangedKeys = new Set([key])
    clearSmtCascadeDescendants(key)
    clearSmtOracleCascadeOptions(key)
    const nextValues = { ...copyRecord(filterValues.value), [key]: value }
    filterValues.value = nextValues
    if (['department', 'majorLine', 'workshop'].includes(key)) {
      void loadSmtOracleCascade(key, nextValues)
    } else {
      // 逐级模式：基地是第 1 级，换基地要重新取该基地的账套清单（第 2 级）。
      // 先清空旧基地的候选，避免新基地的清单到达前下拉里留着上一基地的账套。
      if (key === 'base' && isSmtStepwiseCascade()) {
        smtStepwiseDepartments.value = []
        void loadSmtStepwiseDepartments(nextValues.base ?? '')
      }
      scheduleSmtCascadeRefresh()
    }
    if (key === 'line') {
      void autoSelectLineDashboardGeneralProcessSection(dashboardCode, nextValues)
    }
    return
  }
  if (isZeroDefectFamilyDashboard(dashboardCode)) {
    if (key === 'processSectionDisplay') return
    clearRealCascadeDescendants(dashboardCode, key)
    if (['department', 'workshop', 'process'].includes(key)) {
      clearZeroDefectOracleRaw(key)
    }
    let nextValues = { ...copyRecord(filterValues.value), [key]: value }
    const routes = getCachedDashboardRoutes(dashboardCode)
    // 「只允许清下游」：候选集可能还是上一级的，不能因此把用户刚选中的上级清掉。
    const preserveKeys = cascadeKeysUpToChangedKey(dashboardCode, key)
    if (routes.length > 0) {
      nextValues = dashboardCode === 'zero_defect'
        ? sanitizeZeroDefectFilterValues(routes, nextValues, getZeroDefectOracleCascadeOptions(), preserveKeys)
        : syncPersonnelQualificationFilterValues(routes, nextValues, getZeroDefectOracleCascadeOptions(), preserveKeys)
    } else {
      nextValues = {
        ...nextValues,
        taktMinutes: defaultZeroDefectTaktMinutes(nextValues.taktMinutes),
        processSectionDisplay: resolveZeroDefectProcessSectionDisplay(nextValues),
      }
    }
    filterValues.value = nextValues
    refreshZeroDefectFamilyRouteFilterOptions(dashboardCode, filterValues.value)
    if (['department', 'workshop', 'process'].includes(key) && filterValues.value.department?.trim()) {
      void loadZeroDefectOracleCascade(key, filterValues.value)
    }
    return
  }
  if (dashboardCode === 'key_personnel_attendance') {
    clearRealCascadeDescendants(dashboardCode, key)
    clearKeyPersonnelAttendanceOracleRaw(key)
    if (['base', 'accountSet', 'department', 'workshop'].includes(key)) {
      // Invalidate in-flight child loads immediately, before the debounced replacement starts.
      keyPersonnelAttendanceWorkshopRequestId += 1
      keyPersonnelAttendanceProcessSectionRequestId += 1
      keyPersonnelAttendanceWorkshopLoading.value = false
    }
    const nextValues = { ...copyRecord(filterValues.value), [key]: value }
    filterValues.value = nextValues
    // Moving to a different scope revokes the previous scope's error; the new cascade will
    // publish its own error if that scope fails.
    if (
      keyPersonnelAttendanceErrorScope
      && keyPersonnelAttendanceErrorScope !== keyPersonnelAttendanceScopeOf(nextValues)
    ) {
      keyPersonnelAttendanceErrorScope = ''
      keyPersonnelAttendanceErrorStep = ''
      clearFilterOptionsError(dashboardCode)
    }
    // loadKeyPersonnelAttendanceSnapshotCascade owns the Oracle parent load.
    const fetchIfMissing = Boolean(getRealDashboardRouteId(dashboardCode, nextValues)) && (
      key === 'department'
      || key === 'accountSet'
      || key === 'workshop'
      || (key === 'base' && Boolean(nextValues.accountSet?.trim()))
    )
    scheduleKeyPersonnelAttendanceCascade(key, nextValues, { fetchIfMissing })
    return
  }
  if (dashboardCode && isHmiWorkOrderFilterDashboard(dashboardCode)) {
    clearRealCascadeDescendants(dashboardCode, key)
    const nextValues = { ...copyRecord(filterValues.value), [key]: value }
    filterValues.value = nextValues
    refreshRouteCascadeOptions(dashboardCode, options.immediate === true)
    const fetchIfMissing = Boolean(nextValues.base?.trim() && nextValues.department?.trim()) && (
      key === 'base'
      || key === 'department'
      || key === 'workshop'
      || key === 'processSection'
      || (key === 'line' && Boolean(nextValues.processSection?.trim()))
    )
    scheduleHmiWorkOrderSnapshotCascade(key, nextValues, { fetchIfMissing })
    return
  }
  if (dashboardCode && (isWorkOrderFilterDashboard(dashboardCode) || isAssemblyLineDashboard(dashboardCode))) {
    clearRealCascadeDescendants(dashboardCode, key)
    const nextValues = { ...copyRecord(filterValues.value), [key]: value }
    filterValues.value = nextValues
    const routeId = getRealDashboardRouteId(dashboardCode, nextValues)
    const fetchIfMissing = Boolean(routeId) && (
      key === 'department'
      || key === 'workshop'
      || (key === 'base' && Boolean(nextValues.department?.trim()))
    )
    scheduleWorkOrderSnapshotCascade(key, nextValues, { fetchIfMissing })
    refreshRouteCascadeOptions(dashboardCode, true)
    return
  }
  if (dashboardCode && isCentralControlFamilyDashboard(dashboardCode)) {
    clearRealCascadeDescendants(dashboardCode, key)
    const nextValues = { ...copyRecord(filterValues.value), [key]: value }
    filterValues.value = nextValues
    refreshRouteCascadeOptions(dashboardCode, true)
    if (key === 'accountSet' /* || (dashboardCode === 'packaging_production' && key === 'department') */) {
      void loadCentralControlWorkshopCascade(dashboardCode as 'central_control' | 'packaging_production', nextValues)
    }
    return
  }
  if (dashboardCode === 'equipment_maintenance') {
    if (key === 'base') {
      clearRealCascadeDescendants(dashboardCode, key)
      const nextValues = { ...copyRecord(filterValues.value), [key]: value }
      filterValues.value = nextValues
      refreshRouteCascadeOptions(dashboardCode, options.immediate === true)
      return
    }
    if (key === 'department') {
      const nextValues = {
        ...copyRecord(filterValues.value),
        [key]: value,
        processSection: '',
        line: '',
      }
      filterValues.value = nextValues
      void loadEquipmentMaintenanceMesCascade(key, nextValues)
      return
    }
    if (key === 'processSection') {
      const nextValues = { ...copyRecord(filterValues.value), [key]: value, line: '' }
      filterValues.value = nextValues
      void loadEquipmentMaintenanceMesCascade(key, nextValues)
      return
    }
    if (key === 'line') {
      filterValues.value = { ...copyRecord(filterValues.value), [key]: value }
      return
    }
    filterValues.value = { ...copyRecord(filterValues.value), [key]: value }
    return
  }
  if (dashboardCode === 'motherboard_repair') {
    const nextValues = { ...copyRecord(filterValues.value), [key]: value }
    if (key === 'base') {
      nextValues.department = ''
      nextValues.workshop = ''
      nextValues.customerType = ''
      nextValues.project = ''
    } else if (key === 'department') {
      nextValues.workshop = ''
      nextValues.customerType = ''
      nextValues.project = ''
    } else if (key === 'workshop' || key === 'customerType') {
      nextValues.project = ''
    }
    filterValues.value = nextValues
    refreshRouteCascadeOptions(dashboardCode, true)
    if (key === 'base' || key === 'department') {
      void loadMainboardRepairWorkshopCascade(nextValues)
    }
    if (key === 'workshop' || key === 'customerType') {
      const fetchIfMissing = Boolean(getRealDashboardRouteId(dashboardCode, nextValues))
      void loadMainboardRepairSnapshotCascade(key, nextValues, { fetchIfMissing })
    }
    return
  }
  if (dashboardCode === 'smt_repair_workorder') {
    if (key === 'base') {
      clearRealCascadeDescendants(dashboardCode, key)
      const nextValues = { ...copyRecord(filterValues.value), [key]: value, project: '', customer: '', workOrder: '' }
      filterValues.value = nextValues
      const live = getRealDashboardFilterOptions(dashboardCode, nextValues)
      filterOptionsMap.value[dashboardCode] = {
        ...(filterOptionsMap.value[dashboardCode] || {}),
        ...live,
        ...emptySmtRepairWorkOrderSnapshotFilterOptions(),
      }
      refreshRouteCascadeOptions(dashboardCode, true)
      return
    }
    if (key === 'department') {
      clearRealCascadeDescendants(dashboardCode, key)
      const nextValues = { ...copyRecord(filterValues.value), [key]: value, project: '', customer: '', workOrder: '' }
      filterValues.value = nextValues
      filterOptionsMap.value[dashboardCode] = {
        ...(filterOptionsMap.value[dashboardCode] || {}),
        ...getRealDashboardFilterOptions(dashboardCode, nextValues),
        ...emptySmtRepairWorkOrderSnapshotFilterOptions(),
      }
      refreshRouteCascadeOptions(dashboardCode, true)
      void loadSmtRepairWorkOrderWorkshopCascade(nextValues)
      return
    }
    if (key === 'workshop') {
      clearRealCascadeDescendants(dashboardCode, key)
      const nextValues = { ...copyRecord(filterValues.value), [key]: value, project: '', customer: '', workOrder: '' }
      filterValues.value = nextValues
      // The user has chosen a workshop from the authoritative directory (or cleared it), so the
      // previous "selected workshop disappeared" prompt no longer applies.
      clearFilterOptionsError(dashboardCode)
      const fetchIfMissing = Boolean(getRealDashboardRouteId(dashboardCode, nextValues))
      void loadSmtRepairWorkOrderSnapshotCascade(key, nextValues, { fetchIfMissing })
      return
    }
    if (key === 'project' || key === 'customer' || key === 'workOrder') {
      // Project, customer and work order come from one raw detail relation. Changing one must
      // clear only sibling values that no longer have a matching combination.
      const nextValues = { ...copyRecord(filterValues.value), [key]: value }
      const routeId = getRealDashboardRouteId(dashboardCode, nextValues)
      const segcode = resolveSmtRepairWorkOrderSegcode(nextValues, getCachedDashboardRoutes(dashboardCode))
      const snapshot = routeId ? smtRepairWorkOrderSnapshotCache.get(`${routeId}|${segcode}`) : undefined
      if (snapshot) {
        const options = cascadeSmtRepairWorkOrderSnapshotFilterOptions(snapshot, nextValues)
        const validProjects = options.project ?? []
        const validCustomers = options.customer ?? []
        const validWorkOrders = options.workOrder ?? []
        if (key === 'project' || key === 'customer') {
          nextValues.project = splitSmtRepairFilterSelection(nextValues.project)
            .filter((item) => validProjects.includes(item)).join(',')
          nextValues.customer = splitSmtRepairFilterSelection(nextValues.customer)
            .filter((item) => validCustomers.includes(item)).join(',')
          nextValues.workOrder = splitSmtRepairFilterSelection(nextValues.workOrder)
            .filter((item) => validWorkOrders.includes(item)).join(',')
        }
      }
      filterValues.value = nextValues
      void loadSmtRepairWorkOrderSnapshotCascade(key, nextValues)
      return
    }
    filterValues.value = { ...copyRecord(filterValues.value), [key]: value }
    return
  }
  if (dashboardCode === PRODUCTION_PROCESS_WIP_DASHBOARD_CODE) {
    invalidateProductionProcessWipPanelRequests()
    clearRealCascadeDescendants(dashboardCode, key)
    const nextValues = { ...copyRecord(filterValues.value), [key]: value }
    filterValues.value = nextValues
    clearFilterOptionsError(dashboardCode)
    publishProductionProcessWipOptions(nextValues)
    if (['base', 'department', 'workshop', 'processSection'].includes(key)) {
      void loadProductionProcessWipCascade(key, nextValues)
    }
    return
  }
  if (dashboardCode === 'smt_material_deduction') {
    clearRealCascadeDescendants(dashboardCode, key)
    const nextValues = { ...copyRecord(filterValues.value), [key]: value }
    filterValues.value = nextValues
    if (key === 'department') {
      void loadKbn04StepwiseLines(nextValues.department?.trim() || '')
    }
    refreshRouteCascadeOptions(dashboardCode, options.immediate === true)
    return
  }
  clearRealCascadeDescendants(dashboardCode || '', key)
  filterValues.value = { ...copyRecord(filterValues.value), [key]: value }
  if (dashboardCode && shouldUseRouteCascadeMerge(dashboardCode)) {
    refreshRouteCascadeOptions(dashboardCode, options.immediate === true)
  }
}

function handlePanelSelectChange(key: string, event: Event): void {
  const select = event.target as HTMLSelectElement
  const value = select.multiple
    ? Array.from(select.selectedOptions).map((option) => option.value).join(',')
    : select.value
  handlePanelUpdateFieldValue(key, value, { immediate: true })
}

// ────────────────────────────────────────────────────────────────────────────
//  SMT 贴片生产达成看板 — 多级级联筛选逻辑
//
//  级联关系:
//    base → department → majorLine → workshop → line → processSection → model
// ────────────────────────────────────────────────────────────────────────────

const SMT_CASCADE_FIELDS = ['base', 'department', 'majorLine', 'workshop', 'line', 'processSection', 'model'] as const

function clearSmtCascadeDescendants(changedKey: string): void {
  const index = SMT_CASCADE_FIELDS.indexOf(changedKey as (typeof SMT_CASCADE_FIELDS)[number])
  if (index < 0) return
  const downstream = SMT_CASCADE_FIELDS.slice(index + 1)
  const nextValues = { ...copyRecord(filterValues.value) }
  let changed = false
  downstream.forEach((key) => {
    if (nextValues[key]) {
      nextValues[key] = ''
      changed = true
    }
  })
  const resetsDerivedDisplay = downstream.includes('model')
  if (!changed && !resetsDerivedDisplay) return
  if (resetsDerivedDisplay) {
    nextValues.attendance = ''
    nextValues.attendanceStandard = ''
    nextValues.dailyTarget = ''
    nextValues.hourlyStandardOutput = ''
  }
  filterValues.value = nextValues
}

/** SMT 级联选项（动态，由 watch 驱动） */
const smtCascadeOptions = ref<{
  customers: string[]
  processSections: string[]
  lines: string[]
  bases: string[]
  departments: string[]
  majorLines: string[]
  workshops: string[]
  models: string[]
}>({
  customers: [],
  processSections: [],
  lines: [],
  bases: [],
  departments: [],
  majorLines: [],
  workshops: [],
  models: [],
})
/**
 * 「项目」候选：当前线体快照工单的项目字段（通用机型/客户项目名/项目号/制造机型）。
 *
 * 候选按 routeId 关联；线体或工段变化后 routeId 不匹配即清空，避免把上一条线体的
 * 项目带到新线体。首次快照预热使用共用的有界等待与取消机制，面板保持打开即可收到候选。
 */
const smtSnapshotProjectOptions = ref<{
  routeId: string
  options: string[]
  loadedAt: number
}>({ routeId: '', options: [], loadedAt: 0 })
const SMT_PROJECT_OPTIONS_REFRESH_MS = 30_000
let smtSnapshotProjectOptionsRequestId = 0
let smtSnapshotProjectOptionsTimer: ReturnType<typeof setTimeout> | null = null
let smtSnapshotProjectOptionsAbort: AbortController | null = null
let smtSnapshotProjectOptionsPendingRouteId = ''
const smtOracleCascade = ref<{
  majorLines: string[]
  workshops: string[]
  lines: string[]
}>({
  majorLines: [],
  workshops: [],
  lines: [],
})
/**
 * 线体族级联第 1/2 级（基地 → 账套）的**逐级**结果。
 *
 * 2026-10-17：后端新增 `GET /v1/kbn01/bases` 与 `GET /v1/kbn01/bases/{base}/departments`，
 * 把「选基地 → 选账套」这两级从全量授权路由（实测 31,824 条 ≈ 9.4MB）里解放出来。
 * 两个数组为空时（老后端 404 / 尚未返回）继续用路由目录取值，因此授权路由仍是兜底来源。
 *
 * 保留**完整选项对象**（而不只是展示名）：基地代号是下一级的路径参数，
 * 制造部代号（bigsscode）是 filter-catalog 的路径参数 —— 两者都由它解析，不再从授权路由反查。
 */
const smtStepwiseBases = ref<Kbn01BaseOption[]>([])
const smtStepwiseDepartments = ref<Kbn01DepartmentOption[]>([])
/** 逐级累积的授权路由子集去重键（routeId）；全量清单模式下恒为空。 */
let smtStepwiseScopedRouteKeys = new Set<string>()
let smtOracleCascadeRequestId = 0
const smtOracleCascadeLoading = ref(0)
const authorizedSmtRoutes = ref<Kbn01RouteOption[]>([])
/**
 * 线体看板-HMI 的 TBLSEG 车间目录。
 *
 * 帐套沿用前端统称并隐藏独立制造部层级，车间/线体取后端 filter-catalog 的
 * TBLSEG.SEGDESC / TBLSS，工段取目录的唯一工段。
 */
const smtHmiWorkshops = ref<Kbn01HmiWorkshopOption[]>([])
let smtHmiWorkshopScopeKey = ''
let smtHmiWorkshopRequestId = 0
let smtHmiWorkshopRetryTimer: ReturnType<typeof window.setTimeout> | undefined
const smtRouteCascadeIndex = ref<SmtRouteCascadeIndex | null>(null)
const lineDashboardGeneralRoutes = ref<DashboardRouteRecord[]>([])
let lineDashboardGeneralRoutesPromise: Promise<DashboardRouteRecord[]> | null = null
/** 当前工段回填目录对应的账套范围：`''` = 全量，`null` = 尚未加载/已失效。 */
let lineDashboardGeneralRoutesScope: string | null = null
let smtCascadeRequestId = 0
let smtCascadePanelEpoch = 0
let smtCascadeLoadingDashboardCode: string | undefined
const removeLineProcessSectionCacheListener = onAuthCacheSessionChange(() => {
  invalidateSmtCascadeInitialization()
  clearSmtRouteMetadata()
})
let cachedAuthorizedProcessSections: { routes: readonly Kbn01RouteOption[]; sections: string[]; useMesProcessSection: boolean } | null = null

function resetSmtSnapshotProjectOptions(): void {
  smtSnapshotProjectOptionsRequestId += 1
  if (smtSnapshotProjectOptionsTimer) {
    clearTimeout(smtSnapshotProjectOptionsTimer)
    smtSnapshotProjectOptionsTimer = null
  }
  smtSnapshotProjectOptionsAbort?.abort()
  smtSnapshotProjectOptionsAbort = null
  smtSnapshotProjectOptionsPendingRouteId = ''
  smtSnapshotProjectOptions.value = { routeId: '', options: [], loadedAt: 0 }
}

function invalidateSmtCascadeInitialization(): void {
  smtCascadeRequestId += 1
  smtCascadePanelEpoch += 1
  smtOracleCascadeRequestId += 1
  clearSmtHmiWorkshops()
  lineDashboardGeneralRoutesPromise = null
  resetSmtSnapshotProjectOptions()
  if (smtCascadeLoadingDashboardCode) {
    filterOptionsLoading.value = {
      ...copyRecord(filterOptionsLoading.value), [smtCascadeLoadingDashboardCode]: false,
    }
    smtCascadeLoadingDashboardCode = undefined
  }
}

function clearSmtRouteMetadata(): void {
  resetSmtSnapshotProjectOptions()
  authorizedSmtRoutes.value = []
  smtRouteCascadeIndex.value = null
  cachedAuthorizedProcessSections = null
  lineDashboardGeneralRoutes.value = []
  lineDashboardGeneralRoutesScope = null
  smtOracleCascade.value = { majorLines: [], workshops: [], lines: [] }
  smtStepwiseBases.value = []
  smtStepwiseDepartments.value = []
  smtStepwiseScopedRouteKeys = new Set()
  smtCascadeOptions.value = {
    customers: [], processSections: [], lines: [], bases: [], departments: [],
    majorLines: [], workshops: [], models: [],
  }
}

/** 逐级模式是否已就绪（基地清单到手 = 后端已部署逐级端点）。 */
function isSmtStepwiseCascade(): boolean {
  return smtStepwiseBases.value.length > 0
}

/**
 * 账套代号：逐级模式取 `/bases/{base}/departments` 的权威配对，否则返回 `''`（由调用方回落到路由反查）。
 */
function resolveSmtStepwiseBigsscode(values: Record<string, string>): string {
  if (!isSmtStepwiseCascade()) return ''
  return resolveKbn01CascadeDepartmentBigsscode(values.base ?? '', values.department ?? '')
}

/**
 * 非逐级（兜底）模式下，当前筛选能否安全确定一个账套 bigsscode。
 *
 * 优先用逐级部门目录的权威配对。没有时只从**已加载的授权路由**反查，并回填路由记录里的
 * 原始大小写（如 `LCT_MESProd`）——后端按 `bigsscode` 精确匹配，静态映射表的小写键
 * （`lct_mesprod`）不能直接当请求参数。两条来源都拿不准时返回 `''`，调用方保持全量兜底。
 */
function resolveSmtFallbackFetchBigsscode(values: Record<string, string>): string {
  const department = values.department?.trim() ?? ''
  if (!department) return ''
  const fromCascade = resolveKbn01CascadeDepartmentBigsscode(values.base ?? '', department)
  if (fromCascade) return fromCascade
  if (authorizedSmtRoutes.value.length === 0) return ''
  const fromDirectory = resolveSmtDepartmentBigsscode(department, authorizedSmtRoutes.value)
  if (!fromDirectory) return ''
  const wanted = normalizeKbn01RouteValue(fromDirectory)
  const matched = authorizedSmtRoutes.value.find(
    (route) => normalizeKbn01RouteValue(route.bigsscode) === wanted,
  )
  return matched ? matched.bigsscode.trim() : ''
}

/**
 * 逐级累积：filter-catalog 的 lines 层级（含 routeId / kanbanType / processSectionCode）
 * → 授权路由子集 + 工段回填目录 + 级联索引。
 *
 * 只做**并集**（按 routeId 去重）：用户回退上级再选回来时，已累积的线体仍然可用，
 * 不因为「这一层重新拉了一次」而把别处已加载的路由丢掉。
 */
function mergeSmtScopedRoutes(scope: Kbn01PortalScopedRoutes): void {
  const added = scope.routes.filter((route) => !smtStepwiseScopedRouteKeys.has(route.routeId))
  if (added.length === 0) return
  for (const route of added) smtStepwiseScopedRouteKeys.add(route.routeId)
  authorizedSmtRoutes.value = [...authorizedSmtRoutes.value, ...added]
  // 工段回填目录与路由索引都从同一批补强记录长出来（此前两者都取自全量清单）。
  lineDashboardGeneralRoutes.value = [
    ...lineDashboardGeneralRoutes.value,
    ...added.map((route) => ({ ...route })),
  ]
  // 逐级累积的是部分授权子集，不能冒充某个账套切片或全量目录。
  lineDashboardGeneralRoutesScope = null
  cachedAuthorizedProcessSections = null
  smtRouteCascadeIndex.value = buildSmtRouteCascadeIndex(
    authorizedSmtRoutes.value,
    isKbn01SmtPortalDashboardCode(selectedDashboard.value?.code),
  )
}

async function ensureLineDashboardGeneralRoutes(): Promise<DashboardRouteRecord[]> {
  const namespace = getAuthCacheNamespace()
  const panelEpoch = smtCascadePanelEpoch
  // 同范围目录已在手（例如兜底初始化刚拉完的全量清单）就不再重复请求切片。
  const requestedBigsscode = resolveSmtFallbackFetchBigsscode(filterValues.value)
  if (
    lineDashboardGeneralRoutesScope === requestedBigsscode
    && lineDashboardGeneralRoutes.value.length > 0
  ) {
    return lineDashboardGeneralRoutes.value
  }
  if (!lineDashboardGeneralRoutesPromise) {
    // 能确定当前账套时只取该切片；解析不出时保持全量兜底，不猜代号。
    const bigsscode = requestedBigsscode
    // Both backend paths expose the same authorized catalog. Reuse K01's
    // session-owned cache and original fetch time instead of a second cache.
    const task = fetchKbn01Routes(bigsscode ? { bigsscode } : {})
      .then((result) => {
        if (
          getAuthCacheNamespace() !== namespace
          || panelEpoch !== smtCascadePanelEpoch
          || (bigsscode !== '' && resolveSmtFallbackFetchBigsscode(filterValues.value) !== bigsscode)
        ) {
          throw new Error('筛选加载已取消')
        }
        if (!result.data) throw new Error(buildSmtRouteMetaErrorMessage(result.error?.code))
        const routes = result.data.map((route) => ({ ...route }))
        lineDashboardGeneralRoutes.value = routes
        lineDashboardGeneralRoutesScope = bigsscode
        return routes
      })
      .finally(() => {
        if (lineDashboardGeneralRoutesPromise === task) lineDashboardGeneralRoutesPromise = null
      })
    lineDashboardGeneralRoutesPromise = task
  }
  return lineDashboardGeneralRoutesPromise
}

/** 线体选定后按通用线体路由目录自动回填工段。 */
async function autoSelectLineDashboardGeneralProcessSection(
  dashboardCode: string | undefined,
  values: Record<string, string>,
  loadedRoutes?: readonly DashboardRouteRecord[],
  isCurrent: () => boolean = () => true,
): Promise<void> {
  if (!dashboardCode || !values.line?.trim()) return
  if (!usesLineDashboardGeneralProcessSections(dashboardCode)) return
  // HMI 的工段来自 zkkbsscode 车间名后缀（见 refresh/prune），不再按 KBN-01 线体目录回填。
  if (isHmiLineDashboard(dashboardCode)) return
  const selectedValues = { ...values }
  const namespace = getAuthCacheNamespace()
  const panelEpoch = smtCascadePanelEpoch
  try {
    // 逐级模式：工段回填只用**已累积**的线体记录（filter-catalog 的 lines 层级带
    // processSectionCode/Name），不再为了回填拉一次全量清单。
    const routes = loadedRoutes
      ?? (isSmtStepwiseCascade() ? lineDashboardGeneralRoutes.value : await ensureLineDashboardGeneralRoutes())
    if (
      !isCurrent()
      || getAuthCacheNamespace() !== namespace
      || panelEpoch !== smtCascadePanelEpoch
      || selectedDashboard.value?.code !== dashboardCode
      || ['base', 'department', 'majorLine', 'workshop', 'line'].some(
        (key) => filterValues.value[key]?.trim() !== selectedValues[key]?.trim(),
      )
    ) return
    const section = resolveLineDashboardGeneralProcessSection(routes, selectedValues)
    if (section && filterValues.value.processSection?.trim() !== section) {
      // 与级联自动赋值共用守卫，避免回填触发 watcher 再次刷新/清理筛选值。
      pruningSmtCascadeSelections = true
      filterValues.value = { ...copyRecord(filterValues.value), processSection: section }
      queueMicrotask(() => {
        pruningSmtCascadeSelections = false
      })
    }
    refreshSmtCascadeOptions()
  } catch (error) {
    console.warn('[LINE_DASHBOARD_GENERAL] 工段自动回填失败，保留手动选择', error)
  }
}

function getAuthorizedApiProcessSections(): string[] {
  const useMesProcessSection = isKbn01SmtPortalDashboardCode(selectedDashboard.value?.code)
  if (
    cachedAuthorizedProcessSections
    && cachedAuthorizedProcessSections.routes === authorizedSmtRoutes.value
    && cachedAuthorizedProcessSections.useMesProcessSection === useMesProcessSection
  ) {
    return cachedAuthorizedProcessSections.sections
  }
  const sections = collectProcessSectionsFromRoutes(authorizedSmtRoutes.value, useMesProcessSection)
  cachedAuthorizedProcessSections = {
    routes: authorizedSmtRoutes.value,
    sections,
    useMesProcessSection,
  }
  return sections
}

/**
 * 级联索引必须使用**全量**授权路由：routeId 带 `%XX` 只说明 segcode 是中文制造部名，请求侧原样透传
 * （`encodeRouteId()`）即可，不等于该路由不可用。若按 routeId 字符串形态整条删路由，会连带删掉由路由
 * 索引长出来的账套 / 制造部维度（现场表现为整个账套从下拉里消失）。
 */

/** 恢复筛选条件时跳过级联 watcher，避免 watcher 清除已恢复的值 */
let restoringFilters = false
let pruningSmtCascadeSelections = false
let smtCascadeRefreshTimer: ReturnType<typeof setTimeout> | null = null
let smtSnapshotPrefetchTimer: ReturnType<typeof setTimeout> | null = null
// 筛选字段变化触发的全量快照级联（推导下级选项）与钢网线体搜索：
// 统一 trailing 防抖，避免连续改字段/逐键搜索时每个中间值都发一次重请求。
// 最终值的请求仍会发出；各函数内部的 requestId 守卫负责丢弃陈旧响应。
let workOrderCascadeTimer: ReturnType<typeof setTimeout> | null = null
let hmiWorkOrderCascadeTimer: ReturnType<typeof setTimeout> | null = null
let keyPersonnelCascadeTimer: ReturnType<typeof setTimeout> | null = null
let stencilLineSearchTimer: ReturnType<typeof setTimeout> | null = null
let kbn04SnapshotPrefetchTimer: ReturnType<typeof setTimeout> | null = null
/**
 * KBN-04 逐级筛选：基地/账套来自 `GET …/SMT_MATERIAL_DEDUCTION/factories`，
 * 线体来自 `GET …/factories/{bigsscode}/lines`（一级选中再请求下一级）。
 *
 * 轨道（track）没有逐级端点，仍由路由目录派生；两个数组为空时（接口失败 / 端点未部署）
 * 全部字段继续走路由目录兜底，面板不会因此变空。
 */
const kbn04StepwiseOptions = ref<{ base: string[]; department: string[]; departmentsByBase: Record<string, string[]>; lineCode: string[] }>({
  base: [],
  department: [],
  departmentsByBase: {},
  lineCode: [],
})
/** 线体选项所属的账套展示值；与当前选中账套不一致时不得使用（防止上一账套的线体串档）。 */
const kbn04StepwiseLineScope = ref('')
const kbn04LineLoading = ref(false)
let kbn04StepwiseRequestId = 0
let cancelActiveSmtSnapshotPrefetch: (() => void) | null = null
let cancelActiveKbn04SnapshotPrefetch: (() => void) | null = null
let cancelActiveKbn17SnapshotPrefetch: (() => void) | null = null

/** KBN-04 一级：基地 + 账套（端点未部署 / 失败时保持空数组，交由路由目录兜底）。 */
async function loadKbn04StepwiseFactories(): Promise<void> {
  const namespace = getAuthCacheNamespace()
  const requestId = ++kbn04StepwiseRequestId
  try {
    const options = await fetchKbn04StepwiseFactories()
    if (getAuthCacheNamespace() !== namespace || requestId !== kbn04StepwiseRequestId) return
    kbn04StepwiseOptions.value = {
      ...kbn04StepwiseOptions.value,
      base: options.base,
      department: options.department,
      departmentsByBase: options.departmentsByBase,
    }
    refreshRouteCascadeOptions('smt_material_deduction', true)
  } catch (error) {
    console.warn('[KBN-04] 账套逐级列表加载失败，回退到授权路由目录', error)
  }
}

/** KBN-04 二级：所选账套下的线体。 */
async function loadKbn04StepwiseLines(department: string): Promise<void> {
  const selected = department.trim()
  const bigsscode = selected ? resolveKbn04BigsscodeForDepartment(selected) : ''
  if (!bigsscode) {
    kbn04StepwiseOptions.value = { ...kbn04StepwiseOptions.value, lineCode: [] }
    kbn04StepwiseLineScope.value = ''
    kbn04LineLoading.value = false
    return
  }
  const namespace = getAuthCacheNamespace()
  const requestId = ++kbn04StepwiseRequestId
  kbn04LineLoading.value = true
  try {
    const lines = await fetchKbn04StepwiseLines(bigsscode)
    if (
      getAuthCacheNamespace() !== namespace
      || requestId !== kbn04StepwiseRequestId
      || filterValues.value.department?.trim() !== selected
    ) return
    kbn04StepwiseOptions.value = { ...kbn04StepwiseOptions.value, lineCode: lines }
    kbn04StepwiseLineScope.value = selected
    refreshRouteCascadeOptions('smt_material_deduction', true)
  } catch (error) {
    console.warn('[KBN-04] 线体逐级列表加载失败，回退到授权路由目录', error)
  } finally {
    if (requestId === kbn04StepwiseRequestId) kbn04LineLoading.value = false
  }
}

function cancelKbn04SnapshotPrefetch(): void {
  if (kbn04SnapshotPrefetchTimer) {
    clearTimeout(kbn04SnapshotPrefetchTimer)
    kbn04SnapshotPrefetchTimer = null
  }
  cancelActiveKbn04SnapshotPrefetch?.()
  cancelActiveKbn04SnapshotPrefetch = null
}

function cancelSmtSnapshotPrefetch(): void {
  if (smtSnapshotPrefetchTimer) {
    clearTimeout(smtSnapshotPrefetchTimer)
    smtSnapshotPrefetchTimer = null
  }
  cancelActiveSmtSnapshotPrefetch?.()
  cancelActiveSmtSnapshotPrefetch = null
}

function cancelKbn17SnapshotPrefetch(): void {
  cancelActiveKbn17SnapshotPrefetch?.()
  cancelActiveKbn17SnapshotPrefetch = null
}

function buildSmtRouteMetaErrorMessage(
  code?: string,
): string {
  // 错误文案统一走共享用户口径，本函数不再自带面向开发的说明。
  return formatUserFacingFilterError({
    source: 'smt-route-meta',
    status: code === 'AUTHENTICATION_REQUIRED' ? 401 : code === 'FORBIDDEN' ? 403 : 0,
    detail: code,
  })
}

function isCurrentSmtPortalCombinationSelectable(processSection: string, line: string): boolean {
  return hasAuthorizedPortalDataInIndex(
    smtRouteCascadeIndex.value,
    getSelectedSmtOrgFilters(),
    processSection,
    line,
  )
}

const hmiWorkOrderDataHint = computed(() => {
  const code = selectedDashboard.value?.code
  if (!isHmiWorkOrderFilterDashboard(code)) return ''
  const routeError = filterOptionsError.value[code!]
  if (routeError) return routeError
  const routes = getCachedDashboardRoutes(code!) as HmiWorkOrderRouteRecord[]
  return buildHmiWorkOrderFilterHint(routes, filterValues.value)
})

const workOrderQueryDataHint = computed(() => {
  const code = selectedDashboard.value?.code
  if (!isWorkOrderFilterDashboard(code) && !isAssemblyLineDashboard(code)) return ''
  return workOrderSnapshotHint.value[code!] || ''
})

const filterPanelDataHint = computed(() => {
  if (activeFilterPanelOptionsLoading.value) return ''
  const code = activeSelectedDashboard.value?.code
  if (!code) return ''
  if (code === BOARD_TEST_STATUS_DASHBOARD_CODE) return boardTestStatusStationHint.value
  if (code === 'key_personnel_attendance' && keyPersonnelAttendanceDepartmentError.value) {
    return keyPersonnelAttendanceDepartmentError.value
  }
  if (isSmtLineDashboard(code)) return smtAuthorizedDataHint.value
  if (isHmiWorkOrderFilterDashboard(code)) return hmiWorkOrderDataHint.value
  if (isWorkOrderFilterDashboard(code) || isAssemblyLineDashboard(code)) return workOrderQueryDataHint.value
  return ''
})

const activeFilterPanelOptionsError = computed(() => {
  const code = activeSelectedDashboard.value?.code
  if (!code || code === 'stencil_status') return null
  return filterOptionsError.value[code] ?? null
})

const activeFilterPanelOptionsLoading = computed(() => {
  const code = activeSelectedDashboard.value?.code
  if (!code) return false
  if (filterOptionsLoading.value[code]) return true
  if (code === PRODUCTION_PROCESS_WIP_DASHBOARD_CODE && productionProcessWipCascadeLoading.value) return true
  // KBN-15 cascade warming must not disable confirm: the required-field validation and the
  // authorized /routes fallback already gate it. Field-level spinners still use
  // boardTestStatusCascadeLoading in activeFilterPanelFields.
  if (code === 'equipment_maintenance' && equipmentMaintenanceMesCascadeLoading.value) return true
  if (code === 'smt_repair_workorder' && smtRepairWorkOrderSnapshotLoading.value) return true
  if ((isWorkOrderFilterDashboard(code) || isAssemblyLineDashboard(code)) && workOrderSnapshotLoading.value[code]) return true
  if (isHmiWorkOrderFilterDashboard(code) && workOrderSnapshotLoading.value[code]) return true
  if (code === 'key_personnel_attendance' && (keyPersonnelAttendanceDepartmentLoading.value || keyPersonnelAttendanceWorkshopLoading.value)) return true
  if (isPasteHeadFilterDashboard(code) && pasteHeadWorkshopLoading.value) return true
  if (code === 'smt_material_deduction' && kbn04LineLoading.value) return true
  return false
})

const activeWorkOrderSnapshotLoading = computed(() => {
  const code = activeSelectedDashboard.value?.code
  if (!code) return false
  return Boolean(workOrderSnapshotLoading.value[code])
})

const smtAuthorizedDataHint = computed(() => {
  if (!isSmtLineDashboard(selectedDashboard.value?.code)) return ''
  const total = authorizedSmtRoutes.value.length
  // 逐级模式下授权路由是**随着展开层级累积**的，还没展开到车间时恒为 0 ——
  // 那不是「账号没有授权」，只是「还没加载」，不能据此弹提示。
  if (total === 0) {
    return isSmtStepwiseCascade() ? '' : '当前账号暂无 KBN-01 授权路由，无法筛选有数据的线体。'
  }
  const orgFilters = getSelectedSmtOrgFilters()
  const scoped = countAuthorizedPortalDataEntries(smtRouteCascadeIndex.value, orgFilters)
  const processSection = filterValues.value.processSection?.trim() || ''
  const lineCount = smtCascadeOptions.value.lines.length

  // 【有意为之】不再用「当前组织/车间下没有可映射工段」反推预警：
  // KBN-01 路由只覆盖该看板服务的线体，其它线体显示空看板是预期行为
  // （现场 22P01 需求：无数据不弹预警，由使用者自行判断筛选是否正确）。
  // 因此这里刻意不读 sectionCount，也不再对「已选线体」做拦截。

  if (processSection && lineCount === 0 && orgFilters.base && orgFilters.department) {
    const workshopsWithLines = querySmtWorkshopsWithLines(
      smtRouteCascadeIndex.value,
      orgFilters,
      processSection,
    )
    if (workshopsWithLines.length > 0) {
      const preview = workshopsWithLines.slice(0, 3).join('、')
      const suffix = workshopsWithLines.length > 3 ? ` 等 ${workshopsWithLines.length} 个车间` : ''
      if (orgFilters.workshop) {
        return `当前车间下没有「${processSection}」线体。请改选贴片/对应车间，例如：${preview}${suffix}；或清空「车间」后查看全部线体。`
      }
      return `已选制程段「${processSection}」但尚未匹配线体，请先选择车间（例如：${preview}${suffix}）。`
    }
  }

  if (scoped === 0 && filterValues.value.workshop) {
    return `已加载 ${total} 条授权路由，但当前基地/账套/制造部/车间下没有可查询组合，请调整上级筛选。`
  }
  return ''
})

/**
 * 级联选项变化后的收口：① 清空已失效的线体/工段；② R4/R36「选线体自动带出工段」。
 *
 * ②只在**工段为空**时赋值 —— 用户已选的合法工段不会被这里改写。
 * 两者都是**程序性赋值**，统一走 `pruningSmtCascadeSelections` 守卫，
 * 避免 `watch → 赋值 → watch` 自激。
 *
 * ⚠️ 2026-09-29 现场复测后已加三重限制，见下面 `pruneInvalidSmtCascadeSelections` 的函数头。
 */
/**
 * 「只允许清下游」不变量的 SMT 版（2026-09-29 现场复测）：
 *
 * 用户在**当前这个交互周期**里刚改过的键，不得被 `pruneInvalidSmtCascadeSelections` 清掉。
 * 语义：一个子值只应由**它的上级变化**（`clearSmtCascadeDescendants`）失效，
 * **不能由一个可能过期/未就绪的候选列表间接决定**。
 */
let smtCascadeUserChangedKeys = new Set<string>()

/**
 * 根据**当前候选列表**清掉已失效的 `line` / `processSection`，必要时自动带出工段。
 *
 * ⚠️ 2026-09-29 现场复测（Chrome 73 机顶盒）：这里曾经是「每填一行就把之前所有行清空」的源头 ——
 * 它拿**当下的候选列表**去校验用户刚选的值，而候选是 **80ms 后**在
 * `refreshSmtCascadeOptions()` 里异步重算的：
 *
 *   · `querySmtCascadeOptions(null, …)`（KBN-01 授权路由还没到货时）**返回全空**；
 *   · 于是 `options.lines = []`、`options.processSections = []`；
 *   · 然后「不在候选列表里的值 = 失效」就把用户刚选的 **线体 / 工段 清掉**。
 *
 * 慢环境（真机顶盒 + 真实后端）上路由索引长时间不就绪 ⇒ **必清** ⇒
 * 两个必选项「线体 *」与「工段 *」**永远不能共存**，确认按钮永久置灰。
 * 快环境（本机 + mock）上索引早就绪 ⇒ 不复现 —— 这就是现场「换快设备就好」的真正原因。
 *
 * 现在的三条约束：
 *   1. **数据源没就绪就别 prune**（不确定 ≠ 失效）；
 *   2. **候选列表为空时不 prune**（空可能是「没加载好」，不能当「都不合法」）；
 *   3. **用户刚改的键在本次交互周期内豁免**。
 *
 * 真正需要「改上级 → 清下游」的场景本来就不靠这里，而是靠 `clearSmtCascadeDescendants`。
 */
function pruneInvalidSmtCascadeSelections(options: {
  processSections: string[]
  lines: string[]
  /** 候选来源是否可信（KBN-01 授权路由索引已就绪）。 */
  authoritative: boolean
}): void {
  if (!options.authoritative) return

  const next = { ...copyRecord(filterValues.value) }
  let changed = false
  if (
    next.line
    && !smtCascadeUserChangedKeys.has('line')
    && options.lines.length > 0
    && !options.lines.some(
      (line) => normalizeKbn01RouteValue(line) === normalizeKbn01RouteValue(next.line),
    )
  ) {
    next.line = ''
    changed = true
  }
  if (
    next.processSection
    && !smtCascadeUserChangedKeys.has('processSection')
    && options.processSections.length > 0
    && !options.processSections.includes(next.processSection)
  ) {
    next.processSection = ''
    changed = true
  }
  // 工段为空 + 线体已选 + 该线体确有可选工段 → 自动带出。选项为空时保持为空（不猜）。
  // ⚠️ `pickAutoProcessSection` 只对**权威映射**内的线体返回值（客户 Excel 优先，其次是
  // `MES_DB.TBLSS.PROCESSSECTION` 生成表；冲突线体用当前车间消歧）——
  // 取不到就不赋值，避免 `changed = true` 后反复写回同一个值而自激（watch → 赋值 → watch）。
  const activeDashboard = selectedDashboard.value
  if (
    !next.processSection
    && next.line
    && options.processSections.length > 0
    && activeDashboard
    && isSmtLineDashboard(activeDashboard.code)
  ) {
    // HMI：TBLSEG 车间目录能唯一确定制程段时直接用；多制程车间或名称不带后缀时，
    // 回退与通用线体看板相同的「按线体解析」口径。
    const hmiWorkshop = isHmiLineDashboard(activeDashboard.code)
      ? selectedHmiWorkshop(next)
      : undefined
    const hmiWorkshopSection = hmiWorkshop
      ? resolveHmiWorkshopProcessSection(hmiWorkshop.processName)
      : ''
    const autoSection = hmiWorkshopSection
      ? hmiWorkshopSection
      : usesLineDashboardGeneralProcessSections(activeDashboard.code)
        ? resolveLineDashboardGeneralProcessSection(lineDashboardGeneralRoutes.value, next)
        : pickAutoProcessSection(options.processSections, next.line, next.workshop,
          hasScopedMesProcessSection(smtRouteCascadeIndex.value, next))
    if (autoSection) {
      next.processSection = autoSection
      changed = true
    }
  }
  if (!changed) return
  pruningSmtCascadeSelections = true
  filterValues.value = next
  queueMicrotask(() => {
    pruningSmtCascadeSelections = false
  })
}

function clearSmtOracleCascadeOptions(changedKey: string): void {
  const index = SMT_CASCADE_FIELDS.indexOf(changedKey as (typeof SMT_CASCADE_FIELDS)[number])
  if (index < 0) return
  const downstream = SMT_CASCADE_FIELDS.slice(index + 1)
  const next = { ...copyRecord(smtOracleCascade.value) }
  if (downstream.includes('majorLine')) next.majorLines = []
  if (downstream.includes('workshop')) next.workshops = []
  if (downstream.includes('line')) next.lines = []
  smtOracleCascade.value = next
}

async function restoreSmtOracleCascadeFilters(
  values: Record<string, string>,
  isCurrent: () => boolean = () => true,
): Promise<void> {
  const requestId = ++smtOracleCascadeRequestId
  const routes = authorizedSmtRoutes.value
  smtOracleCascadeLoading.value += 1
  try {
    const result = await loadRestoredKbn01PortalCascadeOptions(
      { ...copyRecord(values) },
      routes,
      { bigsscode: resolveSmtStepwiseBigsscode(values) },
    )
    if (!isCurrent() || requestId !== smtOracleCascadeRequestId || routes !== authorizedSmtRoutes.value) return
    // A warming/unavailable catalog is a retryable failure, not a complete
    // empty candidate set. Only the API module's explicit 404 path uses legacy reads.
    if (result.failures.length > 0) throw result.failures[0]
    const { scopedRoutes, ...cascadeOptions } = result.options
    if (scopedRoutes) mergeSmtScopedRoutes(scopedRoutes)
    smtOracleCascade.value = { ...copyRecord(smtOracleCascade.value), ...cascadeOptions }
    refreshSmtCascadeOptions()
  } finally {
    smtOracleCascadeLoading.value = Math.max(0, smtOracleCascadeLoading.value - 1)
  }
}

async function loadSmtOracleCascade(
  changedKey: string,
  values: Record<string, string>,
): Promise<void> {
  const requestId = ++smtOracleCascadeRequestId
  smtOracleCascadeLoading.value += 1
  try {
    const cascade = await loadKbn01PortalCascadeOptions(
      changedKey,
      values,
      authorizedSmtRoutes.value,
      { bigsscode: resolveSmtStepwiseBigsscode(values) },
    )
    if (requestId !== smtOracleCascadeRequestId) return
    // `scopedRoutes` 只用于累积授权路由子集，不进 Oracle 级联选项。
    const { scopedRoutes, ...cascadeOptions } = cascade
    if (scopedRoutes) mergeSmtScopedRoutes(scopedRoutes)
    smtOracleCascade.value = {
      ...copyRecord(smtOracleCascade.value),
      ...cascadeOptions,
    }
    refreshSmtCascadeOptions()
  } catch (error) {
    if (requestId !== smtOracleCascadeRequestId) return
    console.warn('[KBN-01] Oracle 级联筛选加载失败，回退到授权路由元数据', error)
    refreshSmtCascadeOptions()
  } finally {
    smtOracleCascadeLoading.value = Math.max(0, smtOracleCascadeLoading.value - 1)
  }
}

/**
 * Oracle（C# TBLSS）级联取值与授权路由取值的合流。
 *
 * 0927 二轮实测（`audit-line-process-sections.mjs --oracle`）：
 * Oracle 侧 `/factories/{bigsscode}/big-lines` 会下发**授权路由里不存在**的制造部取值
 * （`BU6制造部` / `移动质量体系` / `第六事业部`，实测该端点还不按工厂键过滤），
 * 选中后 `filters.majorLine` 匹配不到任何路由条目 → 车间/线体/工段**全部为空**（级联断链）。
 * 因此 Oracle 列表先与路由取值**取交集**；交集为空时才回退路由列表（宁可少列，不给死路）。
 */
/** C# 车间名后缀 → Portal 工段。C# 只认后缀，不单独选工段。 */
const HMI_WORKSHOP_PROCESS_SECTIONS: Readonly<Record<string, string>> = {
  贴片: 'SMT',
  SMT: 'SMT',
  板测: 'TEST',
  预组: '预组段',
  组装: '组装',
  二检: '二测',
  包装: '包装',
  维修: '维修',
}

function resolveHmiWorkshopProcessSection(processName: string): string {
  return HMI_WORKSHOP_PROCESS_SECTIONS[processName.trim()] || ''
}

function hmiWorkshopLines(workshop?: Kbn01HmiWorkshopOption): string[] {
  if (!workshop) return []
  return [...new Set(
    workshop.ssCodes
      .replace(/，/g, ',')
      .split(',')
      .map((line) => normalizeKbn01RouteValue(line))
      .filter(Boolean),
  )]
}

/** 当前基地 + 帐套下有 KBN-01 授权路由的线体；HMI 车间线体必须落在这个集合里才能打开看板。 */
function hmiRoutableLineSet(values: Record<string, string>): Set<string> {
  const entries = smtRouteCascadeIndex.value?.entries ?? []
  return new Set(
    entries
      .filter((entry) => entryMatchesKeys(entry.baseKeys, values.base)
        && entryMatchesKeys(entry.departmentKeys, values.department))
      .map((entry) => entry.line)
      .filter(Boolean),
  )
}

function selectedHmiWorkshop(values: Record<string, string>): Kbn01HmiWorkshopOption | undefined {
  const selected = values.workshop?.trim()
  if (!selected) return undefined
  return smtHmiWorkshops.value.find((workshop) => workshop.paramCode === selected)
}

function clearSmtHmiWorkshops(): void {
  smtHmiWorkshopRequestId += 1
  if (smtHmiWorkshopRetryTimer !== undefined) window.clearTimeout(smtHmiWorkshopRetryTimer)
  smtHmiWorkshopRetryTimer = undefined
  smtHmiWorkshopScopeKey = ''
  smtHmiWorkshops.value = []
}

async function loadSmtHmiWorkshops(
  bigsscode: string,
  values: Record<string, string>,
  retryOnce = true,
): Promise<void> {
  if (!showFilterPanel.value) return
  if (smtHmiWorkshopRetryTimer !== undefined) window.clearTimeout(smtHmiWorkshopRetryTimer)
  smtHmiWorkshopRetryTimer = undefined
  const requestId = ++smtHmiWorkshopRequestId
  const namespace = getAuthCacheNamespace()
  const panelEpoch = smtCascadePanelEpoch
  const dashboardCode = selectedDashboard.value?.code
  const base = values.base ?? ''
  const department = values.department ?? ''
  const isCurrent = () => requestId === smtHmiWorkshopRequestId
    && getAuthCacheNamespace() === namespace
    && panelEpoch === smtCascadePanelEpoch
    && selectedDashboard.value?.code === dashboardCode
    && showFilterPanel.value
    && (filterValues.value.base ?? '') === base
    && (filterValues.value.department ?? '') === department
  // A normalized label can change without a different bigsscode. The replacement
  // scope must start its own load when the previous response loses ownership.
  smtHmiWorkshopScopeKey = JSON.stringify([bigsscode, base, department, dashboardCode])
  const scheduleRetry = (error: Parameters<typeof snapshotRetryDelayMs>[0]) => {
    if (!retryOnce || !isCurrent()) return
    // Match the existing filter retry lifecycle: one delayed background attempt,
    // cancelled on scope invalidation; repeated option refreshes never add attempts.
    smtHmiWorkshopRetryTimer = window.setTimeout(() => {
      smtHmiWorkshopRetryTimer = undefined
      if (!isCurrent()) return
      void loadSmtHmiWorkshops(bigsscode, { ...copyRecord(values) }, false)
    }, snapshotRetryDelayMs(error, 0))
  }
  smtHmiWorkshops.value = []
  const result = await fetchKbn01HmiWorkshops(bigsscode)
  if (!isCurrent()) return
  if (!result.data) {
    console.warn('[KBN-18] HMI TBLSEG 车间目录不可用，回退 KBN-01 级联', result.status, result.error?.code)
    smtHmiWorkshops.value = []
    // Keep the owner marker during fallback so refresh cannot hot-loop the request.
    scheduleRetry(result.error ?? { code: 'REQUEST_FAILED', message: '车间目录暂不可用' })
    refreshSmtCascadeOptions()
    return
  }
  smtHmiWorkshops.value = result.data
  if (isSmtStepwiseCascade()) {
    // 从同份 TBLSEG 目录按线体编码累积带 routeId 的授权路由。
    const lineCodes = new Set(smtHmiWorkshops.value.flatMap((workshop) => hmiWorkshopLines(workshop)))
    try {
      const scoped = await loadKbn01HmiScopedRoutes(
        bigsscode, values.base ?? '', values.department ?? '', [...lineCodes],
      )
      if (!isCurrent()) return
      for (const group of scoped) mergeSmtScopedRoutes(group)
    } catch (error) {
      if (!isCurrent()) return
      console.warn('[KBN-18] HMI 线体路由补强失败，线体可能无法打开看板', error)
      scheduleRetry({ code: 'REQUEST_FAILED', message: '车间线体目录暂不可用' })
    }
  }
  if (isCurrent()) refreshSmtCascadeOptions()
}

/** 同一选中范围不重复请求；显示值归一化后由新范围接管加载。 */
function ensureSmtHmiWorkshops(values: Record<string, string>): void {
  if (!showFilterPanel.value) return
  if (!isHmiLineDashboard(selectedDashboard.value?.code)) {
    if (smtHmiWorkshopScopeKey || smtHmiWorkshops.value.length > 0) clearSmtHmiWorkshops()
    return
  }
  const bigsscode = resolveSmtStepwiseBigsscode(values)
    || resolveKbn01CascadeDepartmentBigsscode(values.base ?? '', values.department ?? '')
    || resolveHmiBigsscodeFromRoutes(values)
  const scopeKey = JSON.stringify([
    bigsscode, values.base ?? '', values.department ?? '', selectedDashboard.value?.code,
  ])
  if (scopeKey === smtHmiWorkshopScopeKey) return
  if (!bigsscode) {
    clearSmtHmiWorkshops()
    return
  }
  void loadSmtHmiWorkshops(bigsscode, values)
}

/** 全量清单模式下帐套缓存可能未加载：用路由索引兜底解析 bigsscode。 */
function resolveHmiBigsscodeFromRoutes(values: Record<string, string>): string {
  const selected = values.department?.trim()
  if (!selected) return ''
  return smtRouteCascadeIndex.value?.entries.find(
    (entry) => entry.departmentLabel === selected || entry.bigsscode === selected,
  )?.bigsscode || ''
}

function resolveSmtOracleBackedOptions(
  oracleOptions: string[],
  routeOptions: string[],
  preferOracle: boolean,
): string[] {
  if (!preferOracle) return routeOptions
  /*
   * 逐级模式：本级完整清单由 filter-catalog 提供，直接采用，不做交集。
   * 授权路由子集只累积「已展开过的那一层」（如选完车间后只含该车间的线体路由），
   * 拿它做交集会把本级列表收窄成「当前选中的那一个」——选完车间后车间下拉
   * 只剩已选车间、制造部下拉只剩已选制造部，无法切换（2026-10-18 实测复现）。
   * 交集校验（Oracle 列表 ∩ 授权路由，防「选了没路由的制造部导致级联断链」）
   * 仅在全量清单模式有意义：那时路由列表是完整的。
   */
  if (isSmtStepwiseCascade()) return oracleOptions
  const intersected = oracleOptions.filter((value) => routeOptions.includes(value))
  if (intersected.length > 0) return intersected
  if (oracleOptions.length > 0 || smtOracleCascadeLoading.value > 0) return routeOptions
  return routeOptions
}

/**
 * 当前筛选解析出的线体路由，用于读取「项目」候选。
 * 未选线体/工段、或授权路由无法唯一解析时返回空串（下拉保持无候选）。
 */
function resolveSmtSnapshotProjectRouteId(): string {
  const dashboardCode = selectedDashboard.value?.code || ''
  if (!isSmtLineDashboard(dashboardCode)) return ''
  if (!filterValues.value.processSection?.trim() || !filterValues.value.line?.trim()) return ''
  // 与预览查询同一套解析（HMI 的车间是 zkkbsscode 分组，不能参与 KBN-01 路由匹配）。
  const query = buildSmtPortalLineDashboardQuery(filterValues.value, {
    dashboardCode,
    routes: authorizedSmtRoutes.value,
  })
  return query.routeId?.trim() || ''
}

/** 「项目」候选只随 routeId 变化；30 秒内不重复请求（快照本身有 ETag，重读也是 304）。 */
function scheduleSmtSnapshotProjectOptions(routeId: string): void {
  const state = smtSnapshotProjectOptions.value
  if (state.routeId === routeId && Date.now() - state.loadedAt < SMT_PROJECT_OPTIONS_REFRESH_MS) return
  if (smtSnapshotProjectOptionsPendingRouteId === routeId) return
  if (smtSnapshotProjectOptionsTimer) clearTimeout(smtSnapshotProjectOptionsTimer)
  smtSnapshotProjectOptionsAbort?.abort()
  smtSnapshotProjectOptionsPendingRouteId = routeId
  const requestId = ++smtSnapshotProjectOptionsRequestId
  smtSnapshotProjectOptionsTimer = setTimeout(() => {
    smtSnapshotProjectOptionsTimer = null
    void loadSmtSnapshotProjectOptions(routeId, requestId)
  }, 200)
}

async function loadSmtSnapshotProjectOptions(routeId: string, requestId: number): Promise<void> {
  const namespace = getAuthCacheNamespace()
  const panelEpoch = smtCascadePanelEpoch
  smtSnapshotProjectOptionsAbort?.abort()
  const controller = new AbortController()
  smtSnapshotProjectOptionsAbort = controller
  try {
    const result = await fetchKbn01Snapshot(routeId, {
      signal: controller.signal,
      // 与看板读取共用预热等待；此异步请求不阻塞面板，也不把预热误记为成功空候选。
    })
    if (
      requestId !== smtSnapshotProjectOptionsRequestId
      || getAuthCacheNamespace() !== namespace
      || panelEpoch !== smtCascadePanelEpoch
      || controller.signal.aborted
      || resolveSmtSnapshotProjectRouteId() !== routeId
    ) return
    if (!result.data) return
    const options = readKbn01SnapshotProjectOptions(result.data,
      isHmiLineDashboard(selectedDashboard.value?.code) ? 'HMI' : 'GENERAL')
    smtSnapshotProjectOptions.value = { routeId, options, loadedAt: Date.now() }
    refreshSmtCascadeOptions()
  } catch (error) {
    if (!controller.signal.aborted) {
      console.warn('[KBN-01] 项目候选加载失败，保留空候选', error)
    }
  } finally {
    if (smtSnapshotProjectOptionsAbort === controller) {
      smtSnapshotProjectOptionsAbort = null
      if (requestId === smtSnapshotProjectOptionsRequestId) {
        smtSnapshotProjectOptionsPendingRouteId = ''
      }
    }
  }
}

function refreshSmtCascadeOptions(): void {
  const filters = filterValues.value
  const allowedProcessSections = getAuthorizedApiProcessSections()
  const options = querySmtCascadeOptions(
    smtRouteCascadeIndex.value,
    filters,
    allowedProcessSections,
  )

  // 逐级模式：基地 / 账套两级直接取逐级端点的结果（不再从授权路由汇总）；
  // 未就绪时（老后端 404 / 请求未回）保持路由汇总口径。
  const stepwise = isSmtStepwiseCascade()
  const hmiFilter = isHmiLineDashboard(selectedDashboard.value?.code)
  if (hmiFilter) ensureSmtHmiWorkshops(filters)
  smtCascadeOptions.value.bases = stepwise
    ? smtStepwiseBases.value.map((option) => option.label)
    : options.bases
  // 逐级端点返回的 12 个工厂锚点即 C# 中控登录页的帐套清单；不再额外收窄。
  const stepwiseDepartments = stepwise && filters.base?.trim()
    ? smtStepwiseDepartments.value.map((option) =>
        toUnifiedAccountSetLabel(option.sourceSystemCode) || option.departmentLabel)
    : []
  smtCascadeOptions.value.departments = stepwiseDepartments.length > 0
    ? stepwiseDepartments
    : options.departments
  // C# 中控登录页没有「制造部」层；HMI 的目录只到帐套 → 车间。
  smtCascadeOptions.value.majorLines = hmiFilter
    ? []
    : resolveSmtOracleBackedOptions(
      smtOracleCascade.value.majorLines,
      options.majorLines,
      Boolean(filters.department?.trim()),
    )
  const hmiWorkshop = hmiFilter ? selectedHmiWorkshop(filters) : undefined
  const hmiRoutableLines = hmiFilter ? hmiRoutableLineSet(filters) : new Set<string>()
  smtCascadeOptions.value.workshops = hmiFilter && smtHmiWorkshops.value.length > 0
    ? smtHmiWorkshops.value
      .filter((workshop) => hmiWorkshopLines(workshop).some((line) => hmiRoutableLines.has(line)))
      .map((workshop) => workshop.paramCode)
    : resolveSmtOracleBackedOptions(
      smtOracleCascade.value.workshops,
      options.workshops,
      Boolean(filters.majorLine?.trim()),
    )
  /*
   * 0927 二轮（修「选到线体却带不出工段」）：
   * 旧实现把 Oracle（C# TBLSS）车间下**全部**线体并进下拉（对齐 C# 的展示习惯），
   * 但工段候选只从**授权路由**取 → 实测抽样 1171 条 Oracle 线体里 **726 条（62%）**
   * 在当前组织下没有授权路由，选中后工段候选恒为空（连看板也打不开）。
   * 因此这里以**授权路由线体**为准；仅当路由侧一条都算不出来时，才用 Oracle 列表兜底（保留可选项）。
   */
  const routeLines = options.lines
  const oracleLines = smtOracleCascade.value.lines
  if (hmiFilter && hmiWorkshop) {
    // C# 线体 = 该 zkkbsscode 车间的 PARAMALIAS；只保留当前帐套能解析 routeId 的线体。
    smtCascadeOptions.value.lines = hmiWorkshopLines(hmiWorkshop)
      .filter((line) => hmiRoutableLines.has(line))
  } else {
    smtCascadeOptions.value.lines = filters.workshop?.trim() && routeLines.length === 0 && oracleLines.length > 0
      // 逐级模式：线体列表来自元数据且带 routeId；没有授权路由的 TBLSS 线体不进入下拉，
      // 否则用户选中后无法解析 routeId，只会得到“未匹配到看板”。
      ? (stepwise ? [] : [...oracleLines].sort((left, right) => left.localeCompare(right, 'zh-CN')))
      : routeLines
  }
  const processSections = !hmiFilter
    && usesLineDashboardGeneralProcessSections(selectedDashboard.value?.code)
    && lineDashboardGeneralRoutes.value.length > 0
    // 候选 = 车间范围内全部工段（不再按已选线体收窄）；默认值由
    // autoSelectLineDashboardGeneralProcessSection（线体级权威映射）回填。
    ? getLineDashboardGeneralWorkshopSections(lineDashboardGeneralRoutes.value, filters).map((section) => section.name)
    : options.processSections
  const hmiProcessSection = hmiWorkshop
    ? resolveHmiWorkshopProcessSection(hmiWorkshop.processName)
    : ''
  smtCascadeOptions.value.processSections = hmiProcessSection
    ? [hmiProcessSection]
    : processSections
  // 工段自动回填会抑制 watcher；先收敛筛选，再用最终线体/工段加载机型。
  pruneInvalidSmtCascadeSelections({
    processSections: smtCascadeOptions.value.processSections,
    lines: smtCascadeOptions.value.lines,
    // 授权路由索引未就绪时，`querySmtCascadeOptions` 返回的是**全空**，
    // 拿它当「候选列表」判失效会把用户已选好的值全部误杀（见函数头注释）。
    authoritative: (smtRouteCascadeIndex.value?.entries.length ?? 0) > 0
      && (!hmiFilter || smtHmiWorkshops.value.length > 0),
  })
  // 「项目」候选来自当前线体快照工单（C# KanBanD5 无项目选择器，只有当前工单）
  const projectRouteId = resolveSmtSnapshotProjectRouteId()
  const projectState = smtSnapshotProjectOptions.value
  smtCascadeOptions.value.models = projectRouteId && projectState.routeId === projectRouteId
    ? projectState.options
    : []
  // 同线体重新选择可直接命中候选缓存，也要带出当前项目。
  // 用户已经选定的覆盖值保留；其他线体的候选不会进入这里。
  const currentProject = smtCascadeOptions.value.models[0]
  if (!filterValues.value.model?.trim() && currentProject) {
    pruningSmtCascadeSelections = true
    filterValues.value = { ...filterValues.value, model: currentProject }
    queueMicrotask(() => { pruningSmtCascadeSelections = false })
  }
  if (projectRouteId) scheduleSmtSnapshotProjectOptions(projectRouteId)
}

function scheduleSmtCascadeRefresh(): void {
  if (smtCascadeRefreshTimer) clearTimeout(smtCascadeRefreshTimer)
  smtCascadeRefreshTimer = setTimeout(() => {
    smtCascadeRefreshTimer = null
    refreshSmtCascadeOptions()
  }, 80)
}

const CASCADE_DEBOUNCE_MS = 250
const STENCIL_SEARCH_DEBOUNCE_MS = 300

function scheduleWorkOrderSnapshotCascade(
  changedKey: string,
  values: Record<string, string>,
  options: WorkOrderSnapshotCascadeOptions,
): void {
  if (workOrderCascadeTimer) clearTimeout(workOrderCascadeTimer)
  workOrderCascadeTimer = setTimeout(() => {
    workOrderCascadeTimer = null
    void loadWorkOrderSnapshotCascade(changedKey, values, options)
  }, CASCADE_DEBOUNCE_MS)
}

function scheduleHmiWorkOrderSnapshotCascade(
  changedKey: string,
  values: Record<string, string>,
  options: { fetchIfMissing?: boolean },
): void {
  if (hmiWorkOrderCascadeTimer) clearTimeout(hmiWorkOrderCascadeTimer)
  hmiWorkOrderCascadeTimer = setTimeout(() => {
    hmiWorkOrderCascadeTimer = null
    void loadHmiWorkOrderSnapshotCascade(changedKey, values, options)
  }, CASCADE_DEBOUNCE_MS)
}

function scheduleKeyPersonnelAttendanceCascade(
  changedKey: string,
  values: Record<string, string>,
  options: { fetchIfMissing?: boolean },
): void {
  if (keyPersonnelCascadeTimer) clearTimeout(keyPersonnelCascadeTimer)
  keyPersonnelCascadeTimer = setTimeout(() => {
    keyPersonnelCascadeTimer = null
    void loadKeyPersonnelAttendanceSnapshotCascade(changedKey, values, options)
  }, CASCADE_DEBOUNCE_MS)
}

/**
 * 逐级模式第 2 级：基地 → 账套清单。
 *
 * 失败（含老后端 404）只记 console 并保持空数组 —— `refreshSmtCascadeOptions` 会继续用
 * 授权路由目录的取值，面板不会因此变空，也不会弹「加载失败」。
 */
async function loadSmtStepwiseDepartments(
  base: string,
  isCurrent: () => boolean = () => true,
): Promise<void> {
  let baseCode = resolveKbn01BaseCode(base)
  if (baseCode && !smtStepwiseBases.value.some((option) => option.base === baseCode)) {
    // 持久化的旧筛选值可能已不是有效基地（例如历史账套代号）。先刷新基地清单再解析一次。
    const bases = await fetchKbn01Bases()
    if (!isCurrent()) return
    if (bases.data?.length) smtStepwiseBases.value = bases.data
    baseCode = resolveKbn01BaseCode(base)
  }
  if (!baseCode || !smtStepwiseBases.value.some((option) => option.base === baseCode)) {
    // 仍无法解析：回落到第一个有效基地，避免账套下拉因失效缓存长期为空。
    const fallback = smtStepwiseBases.value[0]
    if (!fallback) {
      smtStepwiseDepartments.value = []
      return
    }
    baseCode = fallback.base
    filterValues.value = {
      ...copyRecord(filterValues.value),
      base: fallback.label,
      department: '',
      majorLine: '',
      workshop: '',
      line: '',
      processSection: '',
    }
  }
  const result = await fetchKbn01Departments(baseCode)
  if (!isCurrent()) return
  // 选中的基地必须仍是发起时的那个（用户可能已经改回上级）。
  if (resolveKbn01BaseCode(filterValues.value.base ?? '') !== baseCode) return
  if (!result.data) {
    console.warn('[KBN-01] 逐级账套清单不可用，回退到授权路由元数据', result.status, result.error?.code)
    smtStepwiseDepartments.value = []
    refreshSmtCascadeOptions()
    return
  }
  smtStepwiseDepartments.value = result.data
  // 既有选择可能仍是后端配置短名（如「制造五部」）或 bigsscode；统一改写成客户表统称。
  const selectedDepartment = filterValues.value.department?.trim()
  if (selectedDepartment) {
    const matched = result.data.find((option) => {
      const unified = toUnifiedAccountSetLabel(option.sourceSystemCode)
      return option.departmentLabel === selectedDepartment
        || option.bigsscode === selectedDepartment
        || (unified !== '' && unified === selectedDepartment)
    })
    if (matched) {
      const unified = toUnifiedAccountSetLabel(matched.sourceSystemCode) || matched.departmentLabel
      if (unified !== selectedDepartment) {
        filterValues.value = { ...copyRecord(filterValues.value), department: unified }
      }
    }
  }
  refreshSmtCascadeOptions()
}

/**
 * 逐级初始化（第 1 级 = 基地清单）。
 *
 * 返回 `true` = 后端已部署逐级端点，调用方**不再拉全量清单**；
 * 返回 `false` = 端点未部署或不可用，调用方走原有的 `/routes` 兜底路径（其 120s 内存 +
 * IndexedDB 24h 缓存仍在，点检/回填等边缘场景不受影响）。
 */
async function initSmtStepwiseCascade(isCurrent: () => boolean): Promise<boolean> {
  const bases = await fetchKbn01Bases()
  if (!isCurrent()) return true
  if (!bases.data || bases.data.length === 0) {
    // 404 = 老后端没有逐级端点；其余（鉴权 / 超时 / 预热超预算）同样回落到全量清单 ——
    // 那条路径自带既有的错误文案与持久化缓存，不在这里另造一套。
    console.warn('[KBN-01] 逐级基地清单不可用，回退全量清单', bases.status, bases.error?.code)
    return false
  }
  smtStepwiseBases.value = bases.data
  const baseCode = resolveKbn01BaseCode(filterValues.value.base ?? '')
  if (baseCode) await loadSmtStepwiseDepartments(baseCode, isCurrent)
  return true
}

/** 逐级模式的收尾（与全量清单路径共用同一套恢复/回填顺序）。 */
async function completeSmtCascadeInitialization(
  dashboardCode: string | undefined,
  initialValues: Record<string, string>,
  isCurrent: () => boolean,
): Promise<void> {
  smtCascadeOptions.value.customers = getSmtCustomersForDashboard()
  smtOracleCascade.value = { majorLines: [], workshops: [], lines: [] }
  // 已累积的授权子集按**当前看板**的工段口径重建索引：同一批线体在 HMI 与通用入口的
  // `processSectionFromMes` 不同（见 buildSmtRouteCascadeIndex），切看板后不能沿用旧索引。
  if (authorizedSmtRoutes.value.length > 0) {
    cachedAuthorizedProcessSections = null
    smtRouteCascadeIndex.value = buildSmtRouteCascadeIndex(
      authorizedSmtRoutes.value,
      isKbn01SmtPortalDashboardCode(dashboardCode),
    )
  }
  refreshSmtCascadeOptions()
  if (filterValues.value.department?.trim()) {
    await restoreSmtOracleCascadeFilters(filterValues.value, isCurrent)
  }
  if (!isCurrent()) return
  await autoSelectLineDashboardGeneralProcessSection(
    dashboardCode, initialValues, lineDashboardGeneralRoutes.value, isCurrent,
  )
}

/** 初始化 SMT 级联选项；API 模式只消费 KBN-01D 授权 route metadata。 */
async function initSmtCascade(): Promise<void> {
  const namespace = getAuthCacheNamespace()
  const dashboardCode = selectedDashboard.value?.code
  const initialValues = { ...copyRecord(filterValues.value) }
  const requestId = ++smtCascadeRequestId
  const isCurrent = () => getAuthCacheNamespace() === namespace
    && requestId === smtCascadeRequestId
    && selectedDashboard.value?.code === dashboardCode
  const tracksFilterLoading = Boolean(dashboardCode && isSmtLineDashboard(dashboardCode))

  if (smtCascadeLoadingDashboardCode && smtCascadeLoadingDashboardCode !== dashboardCode) {
    filterOptionsLoading.value = {
      ...copyRecord(filterOptionsLoading.value), [smtCascadeLoadingDashboardCode]: false,
    }
  }
  if (tracksFilterLoading) {
    smtCascadeLoadingDashboardCode = dashboardCode
    filterOptionsLoading.value = { ...copyRecord(filterOptionsLoading.value), [dashboardCode!]: true }
    clearFilterOptionsError(dashboardCode!)
  }

  try {
    if (await initSmtStepwiseCascade(isCurrent)) {
      if (!isCurrent()) return
      // 逐级路径：只取基地/账套两级，授权路由在选中车间后**逐级累积**
      // （见 mergeSmtScopedRoutes），不再拉 31,824 条全量清单。
      await completeSmtCascadeInitialization(dashboardCode, initialValues, isCurrent)
      return
    }
    // 兜底路径：逐级端点未部署（404）/ 不可用时，能从当前筛选安全确定账套就只取该切片，
    // 解析不出时仍用全量 /routes 清单（其内存 120s + IndexedDB 24h 缓存照旧）。
    let scopedBigsscode = resolveSmtFallbackFetchBigsscode(filterValues.value)
    let result = await fetchKbn01Routes(scopedBigsscode ? { bigsscode: scopedBigsscode } : {})
    if (!isCurrent()) return
    if (scopedBigsscode && resolveSmtFallbackFetchBigsscode(filterValues.value) !== scopedBigsscode) {
      // 请求期间账套已切换：切片不再适用，按当前筛选重取（仍解析不出时回到全量兜底）。
      scopedBigsscode = resolveSmtFallbackFetchBigsscode(filterValues.value)
      result = await fetchKbn01Routes(scopedBigsscode ? { bigsscode: scopedBigsscode } : {})
      if (!isCurrent()) return
    }
    const routes = result.data
    if (!routes) {
      clearSmtRouteMetadata()
      throw new Error(buildSmtRouteMetaErrorMessage(result.error?.code))
    }

    authorizedSmtRoutes.value = routes
    // Preserve the complete catalog and its process-section fields for both
    // consumers; opening the panel must not renew K01's cache timestamp.
    lineDashboardGeneralRoutes.value = routes.map((route) => ({ ...route }))
    lineDashboardGeneralRoutesScope = scopedBigsscode
    cachedAuthorizedProcessSections = null
    smtRouteCascadeIndex.value = buildSmtRouteCascadeIndex(routes, isKbn01SmtPortalDashboardCode(dashboardCode))
    smtCascadeOptions.value.customers = routes.length > 0 ? getSmtCustomersForDashboard() : []
    smtOracleCascade.value = { majorLines: [], workshops: [], lines: [] }
    refreshSmtCascadeOptions()
    if (filterValues.value.department?.trim()) {
      await restoreSmtOracleCascadeFilters(filterValues.value, isCurrent)
    }
    if (!isCurrent()) return
    await autoSelectLineDashboardGeneralProcessSection(dashboardCode, initialValues, lineDashboardGeneralRoutes.value, isCurrent)
    if (!isCurrent()) return
    if (!routes.length && tracksFilterLoading) {
      filterOptionsError.value = {
        ...copyRecord(filterOptionsError.value),
        [dashboardCode!]: '当前账号暂无已授权的 SMT 量产路由，暂时无法展示可选制程段和线体。',
      }
    }
  } catch (error) {
    if (!isCurrent()) return
    if (tracksFilterLoading && !filterOptionsError.value[dashboardCode!]) {
      filterOptionsError.value = {
        ...copyRecord(filterOptionsError.value),
        [dashboardCode!]: toUserFacingFilterError(error),
      }
    }
    throw error
  } finally {
    if (requestId === smtCascadeRequestId && tracksFilterLoading) {
      filterOptionsLoading.value = { ...copyRecord(filterOptionsLoading.value), [dashboardCode!]: false }
      smtCascadeLoadingDashboardCode = undefined
    }
  }
}

function getSelectedSmtOrgFilters() {
  // HMI 的车间与 C# 示例客户组包/板测/SMT 看板一致，取 TBLSEG.SEGDESC；线体仍按
  // 基地 + 帐套 + 车间 + 工段解析（HMI 已隐藏独立制造部层级）。
  if (isHmiLineDashboard(selectedDashboard.value?.code)) {
    return {
      base: filterValues.value.base,
      department: filterValues.value.department,
      majorLine: '',
      workshop: filterValues.value.workshop,
    }
  }
  return {
    base: filterValues.value.base,
    department: filterValues.value.department,
    majorLine: filterValues.value.majorLine,
    workshop: filterValues.value.workshop,
  }
}

function resolveSmtPortalDashboardContext(processSection: string, line: string, isHmi: boolean) {
  const customer = isHmi ? '示例客户' : undefined
  return (
    resolveAuthorizedSmtDashboardContext(
      { customer, processSection, line },
      getSelectedSmtOrgFilters(),
      authorizedSmtRoutes.value,
      isKbn01SmtPortalDashboardCode(selectedDashboard.value?.code),
    )
    ?? resolveDashboardContext({ customer, processSection, line })
  )
}

function getSelectedSmtCustomer(): string {
  if (isHmiLineDashboard(selectedDashboard.value?.code)) return '示例客户'
  return resolveSmtPortalDashboardContext(
    filterValues.value.processSection || '',
    filterValues.value.line || '',
    false,
  )?.customer || ''
}

function scheduleKbn04SnapshotPrefetch(): void {
  cancelKbn04SnapshotPrefetch()
  kbn04SnapshotPrefetchTimer = setTimeout(() => {
    kbn04SnapshotPrefetchTimer = null
    if (selectedDashboard.value?.code !== 'smt_material_deduction') return
    const routeId = getRealDashboardRouteId('smt_material_deduction', filterValues.value)?.trim()
    if (!routeId) return
    cancelActiveKbn04SnapshotPrefetch = prefetchKbn04Snapshot(routeId)
  }, 400)
}

function scheduleSmtSnapshotPrefetch(): void {
  cancelSmtSnapshotPrefetch()
  smtSnapshotPrefetchTimer = setTimeout(() => {
    smtSnapshotPrefetchTimer = null
    if (!isSmtLineDashboard(selectedDashboard.value?.code)) return
    const processSection = filterValues.value.processSection?.trim() || ''
    const line = filterValues.value.line?.trim() || ''
    if (!processSection || !line || authorizedSmtRoutes.value.length === 0) return
    const routeLookup = findAuthorizedSmtKbn01Route(authorizedSmtRoutes.value, {
      ...getSelectedSmtOrgFilters(),
      processSection,
      line,
    }, isKbn01SmtPortalDashboardCode(selectedDashboard.value?.code))
    if (routeLookup.route?.routeId) {
      cancelActiveSmtSnapshotPrefetch = prefetchKbn01Snapshot(routeLookup.route.routeId)
    }
  }, 400)
}

/** 制程段/线体等筛选变更后刷新级联选项 */
function onSmtCascadeFieldChange(): void {
  if (!isSmtLineDashboard(selectedDashboard.value?.code)) return
  scheduleSmtCascadeRefresh()
  scheduleSmtSnapshotPrefetch()
}

function onKbn04CascadeFieldChange(): void {
  if (selectedDashboard.value?.code !== 'smt_material_deduction') return
  scheduleKbn04SnapshotPrefetch()
}

watch(
  () => [
    filterValues.value.base,
    filterValues.value.department,
    filterValues.value.majorLine,
    filterValues.value.workshop,
    filterValues.value.processSection,
    filterValues.value.line,
  ],
  (next, previous) => {
    if (restoringFilters || pruningSmtCascadeSelections || !isSmtLineDashboard(selectedDashboard.value?.code)) return
    if (previous && next.every((value, index) => value === previous[index])) return
    onSmtCascadeFieldChange()
  },
)
watch(
  () => [
    filterValues.value.base,
    filterValues.value.department,
    filterValues.value.lineCode,
    filterValues.value.track,
  ],
  (next, previous) => {
    if (restoringFilters || selectedDashboard.value?.code !== 'smt_material_deduction') return
    if (previous && next.every((value, index) => value === previous[index])) return
    onKbn04CascadeFieldChange()
  },
)
onMounted(() => {
  window.addEventListener('dashboard:content-height', handleBoardTestDetailContentHeight)
  setTimeout(() => {
    isLoaded.value = true
  }, 100)

  removePortalDisplayFullscreenListener = onDisplayFullscreenChange(syncPortalDisplayFullscreenState)
  syncPortalDisplayFullscreenState()
  nextTick(updateContainerSize)

  void restoreEntryFilters()

  // 预加载已验证的真实 API 筛选项，不阻塞门户渲染。
  // KBN-01 路由目录不再在挂载时恢复/预取全量（逐级模式用 filter-catalog 的切片；
  // 兜底路径按需读取时由 fetchKbn01Routes 惰性水合 IndexedDB）。
  if (isDashboardApiMode() && !props.modalOnly) {
    void preloadAllFilterOptions()
  }
})

async function restoreEntryFilters(): Promise<void> {
  const code = route.query.editDashboard
  if (typeof code !== 'string' || !isPortalEntry(code)) return
  const dashboard = dashboards.value.find((item) => item.code === code)
  if (!dashboard) return
  const values: Record<string, string> = {}
  for (const field of dashboard.fields || []) {
    const value = route.query[field.key]
    if (typeof value === 'string') values[field.key] = value
  }
  if ((code === 'paste_head_usage' || code === 'smt_paste_head_usage') && !values.dashboardType) {
    values.dashboardType = code === 'smt_paste_head_usage' ? '贴片头看板' : '吸嘴看板'
  }
  await selectDashboard(dashboard, values)
}

watch(() => route.query.editDashboard, () => { void restoreEntryFilters() })

watch(containerRef, (nextContainer, previousContainer) => {
  if (previousContainer && resizeObserver) resizeObserver.unobserve(previousContainer)
  resizeObserver?.disconnect()
  resizeObserver = null
  if (!nextContainer) return
  resizeObserver = new ResizeObserver(() => {
    scheduleContainerSizeSync()
  })
  resizeObserver.observe(nextContainer)
  scheduleContainerSizeSync()
})

watch(portalDisplayStageRef, (nextStage, previousStage) => {
  if (!nextStage || nextStage === previousStage) return
  scheduleContainerSizeSync()
})

watch(
  () => [confirmedDashboard.value?.code, currentDashboardComponent.value] as const,
  () => {
    scheduleContainerSizeSync()
  },
)

watch(showFilterPanel, (open) => {
  if (!open) scheduleContainerSizeSync()
})

watch(
  () => [selectedDashboard.value?.code, showFilterPanel.value] as const,
  ([code, open], previous) => {
    if (previous?.[0] && isSmtLineDashboard(previous[0]) && (code !== previous[0] || !open)) {
      invalidateSmtCascadeInitialization()
    }
    if (previous?.[0] === PRODUCTION_PROCESS_WIP_DASHBOARD_CODE && (code !== PRODUCTION_PROCESS_WIP_DASHBOARD_CODE || !open)) {
      invalidateProductionProcessWipPanelRequests()
    }
    if (previous?.[0] === BOARD_TEST_STATUS_DASHBOARD_CODE && (code !== previous[0] || !open)) {
      invalidateBoardTestStatusPanelRequests()
    }
  },
  { flush: 'sync' },
)

watch(previewCanvas, () => scheduleContainerSizeSync())
watch(dashboardRenderKey, () => {
  boardTestDetailContentHeight.value = BOARD_TEST_DETAIL_MIN_CANVAS_HEIGHT
  scheduleContainerSizeSync()
})
watch(isBoardTestDetailPreview, (isDetail) => {
  if (!isDetail) boardTestDetailContentHeight.value = BOARD_TEST_DETAIL_MIN_CANVAS_HEIGHT
  scheduleContainerSizeSync()
})
onUnmounted(() => {
  // Browser Back/unmount bypasses dismissFilterPanel. Invalidate the panel snapshot so any
  // in-flight confirmation closure can no longer validate, save a preset or navigate.
  filterPanelOpenSnapshot.value = {}
  showFilterPanel.value = false
  invalidateSmtCascadeInitialization()
  invalidateProductionProcessWipPanelRequests()
  productionProcessWipCatalogRequestId += 1
  removeLineProcessSectionCacheListener()
  removeFilterSessionListener()
  window.removeEventListener('dashboard:content-height', handleBoardTestDetailContentHeight)
  removePortalDisplayFullscreenListener?.()
  removePortalDisplayFullscreenListener = undefined
  cancelSmtSnapshotPrefetch()
  cancelKbn04SnapshotPrefetch()
  cancelPortalSnapshotRetry()
  cancelBoardTestStatusWarmingRetry()
  cancelWorkOrderSegments()
  if (workOrderCascadeTimer) clearTimeout(workOrderCascadeTimer)
  if (hmiWorkOrderCascadeTimer) clearTimeout(hmiWorkOrderCascadeTimer)
  if (keyPersonnelCascadeTimer) clearTimeout(keyPersonnelCascadeTimer)
  if (stencilLineSearchTimer) clearTimeout(stencilLineSearchTimer)
  workOrderCascadeTimer = hmiWorkOrderCascadeTimer = keyPersonnelCascadeTimer = stencilLineSearchTimer = null
  if (resizeObserver) {
    resizeObserver.disconnect()
    resizeObserver = null
  }
})

watch(showScopeModal, (isOpen) => {
  if (isOpen) {
    scopeDraft.value = {
      factoryId: authStore.activeScope.factoryId || '',
      workshopId: authStore.activeScope.workshopId || '',
      lineId: authStore.activeScope.lineId || '',
      shiftId: authStore.activeScope.shiftId || '',
    }
  }
})
</script>

<template>
  <div class="portal-container" :class="{ loaded: isLoaded, 'portal-modal-only': props.modalOnly }">
    <header class="portal-header">
      <div class="header-brand">
        <img class="brand-logo" src="/brand-mark.svg" alt="MANUFACTURING OPS" />
        <div class="brand-text">
          <span class="brand-title">制造运营看板</span>
        </div>
      </div>

      <div class="header-user">
        <span class="user-name">{{ authStore.displayName || authStore.userProfile?.account || '管理员' }}</span>
        <button type="button" class="logout-btn" @click="logout">退出</button>
      </div>
    </header>

    <div class="portal-body">
      <aside class="portal-sidebar">
        <div class="sidebar-head">
          <p class="sidebar-kicker">看板目录</p>
        </div>

        <div class="search-wrapper">
          <svg class="search-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <circle cx="11" cy="11" r="8" />
            <path d="m21 21-4.35-4.35" />
          </svg>
          <input v-model="searchQuery" type="text" placeholder="搜索看板..." class="search-input" />
        </div>

        <nav class="category-nav">
          <div v-for="cat in categories" :key="cat.id" class="category-section">
            <button
              class="category-btn"
              :class="{ active: expandedCategories.has(cat.id) }"
              @click="toggleCategory(cat.id)"
            >
              <span class="category-dot" :style="{ backgroundColor: cat.color }"></span>
              <span class="category-name">{{ cat.name }}</span>
              <span class="category-badge" :style="{ backgroundColor: cat.color + '22', color: cat.color }">
                {{ dashboardCountByCategory[cat.id] ?? 0 }}
              </span>
            </button>

            <Transition name="slide">
              <div v-if="expandedCategories.has(cat.id)" class="dashboard-list">
                <button
                  v-for="db in getSidebarDashboards(cat.id)"
                  :key="db.path"
                  class="dashboard-link"
                  :class="{ 'is-selected-dashboard': isSidebarDashboardSelected(db) }"
                  :aria-current="isCurrentDashboard(db) ? 'page' : undefined"
                  :aria-pressed="isSidebarDashboardSelected(db)"
                  @click="selectDashboard(db)"
                >
                  <span class="dashboard-name">{{ getPortalDashboardName(db) }}</span>
                </button>
              </div>
            </Transition>
          </div>
        </nav>
      </aside>

      <main class="portal-main">
        <div ref="portalFilterHostRef" class="portal-filter-host" aria-hidden="true" />

        <Teleport :to="filterPanelTeleportTarget" :disabled="filterPanelTeleportDisabled">
      <FilterPanel
        :show="showFilterPanel"
        :dashboard="activeSelectedDashboard"
        :selected-fields="selectedFields"
        :filter-values="filterValues"
            :filter-options-loading="activeFilterPanelOptionsLoading"
            :filter-options-error="activeFilterPanelOptionsError"
            :smt-data-hint="smtAuthorizedDataHint"
            :filter-data-hint="filterPanelDataHint"
            :extra-confirm-disabled="activeSelectedDashboard?.code === 'key_personnel_attendance'
              ? keyPersonnelAttendanceDepartmentLoading
              : activeWorkOrderSnapshotLoading"
            :overlay-host="!filterPanelTeleportDisabled"
            :modal="Boolean(activeSelectedDashboard && isPortalEntry(activeSelectedDashboard.code))"
        @close="dismissFilterPanel"
        @toggle-field="handlePanelToggleField"
        @update-field-value="handlePanelUpdateFieldValue"
            @field-search="(key, query) => { if (key === 'line') handleStencilLineSearch(query) }"
        @retry-filter-options="retryFilterOptions"
            @clear="clearFilterPanelValues"
        @confirm="confirmPanel"
      />
        </Teleport>

        <template v-if="currentDashboardComponent && !props.modalOnly">
          <div
            ref="portalDisplayRef"
            class="portal-display-root"
            :class="{ 'is-fullscreen-display': isPortalDisplayFullscreen }"
          >
          <div
            class="portal-dashboard-header-rail"
            @mouseenter="onPortalHeaderRailEnter"
            @mouseleave="onPortalHeaderRailLeave"
          >
          <div
            class="portal-dashboard-header"
            :class="{ 'is-revealed': isPortalDisplayFullscreen && portalFullscreenHeaderVisible }"
          >
            <div class="dashboard-heading">
                <h2 class="dashboard-title">{{ currentDashboardTitle }}</h2>
            </div>
            <div class="dashboard-actions">
              <button
                type="button"
                class="action-btn action-btn--display"
                :title="isPortalDisplayFullscreen ? '退出全屏显示' : '进入全屏显示（隐藏浏览器地址栏与标签栏）'"
                @click="openCurrentDashboardFullscreen"
              >
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
                  <rect x="3" y="4" width="18" height="13" rx="2" />
                  <path d="M8 20h8" />
                  <path d="M12 17v3" />
                </svg>
                {{ isPortalDisplayFullscreen ? '退出全屏' : '全屏看板' }}
              </button>
              <button type="button" class="action-btn" @click="toggleFilterPanel">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                  <path d="M3 4h18M3 12h18M3 20h18" />
                </svg>
                筛选
              </button>
              <button type="button" class="action-btn close-btn" @click="closePreview">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                  <path d="M18 6 6 18M6 6l12 12" />
                </svg>
                关闭
              </button>
            </div>
          </div>
          </div>
          <div ref="portalDisplayStageRef" class="portal-display-stage">
          <div
            ref="containerRef"
            class="portal-dashboard-container"
            :class="{ 'is-board-test-detail': isBoardTestDetailPreview }"
            :data-canvas-profile="previewCanvas.id"
            :data-effective-canvas-height="previewCanvas.designHeight"
            :style="portalCanvasStyle"
          >
            <div class="screen-wrapper" :style="screenWrapperStyle">
              <div class="scale-wrapper" :style="scaleWrapperStyle">
                <KeepAlive :max="3">
                  <component
                    :is="currentDashboardComponent"
                    :key="dashboardRenderKey"
                    :preview-query="confirmedPreviewQuery"
                    :preview-scope="previewScope"
                    :content-height-scope="dashboardRenderKey"
                  />
                </KeepAlive>
              </div>
            </div>
          </div>
        </div>
          </div>
        </template>
      </main>
    </div>

    <Transition name="fade">
      <div v-if="showFieldModal" class="modal-mask" @click.self="closeModals">
        <div class="modal-box" :class="{ 'stencil-status-modal': activeSelectedDashboard?.code === 'stencil_status' }">
          <div class="modal-header">
            <h2>筛选条件</h2>
            <p class="modal-desc">{{ activeSelectedDashboard?.name }}</p>
            <button class="modal-close" @click="closeModals">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                <path d="M18 6 6 18M6 6l12 12" />
              </svg>
            </button>
          </div>

          <p
            v-if="activeSelectedDashboard && activeSelectedDashboard.code !== 'stencil_status' && filterOptionsError[activeSelectedDashboard.code]"
            class="modal-error"
            role="alert"
          >
            筛选选项暂不可用：{{ filterOptionsError[activeSelectedDashboard.code] }}
          </p>

          <div class="field-grid">
            <div
              v-for="field in activeSelectedDashboard?.fields"
              :key="field.key"
              class="field-option-row"
              :class="{ selected: selectedFields.has(field.key) }"
            >
              <label class="field-option" :class="{ selected: selectedFields.has(field.key) }">
                <input type="checkbox" :checked="selectedFields.has(field.key)" @change="toggleField(field.key)" />
                <span class="field-label">{{ field.label }}</span>
                <span v-if="field.fieldType === 'date'" class="field-type-tag">日期</span>
                <span v-else-if="field.fieldType === 'number'" class="field-type-tag">数字</span>
                <span v-else-if="field.fieldType === 'combobox'" class="field-type-tag">下拉</span>
                <span v-else-if="field.fieldType === 'select'" class="field-type-tag">下拉</span>
              </label>

              <!-- combobox: HTML5 <datalist> 提供下拉+手动输入 -->
              <div v-if="field.fieldType === 'combobox'" class="field-input-wrap">
                <input
                  :id="`modal-field-${field.key}`"
                  :value="filterValues[field.key] ?? ''"
                  class="field-input field-combobox"
                  type="text"
                  :list="`modal-list-${field.key}`"
                  :placeholder="applyPlainPlaceholder(field, field.placeholder || `请输入或选择${field.label}`)"
                  :disabled="!selectedFields.has(field.key)"
                  autocomplete="off"
                  @input="handlePanelUpdateFieldValue(field.key, ($event.target as HTMLInputElement).value)"
                />
                <svg class="field-caret" viewBox="0 0 24 24" width="12" height="12" aria-hidden="true">
                  <path fill="currentColor" d="M7 10l5 5 5-5z" />
                </svg>
                <datalist :id="`modal-list-${field.key}`">
                  <option v-for="opt in field.options || []" :key="opt" :value="opt" />
                </datalist>
              </div>

              <!-- 状态多选：与筛选面板使用同一套自定义控件 -->
              <MultiCombobox
                v-else-if="field.fieldType === 'select' && field.multiple"
                :input-id="`modal-field-${field.key}`"
                :model-value="filterValues[field.key] ?? ''"
                :options="field.options || []"
                :placeholder="applyPlainPlaceholder(field, field.placeholder || `请选择${field.label}`)"
                :disabled="!selectedFields.has(field.key)"
                :show-select-all="field.showSelectAll === true"
                :filterable="field.searchable === true"
                :compact-dropdown="field.compactDropdown === true"
                @update:model-value="handlePanelUpdateFieldValue(field.key, $event, { immediate: true })"
                @search="field.key === 'line' ? handleStencilLineSearch($event) : undefined"
              />

              <!-- 受控下拉 -->
              <select
                v-else-if="field.fieldType === 'select'"
                :id="`modal-field-${field.key}`"
                :value="field.multiple ? (filterValues[field.key] ?? '').split(',').filter(Boolean) : (filterValues[field.key] ?? '')"
                :multiple="field.multiple"
                class="field-input"
                :class="{ 'field-multi-select': field.multiple }"
                :disabled="!selectedFields.has(field.key)"
                @change="handlePanelSelectChange(field.key, $event)"
              >
                <option v-if="!field.multiple" value="">{{ applyPlainPlaceholder(field, field.placeholder || `请选择${field.label}`) }}</option>
                <option v-for="opt in field.options || []" :key="opt" :value="opt">
                  {{ opt }}
                </option>
              </select>

              <!-- 数字输入 -->
              <input
                v-else-if="field.fieldType === 'number'"
                :id="`modal-field-${field.key}`"
                :value="filterValues[field.key] ?? ''"
                class="field-input"
                type="number"
                inputmode="numeric"
                :placeholder="applyPlainPlaceholder(field, field.placeholder || `请输入${field.label}`)"
                :disabled="!selectedFields.has(field.key)"
                :readonly="!!field.readonly"
                @input="handlePanelUpdateFieldValue(field.key, ($event.target as HTMLInputElement).value)"
              />

              <!-- 专业日期选择器 -->
              <DateField
                v-else-if="field.fieldType === 'date'"
                :input-id="`modal-field-${field.key}`"
                :model-value="filterValues[field.key] ?? ''"
                :placeholder="applyPlainPlaceholder(field, field.placeholder || '请选择日期')"
                :disabled="!selectedFields.has(field.key)"
                @update:model-value="handlePanelUpdateFieldValue(field.key, $event, { immediate: true })"
              />

              <!-- 文本输入（fallback） -->
              <input
                v-else
                :id="`modal-field-${field.key}`"
                :value="filterValues[field.key] ?? ''"
                class="field-input"
                type="text"
                :placeholder="applyPlainPlaceholder(field, field.placeholder || `请输入${field.label}`)"
                :disabled="!selectedFields.has(field.key)"
                :readonly="!!field.readonly"
                @input="handlePanelUpdateFieldValue(field.key, ($event.target as HTMLInputElement).value)"
              />
            </div>
          </div>

          <div class="modal-footer">
            <button class="btn btn-ghost" @click="closeModals">取消</button>
            <button class="btn btn-primary" :disabled="selectedFields.size === 0" @click="confirmFieldSelection">
              {{ authStore.scopeSelected ? '进入看板' : '下一步' }}
            </button>
          </div>
        </div>
      </div>
    </Transition>

    <Transition name="fade">
      <div v-if="showScopeModal" class="modal-mask" @click.self="closeModals">
        <div class="modal-box">
          <div class="modal-header">
            <h2>选择数据范围</h2>
            <p class="modal-desc">请选择您要查看的数据范围</p>
            <button class="modal-close" @click="closeModals">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                <path d="M18 6 6 18M6 6l12 12" />
              </svg>
            </button>
          </div>

          <div class="scope-form">
            <div class="form-row">
              <label class="form-label">工厂</label>
              <select v-model="scopeDraft.factoryId" class="form-select">
                <option value="">请选择工厂</option>
                <option v-for="item in authStore.allowedScopes.factories" :key="item.id" :value="item.id">
                  {{ item.name }}
                </option>
              </select>
            </div>
            <div class="form-row">
              <label class="form-label">车间</label>
              <select v-model="scopeDraft.workshopId" class="form-select">
                <option value="">请选择车间</option>
                <option v-for="item in authStore.allowedScopes.workshops" :key="item.id" :value="item.id">
                  {{ item.name }}
                </option>
              </select>
            </div>
            <div class="form-row">
              <label class="form-label">线体</label>
              <select v-model="scopeDraft.lineId" class="form-select">
                <option value="">请选择线体</option>
                <option v-for="item in authStore.allowedScopes.lines" :key="item.id" :value="item.id">
                  {{ item.name }}
                </option>
              </select>
            </div>
            <div class="form-row">
              <label class="form-label">班次</label>
              <select v-model="scopeDraft.shiftId" class="form-select">
                <option value="">请选择班次</option>
                <option v-for="item in authStore.allowedScopes.shifts" :key="item.id" :value="item.id">
                  {{ item.name }}
                </option>
              </select>
            </div>
          </div>

          <div class="modal-footer">
            <button class="btn btn-ghost" @click="closeModals">取消</button>
            <button class="btn btn-ghost" :disabled="scopeLoading" @click="reloadScopes">
              {{ scopeLoading ? '刷新中...' : '刷新授权' }}
            </button>
            <button class="btn btn-primary" @click="confirmScope">确认</button>
          </div>

          <div v-if="!SCOPE_REQUIRED" class="skip-row">
            <button class="skip-btn" @click="skipScopeSelection">跳过，使用默认范围</button>
          </div>
        </div>
      </div>
    </Transition>
  </div>
</template>

<style scoped>
/* finesse · register=product · layout=triptych-shell · palette=industrial-cyan · SOUL=4 SPECTACLE=2 DENSITY=7 */
.portal-container {
  /*
   * 下面三个变量的**原值**是 color-mix()，它们踩了「自定义属性里写 color-mix」这个兼容坑：
   *
   * 自定义属性接受**任意 token 序列**，所以旧内核并不认为 `color-mix(...)` 是非法值 ——
   * scripts/postcss-color-mix-fallback.mjs 那种「同一属性写两遍、后者被丢弃则回退」的
   * 构建期回退对它**完全无效**（两条都合法，后者永远胜出）。真正失效发生在**代入之后**：
   * var() 把那段文本代入 border-color / background，才在 computed-value 阶段判定无效，
   * 回落 initial：
   *   · border-color → currentColor → 侧栏激活项（文字近白 #e8f2fc）出现**白边**
   *   · background   → transparent  → 面板底色丢失
   *
   * 所以这里必须：静态近似值写在块外，color-mix 原值写进紧跟其后的 @supports 覆盖。
   * 近似值沿用该插件的取色规则（与 transparent 混取首色、否则取末色）：
   *   --portal-surface 末色是 #0d1f38，但占比仅 12%，取首色 var(--secondary-bg) 更接近原色
   *   --portal-panel   同理，取 var(--card-bg)（占比 92%）
   *   --portal-border  末色 rgba(148,163,184,.22) 占比 86%，即其 base 色
   * 三者都是纯色或带字面量兜底的 var 链，且**跟随主题**，不会因回退而丢掉主题能力。
   */
  --portal-surface: var(--secondary-bg);
  --portal-panel: var(--card-bg);
  --portal-border: rgba(148, 163, 184, 0.22);
  display: flex;
  flex-direction: column;
  height: 100vh;
  height: 100dvh;
  background: var(--primary-bg);
  opacity: 0;
  overflow: hidden;
  transition: opacity 0.4s ease;
}

/* The same Portal logic can be mounted above a direct dashboard route. In
 * modal-only mode the catalog chrome is removed but the shared FilterPanel
 * remains the source of truth for API-backed cascade options and routeIds. */
.portal-container.portal-modal-only {
  position: fixed;
  inset: 0;
  /* Raise the host too: children cannot escape its stacking context. */
  z-index: 1000;
  height: 100vh;
  height: 100dvh;
  opacity: 1;
  background: transparent;
}
.portal-modal-only .portal-header,
.portal-modal-only .portal-sidebar { display: none; }
.portal-modal-only .portal-body,
.portal-modal-only .portal-main,
.portal-modal-only .portal-filter-host { width: 100%; height: 100%; }
.portal-modal-only .portal-body { display: block; background: transparent; }
.portal-modal-only .portal-main { position: relative; padding: 0; background: transparent; }

/* 同特异度靠**源码顺序**决胜，故本块必须紧跟在上面那个定义块之后，否则完全不生效。
   chrome70 支持 @supports（Chrome 28）但不支持 color-mix → 条件为假 → 整块跳过。
   条件刻意不写 color-mix()：`npm run verify:chrome70` 的配对扫描会把 @supports
   条件里的 color-mix( 当成一条未配到回退的声明而判失败（同 PasteHeadUsageDashboard.vue）。
   块内保留静态声明是为了满足同一道门禁的「同属性前一条为静态值」判据。 */
@supports (color: color(display-p3 1 1 1)) {
  .portal-container {
    --portal-surface: var(--secondary-bg);
    --portal-surface: color-mix(in srgb, var(--secondary-bg) 88%, #0d1f38);
    --portal-panel: var(--card-bg);
    --portal-panel: color-mix(in srgb, var(--card-bg) 92%, #0a1628);
    --portal-border: rgba(148, 163, 184, 0.22);
    --portal-border: color-mix(in srgb, var(--accent-cyan) 14%, rgba(148, 163, 184, 0.22));
  }
}

/*
 * Chrome 70/73/75 兜底：`100dvh` 需要 Chrome 108，旧内核把这一行**整条丢弃**，
 * 于是回落到上面的裸 `100vh`；而安卓的 `100vh` 按「地址栏收起（大视口）」算，
 * 比此刻可见区高一条地址栏 —— 实测两台设备、两种分辨率下**恒为 56px**：
 *
 *   innerHeight = 460，100vh = 516 ⇒ .portal-container 高 516、比屏幕高 56，
 *   顶栏可见时 .portal-body 底边 516 > 460 ⇒ 面板底部的「清空/取消/确认」被切掉，
 *   `.panel-content` 被裁 94px（clientHeight 316 / scrollHeight 410）。
 *
 * 注意**不要**用 `@supports not (height: 100dvh)` 分叉：lightningcss 在
 * `cssTarget: chrome70` 下会按目标内核求值 `@supports` 条件并内联/删除整块，
 * 只该给旧内核的规则可能因此泄漏到所有内核。这里改用类名开关 ——
 * `no-dvh` 由 src/utils/runtimeCompat.ts 在「探测到不支持 dvh」时才挂上，
 * 同时把实测 `innerHeight` 写进 `--app-height`。
 *
 * 新内核不加类 ⇒ 本块一条不命中，仍走上面的 `100dvh`，视觉零变化。
 */
html.no-dvh .portal-container {
  height: var(--app-height, 100vh);
}

.portal-container.loaded {
  opacity: 1;
}

.portal-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  height: 56px;
  padding: 0 20px;
  background: color-mix(in srgb, var(--portal-surface) 94%, transparent);
  border-bottom: 1px solid var(--portal-border);
  box-shadow: inset 0 -1px 0 rgba(4, 196, 231, 0.08);
  flex-shrink: 0;
}

.header-brand {
  display: flex;
  align-items: center;
  gap: 12px;
  min-width: 0;
}

.brand-logo {
  /* #7（0926 用户裁定「统一全部调整」）：全站 LOGO 只从全局令牌取
     （数值见 `src/styles/tech-theme.css` 的 `--brand-logo-*`，当前 230.4×46.08）。
     历史上 Portal 顶栏与看板顶栏尺寸不同，现已同源。 */
  width: var(--brand-logo-width, 192px);
  height: var(--brand-logo-height, 38.4px);
  object-fit: contain;
  object-position: left center;
  filter: drop-shadow(0 1px 2px rgba(0, 0, 0, 0.45));
  transform: translateY(20%);
}

.brand-text {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding-left: 12px;
  border-left: 1px solid var(--portal-border);
}

.brand-title {
  font-size: 15px;
  font-weight: 700;
  color: #e8f2fc;
  letter-spacing: 0.04em;
  line-height: 1.2;
}

.header-user {
  display: flex;
  align-items: center;
  gap: 10px;
}

.user-name {
  font-size: 12px;
  color: #9eb3c9;
  max-width: 160px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.logout-btn {
  padding: 6px 12px;
  background: color-mix(in srgb, #ef4444 12%, transparent);
  border: 1px solid color-mix(in srgb, #ef4444 38%, transparent);
  border-radius: 8px;
  color: #ff8f8f;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  transition: background-color 0.2s ease, border-color 0.2s ease;
}

.logout-btn:hover {
  background: color-mix(in srgb, #ef4444 20%, transparent);
  border-color: color-mix(in srgb, #ef4444 55%, transparent);
}

.filter-toggle-btn {
  display: flex;
  align-items: center;
  gap: 6px;
  height: 32px;
  padding: 0 12px;
  background: var(--card-bg);
  border: 1px solid var(--border-color);
  border-radius: 6px;
  color: var(--text-secondary);
  font-size: 12px;
  cursor: pointer;
  transition: all 0.2s;
}

.filter-toggle-btn:hover:not(:disabled) {
  background: rgba(0, 212, 255, 0.1);
  border-color: var(--accent-cyan);
  color: var(--accent-cyan);
}

.filter-toggle-btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.filter-toggle-btn.active {
  background: rgba(0, 212, 255, 0.15);
  border-color: var(--accent-cyan);
  color: var(--accent-cyan);
}

.filter-toggle-btn svg {
  width: 14px;
  height: 14px;
}

.portal-body {
  display: flex;
  flex: 1;
  min-width: 0;
  min-height: 0;
  position: relative;
  background:
    radial-gradient(ellipse 70% 45% at 82% -8%, rgba(4, 196, 231, 0.1), transparent 58%),
    radial-gradient(ellipse 55% 40% at 8% 100%, rgba(37, 99, 235, 0.08), transparent 62%),
    var(--primary-bg);
}

.portal-sidebar {
  flex: 0 0 280px;
  width: 280px;
  min-width: 280px;
  min-height: 0;
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  background: var(--portal-surface);
  border-right: 1px solid var(--portal-border);
  padding: 14px 14px 16px;
}

.sidebar-head {
  margin-bottom: 12px;
  flex-shrink: 0;
}

.sidebar-kicker {
  margin: 0;
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 0.12em;
  text-transform: uppercase;
  color: #7dd3ea;
}

.search-wrapper {
  position: relative;
  flex-shrink: 0;
  margin-bottom: 16px;
}

.search-icon {
  position: absolute;
  left: 10px;
  top: 50%;
  transform: translateY(-50%);
  width: 16px;
  height: 16px;
  color: var(--text-muted);
}

.search-input {
  width: 100%;
  max-width: 100%;
  box-sizing: border-box;
  padding: 10px 10px 10px 36px;
  background: var(--portal-panel);
  border: 1px solid var(--portal-border);
  border-radius: 10px;
  color: #e8f2fc;
  font-size: 13px;
  outline: none;
  transition: border-color 0.2s ease, background-color 0.2s ease;
}

.search-input::placeholder {
  color: var(--text-muted);
}

.search-input:focus {
  border-color: var(--accent-cyan);
  background: var(--card-bg-hover);
}

.category-nav {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 4px;
  min-height: 0;
  overflow-x: hidden;
  overflow-y: auto;
  padding-right: 4px;
  scrollbar-gutter: stable;
}

.category-nav::-webkit-scrollbar {
  width: 6px;
}

.category-nav::-webkit-scrollbar-thumb {
  background: rgba(119, 152, 181, 0.35);
  border-radius: 999px;
}

.category-nav::-webkit-scrollbar-thumb:hover {
  background: rgba(2, 215, 233, 0.45);
}

.category-section {
  display: flex;
  flex-direction: column;
}

.category-btn {
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  padding: 10px 12px;
  background: transparent;
  border: 1px solid transparent;
  border-radius: 10px;
  color: #9eb3c9;
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
  transition: background-color 0.2s ease, border-color 0.2s ease, color 0.2s ease;
  text-align: left;
}

.category-btn:hover {
  background: color-mix(in srgb, var(--portal-panel) 80%, transparent);
  color: #e8f2fc;
}

.category-btn.active {
  background: color-mix(in srgb, var(--portal-panel) 88%, transparent);
  border-color: var(--portal-border);
  color: #e8f2fc;
}

.category-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  flex-shrink: 0;
}

.category-name {
  flex: 1;
}

.category-badge {
  padding: 2px 8px;
  border-radius: 6px;
  font-size: 11px;
  font-weight: 600;
}

.dashboard-list {
  display: flex;
  flex-direction: column;
  padding-left: 18px;
  margin-top: 2px;
}

.dashboard-link {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 12px 8px 14px;
  background: transparent;
  border: none;
  border-radius: 8px;
  color: #8fa4bc;
  font-size: 12px;
  cursor: pointer;
  transition: background-color 0.2s ease, color 0.2s ease;
  text-align: left;
}

.dashboard-link::before {
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background: color-mix(in srgb, var(--accent-cyan) 35%, transparent);
  content: '';
  flex-shrink: 0;
}

.dashboard-link:hover {
  background: color-mix(in srgb, var(--portal-panel) 75%, transparent);
  color: var(--accent-cyan);
}

.dashboard-link.is-selected-dashboard {
  background: color-mix(in srgb, var(--accent-cyan) 12%, transparent);
  color: #7dd3ea;
  cursor: pointer;
}

.dashboard-link.is-selected-dashboard::before {
  background: var(--accent-cyan);
  box-shadow: 0 0 8px rgba(4, 196, 231, 0.55);
}

.dashboard-link:disabled {
  opacity: 0.72;
  cursor: not-allowed;
}

.dashboard-name {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.portal-main {
  flex: 1 1 auto;
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  position: relative;
  padding: 14px;
}

.portal-filter-host {
  position: absolute;
  /* 长写不用 `inset` 简写：简写需 Chrome 87，且只有 `vite build` 的 lightningcss 会展开，
     `vite dev` 不过 lightningcss（详见 DashboardSnapshotStatusBanner.vue 的说明）。 */
  top: 0;
  right: 0;
  bottom: 0;
  left: 0;
  z-index: 20;
  pointer-events: none;
}

.portal-filter-host:not(:empty) {
  pointer-events: auto;
}

.portal-display-root {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  position: relative;
}

.portal-display-stage {
  position: relative;
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
}

.portal-display-root:fullscreen,
.portal-display-root:-webkit-full-screen {
  width: 100vw;
  height: 100vh;
  padding: 0;
  background: #071222;
}

.portal-display-root:fullscreen .portal-display-stage,
.portal-display-root:-webkit-full-screen .portal-display-stage {
  border-radius: 0;
}

.portal-display-root.is-fullscreen-display .portal-dashboard-header-rail {
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  z-index: 140;
}

.portal-display-root.is-fullscreen-display .portal-dashboard-header-rail::before {
  content: '';
  display: block;
  height: 12px;
}

.portal-display-root.is-fullscreen-display .portal-dashboard-header {
  transform: translateY(calc(-100% - 12px));
  transition: transform 0.22s ease, box-shadow 0.22s ease;
  border-radius: 0;
  border-top: none;
  box-shadow: none;
}

.portal-display-root.is-fullscreen-display .portal-dashboard-header.is-revealed {
  transform: translateY(0);
  box-shadow: 0 10px 28px rgba(2, 12, 28, 0.45);
}

.portal-display-root:fullscreen .portal-dashboard-container,
.portal-display-root:-webkit-full-screen .portal-dashboard-container {
  border-radius: 0;
  border: none;
  align-items: stretch;
  justify-content: stretch;
}

.portal-display-root:fullscreen .screen-wrapper,
.portal-display-root:-webkit-full-screen .screen-wrapper {
  width: 100% !important;
  height: 100% !important;
}

.portal-dashboard-header-rail {
  flex-shrink: 0;
}

.portal-dashboard-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  min-height: 52px;
  padding: 10px 14px;
  background: color-mix(in srgb, var(--portal-surface) 92%, transparent);
  border: 1px solid var(--portal-border);
  border-radius: 12px 12px 0 0;
  flex-shrink: 0;
}

.dashboard-heading {
  min-width: 0;
}

.dashboard-title {
  margin: 0;
  font-size: 16px;
  font-weight: 700;
  color: #e8f2fc;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dashboard-actions {
  display: flex;
  gap: 8px;
}

.action-btn {
  display: flex;
  align-items: center;
  gap: 6px;
  height: 32px;
  padding: 0 12px;
  background: var(--portal-panel);
  border: 1px solid var(--portal-border);
  border-radius: 8px;
  color: #9eb3c9;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  transition: background-color 0.2s ease, border-color 0.2s ease, color 0.2s ease;
}

.action-btn--display {
  background: color-mix(in srgb, var(--accent-cyan) 14%, transparent);
  border-color: color-mix(in srgb, var(--accent-cyan) 42%, transparent);
  color: #9befff;
}

.action-btn:hover {
  background: color-mix(in srgb, var(--accent-cyan) 10%, transparent);
  border-color: color-mix(in srgb, var(--accent-cyan) 45%, transparent);
  color: #d9f6ff;
}

.action-btn--display:hover {
  background: color-mix(in srgb, var(--accent-cyan) 22%, transparent);
}

.action-btn svg {
  width: 14px;
  height: 14px;
}

.action-btn.close-btn:hover {
  background: rgba(255, 77, 79, 0.15);
  border-color: #ff4d4f;
  color: #ff4d4f;
}

.portal-dashboard-container {
  flex: 1;
  overflow: hidden;
  position: relative;
  display: flex;
  align-items: stretch;
  justify-content: stretch;
  min-width: 0;
  min-height: 0;
  border: 1px solid var(--portal-border);
  border-top: none;
  border-radius: 0 0 12px 12px;
  background: #071222;
}

.screen-wrapper {
  position: relative;
  flex: 1 1 auto;
  width: 100%;
  height: 100%;
  overflow: hidden;
  background: #0a1628;
}

.scale-wrapper {
  position: absolute;
  top: 0;
  left: 0;
  overflow: hidden;
  transform-origin: left top;
}

.portal-dashboard-container :deep(.dashboard-container) {
  display: flex !important;
  flex-direction: column !important;
  min-height: 0 !important;
}

.portal-dashboard-container :deep(.main-content) {
  flex: 1 1 0 !important;
  min-height: 0 !important;
}

/* 中控看板标题栏以下：KPI 10%，分析区 60%，明细区 30%。 */
.portal-dashboard-container :deep([data-dashboard='central-control'] .kpi-strip) {
  flex: 1 1 0 !important;
  min-height: 0 !important;
}

.portal-dashboard-container :deep([data-dashboard='central-control'] .main-content) {
  flex: 9 1 0 !important;
  min-height: 0 !important;
}

.portal-dashboard-container :deep([data-dashboard='feeder-maintenance'] .main-content) {
  display: grid !important;
  flex: 1 1 0 !important;
  min-height: 0 !important;
  height: 100% !important;
  overflow: hidden !important;
}

.portal-dashboard-container :deep([data-dashboard='feeder-maintenance'] .detail-table-panel) {
  min-height: 0 !important;
  max-height: 100% !important;
  overflow: hidden !important;
}

.portal-dashboard-container :deep([data-dashboard='zero-defect'] .main-content) {
  display: grid !important;
  /* R66-2：与 `ScreenLayout.vue` 同口径 —— 上段内容高、表格区吃剩余；必须 `align-content: start`。 */
  grid-template-rows: auto minmax(0, 1fr) !important;
  align-content: start !important;
  flex: 1 1 0 !important;
  min-height: 0 !important;
  height: 100% !important;
  overflow: hidden !important;
  container-type: size !important;
  container-name: zd-main !important;
}

.portal-dashboard-container :deep([data-dashboard='zero-defect'] .main-content-upper) {
  min-height: 0 !important;
  overflow: hidden !important;
  display: flex !important;
  flex-direction: column !important;
  gap: 8px !important;
}

.portal-dashboard-container :deep([data-dashboard='zero-defect'] .main-content-upper > .section-1-chart-row) {
  /* R66-2：同 `ScreenLayout.vue` —— KPI 带 + 本段带高度由令牌定死，上段内容高。 */
  flex: 0 0 auto !important;
  height: calc(
    var(--zd-section1-top-max, 300px) + var(--zd-shift-metrics-height, 168px) + var(--space-md, 8px)
  ) !important;
  min-height: 0 !important;
  overflow: hidden !important;
}

.portal-dashboard-container :deep([data-dashboard='zero-defect'] .section-1--stacked) {
  display: contents !important;
}

.portal-dashboard-container :deep([data-dashboard='zero-defect'] .section-1-chart-row) {
  display: grid !important;
  /* R66：与 `ScreenLayout.vue` / 看板同口径 —— 列 0.85 : 1.5 : 1.1；行 = KPI 带 / 本段带两个令牌。 */
  grid-template-columns: minmax(0, 0.85fr) minmax(0, 1.5fr) minmax(0, 1.1fr) !important;
  grid-template-rows:
    minmax(0, var(--zd-section1-top-max, 300px))
    minmax(0, var(--zd-shift-metrics-height, 168px)) !important;
  align-content: start !important;
  gap: var(--space-md, 8px) !important;
}

.portal-dashboard-container :deep([data-dashboard='zero-defect'] .section-1-chart-row .overview-metrics-panel) {
  /* R66：不再用 `20cqw` 钉宽度 —— 宽度交给 grid 列比例（0.85fr），与大屏直连路径一致。 */
  width: 100% !important;
  height: 100% !important;
  max-width: none !important;
  max-height: 100% !important;
  flex: none !important;
}

.portal-dashboard-container :deep([data-dashboard='zero-defect'] .section-1-chart-row .statistics-table) {
  width: 100% !important;
  height: 100% !important;
  max-width: none !important;
  max-height: 100% !important;
  flex: none !important;
}

.portal-dashboard-container :deep([data-dashboard='zero-defect'] .section-1-chart-row .section-1-bottom) {
  grid-column: 1 / -1 !important;
  width: 100% !important;
  height: 100% !important;
  max-height: none !important;
  flex: none !important;
  min-height: 0 !important;
  overflow: hidden !important;
}

.portal-dashboard-container :deep([data-dashboard='zero-defect'] .section-chart) {
  grid-column: 3 !important;
  grid-row: 1 !important;
  flex: 0 0 auto !important;
  width: 100% !important;
  min-height: 0 !important;
  height: 100% !important;
  max-height: 100% !important;
  align-self: stretch !important;
  overflow: hidden !important;
}

.portal-dashboard-container :deep([data-dashboard='zero-defect'] .section-2) {
  flex: none !important;
  min-height: 0 !important;
  height: 100% !important;
  max-height: none !important;
  overflow: hidden !important;
  display: grid !important;
  grid-template-columns: minmax(0, 1fr) !important;
  grid-template-rows: repeat(3, minmax(0, 1fr)) !important;
  align-items: stretch !important;
}

.portal-dashboard-container :deep([data-dashboard='zero-defect'] .section-2 > .beat-table),
.portal-dashboard-container :deep([data-dashboard='zero-defect'] .section-2 > .dt-table),
.portal-dashboard-container :deep([data-dashboard='zero-defect'] .section-2 > .defect-table) {
  height: auto !important;
  min-height: 0 !important;
  overflow: hidden !important;
  align-self: stretch !important;
}

.portal-dashboard-container :deep([data-dashboard='zero-defect'] .section-2 > .tech-card) {
  display: flex !important;
  flex-direction: column !important;
  min-height: 0 !important;
  overflow: hidden !important;
}

.portal-dashboard-container :deep([data-dashboard='zero-defect'] .section-2 .table-wrapper) {
  flex: 0 0 auto !important;
  flex-shrink: 0 !important;
  min-height: 0 !important;
  overflow-x: auto !important;
  overflow-y: auto !important;
}

.portal-dashboard-container :deep(.tech-dashboard) {
  position: relative !important;
  top: auto !important;
  left: auto !important;
  width: var(--portal-canvas-width) !important;
  height: var(--portal-canvas-height) !important;
  overflow: hidden !important;
}

.portal-dashboard-container :deep(.dashboard-bg) {
  width: var(--portal-canvas-width) !important;
  height: var(--portal-canvas-height) !important;
  min-height: 0 !important;
}

.portal-dashboard-container :deep(.dashboard-container) {
  width: var(--portal-canvas-width) !important;
  height: var(--portal-canvas-height) !important;
  min-height: 0 !important;
  padding: 10px !important;
}

.portal-dashboard-container :deep(.content-grid) {
  min-height: 0;
  overflow: hidden;
}

.portal-dashboard-container :deep(div.row),
.portal-dashboard-container :deep(div[class*='row-']) {
  min-height: 0;
  display: flex;
}

.portal-dashboard-container :deep(div.col),
.portal-dashboard-container :deep(div[class*='col-']) {
  min-height: 0;
  display: flex;
  flex-direction: column;
}

.portal-dashboard-container :deep(.section-card) {
  min-height: 0;
}

.portal-dashboard-container :deep(.table-wrapper) {
  overflow: auto;
}

.modal-mask {
  position: fixed;
  top: 0;
  right: 0;
  bottom: 0;
  left: 0;
  background: rgba(0, 0, 0, 0.7);
  display: flex;
  align-items: center;
  justify-content: center;
  z-index: 1000;
}

/*
 * 毛玻璃是渐进增强：chrome70 下 backdrop-filter 需 Chrome 76，
 * **任何前缀都无效**（-webkit- 同样不行），裸声明会被丢弃。
 * 遮罩已有 `background: rgba(0, 0, 0, 0.7)` 兜底，丢模糊不影响可读性，
 * 故包进 @supports，让老内核整块跳过。
 */
@supports (backdrop-filter: blur(4px)) {
  .modal-mask {
    backdrop-filter: blur(4px);
  }
}

.modal-box {
  width: 90%;
  max-width: 440px;
  background: var(--secondary-bg);
  border: 1px solid var(--border-color);
  border-radius: 12px;
  padding: 24px;
}

.modal-header {
  position: relative;
  margin-bottom: 20px;
}

.modal-header h2 {
  margin: 0 0 4px;
  font-size: 18px;
  font-weight: 600;
  color: var(--text-primary);
}

.modal-desc {
  margin: 0;
  font-size: 13px;
  color: var(--text-muted);
}

.modal-close {
  position: absolute;
  top: 0;
  right: 0;
  width: 32px;
  height: 32px;
  padding: 0;
  background: transparent;
  border: none;
  border-radius: 6px;
  color: var(--text-muted);
  cursor: pointer;
  transition: all 0.2s ease;
}

.modal-close:hover {
  background: var(--card-bg);
  color: var(--danger);
}

.modal-close svg {
  width: 20px;
  height: 20px;
}

.field-grid {
  display: grid;
  grid-template-columns: repeat(2, 1fr);
  gap: 10px;
  margin-bottom: 20px;
}

.field-option-row {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 10px 12px;
  background: var(--card-bg);
  border: 1px solid var(--border-color);
  border-radius: 8px;
}

.field-option-row:hover,
.field-option-row.selected {
  border-color: var(--accent-cyan);
}

.field-option {
  display: flex;
  align-items: center;
  gap: 8px;
  cursor: pointer;
  user-select: none;
}

.field-option input {
  width: 16px;
  height: 16px;
  accent-color: var(--accent-cyan);
}

.field-label {
  flex: 1;
  color: var(--text-primary);
  font-size: 13px;
}

.field-type-tag {
  padding: 1px 6px;
  border: 1px solid rgba(0, 212, 255, 0.35);
  border-radius: 3px;
  color: var(--accent-cyan);
  font-size: 10px;
}

.field-input-wrap {
  position: relative;
  display: flex;
  align-items: center;
}

.field-input,
.form-select {
  width: 100%;
  box-sizing: border-box;
  min-height: 32px;
  padding: 0 8px;
  background: var(--secondary-bg);
  border: 1px solid var(--border-color);
  border-radius: 4px;
  color: var(--text-primary);
  font: inherit;
}

.field-input:focus,
.form-select:focus {
  outline: none;
  border-color: var(--accent-cyan);
}

.field-input:disabled,
.form-select:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.field-date {
  color-scheme: dark;
}

.scope-form {
  display: grid;
  grid-template-columns: repeat(2, 1fr);
  gap: 12px;
  margin-bottom: 20px;
}

.form-row {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.form-label {
  color: var(--text-muted);
  font-size: 12px;
}

.skip-row {
  margin-top: 12px;
  padding-top: 12px;
  border-top: 1px solid var(--border-color);
  text-align: center;
}

.skip-btn {
  border: 0;
  background: transparent;
  color: var(--text-muted);
  cursor: pointer;
  font-size: 12px;
  text-decoration: underline;
}

.modal-hint {
  margin: -6px 0 12px;
  font-size: 11px;
  color: var(--text-muted);
  line-height: 1.4;
  transition: color 0.2s ease;
}

.modal-error {
  margin: -4px 0 12px;
  padding: 8px 10px;
  border: 1px solid color-mix(in srgb, var(--accent-orange) 55%, transparent);
  border-radius: 5px;
  background: color-mix(in srgb, var(--accent-orange) 9%, transparent);
  color: var(--accent-orange);
  font-size: 11px;
  line-height: 1.45;
}

.skip-btn:hover {
  color: var(--text-secondary);
}

.modal-footer {
  display: flex;
  justify-content: flex-end;
  gap: 10px;
}

.btn {
  height: 36px;
  padding: 0 16px;
  border-radius: 8px;
  border: none;
  font-size: 13px;
  font-weight: 500;
  cursor: pointer;
  transition: all 0.2s ease;
}

.btn-primary {
  background: linear-gradient(135deg, var(--accent-cyan), var(--accent-blue));
  color: #001122;
}

.btn-primary:hover:not(:disabled) {
  box-shadow: 0 4px 16px rgba(0, 212, 255, 0.3);
}

.btn-primary:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.btn-ghost {
  background: transparent;
  border: 1px solid var(--border-color);
  color: var(--text-secondary);
}

.btn-ghost:hover:not(:disabled) {
  background: var(--card-bg);
  border-color: var(--accent-cyan);
}

.fade-enter-active,
.fade-leave-active {
  transition: opacity 0.25s ease;
}

.fade-enter-from,
.fade-leave-to {
  opacity: 0;
}

.slide-enter-active,
.slide-leave-active {
  transition: all 0.2s ease;
  overflow: hidden;
}

.slide-enter-from,
.slide-leave-to {
  opacity: 0;
  max-height: 0;
}

.slide-enter-to,
.slide-leave-from {
  max-height: 500px;
}

@media (max-width: 768px) {
  .portal-sidebar {
    position: fixed;
    left: -280px;
    top: 56px;
    height: calc(100vh - 56px);
    height: calc(100dvh - 56px);
    z-index: 100;
    transition: left 0.3s ease;
  }

  .portal-sidebar.open {
    left: 0;
  }

  .portal-main {
    padding: 10px;
  }

  .field-grid,
  .scope-form {
    grid-template-columns: 1fr;
  }

  .modal-box {
    margin: 16px;
  }
}

@media (min-width: 2200px) and (min-height: 1200px) {
  .portal-header {
    height: 68px;
    padding: 0 28px;
  }
  /* #7：大屏不再单独放大 LOGO —— 全站规格已由全局令牌统一，
     再保留 1.19x 台阶会让大屏上又出现第二种尺寸（正是本条要消除的问题）。 */
  .brand-title {
    font-size: 18px;
  }
  .filter-toggle-btn {
    height: 42px;
    padding: 0 18px;
    font-size: 15px;
  }
  .user-name,
  .logout-btn {
    font-size: 16px;
  }
  .portal-sidebar {
    flex-basis: 320px;
    width: 320px;
    min-width: 320px;
    padding: 22px;
  }
  .search-input {
    padding-top: 13px;
    padding-bottom: 13px;
    font-size: 16px;
  }
  .category-btn {
    padding: 13px 15px;
    font-size: 16px;
  }
  .dashboard-link {
    padding: 11px 15px;
    font-size: 15px;
  }
  .portal-dashboard-header {
    height: 64px;
    padding: 0 22px;
  }
  .dashboard-title {
    font-size: 19px;
  }
  .action-btn {
    height: 40px;
    padding: 0 16px;
    font-size: 15px;
  }
}
@media (prefers-reduced-motion: reduce) {
  .portal-container,
  .category-btn,
  .dashboard-link,
  .fullscreen-route-btn,
  .logout-btn,
  .modal-close,
  .btn,
  .search-input,
  .form-select,
  .field-option {
    transition: none;
  }
}
</style>
