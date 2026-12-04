<script lang="ts">
export type DashboardStatusRailRole = 'neutral' | 'normal' | 'warning' | 'abnormal'
export type DashboardStatusRailState = 'ready' | 'loading' | 'empty' | 'error'

export interface DashboardStatusRailSegment {
  key?: string
  label: string
  value: number
  unit?: string
  status: DashboardStatusRailRole
  /** 覆盖默认 status 色板，用于看板级精确配色。 */
  color?: string
  /**
   * 段内百分比标签的墨迹色；不传则沿用组件默认深墨。
   * 用于「本色深浅不一、固定白字/黑字总有一段看不清」的看板 ——
   * 调用方按本色选墨（参考 `StencilStatusDashboard.vue` 的 `resolveStatusSegmentInk()`）。
   */
  ink?: string
}
</script>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'

const props = withDefaults(
  defineProps<{
    segments: DashboardStatusRailSegment[]
    total?: number
    state?: DashboardStatusRailState
    ariaLabel?: string
    showLegend?: boolean
    showPercent?: boolean
    /** 在色条各段内显示占比（段过窄时自动隐藏）。 */
    showTrackPercent?: boolean
    /** 悬浮色段时显示状态详情卡片。 */
    showSegmentTooltip?: boolean
    trackHeight?: number
    /** 段间空隙（px），用于强化各色块边界。 */
    segmentGap?: number
    /** 非零段最小占比（%），避免大数挤没小状态色块。0 表示严格按比例。 */
    minSegmentShare?: number
    /** 相邻状态过渡区宽度（占色条总宽 %），0 为硬切分。 */
    segmentBlend?: number
    loadingLabel?: string
    emptyLabel?: string
    errorLabel?: string
    stateMessage?: string
  }>(),
  {
    total: undefined,
    state: 'ready',
    ariaLabel: '状态分布',
    showLegend: true,
    showPercent: true,
    showTrackPercent: false,
    showSegmentTooltip: false,
    trackHeight: 12,
    segmentGap: 0,
    minSegmentShare: 0,
    segmentBlend: 0,
    loadingLabel: '状态分布加载中',
    emptyLabel: '暂无状态分布数据',
    errorLabel: '状态分布加载失败',
    stateMessage: '',
  },
)

const statusLabels: Record<DashboardStatusRailRole, string> = {
  neutral: '信息',
  normal: '正常',
  warning: '预警',
  abnormal: '异常',
}

const normalizedSegments = computed(() =>
  props.segments.map((segment) => ({
    ...segment,
    value: Number.isFinite(segment.value) ? Math.max(0, segment.value) : 0,
  })),
)

const segmentSum = computed(() => normalizedSegments.value.reduce((sum, segment) => sum + segment.value, 0))
const denominator = computed(() => Math.max(props.total ?? segmentSum.value, segmentSum.value, 0))

const resolvedState = computed<DashboardStatusRailState>(() => {
  if (props.state !== 'ready') return props.state
  return denominator.value > 0 ? 'ready' : 'empty'
})

const percentageOf = (value: number) =>
  denominator.value > 0 ? Math.round((value / denominator.value) * 1000) / 10 : 0

const integerPercentOf = (value: number) =>
  denominator.value > 0 ? Math.round((value / denominator.value) * 100) : 0

const segmentFlexPercents = computed(() => {
  const segments = normalizedSegments.value
  const total = denominator.value
  if (total <= 0) return segments.map(() => 0)

  const minShare = Math.max(0, props.minSegmentShare)
  const nonZero = segments.filter((segment) => segment.value > 0)
  if (minShare <= 0 || nonZero.length === 0) {
    return segments.map((segment) => percentageOf(segment.value))
  }

  const reserved = minShare * nonZero.length
  const remaining = Math.max(0, 100 - reserved)
  const nonZeroSum = nonZero.reduce((sum, segment) => sum + segment.value, 0)

  return segments.map((segment) => {
    if (segment.value <= 0) return 0
    if (nonZeroSum <= 0) return minShare
    return minShare + (segment.value / nonZeroSum) * remaining
  })
})

function segmentColor(segment: DashboardStatusRailSegment): string {
  if (segment.color) return segment.color
  const defaults: Record<DashboardStatusRailRole, string> = {
    neutral: 'var(--accent-blue)',
    normal: 'var(--accent-green)',
    warning: 'var(--accent-orange)',
    abnormal: 'var(--accent-red)',
  }
  return defaults[segment.status]
}

