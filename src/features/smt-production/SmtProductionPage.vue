<script setup lang="ts">
import { computed, defineAsyncComponent, effectScope, onScopeDispose, shallowRef, watch } from 'vue'
import { useRoute } from 'vue-router'
import type { ActiveScope } from '@/types/auth'
import DashboardSnapshotStatusBanner from '@/components/dashboard/DashboardSnapshotStatusBanner.vue'
import { smtLineBoardStaticTables, type SmtLineBoardStaticTables } from '@/config/dashboards/smt_production_achievement'
import { resolveSmtProductionHeaderUpdatedAt, withKbn01EsdStatus } from '@/api/smtProduction'
import { useSmtProductionDashboard } from '@/hooks/useSmtProductionDashboard'
import { useKbn01Esd } from './useKbn01Esd'
import { resolveDashboardTitle } from '@/config/smtLayoutProfiles'
import { resolveSmtDashboardRouteContext, toSmtProductionQuery } from '@/utils/smtDashboardRoute'
import SmtProductionHeader from './SmtProductionHeader.vue'
import { DEFAULT_DASHBOARD_STALE_SLA_MS, useDashboardHeaderChrome } from '@/composables/useDashboardHeaderChrome'
import { SMT_PRODUCTION_REFRESH_INTERVAL, isRepairLineCode } from '@/config/smtProduction'
import { readPortalPreviewSession, resolveLineBoardPreviewQuery } from '@/utils/portalPreviewSession'
import type { SmtProductionResponse } from '@/types/smtProduction'
import { loadWithChunkRecovery } from '@/utils/chunkLoadRecovery'
import { DashboardLoadError } from '@/config/dashboardComponents'

// Load charts alongside the snapshot instead of delaying the data composable on their module graph.
const rendererModule = loadWithChunkRecovery(() => import('./LineStyleRenderer.vue'), 'smt-production-renderer')
// The snapshot may arrive after a load failure; keep the rejection observed until Vue consumes it.
void rendererModule.catch(() => undefined)
const LineStyleRenderer = defineAsyncComponent({
  loader: () => rendererModule,
  errorComponent: DashboardLoadError,
  timeout: 30_000,
})

const props = withDefaults(
  defineProps<{
    defaultProcessSection: string
    defaultLine: string
    fixedTitle?: string
    presentationVariant?: 'default' | 'demo-hmi'
    emphasizeText?: boolean
    containerGridAligned?: boolean
    staticLineTables?: SmtLineBoardStaticTables
    previewQuery?: Record<string, string>
    previewScope?: ActiveScope
  }>(),
  {
    fixedTitle: '',
    presentationVariant: 'default',
    emphasizeText: false,
    previewQuery: () => ({}),
    previewScope: () => ({}),
    // A8 统一使用线体看板确认的固定矩阵；单个入口仍可通过 prop 覆盖数据契约。
    staticLineTables: () => smtLineBoardStaticTables,
    // 所有制程段复用 OV+SMT 已确认的容器列轨道，保证上下左右边界一致。
    containerGridAligned: true,
  },
)

const route = useRoute()
const portalResumePreviewQuery = computed(() => {
  if (props.presentationVariant === 'demo-hmi') return props.previewQuery
  if (Object.keys(props.previewQuery).length > 0) return props.previewQuery
  if (!route.meta.directDashboard) return {}
  return resolveLineBoardPreviewQuery(route.query, readPortalPreviewSession())
})
const resolved = computed(() => {
  try {
    const routeQuery = props.presentationVariant === 'demo-hmi' && !route.meta.directDashboard ? {} : route.query
    if (props.presentationVariant === 'demo-hmi') {
      const query = { ...portalResumePreviewQuery.value, ...routeQuery }
      if (!query.processSection || !query.line) throw new Error('请先选择制程段和线体')
    }
    return {
      context: resolveSmtDashboardRouteContext({
        routeQuery,
        previewQuery: portalResumePreviewQuery.value,
        defaultProcessSection: props.defaultProcessSection,
        defaultLine: props.defaultLine,
      }),
      error: '',
    }
  } catch (error) {
    return {
      context: null,
      error: error instanceof Error ? error.message : '看板查询条件无效',
    }
  }
})

