<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import TechHeader from '@/components/common/TechHeader.vue'
import DashboardHeaderChrome from '@/components/dashboard/DashboardHeaderChrome.vue'
import ReferenceWorkOrderBoard from '@/components/dashboard/ReferenceWorkOrderBoard.vue'
import DashboardSnapshotStatusBanner from '@/components/dashboard/DashboardSnapshotStatusBanner.vue'
import { buildDashboardQuery } from '@/api/dashboardQuery'
import { normalizeDashboardSnapshotQuery } from '@/api/dashboardSnapshotScope'
import { fetchHmiWorkOrderSnapshot } from '@/api/legacyDashboardSnapshots'
import { useDashboardSnapshot } from '@/hooks/useDashboardSnapshot'
import { useDashboardSnapshotDisplay } from '@/composables/useDashboardSnapshotDisplay'
import { applyDashboardSourceUpdatedAt, useDashboardHeaderChrome } from '@/composables/useDashboardHeaderChrome'
import { displayProcessSection } from '@/api/kbn13HmiWorkOrderPortal'

const props = defineProps<{
  previewQuery?: Record<string, string>
  previewScope?: Record<string, string>
}>()

const route = useRoute()
const dataLoadedAt = ref<string | null>(null)

function queryValue(value: unknown): string {
  if (Array.isArray(value)) return String(value[0] ?? '').trim()
  return String(value ?? '').trim()
}

const processSection = computed(() => {
  const previewValue = props.previewQuery?.processSection || props.previewQuery?.process || props.previewQuery?.segCode
  return (
    previewValue?.trim() ||
    queryValue(route.query.processSection) ||
    queryValue(route.query.process) ||
    queryValue(route.query.segCode)
  )
})

/** HMI 工单在制看板制程段的已知变体码；其余值按展示名原样使用。 */
const HMI_PROCESS_VARIANT_CODES = ['SMT', 'PRE_ASSEMBLY', 'ASSEMBLY', 'PACKAGING']

/**
 * #33/#34：标题口径统一为「{制程段}在制工单查询看板-HMI」，未选制程段时不加前缀。
 * 与 Portal 的 `resolveHmiWorkOrderBoardName` 保持一致：下拉里给的是展示名（贴片/板测…），
 * 直连 URL 可能给的是变体码（ASSEMBLY…），后者转成展示名再拼接。
 */
const boardTitle = computed(() => {
  const raw = processSection.value.trim()
  if (!raw) return '在制工单查询看板-HMI'
  const label = HMI_PROCESS_VARIANT_CODES.includes(raw) ? displayProcessSection(raw) : raw
  return `${label}在制工单查询看板-HMI`
})

const dashboardQuery = computed(() => buildDashboardQuery(route.query, props.previewQuery))
// Keep routeId and raw HMI bigsscode/SSCODE unchanged when opening the timely-rate view.
const timelyRateLinkQuery = computed<Record<string, string>>(() => Object.fromEntries(
  Object.entries(dashboardQuery.value).map(([key, value]) => [key, String(value ?? '')]),
))

const apiSnapshot = useDashboardSnapshot(
  (refreshOptions) => fetchHmiWorkOrderSnapshot(dashboardQuery.value, refreshOptions),
  {
    enabled: true,
    getSourceUpdatedAt: (data) => data.sourceUpdatedAt,
    scopeKey: () => JSON.stringify(normalizeDashboardSnapshotQuery(dashboardQuery.value)),
    // 后端每个「基地/制造部/车间/制程段」组合独立预热：冷组合首次访问 503 DATA_WARMING_UP
    // （retryAfterMs=2000），实测 32s~90s+ 才有数据。默认 60 次 ≈ 120s 不够，统一按 150 次 / 10 分钟。
    maxWarmingRetries: 150,
    maxRetryElapsedMs: 10 * 60_000,
  },
)

const apiDisplay = useDashboardSnapshotDisplay(apiSnapshot, {
  enabled: true,
  hasRows: () => (apiSnapshot.data.value?.boardPayload.rows.length ?? 0) > 0,
  // 与 maxWarmingRetries 同值，避免界面比后台早放弃（原来 30 次 ≈ 60s 就显示「加载失败」）。
  warmingGiveUpRetries: 150,
})