const usesBlendedTrack = computed(() =>
  props.segmentBlend > 0
  && props.segmentGap <= 0
  && segmentFlexPercents.value.some((percent) => percent > 0),
)

const trackGradient = computed(() => {
  if (!usesBlendedTrack.value) return undefined

  const segments = normalizedSegments.value
  const percents = segmentFlexPercents.value
  const blend = Math.max(0, props.segmentBlend)

  type Block = { color: string; start: number; end: number }
  const blocks: Block[] = []
  let offset = 0
  for (let index = 0; index < segments.length; index += 1) {
    const width = percents[index] ?? 0
    if (width <= 0) continue
    blocks.push({
      color: segmentColor(segments[index]),
      start: offset,
      end: offset + width,
    })
    offset += width
  }

  if (blocks.length === 0) return undefined
  if (blocks.length === 1) {
    const color = blocks[0].color
    return `linear-gradient(90deg, ${color} 0%, ${color} 100%)`
  }

  const stops: string[] = []
  for (let index = 0; index < blocks.length; index += 1) {
    const block = blocks[index]
    const prev = blocks[index - 1]
    const next = blocks[index + 1]
    const width = block.end - block.start
    const leadBlend = prev
      ? Math.min(blend / 2, width * 0.4, (prev.end - prev.start) * 0.4)
      : 0
    const trailBlend = next
      ? Math.min(blend / 2, width * 0.4, (next.end - next.start) * 0.4)
      : 0

    if (index === 0) {
      stops.push(`${block.color} 0%`)
    } else if (prev) {
      const boundary = block.start
      stops.push(`${prev.color} ${Math.max(0, boundary - leadBlend)}%`)
      stops.push(`${block.color} ${Math.min(100, boundary + leadBlend)}%`)
    }

    if (!next) {
      stops.push(`${block.color} 100%`)
    } else {
      const boundary = block.end
      stops.push(`${block.color} ${Math.max(block.start + leadBlend, boundary - trailBlend)}%`)
      stops.push(`${next.color} ${Math.min(100, boundary + trailBlend)}%`)
    }
  }

  return `linear-gradient(90deg, ${stops.join(', ')})`
})

const segmentStyle = (segment: DashboardStatusRailSegment, index: number) => {
  const percents = segmentFlexPercents.value
  let lastVisibleIndex = -1
  for (let segmentIndex = normalizedSegments.value.length - 1; segmentIndex >= 0; segmentIndex -= 1) {
    if ((percents[segmentIndex] ?? 0) > 0) {
      lastVisibleIndex = segmentIndex
      break
    }
  }

  const style: Record<string, string> = {
    flexBasis: `${percents[index] ?? 0}%`,
    flexGrow: index === lastVisibleIndex ? '1' : '0',
    flexShrink: '0',
  }
  if (segment.color) {
    style['--dashboard-status-color'] = segment.color
  }
  if (segment.ink) {
    style['--dashboard-status-ink'] = segment.ink
  }
  if (usesBlendedTrack.value) {
    style.background = 'transparent'
  }
  return style
}

const segmentTooltipText = (segment: DashboardStatusRailSegment) =>
  `${segment.label} · ${segment.value}${segment.unit ? ` ${segment.unit}` : ''} · ${integerPercentOf(segment.value)}%`

const railSummary = computed(() => {
  const details = normalizedSegments.value
    .map((segment) => {
      const unit = segment.unit ? ` ${segment.unit}` : ''
      return `${segment.label} ${segment.value}${unit}，${percentageOf(segment.value)}%`
    })
    .join('；')

  return `${props.ariaLabel}。总计 ${denominator.value}。${details}`
})

const stateCopy = computed(() => {
  if (resolvedState.value === 'loading') {
    return {
      label: props.loadingLabel,
      message: props.stateMessage || '正在计算最新状态占比',
    }
  }

  if (resolvedState.value === 'error') {
    return {
      label: props.errorLabel,
      message: props.stateMessage || '请稍后重试或联系系统管理员',
    }
  }

  return {
    label: props.emptyLabel,
    message: props.stateMessage || '当前筛选条件下没有可汇总的状态数据',
  }
})

