<script setup lang="ts">
/**
 * SMT扣料看板
 *
 * 布局结构：
 * - 顶部：标题、更新时间、账套、产线代号、工单号、轨道
 * - 上部分：后端 warningMessages 原文
 * - 下部分：扣料信息表格
 */

import { ref, computed, onMounted, onUnmounted, watch, nextTick } from 'vue'
import { useRoute } from 'vue-router'
import TechHeader from '@/components/common/TechHeader.vue'
import DashboardHeaderChrome from '@/components/dashboard/DashboardHeaderChrome.vue'
import { globalWSManager } from '@/websocket/globalManager'
import { isDashboardApiMode } from '@/api/dashboardMode'
import { fetchMaterialDeductionSnapshot } from '@/api/legacyDashboardSnapshots'
import { KBN04_SNAPSHOT_REFRESH_MS, KBN04_SNAPSHOT_SLA_MS } from '@/api/kbn04MaterialDeductionMapping'
import { useDashboardSnapshot } from '@/hooks/useDashboardSnapshot'
import { useDashboardSnapshotDisplay } from '@/composables/useDashboardSnapshotDisplay'
import DashboardSnapshotStatusBanner from '@/components/dashboard/DashboardSnapshotStatusBanner.vue'
import { buildDashboardQuery } from '@/api/dashboardQuery'
import { applyDashboardSourceUpdatedAt, useDashboardHeaderChrome } from '@/composables/useDashboardHeaderChrome'
import {
  buildDashboardSnapshotScopeKey,
  dashboardSnapshotAuthScopeFrom,
  SNAPSHOT_SCOPE_DASHBOARD_CODES,
} from '@/api/dashboardSnapshotScope'
import { getActiveScope } from '@/security/scope'
import {
  formatMetric,
  formatNextReelNo,
  rowColorTone,
  orderMaterialDeductionWarnings,
  type MaterialDeductionTone,
  type MaterialDeductionWarningItem,
} from '@/api/kbn04MaterialDeductionMapping'
import { resolveKbn04DisplayTrack, SMT_MATERIAL_DEDUCTION_LEGACY_ACCOUNT_SETS } from '@/api/kbn04PortalFilters'
import { getCachedDashboardRoutes } from '@/api/dashboardFilters'
import { useMaterialDeductionTableRowSnap } from '@/composables/useMaterialDeductionTableRowSnap'
import { useReviewNoticeLineSnap } from '@/composables/useReviewNoticeLineSnap'
import { copyRecord } from '@/utils/plainRecord'

const dataLoadedAt = ref<string | null>(null)
const tableWrapperEl = ref<HTMLElement | null>(null)
const reviewNoticeEl = ref<HTMLElement | null>(null)
const stopLineNoticeEl = ref<HTMLElement | null>(null)
const { refreshLayout: refreshMaterialTableLayout } = useMaterialDeductionTableRowSnap(tableWrapperEl)
const { refreshLayout: refreshReviewNoticeLayout } = useReviewNoticeLineSnap(reviewNoticeEl)
const { refreshLayout: refreshStopLineNoticeLayout } = useReviewNoticeLineSnap(stopLineNoticeEl)

const manufacturingDept = ref('惠州-SMT')
const lineCode = ref('23S03')
const workOrderNo = ref('105THZ3L26510001ZB')
const track = ref('轨道A')
const warningMessages = ref<MaterialDeductionWarningItem[]>([])
const stopLineWarnings = ref<MaterialDeductionWarningItem[]>([])

/**
 * #2（0926）「右上角预警栏，有独立区域预警停线信息，未新增」：
 * 0924 把一般告警与停线预警合并进同一列表；现按提单拆开 ——
 * 主列表只放一般告警，停线预警走独立区域（`stopLineWarningMessages`）。
 */
const displayWarningMessages = computed(() => orderMaterialDeductionWarnings(warningMessages.value))
const stopLineWarningMessages = computed(() => orderMaterialDeductionWarnings(stopLineWarnings.value))

function warningNoticeSignature(items: MaterialDeductionWarningItem[]): string {
  return items.map((item) => `${item.category ?? 'DATA'}\u0001${item.tone}\u0001${item.message}`).join('\u0002')
}

function showWarningCategoryGap(index: number): boolean {
  if (index <= 0) return false
  const items = displayWarningMessages.value
  return items[index]?.category === 'WET_SENSITIVE'
    && items[index - 1]?.category !== 'WET_SENSITIVE'
}

let lastWarningNoticeSignature = ''

interface MaterialDeductionItem {
  station: string
  reelNo: string
  remainingCount: number | null
  nextReelCount: number | null
  remainingTime: number | null
  nextReelNo: string | null
  rowColor?: string | null
  tone?: MaterialDeductionTone
}