const safeQuery = computed(() => {
  if (!resolved.value.context) {
    return {
      customer: 'OV' as const,
      processSection: '',
      line: '',
      mode: '正常',
      date: new Date().toISOString().slice(0, 10),
    }
  }

  const query = toSmtProductionQuery(resolved.value.context)
  query.lineBoardVariant = props.presentationVariant === 'demo-hmi' ? 'HMI' : 'GENERAL'
  if (props.presentationVariant === 'demo-hmi') {
    // HMI-线体看板保持独立：标准线体看板新增的区域开关不进入 HMI 数据契约。
    delete query.a6Variant
    delete query.showDeploymentPoint
    delete query.showEsd
    delete query.showEnvironment
    delete query.showTop3
  }
  return query
})
const dashboard = useSmtProductionDashboard(safeQuery)
/**
 * Both 线体看板-通用 and 线体看板-HMI render this page. A direct/generic entry may omit
 * routeId; the snapshot request then resolves it server-side, so fall back to the resolved
 * routeId carried by the response before the independent ESD request can run.
 */
const esdRouteId = computed(
  () => safeQuery.value.routeId ?? dashboard.response.value?.query.routeId,
)
// ESD has its own lifetime: cancel the previous owner synchronously, including when
// auth changes without a different routeId, before it can publish into the new scope.
const esdState = shallowRef<ReturnType<typeof useKbn01Esd> | null>(null)
let esdScope: ReturnType<typeof effectScope> | undefined
watch([dashboard.scopeKey, dashboard.isSessionCurrent, dashboard.cancelled], () => {
  esdScope?.stop()
  esdScope = effectScope()
  esdState.value = esdScope.run(() => useKbn01Esd(
    () => esdRouteId.value,
    () => safeQuery.value.date,
    () => dashboard.isApiMode.value && dashboard.isSessionCurrent.value && !dashboard.cancelled.value,
  )) ?? null
}, { immediate: true, flush: 'sync' })
onScopeDispose(() => esdScope?.stop())
const esdPanel = {
  esd: computed(() => esdState.value?.esd.value ?? null),
  loading: computed(() => esdState.value?.loading.value ?? false),
  error: computed(() => esdState.value?.error.value ?? ''),
}
/**
 * ESD has its own authenticated endpoint/cache (C# XMKB/GetESDData separation). Merge only that
 * component into the board response so a slow LINE_DASHBOARD_GENERAL complete publication cannot
 * hold the ESD panel for its progressive window.
 */
const renderResponse = computed<SmtProductionResponse | null>(() => {
  const response = dashboard.response.value
  if (!response) return null
  const esdStatus = esdPanel.esd.value
  return esdStatus ? withKbn01EsdStatus(response, esdStatus) : response
})
const snapshotDisplay = dashboard.snapshotDisplay
const localLoadedAt = computed(() => dashboard.refreshMetrics.value.sourceUpdatedAt)
const {
  showExitFullscreen,
  exitToPortal,
  dataLoadedStale,
  staleMinutesLabel,
} = useDashboardHeaderChrome({
  apiMode: true,
  localLoadedAt,
})
const title = computed(() =>
  props.fixedTitle || resolveDashboardTitle(resolved.value.context?.processSection ?? props.defaultProcessSection),
)
/**
 * #25 维修线判定。
 *
 * 两个权威来源：线体清单（`SMT_REPAIR_LINE_CODES`，当前为空）与**维修车间**（后端 `segcode='TS'`）；
 * 组装与维修共用 kanbanType ZZ，只靠 kanbanType 无法区分，因此工段解析层把维修车间/维修线
 * 归为独立工段「维修」（见 `smtProduction.ts` 的 `resolveProcessSectionForLine`）。
 * 2026-10-08：22F03 已被客户明确为组装工段，不再是维修线。
 */
const isRepairLine = computed(() => {
  const context = resolved.value.context
  if (!context) return false
  return isRepairLineCode(context.line) || context.processSection === '维修'
})