/**
 * chrome70（QQ 浏览器 QB10 / Chromium 70）没有 @container（Chrome 105），
 * 老内核会把 `.has-track-label` 上那条 `@container (max-width: 36px)` 整块丢弃 ——
 * 窄色块里的百分比标签不再隐藏，压在 4px 宽的色块上。
 * 这里用 ResizeObserver 复刻该断点（判据取**内容盒宽度**，与 container query 的解析基准一致），
 * 切换 CSS 里 `@supports not (container-type: inline-size)` 分支下的类名。
 *
 * 现代内核上这段代码**完全不执行** —— 判据与 CSS 分支是同一件事的两种写法
 * （`CSS.supports('container-type', 'inline-size')` ⟺ `@supports (container-type: inline-size)`），
 * 所以现代渲染继续由 @container 同步求值，与改动前逐位一致。
 */
const TRACK_LABEL_HIDE_MAX_WIDTH = 36
const trackEl = ref<HTMLElement | null>(null)
const narrowTrackSegments = ref<number[]>([])
let trackObserver: ResizeObserver | null = null

const syncTrackLabelVisibility = () => {
  const track = trackEl.value
  if (!track) return

  const narrow: number[] = []
  Array.from(track.children).forEach((child, index) => {
    if (!(child instanceof HTMLElement)) return
    if (!child.classList.contains('has-track-label')) return
    // clientWidth 是**布局像素**，不受 v-scale-screen 的 transform: scale 影响，
    // 与 container query 的内容盒判据同量纲（色块自身无 padding / border）。
    // getBoundingClientRect() 会被缩放，这里不能用。
    if (child.clientWidth <= TRACK_LABEL_HIDE_MAX_WIDTH) narrow.push(index)
  })

  narrowTrackSegments.value = narrow
}

const isNarrowTrackSegment = (index: number) => narrowTrackSegments.value.includes(index)

onMounted(() => {
  // 仅老内核（不支持 @container / container-type）启用，见上方说明。
  if (
    typeof ResizeObserver === 'undefined' ||
    typeof CSS === 'undefined' ||
    typeof CSS.supports !== 'function' ||
    CSS.supports('container-type', 'inline-size')
  ) {
    return
  }

  trackObserver = new ResizeObserver(() => syncTrackLabelVisibility())
  if (trackEl.value) trackObserver.observe(trackEl.value)
  syncTrackLabelVisibility()
})

// 段数 / 占比 / 合计变化时重算：轨道自身尺寸不变的情况下 ResizeObserver 不会触发。
// 监听 segmentFlexPercents 而不是 normalizedSegments —— 色块宽度由它决定，
// 且它同时覆盖 `total` 变化（normalizedSegments 不变但总分母变了）的情况。
watch(segmentFlexPercents, () => {
  if (!trackObserver) return
  void nextTick(syncTrackLabelVisibility)
})

onBeforeUnmount(() => {
  trackObserver?.disconnect()
  trackObserver = null
})
</script>

