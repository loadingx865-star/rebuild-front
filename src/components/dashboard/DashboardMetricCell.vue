<script lang="ts">
export type DashboardMetricStatus = 'neutral' | 'normal' | 'warning' | 'abnormal'
export type DashboardMetricTrend = 'up' | 'down' | 'flat'
export type DashboardMetricState = 'ready' | 'loading' | 'empty' | 'error'
export type DashboardMetricAlign = 'start' | 'center' | 'end'
</script>

<script setup lang="ts">
import { computed } from 'vue'

const props = withDefaults(
  defineProps<{
    value?: string | number | null
    label?: string
    unit?: string
    status?: DashboardMetricStatus
    delta?: string | number | null
    trend?: DashboardMetricTrend
    progress?: number
    hint?: string
    state?: DashboardMetricState
    align?: DashboardMetricAlign
    compact?: boolean
    ariaLabel?: string
    loadingLabel?: string
    emptyLabel?: string
    errorLabel?: string
  }>(),
  {
    value: null,
    label: '',
    unit: '',
    status: 'neutral',
    delta: null,
    trend: undefined,
    progress: undefined,
    hint: '',
    state: 'ready',
    align: 'end',
    compact: false,
    ariaLabel: '',
    loadingLabel: '指标加载中',
    emptyLabel: '暂无数据',
    errorLabel: '指标加载失败',
  },
)

const statusLabels: Record<DashboardMetricStatus, string> = {
  neutral: '信息',
  normal: '正常',
  warning: '预警',
  abnormal: '异常',
}

const trendLabels: Record<DashboardMetricTrend, string> = {
  up: '上升',
  down: '下降',
  flat: '持平',
}

const trendSymbols: Record<DashboardMetricTrend, string> = {
  up: '↑',
  down: '↓',
  flat: '→',
}

const hasValue = computed(() => props.value !== null && props.value !== undefined && props.value !== '')
const resolvedState = computed<DashboardMetricState>(() =>
  props.state === 'ready' && !hasValue.value ? 'empty' : props.state,
)

const normalizedProgress = computed(() => {
  if (props.progress === undefined || !Number.isFinite(props.progress)) return undefined
  return Math.min(100, Math.max(0, props.progress))
})

const resolvedAriaLabel = computed(() => {
  if (props.ariaLabel) return props.ariaLabel
  if (resolvedState.value === 'loading') return props.loadingLabel
  if (resolvedState.value === 'error') return props.errorLabel
  if (resolvedState.value === 'empty') return `${props.label ? `${props.label}：` : ''}${props.emptyLabel}`

  const label = props.label ? `${props.label}：` : ''
  const unit = props.unit ? ` ${props.unit}` : ''
  const status = `，状态：${statusLabels[props.status]}`
  const trend = props.trend ? `，趋势：${trendLabels[props.trend]}` : ''
  const delta = props.delta !== null && props.delta !== undefined ? `，变化：${props.delta}` : ''
  const progress = normalizedProgress.value !== undefined ? `，进度：${normalizedProgress.value}%` : ''
  const hint = props.hint ? `，${props.hint}` : ''

  return `${label}${props.value}${unit}${status}${trend}${delta}${progress}${hint}`
})
</script>

<template>
  <div
    class="dashboard-metric-cell"
    :class="[`is-${status}`, `is-${align}`, `is-${resolvedState}`, { 'is-compact': compact }]"
    :aria-label="resolvedAriaLabel"
    :aria-busy="resolvedState === 'loading'"
    :title="hint || undefined"
  >
    <template v-if="resolvedState === 'ready'">
      <span v-if="$slots.leading" class="dashboard-metric-cell__leading" aria-hidden="true">
        <slot name="leading" />
      </span>

      <span class="dashboard-metric-cell__content">
        <span v-if="label" class="dashboard-metric-cell__label">{{ label }}</span>
        <span class="dashboard-metric-cell__metric">
          <slot name="value" :value="value">
            <strong>{{ value }}</strong>
          </slot>
          <span v-if="unit" class="dashboard-metric-cell__unit">{{ unit }}</span>
        </span>
        <span v-if="trend || (delta !== null && delta !== undefined)" class="dashboard-metric-cell__change">
          <span v-if="trend" class="dashboard-metric-cell__trend" aria-hidden="true">
            {{ trendSymbols[trend] }}
          </span>
          <span v-if="delta !== null && delta !== undefined">{{ delta }}</span>
        </span>
        <span v-if="hint" class="dashboard-metric-cell__hint">{{ hint }}</span>
        <span
          v-if="normalizedProgress !== undefined"
          class="dashboard-metric-cell__progress"
          role="progressbar"
          :aria-label="`${label || '指标'}进度`"
          aria-valuemin="0"
          aria-valuemax="100"
          :aria-valuenow="normalizedProgress"
        >
          <span :style="{ width: `${normalizedProgress}%` }" />
        </span>
      </span>

      <span v-if="$slots.trailing" class="dashboard-metric-cell__trailing">
        <slot name="trailing" />
      </span>
    </template>

    <template v-else-if="resolvedState === 'loading'">
      <span class="dashboard-metric-cell__skeleton" aria-hidden="true" />
      <span class="dashboard-sr-only" role="status" aria-live="polite">{{ loadingLabel }}</span>
    </template>

    <slot v-else :name="resolvedState" :label="resolvedState === 'error' ? errorLabel : emptyLabel">
      <span
        class="dashboard-metric-cell__state"
        :role="resolvedState === 'error' ? 'alert' : 'status'"
        :aria-live="resolvedState === 'error' ? 'assertive' : 'polite'"
      >
        {{ resolvedState === 'error' ? errorLabel : '—' }}
      </span>
    </slot>
  </div>