const materialDeductionData = ref<MaterialDeductionItem[]>([
  {
    station: '25-10',
    reelNo: '101178259200150581',
    remainingCount: 1138,
    nextReelCount: 0,
    remainingTime: 13.9,
    nextReelNo: '',
  },
  {
    station: '34-4',
    reelNo: '101178258580F0100068',
    remainingCount: 0,
    nextReelCount: 0,
    remainingTime: 20.2,
    nextReelNo: '',
  },
  {
    station: '22-9',
    reelNo: '1011782585800161730',
    remainingCount: 1608,
    nextReelCount: 0,
    remainingTime: 33.6,
    nextReelNo: '',
  },
  {
    station: '33-14',
    reelNo: '101178259200P100068',
    remainingCount: 277,
    nextReelCount: 0,
    remainingTime: 40.5,
    nextReelNo: '',
  },
  {
    station: '21-11',
    reelNo: '1011782582800186539',
    remainingCount: 3827,
    nextReelCount: 0,
    remainingTime: 43,
    nextReelNo: '',
  },
  {
    station: '34-11',
    reelNo: '1011782585800181021',
    remainingCount: 327,
    nextReelCount: 0,
    remainingTime: 47.8,
    nextReelNo: '',
  },
  {
    station: '27-16',
    reelNo: '1011782581800182986',
    remainingCount: 716,
    nextReelCount: 0,
    remainingTime: 52.3,
    nextReelNo: '',
  },
  {
    station: '34-18',
    reelNo: '101178259203A100068',
    remainingCount: 380,
    nextReelCount: 0,
    remainingTime: 55.6,
    nextReelNo: '',
  },
  {
    station: '19-12',
    reelNo: '1011782581800182640',
    remainingCount: 1779,
    nextReelCount: 0,
    remainingTime: 65,
    nextReelNo: '',
  },
  {
    station: '19-11',
    reelNo: '1011782581800182640',
    remainingCount: 1779,
    nextReelCount: 0,
    remainingTime: 65,
    nextReelNo: '',
  },
  {
    station: '21-12',
    reelNo: '101178258800016441',
    remainingCount: 5417,
    nextReelCount: 0,
    remainingTime: 65,
    nextReelNo: '',
  },
  {
    station: '22-11',
    reelNo: '1011782581800182641',
    remainingCount: 470,
    nextReelCount: 0,
    remainingTime: 68.7,
    nextReelNo: '',
  },
  {
    station: '21-11',
    reelNo: '101178258800016441',
    remainingCount: 5728,
    nextReelCount: 0,
    remainingTime: 69.8,
    nextReelNo: '',
  },
  {
    station: '21-10',
    reelNo: '1011782581800150324',
    remainingCount: 4499,
    nextReelCount: 0,
    remainingTime: 73.1,
    nextReelNo: '',
  },
  {
    station: '22-11',
    reelNo: '1011782588000186518',
    remainingCount: 8268,
    nextReelCount: 0,
    remainingTime: 75.5,
    nextReelNo: '',
  },
  {
    station: '21-12',
    reelNo: '101178258700183329',
    remainingCount: 2268,
    nextReelCount: 0,
    remainingTime: 80.2,
    nextReelNo: '',
  },
])

const props = withDefaults(
  defineProps<{
    previewQuery?: Record<string, string>
    previewScope?: Record<string, string | undefined>
  }>(),
  {
    previewQuery: () => ({}),
    previewScope: () => ({}),
  },
)
const route = useRoute()
function firstQueryValue(query: Record<string, unknown>, ...keys: string[]): string | undefined {
  for (const key of keys) {
    const value = query[key]
    if (typeof value === 'string' && value.trim()) return value.trim()
  }
  return undefined
}

function buildMaterialDeductionQuery(): Record<string, unknown> {
  const query = buildDashboardQuery(route.query, props.previewQuery)
  const base = firstQueryValue(query, 'base', 'factory', 'factoryCode')
  const department = firstQueryValue(query, 'department', 'bigsscode', 'accountSet')
  return {
    routeId: firstQueryValue(query, 'routeId'),
    base,
    factory: base,
    department,
    line: firstQueryValue(query, 'line', 'lineCode', 'sscode'),
    track: firstQueryValue(query, 'track'),
  }
}

// 基地优先使用筛选值；历史链接通过既有账套目录及 routeId 识别。
const showSeparateStopLineWarnings = computed(() => {
  const query = buildMaterialDeductionQuery()
  const routeId = firstQueryValue(query, 'routeId') ?? ''
  const selectedRoute = getCachedDashboardRoutes('smt_material_deduction').find((item) => (
    String(item.routeId ?? '').trim().toLowerCase() === routeId.toLowerCase()
  ))
  for (const raw of [query.base, query.department, selectedRoute?.factoryCode, selectedRoute?.bigsscode]) {
    const value = String(raw ?? '').trim()
    if (/^南昌/.test(value) || /^nc$/i.test(value)) return true
    if (/^惠州/.test(value) || /^hz$/i.test(value)) return false
    const account = SMT_MATERIAL_DEDUCTION_LEGACY_ACCOUNT_SETS.find((item) => (
      item.bigsscode.toLowerCase() === value.toLowerCase()
    ))
    if (account) return account.base === '南昌'
  }
  return /^KBN\d+_NC_/i.test(routeId)
})

const apiMode = isDashboardApiMode()
const snapshotScopeKey = computed(() => {
  const query = buildMaterialDeductionQuery()
  return buildDashboardSnapshotScopeKey({
    dashboardCode: SNAPSHOT_SCOPE_DASHBOARD_CODES.smtMaterialDeduction,
    routeId: String(query.routeId ?? '').trim(),
    query,
    authScope: dashboardSnapshotAuthScopeFrom(getActiveScope(), props.previewScope),
  })
})
const apiSnapshot = useDashboardSnapshot(
  (refreshOptions) => fetchMaterialDeductionSnapshot(buildMaterialDeductionQuery(), refreshOptions),
  {
    enabled: apiMode,
    scopeKey: snapshotScopeKey,
    refreshMs: KBN04_SNAPSHOT_REFRESH_MS,
    staleSlaMs: KBN04_SNAPSHOT_SLA_MS,
    getSourceUpdatedAt: (data) => data.sourceUpdatedAt,
  },
)
const apiDisplay = useDashboardSnapshotDisplay(apiSnapshot, {
  enabled: apiMode,
  hasRows: () => apiSnapshot.data.value !== null,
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
  apiMode,
  apiSnapshot: apiMode ? apiSnapshot : undefined,
  localLoadedAt: dataLoadedAt,
  staleSlaMs: KBN04_SNAPSHOT_SLA_MS,
})

