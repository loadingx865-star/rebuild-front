<script setup lang="ts">
/**
 * 人员资质看板
 *
 * 数据来自 KBN-07 `ZERO_DEFECT_STAFF_QUALIFICATION` 快照（components.lineStaffs）。
 */

import { computed, ref, shallowRef, onMounted, onUnmounted, watch, nextTick } from 'vue'
import { useRoute } from 'vue-router'
import type { EChartsOptionType } from '@/plugins/echarts'
import BaseChart from '@/components/chart/BaseChart.vue'
import TechHeader from '@/components/common/TechHeader.vue'
import DashboardHeaderChrome from '@/components/dashboard/DashboardHeaderChrome.vue'
import DashboardSwitcher from '@/components/dashboard/DashboardSwitcher.vue'
import DashboardSnapshotStatusBanner from '@/components/dashboard/DashboardSnapshotStatusBanner.vue'
import IndustrialIcon from '@/components/dashboard/IndustrialIcon.vue'
import PersonnelPhotoImage from '@/components/dashboard/PersonnelPhotoImage.vue'
import { createPersonnelGaugeOption } from '@/chart/industrialPresets'
import { buildDashboardQuery } from '@/api/dashboardQuery'
import { isDashboardApiMode } from '@/api/dashboardMode'
import { fetchPersonnelQualificationSnapshot } from '@/api/legacyDashboardSnapshots'
import {
  createEmptyPersonnelQualificationViewModel,
  type PersonnelQualificationViewModel,
} from '@/api/kbn07StaffQualificationMapping'
import {
  buildDashboardSnapshotScopeKey,
  dashboardSnapshotAuthScopeFrom,
  SNAPSHOT_SCOPE_DASHBOARD_CODES,
} from '@/api/dashboardSnapshotScope'
import { useDashboardSnapshot } from '@/hooks/useDashboardSnapshot'
import { useDashboardSnapshotDisplay } from '@/composables/useDashboardSnapshotDisplay'
import { applyDashboardSourceUpdatedAt, useDashboardHeaderChrome } from '@/composables/useDashboardHeaderChrome'
import { useAuthStore } from '@/store'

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
const authStore = useAuthStore()
const apiMode = isDashboardApiMode()
const portalQuery = computed(() => buildDashboardQuery(route.query, props.previewQuery))
const selectedRouteId = computed(() => String(portalQuery.value.routeId ?? '').trim())
const canLoadSnapshot = computed(() => apiMode && Boolean(selectedRouteId.value))
const snapshotScopeKey = computed(() => buildDashboardSnapshotScopeKey({
  dashboardCode: SNAPSHOT_SCOPE_DASHBOARD_CODES.personnelQualification,
  routeId: String(portalQuery.value.routeId ?? '').trim(),
  query: portalQuery.value,
  authScope: dashboardSnapshotAuthScopeFrom(authStore.activeScope, props.previewScope),
}))
const currentLine = computed(()=> route?.query?.line??'-' )
const apiSnapshot = useDashboardSnapshot(
  (refreshOptions) => fetchPersonnelQualificationSnapshot(portalQuery.value, refreshOptions),
  {
    enabled: canLoadSnapshot,
    scopeKey: snapshotScopeKey,
    getSourceUpdatedAt: (data) => data.generatedAt,
  },
)
const apiDisplay = useDashboardSnapshotDisplay(apiSnapshot, {
  enabled: canLoadSnapshot,
  hasRows: () => {
    const data = apiSnapshot.data.value
    return Boolean(data && (data.personnelDetails.length || data.multiPositionDetails?.length
      || data.warningLines.length || data.personnelList.some(person => person.name !== '—')
      || data.lineAttendance.actual !== null))
  },
})

const dataLoadedAt = ref<string | null>(null)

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
})

const dataSourceNote = ref('')

interface PersonnelItem {
  role: string
  name: string
  phone: string
  avatar?: string
  photoUrl?: string
}

interface AttendanceGaugeData {
  required: number | null
  actual: number | null
  difference: number | null
  rate: number | null
}

interface InternItem {
  name: string
  days: number
}

interface PersonnelDetailItem {
  name: string
  position: string
  days: number
  tone?: 'qualified' | 'intern' | 'abnormal'
  employeeId?: string
  line?: string
  certificateName?: string
  effectiveDate?: string
  expiryDate?: string
  avatar?: string
  photoUrl?: string
}

interface MultiPositionPersonnel {
  name: string
  employeeId?: string
  photoUrl?: string
  positions: Array<{
    position: string
    effectiveDate?: string
    expiryDate?: string
  }>
}

const emptyViewModel = createEmptyPersonnelQualificationViewModel()
const personnelList = ref<PersonnelItem[]>([...emptyViewModel.personnelList])
const PERSONNEL_CARD_PAGE_SIZE = 4
const personnelCardPage = ref(0)
const personnelCardPageCount = computed(() => Math.max(1, Math.ceil(personnelList.value.length / PERSONNEL_CARD_PAGE_SIZE)))
const visiblePersonnelCards = computed(() => {
  const start = personnelCardPage.value * PERSONNEL_CARD_PAGE_SIZE
  return personnelList.value.slice(start, start + PERSONNEL_CARD_PAGE_SIZE)
})

watch(personnelCardPageCount, (pages) => {
  personnelCardPage.value = Math.min(personnelCardPage.value, pages - 1)
})
watch(snapshotScopeKey, () => {
  personnelCardPage.value = 0
})

const lineAttendance = ref<AttendanceGaugeData>({ ...emptyViewModel.lineAttendance })
const keyPositionAttendance = ref<AttendanceGaugeData>({ ...emptyViewModel.keyPositionAttendance })
const normalPositionAttendance = ref<AttendanceGaugeData>({ ...emptyViewModel.normalPositionAttendance })
const internList = ref<InternItem[]>([])
const newPersonList = ref<string[]>([])
const warningLines = ref<string[]>([])
const personnelDetails = ref<PersonnelDetailItem[]>([])
const multiPositionDetails = ref<PersonnelDetailItem[] | undefined>()
const snapshotLineCode = ref('')
const multiPositionPage = ref(1)

const staffAvatarByRole: Record<string, string> = {
  组长: '/assets/staff/leader.png',
  PE: '/assets/staff/pe.png',
  ME: '/assets/staff/me.png',
  IPQC: '/assets/staff/ipqc.png',
}

const getPersonnelAvatar = (person: PersonnelItem): string =>
  person.avatar || staffAvatarByRole[person.role] || staffAvatarByRole.PE

/**
 * 仪表盘视觉比例。
 *
 * `dashboardTheme.createPersonnelGaugeSeriesVisual()` 的字号与线宽是按原型设计画布
 * 1652×840 标定的（中心数值 22px、刻度 9px、弧宽 7px）；本看板已在 2K 画布
 * （2560×1440）原生渲染，需要按 1440 / 840 = 1.7143 折算，否则整个表盘比原型小一半
 * （客户反复反馈「字体偏小、远距离看不清」）。
 *
 * ⚠️ 三个表盘必须用 `visual-preset="default"`：business-dark 预设会用主题里的**原始**
 * 字号重新覆盖 series 的 `detail` / `axisLabel` / `axisLine.lineStyle` 等子对象
 * （见 `dashboardTheme.applyPersonnelGaugeVisualBase`），会把这里放大过的值压回去。
 * 表盘的主题色、渐变、指针形状本来就由 `createPersonnelGaugeOption` 自带，不依赖该预设。
 */