<template>
  <figure class="dashboard-status-rail" :class="`is-${resolvedState}`" :aria-busy="resolvedState === 'loading'">
    <template v-if="resolvedState === 'ready'">
      <div
        ref="trackEl"
        class="dashboard-status-rail__track"
        :class="{
          'has-segment-gap': segmentGap > 0,
          'uses-blended-gradient': usesBlendedTrack,
        }"
        role="img"
        :aria-label="railSummary"
        :style="{
          height: `${trackHeight}px`,
          gap: segmentGap > 0 ? `${segmentGap}px` : undefined,
          padding: segmentGap > 0 ? `${Math.max(2, Math.round(segmentGap / 2))}px` : undefined,
          background: trackGradient,
        }"
      >
        <span
          v-for="(segment, index) in normalizedSegments"
          :key="segment.key ?? `${segment.label}-${index}`"
          class="dashboard-status-rail__segment"
          :class="[
            `is-${segment.status}`,
            {
              'has-custom-color': Boolean(segment.color),
              'has-track-label': showTrackPercent && segment.value > 0,
              'has-segment-tooltip': showSegmentTooltip && segment.value > 0,
              // 仅供老内核使用：现代内核走 @container，这个类永远不会被加上。
              'is-narrow-track':
                showTrackPercent && segment.value > 0 && isNarrowTrackSegment(index),
            },
          ]"
          :style="segmentStyle(segment, index)"
          :title="showSegmentTooltip ? undefined : `${segment.label} ${segment.value}，${integerPercentOf(segment.value)}%`"
          :tabindex="showSegmentTooltip && segment.value > 0 ? -1 : undefined"
          :aria-label="showSegmentTooltip && segment.value > 0 ? segmentTooltipText(segment) : undefined"
          :aria-hidden="showSegmentTooltip ? undefined : true"
        >
          <span
            v-if="showTrackPercent && segment.value > 0"
            class="dashboard-status-rail__segment-label"
          >
            {{ integerPercentOf(segment.value) }}%
          </span>
          <span
            v-if="showSegmentTooltip && segment.value > 0"
            class="dashboard-status-rail__segment-tooltip"
            role="tooltip"
          >
            {{ segmentTooltipText(segment) }}
          </span>
        </span>
      </div>

      <figcaption v-if="showLegend" class="dashboard-status-rail__legend">
        <span
          v-for="(segment, index) in normalizedSegments"
          :key="`legend-${segment.key ?? `${segment.label}-${index}`}`"
          class="dashboard-status-rail__legend-item"
          :class="[`is-${segment.status}`, { 'has-custom-color': Boolean(segment.color) }]"
          :style="segment.color ? { '--dashboard-status-color': segment.color } : undefined"
          :aria-label="`${segment.label}：${segment.value}${segment.unit ? ` ${segment.unit}` : ''}，状态：${statusLabels[segment.status]}`"
        >
          <span class="dashboard-status-rail__dot" aria-hidden="true" />
          <span class="dashboard-status-rail__label">{{ segment.label }}</span>
          <strong>{{ segment.value }}</strong>
          <span v-if="segment.unit" class="dashboard-status-rail__unit">{{ segment.unit }}</span>
          <span v-if="showPercent" class="dashboard-status-rail__percent">{{ percentageOf(segment.value) }}%</span>
        </span>
      </figcaption>
    </template>

    <template v-else-if="resolvedState === 'loading'">
      <span class="dashboard-sr-only" role="status" aria-live="polite">{{ stateCopy.label }}</span>
      <div class="dashboard-status-rail__loading" aria-hidden="true">
        <span />
        <span />
        <span />
      </div>
    </template>

    <slot v-else :name="resolvedState" :label="stateCopy.label" :message="stateCopy.message">
      <figcaption
        class="dashboard-status-rail__state"
        :role="resolvedState === 'error' ? 'alert' : 'status'"
        :aria-live="resolvedState === 'error' ? 'assertive' : 'polite'"
      >
        <strong>{{ stateCopy.label }}</strong>
        <span>{{ stateCopy.message }}</span>
      </figcaption>
    </slot>
  </figure>
</template>

<style scoped>
.dashboard-status-rail {
  /* R30 立体感：色块「受光面」渐变，叠在状态本色之上（顶部高光 → 中段本色 → 底部暗边）。
     定义在根节点上，调用方 `:deep()` 覆盖配色时可复用同一变量，避免两处漂移。
     chrome70 处理：只用静态 rgba，不写 color-mix() —— 老内核遇到渐变里的 color-mix
     会整条声明失效（本项目已有同类事故记录），静态 rgba 无需 @supports 降级。 */
  --dashboard-status-rail-sheen: linear-gradient(
    180deg,
    rgba(255, 255, 255, 0.42) 0%,
    rgba(255, 255, 255, 0.08) 45%,
    rgba(2, 8, 20, 0.34) 100%
  );
  width: 100%;
  min-width: 0;
  min-height: 0;
  margin: 0;
  color: var(--text-primary);
}

.dashboard-status-rail__track {
  display: flex;
  width: 100%;
  height: 12px;
  min-width: 0;
  overflow: hidden;
  border: 1px solid var(--border-color);
  border-radius: 999px;
  /* R30 立体感（凹槽）：顶部一道内高光 + 底部一道内暗边，
     让色块看起来嵌在导轨里而不是平贴上去。静态 rgba，chrome70 直接支持。 */
  box-shadow:
    inset 0 1px 0 rgba(255, 255, 255, 0.14),
    inset 0 -1px 0 rgba(2, 8, 20, 0.55);
  background: var(--secondary-bg);
}