if (apiMode) {
  manufacturingDept.value = ''
  lineCode.value = ''
  workOrderNo.value = ''
  track.value = ''
  warningMessages.value = []
  stopLineWarnings.value = []
  materialDeductionData.value = []
}

watch(apiSnapshot.data, (data) => {
  if (!data) return
  applyDashboardSourceUpdatedAt(dataLoadedAt, data.sourceUpdatedAt)
  manufacturingDept.value = data.manufacturingDept
  lineCode.value = data.lineCode
  workOrderNo.value = data.workOrderNo
  track.value = data.track
  warningMessages.value = Array.isArray(data.warningMessages) ? [...data.warningMessages] : []
  stopLineWarnings.value = Array.isArray(data.stopLineWarnings) ? [...data.stopLineWarnings] : []
  materialDeductionData.value = Array.isArray(data.materialDeduction)
    ? data.materialDeduction.map((item) => ({
    ...copyRecord(item),
    remainingCount: item.remainingCount,
    nextReelCount: item.nextReelCount,
    remainingTime: item.remainingTime,
    nextReelNo: item.nextReelNo,
    rowColor: item.rowColor,
    tone: item.tone,
  }))
    : []
})
const sortedMaterialData = computed(() => {
  const rows = [...materialDeductionData.value].sort((a, b) => {
    if (a.remainingTime === null && b.remainingTime === null) return 0
    if (a.remainingTime === null) return 1
    if (b.remainingTime === null) return -1
    return a.remainingTime - b.remainingTime
  })

  return rows.map((item, index) => {
    const tone = item.tone || rowColorTone(item.rowColor, item.remainingTime)
    const previousTone = index > 0
      ? (rows[index - 1].tone || rowColorTone(rows[index - 1].rowColor, rows[index - 1].remainingTime))
      : null

    return {
      // 排序返回的仍是响应式行；旧 APK 需逐键复制，保留六列数据。
      ...copyRecord(item),
      tone,
      rowKey: `${item.station}-${item.reelNo}-${index}`,
      isGroupStart: index === 0 || tone !== previousTone,
    }
  })
})

const displayTrack = computed(() => {
  const mapped = track.value.trim()
  if (mapped) return mapped
  const query = buildMaterialDeductionQuery()
  const resolvedRouteId = firstQueryValue(query, 'routeId') ?? ''
  const routes = getCachedDashboardRoutes('smt_material_deduction')
  const resolvedRoute = routes.find((item) => (
    String(item.routeId ?? '').trim().toLowerCase() === resolvedRouteId.trim().toLowerCase()
  ))
  return resolveKbn04DisplayTrack({
    query,
    route: resolvedRoute,
    resolvedRouteId,
  }) || '-'
})

watch(showSeparateStopLineWarnings, () => {
  void nextTick(() => {
    refreshReviewNoticeLayout()
    refreshStopLineNoticeLayout()
  })
})

watch(sortedMaterialData, () => {
  void nextTick(refreshMaterialTableLayout)
})

watch(snapshotScopeKey, () => {
  lastWarningNoticeSignature = ''
})

watch([displayWarningMessages, stopLineWarningMessages], ([items, stopLineItems]) => {
  const signature = warningNoticeSignature([...stopLineItems, ...items])
  if (signature === lastWarningNoticeSignature) return
  lastWarningNoticeSignature = signature
  void nextTick(() => {
    if (reviewNoticeEl.value) reviewNoticeEl.value.scrollTop = 0
    if (stopLineNoticeEl.value) stopLineNoticeEl.value.scrollTop = 0
    refreshReviewNoticeLayout()
    refreshStopLineNoticeLayout()
  })
})

function onDashboardScaleChange() {
  void nextTick(() => {
    refreshMaterialTableLayout()
    refreshReviewNoticeLayout()
    refreshStopLineNoticeLayout()
  })
}

const handleDataUpdate = (data: any) => {
  if (data.manufacturingDept) manufacturingDept.value = data.manufacturingDept
  if (data.lineCode) lineCode.value = data.lineCode
  if (data.workOrderNo) workOrderNo.value = data.workOrderNo
  if (data.track) track.value = data.track
  if (Array.isArray(data.warningMessages)) warningMessages.value = [...data.warningMessages]
  if (Array.isArray(data.stopLineWarnings)) stopLineWarnings.value = [...data.stopLineWarnings]
  if (data.materialDeduction) materialDeductionData.value = data.materialDeduction
  applyDashboardSourceUpdatedAt(
    dataLoadedAt,
    typeof data?.sourceUpdatedAt === 'string' ? data.sourceUpdatedAt : undefined,
  )
}
onMounted(() => {
  window.addEventListener('dashboard:scaleChange', onDashboardScaleChange)

  if (!apiMode) {
    globalWSManager.subscribe('dashboard:smt_material_deduction:data', handleDataUpdate)
    globalWSManager.send({
      type: 'subscribe',
      subscriptionKeys: ['dashboard:smt_material_deduction:data'],
    })
  }
})

onUnmounted(() => {
  window.removeEventListener('dashboard:scaleChange', onDashboardScaleChange)
  if (!apiMode) globalWSManager.unsubscribe('dashboard:smt_material_deduction:data', handleDataUpdate)
})
</script>