</template>

<style scoped>
.dashboard-metric-cell {
  --dashboard-metric-color: var(--text-primary);
  display: flex;
  width: 100%;
  min-width: 0;
  min-height: 34px;
  align-items: center;
  justify-content: flex-end;
  gap: var(--space-sm);
  color: var(--text-primary);
  font-variant-numeric: tabular-nums;
}

.dashboard-metric-cell.is-start {
  justify-content: flex-start;
  text-align: start;
}

.dashboard-metric-cell.is-center {
  justify-content: center;
  text-align: center;
}

.dashboard-metric-cell.is-end {
  justify-content: flex-end;
  text-align: end;
}

.dashboard-metric-cell.is-normal {
  --dashboard-metric-color: var(--accent-green);
}

.dashboard-metric-cell.is-warning {
  --dashboard-metric-color: var(--accent-orange);
}

.dashboard-metric-cell.is-abnormal {
  --dashboard-metric-color: var(--accent-red);
}

.dashboard-metric-cell__leading,
.dashboard-metric-cell__trailing {
  display: inline-grid;
  flex: 0 0 auto;
  place-items: center;
  color: var(--dashboard-metric-color);
}

.dashboard-metric-cell__leading :deep(svg),
.dashboard-metric-cell__trailing :deep(svg) {
  width: 18px;
  height: 18px;
  stroke-width: 1.8;
}

.dashboard-metric-cell__content {
  display: inline-flex;
  flex-wrap: wrap;
  align-items: baseline;
  justify-content: inherit;
  gap: 2px var(--space-xs);
  min-width: 0;
}

.dashboard-metric-cell__label {
  flex: 0 0 100%;
  overflow: hidden;
  color: var(--text-secondary);
  font-size: 13px;
  line-height: 1.3;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dashboard-metric-cell__metric {
  display: inline-flex;
  min-width: 0;
  align-items: baseline;
  gap: var(--space-xs);
  color: var(--dashboard-metric-color);
}

.dashboard-metric-cell__metric strong {
  min-width: 0;
  overflow: hidden;
  font-size: 15px;
  line-height: 1.25;
  font-weight: 700;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dashboard-metric-cell.is-compact .dashboard-metric-cell__metric strong {
  font-size: 14px;
}

.dashboard-metric-cell__unit,
.dashboard-metric-cell__change,
.dashboard-metric-cell__hint {
  color: var(--text-secondary);
  font-size: 13px;
  line-height: 1.3;
}

.dashboard-metric-cell__change {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  color: var(--dashboard-metric-color);
}

.dashboard-metric-cell__trend {
  font-weight: 700;
}

.dashboard-metric-cell__hint {
  flex: 0 0 100%;
  overflow: hidden;
  color: var(--text-muted);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dashboard-metric-cell__progress {
  flex: 0 0 100%;
  height: 4px;
  overflow: hidden;
  border-radius: 999px;
  background: var(--secondary-bg);
}

.dashboard-metric-cell__progress > span {
  display: block;
  height: 100%;
  border-radius: inherit;
  background: var(--dashboard-metric-color);
}

.dashboard-metric-cell__skeleton {
  display: block;
  width: min(72%, 112px);
  height: 14px;
  border-radius: var(--radius-control);
  background: var(--ui-skeleton-highlight);
  animation: dashboard-metric-cell-pulse 1.4s ease-in-out infinite;
}

.dashboard-metric-cell__state {
  color: var(--text-muted);
  font-size: 14px;
  line-height: 1.35;
}

.dashboard-metric-cell.is-error .dashboard-metric-cell__state {
  color: var(--accent-red);
}

@keyframes dashboard-metric-cell-pulse {
  50% {
    opacity: 0.36;
  }
}

@media (prefers-reduced-motion: reduce) {
  .dashboard-metric-cell__skeleton {
    animation: none;
  }
}
</style>