.dashboard-status-rail__segment {
  --dashboard-status-color: var(--accent-blue);
  /* 段内百分比墨迹色；调用方可用 `segment.ink` 覆盖（见接口注释）。
     默认值与 `.dashboard-status-rail__segment-label` 原写死的 rgba 等色，
     未传 ink 的看板渲染逐像素不变。 */
  --dashboard-status-ink: rgba(2, 8, 20, 0.9);
  flex-grow: 0;
  flex-shrink: 0;
  min-width: 4px;
  height: 100%;
  /* R30 立体感（凸起色块）：受光渐变叠在本色之上；相邻色块之间留一道暗缝提高区分度。 */
  background: var(--dashboard-status-rail-sheen), var(--dashboard-status-color);
  box-shadow: inset 0 0 0 1px rgba(2, 8, 20, 0.24);
}

.dashboard-status-rail__segment.has-track-label,
.dashboard-status-rail__segment.has-segment-tooltip {
  position: relative;
}

.dashboard-status-rail__segment.has-track-label {
  container-type: inline-size;
  display: flex;
  align-items: center;
  justify-content: center;
  overflow: hidden;
}

.dashboard-status-rail__segment.has-segment-tooltip.has-track-label {
  overflow: visible;
}

.dashboard-status-rail__segment.has-segment-tooltip:not(.has-track-label) {
  display: block;
  overflow: visible;
}

.dashboard-status-rail__segment-label {
  color: var(--dashboard-status-ink);
  font-size: 10px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  line-height: 1;
  pointer-events: none;
  text-shadow:
    0 0 4px rgba(255, 255, 255, 0.92),
    0 1px 1px rgba(255, 255, 255, 0.55);
  user-select: none;
  white-space: nowrap;
}

.dashboard-status-rail__segment-tooltip {
  position: absolute;
  z-index: 4;
  bottom: calc(100% + 8px);
  left: 50%;
  padding: 6px 10px;
  border: 1px solid color-mix(in srgb, var(--accent-cyan) 45%, transparent);
  border-radius: 6px;
  background: rgba(4, 18, 36, 0.96);
  box-shadow: 0 8px 20px rgba(0, 0, 0, 0.38);
  color: #f4f8ff;
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  font-weight: 600;
  line-height: 1.35;
  opacity: 0;
  visibility: hidden;
  pointer-events: none;
  transform: translateX(-50%) translateY(4px);
  transition:
    opacity 0.16s ease,
    transform 0.16s ease;
  white-space: nowrap;
}

.dashboard-status-rail__segment-tooltip::after {
  position: absolute;
  top: 100%;
  left: 50%;
  width: 8px;
  height: 8px;
  border-right: 1px solid color-mix(in srgb, var(--accent-cyan) 45%, transparent);
  border-bottom: 1px solid color-mix(in srgb, var(--accent-cyan) 45%, transparent);
  background: rgba(4, 18, 36, 0.96);
  transform: translate(-50%, -4px) rotate(45deg);
  content: '';
}

.dashboard-status-rail__segment.has-segment-tooltip:hover,
.dashboard-status-rail__segment.has-segment-tooltip:focus-visible {
  z-index: 3;
  filter: brightness(1.06);
}

.dashboard-status-rail__segment.has-segment-tooltip:hover .dashboard-status-rail__segment-tooltip,
.dashboard-status-rail__segment.has-segment-tooltip:focus-visible .dashboard-status-rail__segment-tooltip {
  opacity: 1;
  visibility: visible;
  transform: translateX(-50%) translateY(0);
}

@container (max-width: 36px) {
  .dashboard-status-rail__segment-label {
    display: none;
  }
}

/* ── chrome70：@container 需要 Chrome 105，老内核会把整块规则丢弃 ────────────
   上面的 @container 断点**保留**，供现代内核同步求值 —— 现代渲染因此与改动前逐位一致
   （容器查询在样式/布局期同步生效，而 ResizeObserver 回调在布局之后，改用类切换会在
   缩放过程中产生一帧滞后，那本身就是可观察的渲染差异）。
   本分支的判据 `not (container-type: inline-size)` 在现代内核上**恒为假**，
   所以下面这条规则对现代内核不可能有任何作用；老内核则由脚本侧同一判据
   （`CSS.supports('container-type', 'inline-size')`）驱动 ResizeObserver 切换类名。
   `container-type: inline-size` 声明保留在上方 .has-track-label 上：现代内核依赖它建立的
   inline-size containment 维持既有布局，删掉会有不可验证的位移。 */
@supports not (container-type: inline-size) {
  .dashboard-status-rail__segment.has-track-label.is-narrow-track .dashboard-status-rail__segment-label {
    display: none;
  }
}