const GAUGE_VISUAL_SCALE = 1440 / 840

/** 需要按画布比例换算的 ECharts 度量字段（均为纯数值）。 */
const GAUGE_METRIC_KEYS = ['fontSize', 'width', 'length', 'size', 'distance'] as const

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value)

/** 与 `dashboardTheme.applyDashboardChartVisualPreset()` 同口径的无障碍回退。 */
const prefersReducedMotion = (): boolean =>
  typeof window !== 'undefined' &&
  typeof window.matchMedia === 'function' &&
  window.matchMedia('(prefers-reduced-motion: reduce)').matches

/** 按比例缩放一个 ECharts 配置节点里的度量字段；字符串形式的相对尺寸（如 '64%'）保持不变。 */
const scaleGaugeMetrics = (source: unknown, scale: number): Record<string, unknown> => {
  const record = isPlainObject(source) ? { ...source } : {}
  for (const key of GAUGE_METRIC_KEYS) {
    const value = record[key]
    if (typeof value === 'number' && Number.isFinite(value)) {
      record[key] = Math.round(value * scale)
    }
  }
  return record
}

const scaleGaugeSeries = (series: unknown): Record<string, unknown> => {
  const gauge = isPlainObject(series) ? series : {}
  const axisLine = isPlainObject(gauge.axisLine) ? gauge.axisLine : {}
  return {
    ...gauge,
    axisLine: {
      ...axisLine,
      lineStyle: scaleGaugeMetrics(axisLine.lineStyle, GAUGE_VISUAL_SCALE),
    },
    pointer: scaleGaugeMetrics(gauge.pointer, GAUGE_VISUAL_SCALE),
    anchor: scaleGaugeMetrics(gauge.anchor, GAUGE_VISUAL_SCALE),
    axisTick: scaleGaugeMetrics(gauge.axisTick, GAUGE_VISUAL_SCALE),
    splitLine: scaleGaugeMetrics(gauge.splitLine, GAUGE_VISUAL_SCALE),
    axisLabel: scaleGaugeMetrics(gauge.axisLabel, GAUGE_VISUAL_SCALE),
    title: scaleGaugeMetrics(gauge.title, GAUGE_VISUAL_SCALE),
    detail: scaleGaugeMetrics(gauge.detail, GAUGE_VISUAL_SCALE),
  }
}

const getGaugeOption = (data: AttendanceGaugeData): EChartsOptionType => {
  const option = createPersonnelGaugeOption(data.rate ?? 0, {
    min: 0,
    max: 160,
    unit: '%',
    showName: false,
  })
  const optionRecord = option as unknown as Record<string, unknown>
  const seriesSource = optionRecord.series
  const seriesList = Array.isArray(seriesSource) ? seriesSource : seriesSource ? [seriesSource] : []
  return {
    ...optionRecord,
    series: seriesList.map(scaleGaugeSeries),
    // `business-dark` 预设会读 `prefers-reduced-motion` 关掉动画；改用 default 预设后
    // 这个行为要自己补回来，否则就少了一层无障碍回退。
    ...(prefersReducedMotion() ? { animation: false, animationDuration: 0, animationDurationUpdate: 0 } : {}),
  } as unknown as EChartsOptionType
}

const formatDifference = (difference: number | null): string => difference === null ? '' : `${Math.abs(difference)}`

const getDifferenceClass = (difference: number | null): string =>
  difference === null ? '' : difference >= 0 ? 'difference-positive' : 'difference-negative'

const prioritizedPersonnelDetails = computed(() =>
  personnelDetails.value
    .map((item, originalIndex) => ({ ...item, originalIndex }))
    .sort((left, right) => apiMode ? left.originalIndex - right.originalIndex : right.days - left.days || left.originalIndex - right.originalIndex),
)

const internPersonnelDetails = computed(() =>
  prioritizedPersonnelDetails.value.filter((person) => person.tone === 'intern'),
)

const qualifiedPersonnelDetails = computed(() =>
  prioritizedPersonnelDetails.value.filter((person) => person.tone !== 'intern'),
)

/**
 * 原型把「获得资质认证」与「关键岗位实习」排在同一条卡片带里（认证在前、实习在后），
 * 靠 `.detail-info` 色带区分，而不是两个带标题的分区。故这里合并成一个有序列表。
 */
const orderedPersonnelDetails = computed(() => [
  ...qualifiedPersonnelDetails.value,
  ...internPersonnelDetails.value,
])

const MULTI_POSITION_PAGE_SIZE = 11

let detailCarouselTimer: ReturnType<typeof window.setInterval> | null = null

const stopDetailCarousel = () => {
  if (detailCarouselTimer !== null) {
    window.clearInterval(detailCarouselTimer)
    detailCarouselTimer = null
  }
}

const startDetailCarousel = () => {
  stopDetailCarousel()
  if (totalMultiPositionPages.value <= 1) return

  detailCarouselTimer = window.setInterval(() => {
    multiPositionPage.value = multiPositionPage.value >= totalMultiPositionPages.value ? 1 : multiPositionPage.value + 1
  }, 15000)
}

function applyViewModel(data: PersonnelQualificationViewModel): void {
  personnelList.value = data.personnelList
  personnelCardPage.value = 0
  lineAttendance.value = data.lineAttendance
  keyPositionAttendance.value = data.keyPositionAttendance
  normalPositionAttendance.value = data.normalPositionAttendance
  internList.value = data.internList
  newPersonList.value = data.newPersonList
  warningLines.value = data.warningLines
  personnelDetails.value = data.personnelDetails
  multiPositionDetails.value = data.multiPositionDetails
  snapshotLineCode.value = data.lineCode || ''
  dataSourceNote.value = data.dataSourceNote || ''
  multiPositionPage.value = 1
  startDetailCarousel()
}

watch(apiSnapshot.data, (data) => {
  if (!data) return
  applyDashboardSourceUpdatedAt(dataLoadedAt, data.generatedAt)
  applyViewModel(data)
})

const allMultiPositionPersonnel = computed<MultiPositionPersonnel[]>(() => {
  const groups = new Map<string, MultiPositionPersonnel>()

  for (const person of multiPositionDetails.value ?? prioritizedPersonnelDetails.value) {
    const key = `${person.name}-${person.employeeId || ''}`
    const group = groups.get(key) || {
      name: person.name,
      employeeId: person.employeeId,
      photoUrl: person.photoUrl,
      positions: [],
    }

    if (!group.positions.some((item) =>
      item.position === person.position &&
      item.effectiveDate === person.effectiveDate &&
      item.expiryDate === person.expiryDate,
    )) {
      group.positions.push({
        position: person.position,
        effectiveDate: person.effectiveDate,
        expiryDate: person.expiryDate,
      })
    }

    groups.set(key, group)
  }

  return Array.from(groups.values())
})