<template>
  <div
    class="tech-dashboard dashboard-bg"
    data-ui-version="industrial-v2"
    data-dashboard-kind="smt-material-deduction"
  >
    <div class="dashboard-container">
      <TechHeader height="84px" side-width="320px" right-width="260px" tech-title="SMT扣料看板" reference-contract>
        <template #right>
          <DashboardHeaderChrome
            :date-parts="dataLoadedDateParts"
            :time-label="dataLoadedTimeLabel"
            :loaded-at="loadedAtSource"
            :stale="dataLoadedStale"
            :stale-minutes="staleMinutesLabel"
            :show-exit-fullscreen="showExitFullscreen"
            @exit-fullscreen="exitToPortal"
          />
        </template>
      </TechHeader>

      <DashboardSnapshotStatusBanner v-if="apiDisplay.showBanner.value" :status="apiDisplay.status.value" :refresh-count="apiSnapshot.refreshCount.value" :warming-retry-count="apiSnapshot.warmingRetryCount.value" :last-updated-at="apiSnapshot.lastUpdatedAt.value" @retry="apiDisplay.retryLoading" @cancel="apiDisplay.cancelLoading" @close="apiDisplay.closeLoading" />

      <div class="info-bar" data-surface="overview" data-visual-region="material-context">
        <div class="info-item">
          <span class="info-label">账套：</span>
          <span class="info-value" data-field="manufacturingDept">{{ manufacturingDept }}</span>
        </div>
        <div class="info-item">
          <span class="info-label">产线代号：</span>
          <span class="info-value">{{ lineCode }}</span>
        </div>
        <div class="info-item">
          <span class="info-label">工单号：</span>
          <span class="info-value">{{ workOrderNo }}</span>
        </div>
        <div class="info-item">
          <span class="info-label">轨道：</span>
          <span class="info-value">{{ displayTrack }}</span>
        </div>
      </div>

      <div class="main-content" data-dashboard-visual="operations-v2">
        <div class="top-section" :class="{ 'has-stop-line-panel': showSeparateStopLineWarnings }" data-visual-region="material-warnings">
          <div ref="reviewNoticeEl" class="section-card tech-card review-notice" data-surface="overview" aria-label="普通告警">
            <!-- 惠州保留原有容器内预警展示。 -->
            <div
              v-if="!showSeparateStopLineWarnings && stopLineWarningMessages.length > 0"
              class="review-notice__stop-line-inline"
              data-visual-region="stop-line-warnings"
            >
              <span class="review-notice__stop-line-title">停线预警</span>
              <p
                v-for="(entry, index) in stopLineWarningMessages"
                :key="`stop-line-${index}-${entry.message}`"
                class="review-notice__line review-notice__content review-notice__line--stop-line"
                data-warning
                :data-warning-index="`stop-${index}`"
                :data-warning-tone="entry.tone"
                data-warning-category="STOP_LINE"
              >{{ entry.message }}</p>
            </div>
            <template v-for="(entry, index) in displayWarningMessages" :key="`${entry.category ?? 'DATA'}-${entry.tone}-${index}-${entry.message}`">
              <div
                v-if="showWarningCategoryGap(index)"
                class="review-notice__category-gap"
                aria-hidden="true"
              />
              <p
                class="review-notice__line review-notice__content"
                :class="[
                  `review-notice__line--${entry.tone}`,
                  entry.category === 'WET_SENSITIVE' ? 'review-notice__line--wet-sensitive' : '',
                ]"
                data-warning
                :data-warning-index="index"
                :data-warning-tone="entry.tone"
                :data-warning-category="entry.category || 'DATA'"
              >{{ entry.message }}</p>
            </template>
          </div>
          <!-- 南昌停线预警固定在右侧独立容器，单独滚动。 -->
          <div
            v-show="showSeparateStopLineWarnings"
            ref="stopLineNoticeEl"
            class="section-card tech-card review-notice review-notice__stop-line"
            data-surface="overview"
            data-visual-region="stop-line-warnings"
            aria-label="停线预警"
          >
            <template v-if="showSeparateStopLineWarnings">
              <p v-if="stopLineWarningMessages.length === 0" class="review-notice__empty"></p>
              <p
                v-for="(entry, index) in stopLineWarningMessages"
                :key="`stop-line-${index}-${entry.message}`"
                class="review-notice__line review-notice__content review-notice__line--stop-line"
                data-warning
                :data-warning-index="`stop-${index}`"
                :data-warning-tone="entry.tone"
                data-warning-category="STOP_LINE"
              >{{ entry.message }}</p>
            </template>
          </div>
        </div>

        <div class="bottom-section" data-visual-region="material-table">
          <div class="section-card tech-card" data-surface="table">
            <div class="table-wrapper table-container--carousel">
              <table class="tech-table material-deduction-table">
                <colgroup>
                  <col class="material-deduction-table__station" />
                  <col class="material-deduction-table__reel" />
                  <col class="material-deduction-table__remaining" />
                  <col class="material-deduction-table__next-count" />
                  <col class="material-deduction-table__time" />
                  <col class="material-deduction-table__next-reel" />
                </colgroup>
                <thead>
                  <tr>
                    <th>站位</th>
                    <th>料卷编号</th>
                    <th>料卷剩余数量</th>
                    <th class="material-deduction-table__next-count-head">下一料卷数量</th>
                    <th class="material-deduction-table__time-head">剩余时间</th>
                    <th>下一料卷编号</th>
                  </tr>
                </thead>
                <tbody ref="tableWrapperEl" data-visual-scroll-container="smt-material-deduction-table-scroll">
                  <tr
                    v-for="item in sortedMaterialData"
                    :key="item.rowKey"
                    :data-row-color="item.rowColor || ''"
                    :data-row-tone="item.tone"
                    :class="[
                      `material-deduction-tone-${item.tone}`,
                      { 'material-deduction-group-start': item.isGroupStart },
                    ]"
                  >
                    <td>{{ item.station }}</td>
                    <td class="reel-no" :title="item.reelNo"><span class="reel-number-text">{{ item.reelNo }}</span></td>
                    <td class="remaining-count">{{ formatMetric(item.remainingCount) }}</td>
                    <td>{{ formatMetric(item.nextReelCount) }}</td>
                    <td class="time-cell">
                      <!-- <span class="status-dot" aria-hidden="true"></span> -->
                      {{ formatMetric(item.remainingTime) }}
                    </td>
                    <td class="next-reel-no" data-next-reel :title="formatNextReelNo(item.nextReelNo)">
                      <span class="reel-number-text">{{ formatNextReelNo(item.nextReelNo) }}</span>
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.tech-dashboard {
  position: relative;
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  font-variant-numeric: tabular-nums;
}