.dashboard-status-rail__segment.has-custom-color {
  filter: none;
  opacity: 1;
}

.dashboard-status-rail__track.has-segment-gap {
  overflow: hidden;
  background: color-mix(in srgb, var(--secondary-bg) 55%, #020617);
}

.dashboard-status-rail__track.has-segment-gap .dashboard-status-rail__segment {
  min-width: 6px;
  border-radius: 4px;
}

.dashboard-status-rail__track.uses-blended-gradient {
  display: flex;
}

.dashboard-status-rail__track.uses-blended-gradient .dashboard-status-rail__segment {
  background: transparent;
  box-shadow: none;
}

.dashboard-status-rail__segment.is-normal,
.dashboard-status-rail__legend-item.is-normal {
  --dashboard-status-color: var(--accent-green);
}

.dashboard-status-rail__segment.is-warning,
.dashboard-status-rail__legend-item.is-warning {
  --dashboard-status-color: var(--accent-orange);
}

.dashboard-status-rail__segment.is-abnormal,
.dashboard-status-rail__legend-item.is-abnormal {
  --dashboard-status-color: var(--accent-red);
}

.dashboard-status-rail__legend {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-md) var(--space-xl);
  min-width: 0;
  margin-top: var(--space-md);
  color: var(--text-secondary);
  font-size: 13px;
  line-height: 1.35;
}

.dashboard-status-rail__legend-item {
  --dashboard-status-color: var(--accent-blue);
  display: inline-flex;
  align-items: baseline;
  /* R30-1：图例标签要能换行，条目自身也允许折行，避免窄屏下被压扁。 */
  flex-wrap: wrap;
  gap: var(--space-xs);
  min-width: 0;
  font-variant-numeric: tabular-nums;
}

.dashboard-status-rail__dot {
  align-self: center;
  flex: 0 0 7px;
  width: 7px;
  height: 7px;
  margin-inline-end: 2px;
  border-radius: 50%;
  background: var(--dashboard-status-color);
}

.dashboard-status-rail__label {
  min-width: 0;
  color: var(--text-secondary);
  /* R30-1：状态标签由「nowrap + 省略号」改为可换行 —— 空间不足时换行展示，
     不再截断成省略号（这是图例标签，不是表格单元格）。 */
  overflow-wrap: break-word;
  white-space: normal;
}

.dashboard-status-rail__legend strong {
  color: var(--dashboard-status-color);
  font-size: 14px;
  font-weight: 700;
}

.dashboard-status-rail__legend-item.has-custom-color strong {
  color: var(--dashboard-status-color);
}

.dashboard-status-rail__unit,
.dashboard-status-rail__percent {
  color: var(--text-muted);
}

.dashboard-status-rail__percent {
  min-width: 3.5ch;
  color: color-mix(in srgb, var(--dashboard-status-color) 82%, var(--text-muted));
  font-size: 12px;
  font-weight: 600;
  text-align: end;
}

.dashboard-status-rail__loading {
  display: flex;
  width: 100%;
  height: 12px;
  overflow: hidden;
  border: 1px solid var(--border-color);
  border-radius: 999px;
  background: var(--secondary-bg);
}

.dashboard-status-rail__loading span {
  flex: 1;
  background: var(--ui-skeleton-base);
  animation: dashboard-status-rail-pulse 1.4s ease-in-out infinite;
}

.dashboard-status-rail__loading span:nth-child(2) {
  background: var(--ui-skeleton-highlight);
  animation-delay: 160ms;
}

.dashboard-status-rail__loading span:nth-child(3) {
  animation-delay: 320ms;
}

.dashboard-status-rail__state {
  display: flex;
  min-width: 0;
  min-height: 44px;
  align-items: center;
  justify-content: center;
  gap: var(--space-md);
  color: var(--text-secondary);
  font-size: 13px;
  line-height: 1.4;
  text-align: center;
}

.dashboard-status-rail__state strong {
  color: var(--text-primary);
  font-size: 14px;
}

.dashboard-status-rail.is-error .dashboard-status-rail__state strong {
  color: var(--accent-red);
}

@keyframes dashboard-status-rail-pulse {
  50% {
    opacity: 0.38;
  }
}

@media (prefers-reduced-motion: reduce) {
  .dashboard-status-rail__loading span {
    animation: none;
  }
}
</style>