const responseMatchesContext = computed(() => {
  const response = dashboard.response.value
  const context = resolved.value.context
  if (!response || !context) return false
  return (
    response.context.customer === context.customer
    && response.context.processSection === context.processSection
    && response.context.line === context.line
  )
})
const dashboardError = computed(() => dashboard.error.value?.message ?? '')
const showFatalError = computed(() =>
  Boolean(
    dashboardError.value
    && !dashboard.response.value
    && !dashboard.isSnapshotWarming.value
    && !(dashboard.isApiMode.value && snapshotDisplay.showBanner.value),
  ),
)
const smtStaleSlaMs = Math.max(DEFAULT_DASHBOARD_STALE_SLA_MS, SMT_PRODUCTION_REFRESH_INTERVAL * 2 + 5_000)
const dashboardHeaderUpdatedAt = computed(() => {
  const response = dashboard.snapshotResponse.value
  if (response) return resolveSmtProductionHeaderUpdatedAt(response)
  return dashboard.refreshMetrics.value.sourceUpdatedAt
})
const rendererKey = computed(() => {
  const response = dashboard.response.value
  if (!response) return ''
  const query = dashboard.query.value
  // The composable owns query cancellation; chart instances follow account/layout/session boundaries.
  return JSON.stringify([
    dashboard.sessionRevision.value,
    route.path,
    props.presentationVariant,
    query.base ?? '',
    query.department ?? '',
    query.majorLine ?? '',
    query.workshop ?? '',
    response.context.customer,
    response.context.processSection,
    response.context.profile.a6,
    response.context.profile.a9,
    response.context.profile.a10,
  ])
})
const smtDataStale = computed(() => {
  if (!dashboard.isApiMode.value) return false
  const ageMs = dashboard.refreshMetrics.value.dataAgeMs
  return ageMs !== null && ageMs > smtStaleSlaMs
})
</script>

<template>
  <div v-if="resolved.error" class="dashboard-error" role="alert">
    <strong>无法加载生产达成看板</strong><span>{{ resolved.error }}</span>
  </div>
  <div v-else class="smt-production-page">
    <!--
      数据尚未返回时，完整渲染器尚未挂载；保留头部壳层让用户关闭加载层后
      仍能看到标题、筛选和全屏操作。数据到达后由 LineStyleRenderer 接管完整头部。
    -->
    <SmtProductionHeader
      v-if="!responseMatchesContext"
      :title="title"
      :presentation-variant="presentationVariant"
      :loaded-at="localLoadedAt"
      :stale="dataLoadedStale"
      :stale-minutes="staleMinutesLabel"
      :show-exit-fullscreen="showExitFullscreen"
      :show-customer-mark="presentationVariant === 'demo-hmi'"
      @exit-fullscreen="exitToPortal"
    />
    <DashboardSnapshotStatusBanner
      v-if="dashboard.isApiMode.value && snapshotDisplay.showBanner.value"
      full-bleed
      :status="snapshotDisplay.status.value"
      :refresh-count="dashboard.refreshMetrics.value.refreshCount"
      :warming-retry-count="dashboard.warmingRetryCount.value"
      :last-updated-at="dashboard.refreshMetrics.value.sourceUpdatedAt"
      @retry="dashboard.retry" @cancel="dashboard.cancelLoading" @close="snapshotDisplay.closeLoading"
    />

    <div
      v-if="showFatalError"
      class="dashboard-error"
      role="alert"
    >
      <strong>无法加载生产达成看板</strong><span>{{ dashboardError }}</span>
    </div>
    <div
      v-else-if="!responseMatchesContext && !dashboard.isApiMode.value"
      class="dashboard-loading"
      aria-live="polite"
    >
      <span>正在加载看板数据…</span>
    </div>
    <component
      :is="LineStyleRenderer"
      v-else-if="resolved.context && responseMatchesContext"
      :key="rendererKey"
      :response="renderResponse!"
      :route-context="resolved.context"
      :title="title"
      :presentation-variant="presentationVariant"
      :emphasize-text="emphasizeText"
      :container-grid-aligned="containerGridAligned"
      :static-line-tables="staticLineTables"
      :source-updated-at="dashboardHeaderUpdatedAt"
      :api-mode="dashboard.isApiMode.value"
      :data-stale="smtDataStale && !dashboard.isSnapshotWarming.value"
      :is-repair-line="isRepairLine"
    />
  </div>
</template>
<style>
.smt-production-page .hmi-customer-logo{
  transform: translateY(12%);
}
</style>
<style scoped>
.smt-production-page {
  position: relative;
  width: 100%;
  height: 100%;
  padding-top: 12px;
}

.dashboard-error,
.dashboard-loading {
  width: 100%;
  height: 100%;
  display: grid;
  place-content: center;
  gap: 16px;
  color: #d9e9f7;
  background: #030b18 url('/dashboard-bg.png') center/cover;
  text-align: center;
}
.dashboard-error strong {
  color: #ff6f66;
  font-size: 32px;
}
.dashboard-error span,
.dashboard-loading span {
  font-size: 20px;
}
</style>