.dashboard-container {
  width: 100%;
  height: 100%;
  padding: 8px 8px 10px;
  display: flex;
  flex-direction: column;
  gap: 8px;
  box-sizing: border-box;
  min-width: 0;
  min-height: 0;
}

.dashboard-header {
  flex: 0 0 50px;
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 8px 20px;
  background: var(--card-bg);
  border: 1px solid var(--border-color);
  border-radius: 8px;
  box-sizing: border-box;
}

.header-left {
  flex: 1;
}

.update-time {
  font-size: 22px;
  color: var(--accent-cyan);
  font-weight: 500;
}

:deep(.tech-title) {
  flex: 2;
  min-width: 0;
  text-align: center;
  font-size: 32px;
  line-height: 1.2;
  letter-spacing: 2px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.header-right {
  flex: 1;
  display: flex;
  justify-content: flex-end;
}

.info-bar {
  flex: 0 0 68px;
  display: grid;
  grid-template-columns: 1fr 0.8fr 1.8fr 0.7fr;
  gap: 1px;
  padding: 0;
  background: rgba(0, 216, 243, 0.1);
  border: 1px solid rgba(6, 103, 159, 0.74);
  border-radius: 8px;
  min-width: 0;
  overflow: hidden;
}

.info-item {
  display: flex;
  align-items: center;
  gap: 4px;
  min-width: 0;
  min-height: 18px;
  padding: 0 10px;
  border-right: 1px solid rgba(18, 92, 141, 0.6);
  line-height: 1.25;
  background: #062649;
}

.info-item:first-child {
  padding-left: 10px;
}

.info-item:last-child {
  border-right: 0;
}

.info-label {
  flex: 0 0 auto;
  font-size: 24px;
  color: var(--accent-cyan);
  font-weight: 700;
}

.info-value {
  font-size: 24px;
  color: var(--text-primary);
  font-weight: 600;
  min-width: 0;
  flex: 1 1 auto;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.main-content {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-height: 0;
  --material-deduction-table-visible-rows: 13;
}

.top-section {
  /* 以整个看板画布高度为基准，随画布一起缩放，避免按扣除页头后的内容区计算。 */
  flex: 0 0 calc(var(--dashboard-design-height, 1440px) * 0.25);
  min-height: 0;
  display: flex;
  flex-direction: column;
}

.top-section.has-stop-line-panel {
  display: grid;
  grid-template-columns: minmax(0, 4fr) minmax(0, 1fr);
  gap: 8px;
}

.bottom-section {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
}

.review-notice {
  flex: 1;
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  justify-content: flex-start;
  gap: 0;
  padding: 6px 12px;
  overflow-x: hidden;
  overflow-y: auto;
  overscroll-behavior: contain;
  scrollbar-gutter: stable;
  -webkit-overflow-scrolling: touch;
}

.review-notice__line {
  flex: 0 0 auto;
  box-sizing: border-box;
  margin: 0;
  min-height: var(--review-notice-line-height, 24px);
  /* font-size: var(--review-notice-font-size, 34px); */
  font-size:34px;
  font-weight: 600;
  line-height: var(--review-notice-line-height, 24px);
  white-space: normal;
  overflow-wrap: anywhere;
  word-break: break-word;
}

.review-notice__category-gap {
  flex: 0 0 6px;
  min-height: 6px;
}

/* #2：停线预警独立区域（红框 + 标题），与一般告警视觉分开。 */
.review-notice__stop-line-inline {
  flex: 0 0 auto;
  display: flex;
  flex-direction: column;
  gap: 0;
  margin: 0 0 4px;
  padding: 2px 8px 4px;
  /* border: 1px solid rgba(255, 64, 64, 0.72); */
  border-radius: 4px;
  /* background: rgba(80, 0, 0, 0.28); */
}

.review-notice__stop-line-title {
  flex: 0 0 auto;
  color: var(--accent-red);
  font-size: var(--review-notice-font-size, 34px);
  font-weight: 700;
  line-height: var(--review-notice-line-height, 24px);
  white-space: nowrap;
}

.review-notice__line--stop-line {
  color: rgb(234, 68, 49);
}

.review-notice__line--critical {
  color: rgb(234, 68, 49);
}

.review-notice__line--warning {
  color: rgb(255, 255, 0);
}

.review-notice__line--wet-sensitive {
  color: rgb(255, 255, 0);
}

.review-notice__empty {
  flex: 0 0 var(--review-notice-line-height, 24px);
  margin: 0;
  color: var(--text-secondary, rgba(180, 210, 230, 0.72));
  font-size: var(--review-notice-font-size, 34px);
  font-weight: 600;
  line-height: var(--review-notice-line-height, 24px);
  min-height: var(--review-notice-line-height, 24px);
}

.review-notice::-webkit-scrollbar {
  width: 6px;
}

.review-notice::-webkit-scrollbar-track {
  background: rgba(2, 9, 19, 0.72);
  border-radius: 3px;
}

.review-notice::-webkit-scrollbar-thumb {
  background: rgba(8, 125, 240, 0.45);
  border-radius: 3px;
}

.review-notice::-webkit-scrollbar-thumb:hover {
  background: rgba(8, 125, 240, 0.64);
}

:global(html [data-dashboard-kind='smt-material-deduction'] .review-notice.section-card) {
  overflow-x: hidden;
  overflow-y: auto;
}

.section-card {
  padding: 10px;
  display: flex;
  flex-direction: column;
  box-sizing: border-box;
  height: 100%;
  background: linear-gradient(145deg, rgba(5, 31, 63, 0.9), rgba(2, 13, 30, 0.96)) !important;
  border: 1px solid #06679f;
  border-radius: 8px;
  box-shadow: var(--shadow-card);
  transition: all 0.3s ease;
  cursor: pointer;
}

.section-card:hover {
  border-color: var(--border-hover);
  box-shadow: var(--shadow-card-hover);
}

:deep(.tech-card) {
  background: var(--card-bg) !important;
  border: 1px solid var(--border-color);
  box-shadow: var(--shadow-card);
  cursor: pointer;
}

.section-title {
  flex: 0 0 auto;
  min-width: 0;
  font-size: 22px;
  font-weight: 700;
  color: var(--refresh-ink);
  padding-bottom: 6px;
  border-bottom: 1px solid var(--border-color);
  margin-bottom: 8px;
  display: flex;
  align-items: center;
  gap: 8px;
  line-height: 1.35;
  letter-spacing: 0.3px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.section-title > span:not(.title-icon) {
  min-width: 0;
}

.section-meta {
  margin-left: auto;
  color: var(--text-muted);
  font-size: 20px;
  font-weight: 600;
  letter-spacing: 0;
}

.material-summary {
  display: inline-flex;
  align-items: center;
  gap: 12px;
}

.summary-critical,
.summary-depleted {
  color: var(--accent-red);
}

.summary-warning {
  color: var(--accent-orange);
}

.section-title::before {
  display: none;
}

.title-icon {
  width: 8px;
  height: 8px;
  border-radius: 50%;
}

.rework-icon {
  background: var(--accent-cyan);
  box-shadow: 0 0 6px rgba(0, 216, 243, 0.24);
}

.rework-card {
  border-color: rgba(6, 103, 159, 0.72);
}

.rework-stations {
  flex: 1;
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  align-content: flex-start;
  overflow: auto;
  scrollbar-gutter: stable;
}

.station-tag {
  padding: 3px 8px;
  background: linear-gradient(90deg, rgba(8, 125, 240, 0.12), rgba(0, 216, 243, 0.04));
  border: 1px solid rgba(6, 103, 159, 0.72);
  border-radius: 4px;
  font-size: 11px;
  color: var(--text-secondary);
  white-space: nowrap;
  transition:
    background-color 180ms ease,
    border-color 180ms ease,
    color 180ms ease;
}

.station-tag:hover {
  background: linear-gradient(90deg, rgba(8, 125, 240, 0.18), rgba(0, 216, 243, 0.07));
  border-color: #087df0;
  color: var(--text-primary);
}

.table-wrapper.table-container--carousel {
  flex: 1;
  min-height: 0;
  min-width: 0;
  overflow-x: auto;
  overflow-y: hidden !important;
  overscroll-behavior: contain;
  scroll-snap-type: none;
  overflow-anchor: none;
  scrollbar-gutter: stable both-edges;
}

.bottom-section .section-card {
  flex: 1;
  min-height: 0;
  height: auto;
  padding: 6px 8px 0;
  border: none;
  box-shadow: none;
}

.bottom-section .section-card:hover {
  border: none;
  box-shadow: none;
}

.material-deduction-table {
  width: max-content;
  min-width: max(100%, 1880px);
  table-layout: fixed;
  font-size: var(--material-deduction-font-size, 42px);
}

/**
 * 列宽（colgroup 单位，不是屏幕 px）：六列之和固定 1500，由 `table-layout: fixed`
 * 按表宽等比摊开（2560 画布下实测表宽 2506px → 1 单位 = 1.6707px）。
 *
 * 站位列 280 → 160：原型 jpg 量得站位列 ≈ 250 画布 px，旧值 280 单位（468px）有 ~350px 空白。
 * 释放的 120 单位平分给「料卷编号」「下一料卷编号」（各 400 → 460）。
 *
 * 🔴 六列之和必须保持 1500：总和不变时表宽不变 → 「料卷剩余数量」「下一料卷数量」
 * （各 150 单位 ≈ 250.6px）宽度不变 → 表头字号上限 37px 仍然成立（见
 * `useMaterialDeductionTableRowSnap.ts` 的封顶推导）。一旦动了总和，这两列的 6 汉字表头
 * 就会裁字，等于回退 0924 R20。
 *
 * 正文放大至42px后，表格最小宽度同步增至1880px：站位列约200.5px，
 * 为长站位编号及内边距留足空间；窄视口通过外层横向滚动查看。
 */
.material-deduction-table__station {
  /* width: 160px; */
  width:calc(160 / 1500 * 100%);
  min-width: 160px;
}

.material-deduction-table__reel {
  /* width: 460px; */
  width: calc(460/1500*100%);
}

.material-deduction-table__remaining {
  /* width: 150px; */
  width: calc(150/1500*100%);
}

.material-deduction-table__next-count {
  /* width: 150px; */
  width: calc(150/1500*100%);
}

.material-deduction-table__time {
  /* width: 120px; */
  width: calc(120/1500*100%);
}

.material-deduction-table__next-reel {
  /* width: 460px; */
  width: calc(460/1500*100%);
}

.material-deduction-table.tech-table th,
.material-deduction-table.tech-table td {
  height: var(--material-deduction-row-height, 30px);
  min-height: var(--material-deduction-row-height, 30px);
  max-height: var(--material-deduction-row-height, 30px);
  padding: 0 10px;
  line-height: 1.1;
  text-align: left;
  white-space: nowrap;
  box-sizing: border-box;
  overflow: hidden;
}

.tech-dashboard[data-ui-version='industrial-v2'] .material-deduction-table :is(th, td),
.tech-dashboard .material-deduction-table :is(th, td) {
  border: none !important;
  border-bottom: none !important;
}

.tech-dashboard .material-deduction-table th {
  position: sticky;
  top: 0;
  z-index: 1;
  box-sizing: border-box;
  height: var(--material-deduction-header-height, var(--material-deduction-row-height, 30px));
  min-height: var(--material-deduction-header-height, var(--material-deduction-row-height, 30px));
  max-height: var(--material-deduction-header-height, var(--material-deduction-row-height, 30px));
  background: linear-gradient(180deg, rgb(5, 31, 63), rgb(2, 13, 30));
  color: #1687CE;
  font-size: var(--material-deduction-header-font-size, 37px);
  font-weight: 700;
  /* text-align: left; */
  letter-spacing: 0.02em;
  z-index: 2;
  overflow: hidden;
  box-shadow: 0 1px 0 rgba(6, 103, 159, 0.74);
}

.tech-dashboard .material-deduction-table td {
  height: var(--material-deduction-row-height, 30px);
  min-height: var(--material-deduction-row-height, 30px);
  max-height: var(--material-deduction-row-height, 30px);
  padding: 0 10px;
  line-height: 1.1;
  font-size: var(--material-deduction-font-size, 42px);
}

.tech-dashboard .material-deduction-table .material-deduction-table__next-count-head,
.tech-dashboard .material-deduction-table .material-deduction-table__time-head {
  font-size: var(--material-deduction-header-font-size, 37px);
  letter-spacing: 0;
}

.material-deduction-table tbody tr {
  display: table-row;
  transition: background-color 180ms ease;
}

/* 表头留在滚动区域外；只有 tbody 滚动，滚动条从首行数据开始，避免内容穿过表头。 */
.material-deduction-table {
  display: block;
}

.material-deduction-table thead {
  display: table;
  width: calc(100% - 6px);
  table-layout: fixed;
}

.material-deduction-table tbody {
  display: block;
  width: 100%;
  overflow-y: auto;
  overflow-x: hidden;
  scrollbar-gutter: stable;
  scrollbar-color: rgba(8, 125, 240, 0.45) rgba(2, 9, 19, 0.72);
}

.material-deduction-table tbody::-webkit-scrollbar {
  width: 6px;
}

.material-deduction-table tbody::-webkit-scrollbar-track {
  background: rgba(2, 9, 19, 0.72);
  border-radius: 3px;
}

.material-deduction-table tbody::-webkit-scrollbar-thumb {
  background: rgba(8, 125, 240, 0.45);
  border-radius: 3px;
}

.material-deduction-table tbody tr {
  display: table;
  width: 100%;
  table-layout: fixed;
}

/* tbody 独立滚动后不再参与原 table 的列宽分配，显式复用 colgroup 比例保持表头与数据对齐。 */
.material-deduction-table :is(th, td):nth-child(1) { width: calc(160 / 1500 * 100%); }
.material-deduction-table :is(th, td):nth-child(2) { width: calc(460 / 1500 * 100%); }
.material-deduction-table :is(th, td):nth-child(3) { width: calc(150 / 1500 * 100%); }
.material-deduction-table :is(th, td):nth-child(4) { width: calc(150 / 1500 * 100%); }
.material-deduction-table :is(th, td):nth-child(5) { width: calc(120 / 1500 * 100%); }
.material-deduction-table :is(th, td):nth-child(6) { width: calc(460 / 1500 * 100%); }

.material-deduction-table tbody td {
  display: table-cell;
}

.material-deduction-table tbody tr:hover td {
  background: rgba(0, 216, 243, 0.06);
}

.material-deduction-table tbody tr.material-deduction-tone-critical,
.material-deduction-table tbody tr.material-deduction-tone-warning,
.material-deduction-table tbody tr.material-deduction-tone-neutral,
.material-deduction-table tbody tr.material-deduction-tone-success {
  --material-deduction-tone: #ffffff;
  background: transparent;
}

.material-deduction-table tbody tr.material-deduction-tone-critical {
  --material-deduction-tone: rgb(234, 68, 49);
}

.material-deduction-table tbody tr.material-deduction-tone-warning {
  --material-deduction-tone: rgb(255, 255, 0);
}

.material-deduction-table tbody tr.material-deduction-tone-success {
  --material-deduction-tone: rgb(50, 205, 51);
}

.material-deduction-table tbody tr.material-deduction-tone-critical > td,
.material-deduction-table tbody tr.material-deduction-tone-warning > td,
.material-deduction-table tbody tr.material-deduction-tone-neutral > td,
.material-deduction-table tbody tr.material-deduction-tone-success > td,
.material-deduction-table tbody tr.material-deduction-tone-critical > td > *,
.material-deduction-table tbody tr.material-deduction-tone-warning > td > *,
.material-deduction-table tbody tr.material-deduction-tone-neutral > td > *,
.material-deduction-table tbody tr.material-deduction-tone-success > td > * {
  color: var(--material-deduction-tone) !important;
}

.material-deduction-table tbody tr.material-deduction-group-start:not(:first-child) > td {
  /* 阈值分组之间使用双层高亮线，避免被深色行背景和同色文字吞掉。 */
  border-top: 2px solid rgba(74, 221, 255, 0.95) !important;
  box-shadow:
    inset 0 1px 0 rgba(255, 255, 255, 0.2),
    0 -1px 0 rgba(0, 0, 0, 0.5);
}

.reel-no,
.next-reel-no {
  overflow: visible;
  text-overflow: clip;
  white-space: nowrap;
  font-family: inherit;
  font-variant-numeric: tabular-nums;
  font-weight: 700;
  letter-spacing: 0.02em;
}

.reel-no {
  font-size: var(--material-deduction-font-size, 42px);
}

.next-reel-no {
  font-size: var(--material-deduction-font-size, 42px);
}

.material-deduction-table .reel-number-text {
  display: inline-block;
  white-space: nowrap;
  vertical-align: middle;
  letter-spacing: 0.01em;
}

.material-deduction-table td {
  font-weight: 600;
}

.remaining-count,
.time-cell {
  font-weight: 600;
}

.time-cell {
  display: table-cell;
}

/* 表格主体统一使用“料卷编号”的字号、字重和字距，保持同一行视觉一致。 */
.material-deduction-table tbody td {
  font-family: inherit;
  font-size: var(--material-deduction-font-size, 42px);
  font-weight: 600;
  letter-spacing: 0.01em;
}

/**
 * 对齐口径（0928 提单）：
 *  - 表头标题：六列统一居中；
 *  - 站位列数据：居中（列已收窄到 ≈267px，居中后与两侧留白对称）；
 *  - 料卷编号 / 下一料卷编号：保持左对齐（与原型一致，长数字串左对齐才好逐位比对）。
 *
 * 特异性说明：这两条必须压过同文件的 `.tech-table th/td` 与
 * `.tech-dashboard .material-deduction-table th/td`（Vue scoped 会给末级选择器再加一个属性选择器，
 * 两者实际为 (0,2,1) 与 (0,3,1)）；本文件给的选择器分别是 (0,3,2) 与 (0,4,2)，
 * 且写在所有列宽/字号规则之后，因此在 dev 与压缩构建里都稳定生效。
 * 不要改成 `!important`：全局 `dashboard-refresh.css` 的 `table:not(...) :is(th, td)`
 * 在压缩构建里会降级成 `:-webkit-any()` 并多算一级特异性，`!important` 会连它的
 * `white-space: nowrap` 一起误伤。
 */
/* .tech-dashboard .material-deduction-table thead th {
  text-align: center;
}

.tech-dashboard .material-deduction-table tbody td:first-child {
  text-align: center;
} */

.status-dot {
  display: inline-block;
  width: 6px;
  height: 6px;
  margin-right: 5px;
  border-radius: 50%;
  background: currentColor;
  vertical-align: 1px;
}

.table-wrapper::-webkit-scrollbar {
  width: 6px;
  height: 6px;
}

.table-wrapper::-webkit-scrollbar-track {
  background: rgba(2, 9, 19, 0.72);
  border-radius: 3px;
}

.table-wrapper::-webkit-scrollbar-thumb {
  background: rgba(8, 125, 240, 0.45);
  border-radius: 3px;
}

.table-wrapper::-webkit-scrollbar-thumb:hover {
  background: rgba(8, 125, 240, 0.64);
}

:deep(.tech-header-wrapper .header-right) {
  overflow: visible;
}

:deep(.header-right-actions) {
  flex-shrink: 0;
}

:deep(.header-time__date),
:deep(.header-time__load) {
  overflow: visible;
  text-overflow: clip;
}

.main-content[data-dashboard-visual='operations-v2'] {
  overflow: hidden;
}

.info-bar :deep(.dashboard-metric-cell) {
  min-height: 40px;
  padding: 4px 10px;
  background: rgba(2, 13, 30, 0.94);
}

.info-bar :deep(.dashboard-metric-cell__label) {
  font-size: 10px;
}

.info-bar :deep(.dashboard-metric-cell__metric strong) {
  font-size: 14px;
}

.section-card {
  cursor: default;
}

.section-card:hover {
  border-color: rgba(6, 103, 159, 0.72);
  box-shadow: inset 0 0 24px rgba(0, 110, 196, 0.09);
}

.priority-card {
  padding: 10px 12px 12px;
}

.rework-card {
  gap: 8px;
}

/* 对齐贴片头吸嘴看板：header 日期与数据加载时间 */
:global(html [data-dashboard-kind='smt-material-deduction'] .tech-header-wrapper .header-right) {
  color: #d4e3f2;
  font-size: 16px;
  line-height: 1.35;
  overflow: visible;
}

:global(
  html [data-dashboard-kind='smt-material-deduction']
    .tech-header-wrapper
    .header-right
    .header-right-actions
) {
  flex-shrink: 0;
  overflow: visible;
}

.rework-card :deep(.dashboard-status-rail__track) {
  height: 8px;
}

.rework-card :deep(.dashboard-status-rail__legend) {
  margin-top: 5px;
  font-size: 10px;
}

.section-title :deep(svg) {
  color: var(--accent-cyan);
}

.dashboard-data-state {
  display: flex;
  min-height: 120px;
  align-items: center;
  justify-content: center;
  gap: 12px;
  margin-top: 16px;
  padding: 20px;
  border: 1px solid color-mix(in srgb, var(--refresh-line) 80%, transparent);
  color: var(--refresh-copy);
  background: var(--refresh-surface-raised);
}

.dashboard-data-error { color: var(--accent-orange); }
.dashboard-data-empty { color: var(--refresh-muted); }
.dashboard-data-state button {
  padding: 6px 14px;
  border: 1px solid currentColor;
  border-radius: 3px;
  color: inherit;
  background: transparent;
  cursor: pointer;
  font: inherit;
}

.empty-row td {
  height: var(--material-deduction-row-height, 30px);
  min-height: calc(var(--material-deduction-row-height, 30px) * 3);
  color: var(--refresh-muted);
  text-align: center;
}
</style>