const {
  showExitFullscreen,
  exitToPortal,
  loadedAtSource,
  dataLoadedDateParts,
  dataLoadedTimeLabel,
  dataLoadedStale,
  staleMinutesLabel,
} = useDashboardHeaderChrome({
  apiMode: true,
  apiSnapshot,
  localLoadedAt: dataLoadedAt,
})

watch(apiSnapshot.data, (data) => {
  if (!data) return
  applyDashboardSourceUpdatedAt(dataLoadedAt, data.sourceUpdatedAt)
})

const boardPayload = computed(() => apiSnapshot.data.value?.boardPayload ?? null)

/**
 * 组装表「工单WIP」下钻跳转参数。
 *
 * 2026-11-05：明细从浮层弹窗改成独立页面（`work-order-wip-detail`），看板这边只负责把
 * **当前筛选原样**带过去（routeId 与 HMI 原始 bigsscode/SSCODE 不动），
 * 由明细页用同一条路由解析链换成 routeId 再查数——这样刷新/直接粘贴 URL 也能打开。
 */
const wipDetailLinkQuery = computed<Record<string, string>>(() => ({ ...timelyRateLinkQuery.value }))
</script>

<template>
  <div
    class="assembly-work-order-page tech-dashboard dashboard-bg"
    data-ui-version="industrial-v2"
    data-dashboard-kind="hmi-work-order"
  >
    <div class="dashboard-container">
      <TechHeader height="88px" side-width="320px" right-width="340px" :tech-title="boardTitle" reference-contract>
        <template #right>
          <DashboardHeaderChrome
            :date-parts="dataLoadedDateParts"
            :time-label="dataLoadedTimeLabel"
            :loaded-at="loadedAtSource"
            :stale="dataLoadedStale"
            :stale-minutes="staleMinutesLabel"
            :show-exit-fullscreen="showExitFullscreen"
            @exit-fullscreen="exitToPortal"
          >
            <template #trailing>
              <img src="/customer-mark.svg" alt="示例客户" class="customer-logo" />
            </template>
          </DashboardHeaderChrome>
        </template>
      </TechHeader>

      <DashboardSnapshotStatusBanner
        v-if="apiDisplay.showBanner.value"
        :status="apiDisplay.status.value"
        :refresh-count="apiSnapshot.refreshCount.value"
        :warming-retry-count="apiSnapshot.warmingRetryCount.value"
        :last-updated-at="apiSnapshot.lastUpdatedAt.value"
        @retry="apiDisplay.retryLoading"
        @cancel="apiDisplay.cancelLoading"
        @close="apiDisplay.closeLoading"
      />

      <ReferenceWorkOrderBoard
        :title="boardTitle"
        process-name="SMT线"
        :process-section="processSection"
        subscription-key="dashboard:assembly_work_order:data"
        :data-payload="boardPayload"
        :timely-rate-link-query="timelyRateLinkQuery"
        :wip-detail-link-query="wipDetailLinkQuery"
        disable-live-subscription
        hide-legacy-header
      />
    </div>
  </div>
</template>
<style> 
.assembly-work-order-page .customer-logo{
  transform: translate(0, 10%);
}
</style>
<style scoped>
/*
 * 参考「生产工序WIP看板」（`ProductionProcessWIPDashboard.vue`）的底图写法：
 * industrial-v2 主题用 `background` 简写把 `.dashboard-bg` 的 `url('/dashboard-bg.png')`
 * 换成了纯渐变，所以这里把底图重新钉回页面根元素（`!important` 才能盖过主题），
 * 再由看板组件把内容背景透明化，底图就能透上来。
 */
.assembly-work-order-page {
  position: relative;
  width: 100%;
  height: 100%;
  min-height: 0;
  overflow: hidden;
  background: #010913 url('/dashboard-bg.png') center / cover no-repeat !important;
}

.dashboard-container {
  width: 100%;
  height: 100%;
  min-height: 0;
  padding: 8px;
  display: flex;
  flex-direction: column;
  gap: 8px;
  box-sizing: border-box;
}

.assembly-work-order-page :deep(.tech-title) {
  font-size: 40px !important;
}

:global([data-ui-version='industrial-v2'] .assembly-work-order-page[data-dashboard-kind='hmi-work-order'] .tech-title) {
  font-size: 40px !important;
}

.customer-logo {
  width: 58px;
  height: 58px;
  flex: 0 0 auto;
  object-fit: contain;
}

.assembly-work-order-page :deep(.reference-work-order-dashboard) {
  flex: 1;
  min-height: 0;
}
</style>