const totalMultiPositionPages = computed(() => Math.max(1, Math.ceil(allMultiPositionPersonnel.value.length / MULTI_POSITION_PAGE_SIZE)))
const multiPositionPersonnel = computed(() => {
  const start = (multiPositionPage.value - 1) * MULTI_POSITION_PAGE_SIZE
  return allMultiPositionPersonnel.value.slice(start, start + MULTI_POSITION_PAGE_SIZE)
})

const getDaysClass = (days: number): string => {
  if (days >= 15) return 'days-long'
  if (days >= 7) return 'days-medium'
  return 'days-short'
}

/**
 * 关键人员信息提示文案（对齐原型：逐行文本，首行带「普通岗位新增：」前缀，其余换行）。
 *
 * 当前后端 `warmingText` 已包含「普通岗位新增/被替换」完整文案，直接逐行展示；
 * 旧快照的 `warnings` / `replacedEmployees` 仅作兼容补充。
 */
const noticeLines = computed(() => {
  const names = newPersonList.value.filter(Boolean)
  const personLines = names.map((name, index) => (index === 0 ? `普通岗位新增：${name}` : name))
  const extras = warningLines.value.filter(Boolean).filter((line) => !names.some((name) => line.includes(name)))
  if (personLines.length > 0) return [...personLines, ...extras]
  return extras.length > 0 ? extras : []
})

const detailAvatarFallbacks = [
  '/assets/staff/leader.png',
  '/assets/staff/pe.png',
  '/assets/staff/me.png',
  '/assets/staff/ipqc.png',
]

const getDetailAvatar = (person: PersonnelDetailItem, index: number): string =>
  person.avatar || detailAvatarFallbacks[index % detailAvatarFallbacks.length]

const getDetailValue = (value?: string): string => value || '—'

const isInternDetailPerson = (person: PersonnelDetailItem): boolean =>
  person.tone === 'intern'

const getDetailCardClass = (person: PersonnelDetailItem): string => {
  if (person.tone === 'abnormal') return 'detail-card--abnormal'
  if (isInternDetailPerson(person)) {
    return person.days > 15 ? 'detail-card--intern detail-card--intern-overdue' : 'detail-card--intern'
  }
  return 'detail-card--qualified'
}

interface DetailTooltipState {
  person: PersonnelDetailItem
  left: number
  top: number
}

const detailTooltip = shallowRef<DetailTooltipState | null>(null)
const detailTooltipElement = ref<HTMLElement | null>(null)

/**
 * 详情卡片位于可横向/纵向滚动的 `.detail-cards` 内，原先把 tooltip 放在卡片里面
 * 会被该滚动容器裁掉。浮窗改为详情面板的绝对定位子层，坐标按面板的视觉缩放比例
 * 换算，既能越过滚动容器显示，也能保持四档画布下的原型尺寸。
 */
const showDetailTooltip = (event: MouseEvent | FocusEvent, person: PersonnelDetailItem) => {
  const target = event.currentTarget
  if (!(target instanceof HTMLElement)) return
  const panel = target.closest('.detail-panel')
  if (!(panel instanceof HTMLElement)) return

  detailTooltip.value = { person, left: 0, top: 0 }
  void nextTick(() => {
    const tooltip = detailTooltipElement.value
    if (!tooltip || detailTooltip.value?.person !== person) return
    const panelRect = panel.getBoundingClientRect()
    const cardRect = target.getBoundingClientRect()
    const scale = panel.offsetWidth > 0 ? panelRect.width / panel.offsetWidth : 1
    const cardLeft = (cardRect.left - panelRect.left) / scale - panel.clientLeft
    const cardTop = (cardRect.top - panelRect.top) / scale - panel.clientTop
    const cardWidth = cardRect.width / scale
    const cardHeight = cardRect.height / scale
    const width = tooltip.offsetWidth
    const height = tooltip.offsetHeight
    const gap = 12
    const left = Math.min(Math.max(0, cardLeft + (cardWidth - width) / 2), Math.max(0, panel.clientWidth - width))
    let top = cardTop - height - gap
    if (top < 0) top = cardTop + cardHeight + gap
    top = Math.min(Math.max(0, top), Math.max(0, panel.clientHeight - height))
    detailTooltip.value = { person, left, top }
  })
}

const hideDetailTooltip = () => {
  detailTooltip.value = null
}

watch(personnelDetails, hideDetailTooltip)

onMounted(() => {
  startDetailCarousel()
  window.addEventListener('resize', hideDetailTooltip)
})

onUnmounted(() => {
  stopDetailCarousel()
  window.removeEventListener('resize', hideDetailTooltip)
})
</script>

<template>
  <div
    class="tech-dashboard dashboard-bg"
    data-ui-version="industrial-v2"
    data-dashboard-kind="personnel-qualification"
    data-dashboard-visual="operations-v2"
  >
    <DashboardSwitcher active-route-name="personnel-qualification" :preview-query="props.previewQuery" />
    <DashboardSnapshotStatusBanner
      v-if="apiDisplay.showBanner.value"
      :status="apiDisplay.status.value"
      @retry="apiDisplay.retryLoading"
      @cancel="apiDisplay.cancelLoading"
      @close="apiDisplay.closeLoading"
    />
    <div class="dashboard-container">
      <TechHeader
        height="88px"
        side-width="320px"
        right-width="560px"
        tech-title="人员资质看板"
        background-image="/header-bg.png"
        reference-contract
      >    
        <template #left>
          <div class="header-context">
            <span class="header-context__label">线体：</span>
            <strong>{{ currentLine }}</strong>
          </div>
        </template>
        <!--
          R73（2026-09-29 用户）：「人员资质看板 右上角多了一个线体，删除它」。
          删掉的是 `#left` 插槽里的 `线体：{{ displayLine }}`。
          这个插槽的两层错位叠加成了真缺陷：
            ① `TechHeader` 的 `leftSlotPosition` 默认值是 `'right'`，而本看板没传该 prop →
               名为「left」的插槽实际渲染在**右上角**（`.header-right > .tech-header-right-slot`）；
            ② 它跟右侧的「日期/星期/数据加载时间」那一块**纵向重叠**（实测线体块 t=56–75px，
               日期块 t=31.6–64px），截图上是「线体：2…」被日期文字压住。
          线体信息不会丢：该看板底部「多岗位人员信息明细」的**每个人卡片里都有「线体」字段**。
          注：`TechHeader.vue` 属已过审闭包（144 文件），本轮**不动它**，只删本看板传入的插槽内容。
        -->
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

      <div class="main-content">
        <div class="top-section">
          <div class="card-container tech-card personal-cards">
            <nav v-if="personnelCardPageCount > 1" class="personnel-card-pager" aria-label="人员卡片分页">
              <button
                v-for="page in personnelCardPageCount"
                :key="page"
                type="button"
                :class="{ active: personnelCardPage === page - 1 }"
                :aria-label="`第 ${page} 页`"
                :aria-current="personnelCardPage === page - 1 ? 'page' : undefined"
                @click="personnelCardPage = page - 1"
              />
            </nav>
            <div class="personnel-cards">
              <div v-for="(person, index) in visiblePersonnelCards" :key="`${person.role}-${person.name}-${personnelCardPage}-${index}`" class="person-card">
                <div class="person-card-main">
                  <div class="person-info">
                    <div class="person-role">{{ person.role }}</div>
                    <div class="person-name">{{ person.name }}</div>
                    <div
                      class="person-phone"
                      :title="person.phone ? `手机号：${person.phone}` : undefined"
                      :aria-label="person.phone ? `手机号：${person.phone}` : undefined"
                    >
                      {{ person.phone }}
                    </div>
                  </div>
                  <PersonnelPhotoImage
                    class="person-photo"
                    :src="person.photoUrl || ''"
                    :alt="`${person.role} ${person.name}`"
                    :fallback-src="getPersonnelAvatar(person)"
                    :fallback-text="person.name || person.role"
                  />
                </div>
              </div>
            </div>
          </div>

          <div class="card-container tech-card">
            <div class="section-title">
              <IndustrialIcon name="attendance" :size="24" decorative />
              <span>线体出勤率</span>
            </div>
            <div class="attendance-metrics">
              <div class="attendance-metric attendance-metric--start">
                <span class="attendance-metric__label">人力需求</span>
                <strong class="attendance-metric__value">{{ lineAttendance.required }}</strong>
              </div>
              <div class="attendance-metric attendance-metric--center">
                <span class="attendance-metric__label">实际出勤人数</span>
                <strong class="attendance-metric__value">{{ lineAttendance.actual }}</strong>
              </div>
              <div class="attendance-metric attendance-metric--end">
                <span class="attendance-metric__label">人力差异</span>
                <strong class="attendance-metric__value" :class="getDifferenceClass(lineAttendance.difference)">
                  {{ formatDifference(lineAttendance.difference) }}
                </strong>
              </div>
            </div>
            <div class="gauge-container">
              <BaseChart
                visual-preset="default"
                gauge-fit="contained-semicircle"
                :option="getGaugeOption(lineAttendance)"
                :style="{ width: '100%', height: '100%' }"
              />
            </div>
          </div>

          <div class="card-container tech-card">
            <div class="section-title">
              <IndustrialIcon name="qualification" :size="24" decorative />
              <span>关键岗位出勤率</span>
            </div>
            <div class="attendance-metrics">
              <div class="attendance-metric attendance-metric--start">
                <span class="attendance-metric__label">人力需求</span>
                <strong class="attendance-metric__value">{{ keyPositionAttendance.required }}</strong>
              </div>
              <div class="attendance-metric attendance-metric--center">
                <span class="attendance-metric__label">实际出勤人数</span>
                <strong class="attendance-metric__value">{{ keyPositionAttendance.actual }}</strong>
              </div>
              <div class="attendance-metric attendance-metric--end">
                <span class="attendance-metric__label">人力差异</span>
                <strong class="attendance-metric__value" :class="getDifferenceClass(keyPositionAttendance.difference)">
                  {{ formatDifference(keyPositionAttendance.difference) }}
                </strong>
              </div>
            </div>
            <div class="gauge-container">
              <BaseChart
                visual-preset="default"
                gauge-fit="contained-semicircle"
                :option="getGaugeOption(keyPositionAttendance)"
                :style="{ width: '100%', height: '100%' }"
              />
            </div>
          </div>

          <div class="card-container tech-card">
            <div class="section-title">
              <IndustrialIcon name="gauge" :size="24" decorative />
              <span>普通岗位出勤率</span>
            </div>
            <div class="attendance-metrics">
              <div class="attendance-metric attendance-metric--start">
                <span class="attendance-metric__label">人力需求</span>
                <strong class="attendance-metric__value">{{ normalPositionAttendance.required }}</strong>
              </div>
              <div class="attendance-metric attendance-metric--center">
                <span class="attendance-metric__label">实际出勤人数</span>
                <strong class="attendance-metric__value">{{ normalPositionAttendance.actual }}</strong>
              </div>
              <div class="attendance-metric attendance-metric--end">
                <span class="attendance-metric__label">人力差异</span>
                <strong class="attendance-metric__value" :class="getDifferenceClass(normalPositionAttendance.difference)">
                  {{ formatDifference(normalPositionAttendance.difference) }}
                </strong>
              </div>
            </div>
            <div class="gauge-container">
              <BaseChart
                visual-preset="default"
                gauge-fit="contained-semicircle"
                :option="getGaugeOption(normalPositionAttendance)"
                :style="{ width: '100%', height: '100%' }"
              />
            </div>
          </div>
        </div>

        <div class="middle-section tech-card">
          <div class="section-title">
            <IndustrialIcon name="warning" :size="24" decorative />
            <span>关键人员信息提示</span>
          </div>
          <div class="notice-text-box" role="status" aria-live="polite">
            <div v-for="(line, index) in noticeLines" :key="`${line}-${index}`" class="notice-text-line">
              {{ line }}
            </div>
          </div>
        </div>

        <div class="bottom-section">
          <section class="detail-panel tech-card" @keydown.esc="hideDetailTooltip">
            <div class="section-title">
              <IndustrialIcon name="qualification" :size="24" decorative />
              <span>关键人员信息详情</span>
              <div class="detail-legend" aria-label="人员资质类型图例">
                <span class="detail-legend-item detail-legend-item--qualified">
                  <i class="detail-legend-dot detail-legend-dot--qualified" aria-hidden="true" />
                  获得资质认证的员工
                </span>
                <span class="detail-legend-item detail-legend-item--intern">
                  <i class="detail-legend-dot detail-legend-dot--intern" aria-hidden="true" />
                  关键岗位实习员工
                </span>
                <!-- 0929 F4：详情带里有红卡（资质异常），但图例只有蓝/橙两项 → 补红图例，
                     否则现场看不到红色含义（“颜色对不上”）。 -->
                <span class="detail-legend-item detail-legend-item--abnormal">
                  <i class="detail-legend-dot detail-legend-dot--abnormal" aria-hidden="true" />
                  资质异常
                </span>
              </div>
            </div>
            <div
              class="detail-cards"
              :class="{ 'detail-cards--top-aligned': orderedPersonnelDetails.length <= 12 }"
              aria-label="关键人员信息详情，按资质类型排序展示"
              @scroll="hideDetailTooltip"
            >
              <article
                v-for="(person, index) in orderedPersonnelDetails"
                :key="`${person.name}-${person.employeeId || ''}-${person.position}-${person.effectiveDate || ''}`"
                class="detail-card"
                :class="getDetailCardClass(person)"
                tabindex="0"
                @mouseenter="showDetailTooltip($event, person)"
                @mouseleave="hideDetailTooltip"
                @focus="showDetailTooltip($event, person)"
                @blur="hideDetailTooltip"
              >
                <div class="detail-avatar">
                  <PersonnelPhotoImage
                    class="detail-avatar-image"
                    :src="person.photoUrl || ''"
                    :alt="`${person.name}头像`"
                    :fallback-src="getDetailAvatar(person, index)"
                    :fallback-text="person.name"
                  />
                </div>
                <div class="detail-info">
                  <div class="detail-name">{{ person.name }}</div>
                  <div class="detail-position">{{ person.position }}</div>
                  <div class="detail-days" :class="getDaysClass(person.days)">{{ person.days }}天</div>
                </div>
              </article>
            </div>
            <div
              v-if="detailTooltip"
              ref="detailTooltipElement"
              class="detail-tooltip"
              role="tooltip"
              :style="{ left: `${detailTooltip.left}px`, top: `${detailTooltip.top}px` }"
            >
              <div class="detail-tooltip__title">人员信息明细</div>
              <div class="detail-tooltip__name">
                {{ detailTooltip.person.name }} · {{ detailTooltip.person.position }}
              </div>
              <dl class="detail-tooltip__grid">
                <div><dt>工号</dt><dd>{{ getDetailValue(detailTooltip.person.employeeId) }}</dd></div>
                <div><dt>线体</dt><dd>{{ getDetailValue(detailTooltip.person.line) }}</dd></div>
                <div><dt>岗位</dt><dd>{{ detailTooltip.person.position }}</dd></div>
                <div v-if="!isInternDetailPerson(detailTooltip.person)">
                  <dt>天数</dt><dd>{{ detailTooltip.person.days }}天</dd>
                </div>
                <div class="detail-tooltip__full-row">
                  <dt>证书名称</dt><dd>{{ getDetailValue(detailTooltip.person.certificateName) }}</dd>
                </div>
                <div class="detail-tooltip__full-row">
                  <dt>生效时间</dt><dd>{{ getDetailValue(detailTooltip.person.effectiveDate) }}</dd>
                </div>
                <div class="detail-tooltip__full-row">
                  <dt>失效时间</dt><dd>{{ getDetailValue(detailTooltip.person.expiryDate) }}</dd>
                </div>
              </dl>
            </div>
          </section>

          <section class="personnel-table-panel tech-card">
            <div class="section-title">
              <IndustrialIcon name="database" :size="24" decorative />
              <span>多岗位人员信息明细</span>
            </div>
            <div
              class="detail-matrix"
              role="region"
              aria-label="多岗位人员信息明细，可左右查看员工、上下查看岗位详情"
            >
              <article
                v-for="person in multiPositionPersonnel"
                :key="`matrix-${person.name}-${person.employeeId || ''}`"
                class="detail-matrix-cell"
                role="row"
              >
                <div class="detail-matrix-person">
                  <strong>姓名：{{ person.name }}</strong>
                  <span>工号：{{ getDetailValue(person.employeeId) }}</span>
                </div>
                <div
                  v-for="(position, positionIndex) in person.positions"
                  :key="`${person.name}-${position.position}-${positionIndex}`"
                  class="detail-matrix-position"
                >
                  <div>岗位：{{ position.position }}</div>
                  <div>生效日期：{{ getDetailValue(position.effectiveDate) }}</div>
                  <div>失效日期：{{ getDetailValue(position.expiryDate) }}</div>
                </div>
              </article>
            </div>
          </section>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.tech-dashboard {
  --personnel-qualification-font-title: 40px;
  --personnel-qualification-font-header: 24px;
  position: relative;
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
}

.dashboard-container {
  width: 100%;
  height: 100%;
  padding: 12px;
  display: flex;
  flex-direction: column;
  gap: 10px;
  box-sizing: border-box;
  min-width: 0;
  min-height: 0;
}

.header-context {
  display: flex;
  align-items: center;
  min-width: 0;
  gap: 8px;
  color: var(--text-secondary);
  font-size: 22px;
  transform: translateY(20%);
}

.header-context__label {
  color: var(--text-muted);
}

.header-context strong {
  overflow: hidden;
  color: var(--text-primary);
  font-weight: 650;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.tech-dashboard :deep(.tech-title) {
  font-size: var(--personnel-qualification-font-title) !important;
}

:global(.tech-dashboard[data-ui-version='industrial-v2'][data-dashboard-kind='personnel-qualification'] .tech-title) {
  font-size: var(--personnel-qualification-font-title) !important;
}

/*
 * R73：`.header-meta` / `.header-line` 两条规则随「右上角线体」一并删除（该 span 是本文件里唯一使用者，
 * 留着就是死样式）。
 * ⚠️ 不要把这两条搬去 `TechHeader.vue`：那个组件在已过审闭包（144 文件）内，本轮不改。
 */
:deep(.tech-title) {
  flex: 2;
  text-align: center;
  font-size: var(--personnel-qualification-font-title);
  color: var(--text-primary);
  letter-spacing: 2px;
  margin: 0;
}

.header-right {
  flex: 1;
  display: flex;
  justify-content: flex-end;
}

.main-content {
  flex: 1;
  display: grid;
  /*
   * 原型设计画布 1652×840，主区三行分别为 240 / 150 / 余量。
   * 本看板在 2K 画布（2560×1440）上运行，纵向换算系数 = 1440 / 840 = 1.7143：
   *   240 → 411px，150 → 257px
   * 原实现直接照搬 240/150（未换算），导致顶部两区只占屏高 16.7% / 10.4%，
   * 底部被拉长至 64%，出现「留白多、内容不饱满」，与原型差距很大。
   */
  grid-template-rows: 411px 257px minmax(0, 1fr);
  gap: 10px;
  min-height: 0;
  min-width: 0;
}

.top-section {
  flex: 1;
  display: grid;
  grid-template-columns:700px repeat(3, minmax(0, 1fr));
  gap: 10px;
  min-height: 0;
  min-width: 0;
}
.top-section .personal-cards{
  padding:10px 22px;
}
.middle-section {
  flex: 1;
  min-height: 0;
  min-width: 0;
}

.bottom-section {
  display: grid;
  /* 原型 1023 / 589（gap 12）→ 横向换算系数 2560/1652 = 1.5496 */
  grid-template-columns: minmax(0, 1.65fr) minmax(558px, 0.95fr);
  gap: 19px;
  min-height: 0;
  min-width: 0;
  overflow: visible;
}

.tech-card {
  padding: 12px;
  display: flex;
  flex-direction: column;
  box-sizing: border-box;
  background: var(--ui-surface-2) !important;
  border: 1px solid var(--ui-card-border);
  box-shadow: var(--ui-panel-shadow);
  cursor: default;
  overflow: hidden;
  min-width: 0;
  min-height: 0;
}

.section-title {
  flex: 0 0 auto;
  font-size: 24px;
  font-weight: 700;
  color: var(--text-primary);
  padding-bottom: 8px;
  border-bottom: 1px solid var(--border-color);
  margin-bottom: 10px;
  display: flex;
  align-items: center;
  gap: 8px;
}

.section-title :deep(svg) {
  color: var(--accent-cyan);
}

.section-note {
  margin-left: auto;
  color: var(--text-muted);
  font-size: 10px;
  font-weight: 500;
}

.detail-legend {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 19px;
  margin-left: auto;
  min-width: 0;
  color: var(--text-secondary);
  font-size: 17px;
  font-weight: 500;
}

.detail-legend-item {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  white-space: nowrap;
}

.detail-legend-item--qualified {
  color: #20b9dc;
}

.detail-legend-item--intern {
  color: #FFD400;
}

.detail-legend-item--abnormal {
  color: var(--accent-red);
}

.detail-legend-dot {
  width: 8px;
  height: 8px;
  flex: 0 0 auto;
  border-radius: 50%;
}

.detail-legend-dot--qualified {
  background: #20b9dc;
}

.detail-legend-dot--intern {
  background: #FFD400;
}

.detail-legend-dot--abnormal {
  background: var(--accent-red);
}

.card-container {
  display: flex;
  flex-direction: column;
  overflow: hidden;
  min-width: 0;
  min-height: 0;
}

.personnel-cards {
  flex: 1 1 0;
  display: grid;
  grid-template-columns: repeat(2, 1fr);
  grid-template-rows: repeat(2, minmax(0, 1fr));
  gap: 6px;
  min-height: 0;
}

/* 沿用 DutyStaffPanel 的人员卡片短横条分页样式。 */
.personnel-card-pager {
  flex: 0 0 24px;
  display: flex;
  align-items: flex-start;
  overflow-x: auto;
}

.personnel-card-pager button {
  flex: 0 0 18px;
  height: 18px;
  margin: 0 7px 0 0;
  padding: 0;
  border: 0;
  background: transparent;
  cursor: pointer;
}

.personnel-card-pager button::after {
  content: '';
  display: block;
  height: 5px;
  border-radius: 3px;
  background: #214465;
}

.personnel-card-pager button.active::after {
  background: #04c8ef;
  box-shadow: 0 0 8px #04c8ef;
}

.personnel-card-pager button:focus {
  /* 点击后不显示按钮焦点外框，选中态只保留短横条高亮。 */
  outline: none;
  outline-offset: 0;
}

.person-card {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 4px 8px;
  background: var(--ui-state-surface);
  border: 1px solid var(--ui-divider);
  border-radius: 4px;
  overflow: hidden;
}

.person-card-main{
  flex: 1;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  overflow: hidden;
}

.person-info {
  flex: 1;
  display: flex;
  flex-direction: column;
  justify-content: center;
  align-items: center;
  gap: 2px;
  min-width: 0;
  padding-left: 4px;
}

.person-role {
  font-size: 21px;
  line-height: 1.25;
  font-weight: 700;
  color: var(--accent-cyan);
  letter-spacing: 0.04em;
}

.person-name {
  /* 0929「人员资质看板」#1：名字调小（31px → 26px），给图片让出横向空间。 */
  font-size: 26px;
  line-height: 1.2;
  font-weight: 700;
  color: var(--text-primary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.person-phone {
  font-size: 19px;
  line-height: 1.25;
  color: var(--text-secondary);
  font-variant-numeric: tabular-nums;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  max-width: 100%;
  text-align: center;
}

.person-photo {
  flex: 0 0 auto;
  /* 0929「人员资质看板」#1：人员图片过窄 → 向两边拉宽（105px → 150px），高度不变。 */
  width: 150px;
  height: 171px;
  object-fit: cover;
  border: 1px solid var(--ui-card-border);
  border-radius: 3px;
  background: var(--ui-surface-0);
}

.gauge-container {
  flex: 1;
  width: 100%;
  min-width: 0;
  min-height: 0;
  padding: 0 4px 2px;
  box-sizing: border-box;
  overflow: hidden;
}

.attendance-metrics {
  flex: 0 0 auto;
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 12px;
  padding: 13px 0 11px;
  background: var(--ui-state-surface);
  border: 1px solid var(--ui-divider);
  border-radius: 4px;
  /* 原型 margin-bottom 2px（设计）→ 2 × 1.7143 ≈ 3px */
  margin-bottom: 3px;
}

.attendance-metric {
  display: flex;
  flex-direction: row;
  align-items: baseline;
  /* 0929「人员资质看板」#2：标签与数值紧铜，不再用 space-between 拉到两端。 */
  justify-content: flex-start;
  gap: 8px;
  min-width: 0;
}

.attendance-metric--start {
  align-items: baseline;
  padding-left: 8px;
}

.attendance-metric--center {
  align-items: baseline;
}

.attendance-metric--end {
  align-items: baseline;
  padding-right: 8px;
}

.attendance-metric__label {
  color: var(--text-secondary);
  font-size: 19px;
  line-height: 1.2;
  font-weight: 700;
  letter-spacing: -0.04em;
  white-space: nowrap;
}

.attendance-metric__value {
  color: var(--text-primary);
  /* 0929「人员资质看板」#2：数值与标签字号/行高一致（原 31px / 1）。 */
  font-size: 19px;
  line-height: 1.2;
  font-weight: 800;
}

.difference-positive {
  color: var(--accent-green);
}

.difference-negative {
  color: var(--accent-red);
}

.notice-content {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.notice-text-box {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  justify-content: flex-start;
  min-width: 0;
  min-height: 0;
  gap: 3px;
  padding: 10px 19px;
  border: 1px solid var(--ui-divider);
  border-radius: 4px;
  background: var(--ui-state-surface);
  color: var(--accent-red);
  font-size: 26px;
  font-weight: 700;
  line-height: 1.25;
  white-space: normal;
  /* 原型行数少时无滚动条；新增人员超过可视行数时不应被静默截断 */
  overflow-x: hidden;
  overflow-y: auto;
  scrollbar-width: thin;
}

.notice-text-line {
  flex: 0 0 auto;
  color: var(--accent-red);
}

:deep(.dashboard-status-rail__track) {
  height: 8px;
}

:deep(.dashboard-status-rail__segment) {
  background: linear-gradient(90deg, var(--accent-blue), var(--accent-cyan));
}

:deep(.dashboard-status-rail__segment.is-normal) {
  background: linear-gradient(90deg, var(--accent-blue), var(--accent-green));
}

:deep(.dashboard-status-rail__segment.is-warning) {
  background: linear-gradient(90deg, var(--accent-blue), var(--accent-orange));
}

:deep(.dashboard-status-rail__segment.is-abnormal) {
  background: linear-gradient(90deg, var(--accent-blue), var(--accent-red));
}

.notice-part {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  min-width: 0;
}

.notice-label {
  flex: 0 0 auto;
  font-size: 12px;
  color: var(--text-secondary);
  padding-top: 4px;
  max-width: 28%;
}

.notice-tags {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.intern-tag {
  padding: 4px 10px;
  background: var(--ui-state-surface);
  border: 1px solid var(--ui-divider);
  border-radius: 4px;
  font-size: 11px;
  color: var(--text-secondary);
}

.new-person-tag {
  padding: 4px 10px;
  background: var(--ui-state-surface);
  border: 1px solid var(--ui-card-border);
  border-radius: 4px;
  font-size: 11px;
  color: var(--accent-blue);
}

/**
 * 关键人员信息详情卡片带（对齐原型）。
 *
 * 原型：单区网格 11 列 × 2 行，按天倒序/优先级排列；认证员工与实习员工同排，
 * `.detail-info` 色带区分资质类型：认证为蓝色，实习为黄色，超过 15 天的实习姓名/天数为红色，异常为红色。
 * 0929 F4：行高由 `min-content` 改为 `minmax(230px, 1fr)` 拉伸填满面板，
 * 消除「显示两行时卡片下方空了一截」；行数超出可视高度时按 230px 下限溢出，
 * 由 `overflow: auto` 纵向滚动。
 */
.detail-cards {
  flex: 1;
  display: grid;
  grid-template-columns: repeat(11, minmax(0, 1fr));
  grid-auto-rows: minmax(230px, 1fr);
  gap: 3px;
  position: relative;
  min-width: 0;
  min-height: 0;
  overflow: auto;
  scrollbar-width: thin;
  outline: none;
}

/* 人员较少时保留头像 137px + 信息带 93px 的卡片高度，从顶部按 11 列排列。 */
.detail-cards--top-aligned {
  grid-auto-rows: 230px;
  align-content: start;
}

.detail-card {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: flex-start;
  padding: 10px 5px;
  background: var(--ui-state-surface);
  border-radius: 6px;
  border: 1px solid var(--ui-divider);
  min-width: 0;
  cursor: help;
}

.detail-avatar {
  width: 48px;
  height: 48px;
  border-radius: 50%;
  background: var(--ui-state-surface);
  border: 1px solid var(--ui-card-border);
  display: flex;
  align-items: center;
  justify-content: center;
  margin-bottom: 8px;
}

.avatar-placeholder {
  font-size: 18px;
  font-weight: 600;
  color: var(--accent-cyan);
}

.detail-avatar-image {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
  border-radius: 50%;
}

.detail-info {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 2px;
  min-width: 0;
  max-width: 100%;
}

.detail-name {
  font-size: 14px;
  font-weight: 600;
  color: var(--text-primary);
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.detail-position {
  font-size: 11px;
  color: var(--text-secondary);
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.detail-days {
  font-size: 10px;
  padding: 2px 6px;
  border-radius: 3px;
  margin-top: 4px;
}

.detail-tooltip {
  position: absolute;
  z-index: 20;
  width: 369px;
  padding: 17px 19px;
  border: 1px solid var(--ui-card-border-hover);
  border-radius: 5px;
  background: rgba(3, 17, 37, 0.98);
  box-shadow: 0 6px 16px rgba(0, 0, 0, 0.32);
  color: var(--text-primary);
  opacity: 1;
  pointer-events: none;
}

.detail-tooltip__title {
  color: var(--accent-cyan);
  font-size: 21px;
  font-weight: 700;
  line-height: 1.3;
}

.detail-tooltip__name {
  margin-top: 5px;
  padding-bottom: 12px;
  border-bottom: 1px solid var(--ui-divider);
  color: var(--text-primary);
  font-size: 19px;
  font-weight: 600;
}

.detail-tooltip__grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 9px 15px;
  margin: 12px 0 0;
}

.detail-tooltip__grid .detail-tooltip__full-row {
  grid-column: 1 / -1;
}

.detail-tooltip__grid div,
.detail-matrix-list div {
  display: flex;
  flex-direction: column;
  min-width: 0;
  gap: 1px;
}

.detail-tooltip__grid dt,
.detail-matrix-list dt {
  color: var(--text-muted);
  font-size: 15px;
  line-height: 1.2;
}

.detail-tooltip__grid dd,
.detail-matrix-list dd {
  margin: 0;
  overflow: hidden;
  color: var(--text-primary);
  font-size: 17px;
  line-height: 1.25;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.detail-panel.tech-card {
  position: relative;
  overflow: visible !important;
}

.personnel-table-panel {
  overflow: hidden;
}

.detail-matrix {
  flex: 1;
  display: grid;
  grid-template-rows: minmax(0, 1fr);
  grid-auto-flow: column;
  /* 原型每列 minmax(180px, 1fr)，即 180 × 1.5496 ≈ 278px */
  grid-auto-columns: minmax(278px, 1fr);
  align-content: start;
  gap: 12px;
  min-width: 0;
  min-height: 0;
  overflow-x: auto;
  overflow-y: hidden;
  overscroll-behavior: contain;
  scroll-snap-type: x proximity;
  scrollbar-width: thin;
}

.detail-matrix-cell {
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  height: 100%;
  box-sizing: border-box;
  padding: 0;
  border: 1px solid var(--ui-divider);
  border-radius: 4px;
  background: color-mix(in srgb, var(--ui-state-surface) 86%, var(--accent-blue));
  overflow-x: hidden;
  overflow-y: auto;
  overscroll-behavior: contain;
  scroll-snap-align: start;
  scrollbar-width: thin;
}

.detail-matrix-person {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 0;
  min-width: 0;
  padding: 0;
  position: sticky;
  top: 0;
  z-index: 1;
  flex: 0 0 auto;
  background: var(--ui-state-surface);
}

/**
 * 多岗位人员信息明细卡片内**没有**头像（对齐原型/蓝图：只有「姓名 + 工号」表头与岗位明细块）。
 * 原实现加的 `.detail-matrix-photo` 与原型不符，且是全仓唯一需要 `@supports (aspect-ratio)`
 * 兜底的地方，移除后顺带减少一个 chrome70 风险面。
 */

.detail-matrix-person strong,
.detail-matrix-person span {
  display: block;
  width: 100%;
  box-sizing: border-box;
  padding: 14px;
  min-width: 0;
  overflow: hidden;
  color: var(--text-primary);
  font-size: 21px;
  line-height: 1.35;
  text-overflow: ellipsis;
  white-space: nowrap;
  border-bottom: 1px solid rgba(174, 214, 237, 0.58);
}

.detail-matrix-person strong {
  font-size: 22px;
}

.detail-matrix-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 6px;
  min-width: 0;
  padding: 12px;
  border-bottom: 1px solid var(--ui-divider);
}

.detail-matrix-head strong,
.detail-matrix-head span {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.detail-matrix-head strong {
  color: var(--text-primary);
  font-size: 22px;
}

.detail-matrix-head span {
  color: var(--accent-cyan);
  font-size: 15px;
}

.detail-matrix-employee {
  padding: 12px;
  color: var(--text-primary);
  font-size: 19px;
  line-height: 1.35;
}

.detail-matrix-position {
  flex: 0 0 auto;
  padding: 14px;
  border-top: 1px solid rgba(174, 214, 237, 0.58);
  color: var(--text-primary);
  font-size: 19px;
  line-height: 1.45;
  overflow-wrap: anywhere;
}

.detail-matrix-position + .detail-matrix-position {
  border-top: 2px solid rgba(217, 239, 251, 0.72);
  box-shadow: inset 0 1px 0 rgba(0, 216, 243, 0.2);
}

.detail-matrix-list {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 5px 8px;
  margin: 7px 0 0;
}

.days-long {
  background: color-mix(in srgb, var(--accent-red) 10%, transparent);
  color: var(--accent-red);
}

.days-medium {
  background: color-mix(in srgb, var(--accent-orange) 10%, transparent);
  color: var(--accent-orange);
}

.days-short {
  background: color-mix(in srgb, var(--accent-green) 10%, transparent);
  color: var(--accent-green);
}

.text-success {
  color: var(--accent-green) !important;
}

.text-danger {
  color: var(--accent-red) !important;
}

.table-wrapper::-webkit-scrollbar {
  width: 6px;
  height: 6px;
}

.table-wrapper::-webkit-scrollbar-track {
  background: var(--ui-surface-0);
  border-radius: 3px;
}

.table-wrapper::-webkit-scrollbar-thumb {
  background: color-mix(in srgb, var(--accent-blue) 45%, transparent);
  border-radius: 3px;
}

.table-wrapper::-webkit-scrollbar-thumb:hover {
  background: var(--accent-blue);
}

.dashboard-container {
  padding: 12px;
  gap: 10px;
}

.main-content,
.top-section {
  gap: 10px;
}

.tech-card {
  padding: 0 22px 21px;
  border-radius: var(--refresh-radius);
  border-color: var(--refresh-line);
}

.section-title {
  min-height: 58px;
  margin-bottom: 0;
  padding: 0 19px;
  border-bottom-color: var(--ui-divider);
  color: var(--text-primary);
  font-size: 24px;
  letter-spacing: 0.04em;
}

/*
 * 模块标题尺寸必须用高特异性覆盖：
 * `dashboard-refresh.css` 的共享规则
 *   html [data-ui-version='industrial-v2']:not(.smt-theme-dashboard) :is(.section-title, .panel-title)
 * 特异度 (0,3,1) 高于 scoped 的 `.section-title[data-v-*]` (0,2,0)，会把字号固定回 14px、
 * min-height 34px（那是原型 1652×840 画布上的值）。本看板已在 2K 画布原生渲染，
 * 故用 (0,4,0) 的全局选择器换算为 24px / 58px。
 *
 * ⚠️ `data-ui-version` 就在 `.tech-dashboard` 本元素上（不在 <html> 上），
 * 因此必须写成同一个复合选择器，不能写成 `[data-ui-version] .tech-dashboard ...`（会永不命中）。
 * 也不使用 `:is()`：Chrome 70 不支持，降级后会抬高特异性。
 */
:global(.tech-dashboard[data-ui-version='industrial-v2'][data-dashboard-kind='personnel-qualification'] .section-title) {
  min-height: 58px;
  margin-bottom: 0;
  /* padding: 0 19px; */
  padding: 0;
  font-size: 24px;
  letter-spacing: 0.04em;
}

.person-card,
.detail-card {
  border: 1px solid var(--ui-divider);
  border-radius: 5px;
  background: var(--ui-state-surface);
}

.person-card:hover,
.detail-card:hover {
  border-color: var(--ui-card-border-hover);
  background: color-mix(in srgb, var(--accent-cyan) 8%, var(--ui-state-surface));
}

.attendance-metrics,
.notice-content {
  border-color: var(--ui-divider);
  background: var(--ui-state-surface);
}

.gauge-container {
  padding: 0 6px 3px;
}

.personnel-cards {
  gap: 3px;
}

.person-card {
  gap: 5px;
  padding: 2px 6px;
}

.person-photo {
  /* 0929 #1：与上方基准同值，避免后定义的覆盖块把宽度改回 105px。 */
  width: 150px;
  height: 171px;
}

.attendance-metric__label {
  font-size: 19px;
}

.attendance-metric__value {
  /* 0929 #2：与标签一致（覆盖块同步修正）。 */
  font-size: 19px;
}

.attendance-metric--start .attendance-metric__value {
  color: var(--accent-cyan) !important;
}

.attendance-metric--center .attendance-metric__value {
  color: var(--accent-orange) !important;
}

.attendance-metric--end .attendance-metric__value {
  color: var(--accent-red) !important;
}

.intern-tag,
.new-person-tag,
.detail-days {
  border-radius: 4px;
}

/* 卡片带不承担交互控件职责，屏蔽工业主题对 tabindex 元素的全局焦点装饰。 */
.detail-cards {
  outline: none !important;
  box-shadow: none !important;
}

.detail-cards:focus,
.detail-cards:focus-visible,
.detail-cards:active {
  outline: none !important;
  box-shadow: none !important;
}

:global(html [data-ui-version='industrial-v2'] .detail-cards:focus-visible),
:global(html [data-ui-version='industrial-v2'] .detail-cards .detail-card:focus-visible) {
  outline: none !important;
  outline-offset: 0 !important;
  box-shadow: none !important;
}

/* 详情展示区不承担交互控件职责，屏蔽工业主题对 tabindex 元素的全局焦点装饰。 */
:global(html [data-ui-version='industrial-v2'] .detail-panel .detail-cards),
:global(html [data-ui-version='industrial-v2'] .detail-panel .detail-cards [tabindex]) {
  outline: none !important;
  outline-offset: 0 !important;
  box-shadow: none !important;
}

.detail-card {
  display: flex;
  flex-direction: column;
  align-items: stretch;
  padding: 0;
  border-radius: 4px;
  overflow: visible;
  border: none !important;
  box-shadow: none !important;
  align-self: stretch;
  height: auto;
  min-height: 0;
  /* 0929 F4：随网格行拉伸（align-self: stretch），信息带固定 93px，头像区吸收余量 */
  min-width: 0;
}

.detail-card--qualified {
  border: none !important;
}

.detail-card--intern {
  border: none !important;
}

.detail-card:hover {
  border: none !important;
  box-shadow: none !important;
}

.detail-avatar {
  width: 100% !important;
  height: auto;
  /* 0929 F4：基准 137px，随卡片增高而拉伸吸收余量；下限 137px 不塌缩 */
  flex: 1 1 137px;
  min-height: 137px;
  margin: 0;
  border: 0;
  border-radius: 3px 3px 0 0;
  overflow: hidden;
  background: #f4f7fb;
}

.detail-avatar-image {
  width: 100% !important;
  height: 100% !important;
  border-radius: 0;
  object-fit: contain;
  background: var(--ui-surface-0);
  display: block;
}

.detail-info {
  display: grid;
  grid-template-rows: repeat(3, minmax(0, 1fr));
  align-items: stretch;
  width: 100% !important;
  flex: 0 0 93px;
  max-width: none;
  gap: 0;
  overflow: hidden;
  border-radius: 0 0 3px 3px;
}

.detail-card--qualified .detail-info {
  background: #20b9dc;
}

.detail-card--intern .detail-info {
  grid-template-rows: repeat(2, minmax(0, 1fr));
  background: transparent;
}

.detail-card--intern .detail-name,
.detail-card--intern .detail-days,
.detail-card--intern .detail-position {
  background: #FFD400;
  color: #07111f;
}

.detail-card--intern.detail-card--intern-overdue .detail-name,
.detail-card--intern.detail-card--intern-overdue .detail-days {
  background: var(--accent-red);
  color: #fff;
}

.detail-card--abnormal .detail-info {
  background: var(--accent-red);
}

.detail-name,
.detail-position,
.detail-days {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 100%;
  min-width: 0;
  box-sizing: border-box;
  padding: 3px 6px;
  color: #fff;
  font-weight: 600;
  line-height: 1.1;
  text-align: center;
  white-space: nowrap;
}

.detail-name {
  font-size: 19px;
}

.detail-position {
  font-size: 17px;
}

.detail-days {
  margin: 0;
  padding: 3px 6px;
  font-size: 17px;
}

.detail-info > * + * {
  border-top: 1px solid rgba(255, 255, 255, 0.32);
}
</style>
