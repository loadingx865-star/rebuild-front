<script lang="ts">
export type DashboardChartFrameState = 'ready' | 'loading' | 'empty' | 'error'
export type DashboardChartFrameSurface = 'plain' | 'panel'
</script>

<script setup lang="ts">
import { computed, useId } from 'vue'

const props = withDefaults(
  defineProps<{
    title: string
    titleTooltip?: boolean
    description?: string
    unit?: string
    updatedAt?: string
    state?: DashboardChartFrameState
    surface?: DashboardChartFrameSurface
    compact?: boolean
    ariaLabel?: string
    loadingLabel?: string
    emptyLabel?: string
    errorLabel?: string
    stateMessage?: string
  }>(),
  {
    titleTooltip: false,
    description: '',
    unit: '',
    updatedAt: '',
    state: 'ready',
    surface: 'plain',
    compact: false,
    ariaLabel: '',
    loadingLabel: '图表加载中',
    emptyLabel: '暂无图表数据',
    errorLabel: '图表加载失败',
    stateMessage: '',
  },
)

const headingId = `dashboard-chart-frame-${useId()}`
const descriptionId = `${headingId}-description`

const stateCopy = computed(() => {
  if (props.state === 'loading') {
    return {
      label: props.loadingLabel,
      message: props.stateMessage || '正在获取最新数据，请稍候',
    }
  }

  if (props.state === 'error') {
    return {
      label: props.errorLabel,
      message: props.stateMessage || '请稍后重试或联系系统管理员',
    }
  }

  return {
    label: props.emptyLabel,
    message: props.stateMessage || '当前筛选条件下没有可展示的数据',
  }
})
</script>

<template>
  <figure
    class="dashboard-chart-frame"
    :class="[`is-${surface}`, { 'is-compact': compact, [`is-${state}`]: state !== 'ready' }]"
    :aria-busy="state === 'loading'"
    :aria-label="ariaLabel || undefined"
    :aria-labelledby="ariaLabel ? undefined : headingId"
    :aria-describedby="description ? descriptionId : undefined"
  >
    <figcaption class="dashboard-chart-frame__caption">
      <div class="dashboard-chart-frame__identity">
        <span v-if="$slots.icon" class="dashboard-chart-frame__icon" aria-hidden="true">
          <slot name="icon" />
        </span>
        <span class="dashboard-chart-frame__heading">
          <span :id="headingId" class="dashboard-chart-frame__title" :title="titleTooltip ? title : undefined">{{ title }}</span>
          <span v-if="description" :id="descriptionId" class="dashboard-chart-frame__description">
            {{ description }}
          </span>
        </span>
      </div>

      <div v-if="$slots.summary || unit || updatedAt" class="dashboard-chart-frame__meta">
        <slot name="summary" />
        <span v-if="unit" class="dashboard-chart-frame__unit">单位：{{ unit }}</span>
        <span v-if="updatedAt" class="dashboard-chart-frame__updated">更新：{{ updatedAt }}</span>
      </div>

      <div v-if="$slots.actions" class="dashboard-chart-frame__actions">
        <slot name="actions" />
      </div>
    </figcaption>

    <div v-if="$slots.legend && state === 'ready'" class="dashboard-chart-frame__legend">
      <slot name="legend" />
    </div>

    <div class="dashboard-chart-frame__body">
      <slot v-if="state === 'ready'" />
      <slot v-else :name="state" :label="stateCopy.label" :message="stateCopy.message">
        <div
          class="dashboard-chart-frame__state"
          :class="`is-${state}`"
          :role="state === 'error' ? 'alert' : 'status'"
          :aria-live="state === 'error' ? 'assertive' : 'polite'"
        >
          <div v-if="state === 'loading'" class="dashboard-chart-frame__skeleton" aria-hidden="true">
            <span />
            <span />
            <span />
          </div>
          <span v-else class="dashboard-chart-frame__state-symbol" aria-hidden="true">
            {{ state === 'error' ? '!' : '—' }}
          </span>
          <span class="dashboard-chart-frame__state-copy">
            <strong>{{ stateCopy.label }}</strong>
            <span>{{ stateCopy.message }}</span>
          </span>
        </div>
      </slot>
    </div>

    <footer v-if="$slots.footer && state === 'ready'" class="dashboard-chart-frame__footer">
      <slot name="footer" />
    </footer>
  </figure>
</template>

<style scoped>
.dashboard-chart-frame {
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
  margin: 0;
  display: flex;
  flex-direction: column;
  color: var(--text-primary);
}

.dashboard-chart-frame.is-panel {
  padding: var(--space-xl);
  border: 1px solid var(--border-color);
  border-radius: var(--radius-card);
  background: var(--card-bg-solid);
}

.dashboard-chart-frame.is-panel.is-compact {
  padding: var(--space-lg);
}

.dashboard-chart-frame__caption {
  display: flex;
  flex: 0 0 auto;
  align-items: flex-start;
  gap: var(--space-lg);
  min-width: 0;
  padding-bottom: var(--space-md);
  border-bottom: 1px solid var(--border-color);
}

.dashboard-chart-frame__identity {
  display: flex;
  flex: 1 1 auto;
  align-items: flex-start;
  gap: var(--space-md);
  min-width: 0;
}

.dashboard-chart-frame__icon {
  display: inline-grid;
  flex: 0 0 20px;
  width: 20px;
  height: 20px;
  place-items: center;
  color: var(--accent-cyan);
}

.dashboard-chart-frame__icon :deep(svg) {
  width: 20px;
  height: 20px;
  stroke-width: 1.8;
}

.dashboard-chart-frame__heading {
  display: grid;
  min-width: 0;
  gap: 2px;
}

.dashboard-chart-frame__title {
  min-width: 0;
  overflow: hidden;
  color: var(--text-primary);
  font-size: 14px;
  line-height: 1.35;
  font-weight: 700;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dashboard-chart-frame__description {
  min-width: 0;
  overflow: hidden;
  color: var(--text-secondary);
  font-size: 13px;
  line-height: 1.5;
  font-weight: 400;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dashboard-chart-frame__meta {
  display: flex;
  flex: 0 1 auto;
  align-items: center;
  justify-content: flex-end;
  gap: var(--space-lg);
  min-width: 0;
  color: var(--text-secondary);
  font-size: 12px;
  line-height: 1.35;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}

.dashboard-chart-frame__unit,
.dashboard-chart-frame__updated {
  white-space: nowrap;
}

.dashboard-chart-frame__actions {
  display: flex;
  flex: 0 0 auto;
  align-items: center;
  gap: var(--space-sm);
  min-width: 0;
}

.dashboard-chart-frame__legend {
  display: flex;
  flex: 0 0 auto;
  align-items: center;
  justify-content: center;
  min-width: 0;
  padding: 2px 0 4px;
}

.dashboard-chart-frame__actions :deep(:is(a, button, input, select, textarea, [tabindex])):focus-visible {
  outline: 2px solid var(--ui-focus-ring);
  outline-offset: 2px;
}

.dashboard-chart-frame__body {
  position: relative;
  display: flex;
  flex: 1 1 auto;
  min-width: 0;
  min-height: 0;
  padding-top: var(--space-lg);
  overflow: hidden;
}

.dashboard-chart-frame__body > :deep(*) {
  min-width: 0;
  min-height: 0;
  max-width: 100%;
}

.dashboard-chart-frame__state {
  display: flex;
  flex: 1;
  align-items: center;
  justify-content: center;
  gap: var(--space-lg);
  min-width: 0;
  min-height: 96px;
  padding: var(--space-xl);
  color: var(--text-secondary);
  text-align: left;
}

.dashboard-chart-frame__state-symbol {
  display: inline-grid;
  flex: 0 0 28px;
  width: 28px;
  height: 28px;
  place-items: center;
  border: 1px solid currentColor;
  border-radius: 50%;
  color: var(--text-muted);
  font-size: 16px;
  line-height: 1;
  font-weight: 700;
}

.dashboard-chart-frame__state.is-error .dashboard-chart-frame__state-symbol,
.dashboard-chart-frame__state.is-error strong {
  color: var(--accent-red);
}

.dashboard-chart-frame__state-copy {
  display: grid;
  min-width: 0;
  gap: 3px;
}

.dashboard-chart-frame__state-copy strong {
  color: var(--text-primary);
  font-size: 14px;
  line-height: 1.35;
}

.dashboard-chart-frame__state-copy span {
  color: var(--text-secondary);
  font-size: 13px;
  line-height: 1.45;
}

.dashboard-chart-frame__skeleton {
  display: flex;
  width: min(42%, 240px);
  height: 72px;
  align-items: flex-end;
  gap: var(--space-md);
  opacity: 0.78;
}

.dashboard-chart-frame__skeleton span {
  flex: 1;
  min-width: 8px;
  border-radius: var(--radius-control) var(--radius-control) 0 0;
  background: var(--ui-skeleton-highlight);
  animation: dashboard-chart-frame-pulse 1.4s ease-in-out infinite;
}

.dashboard-chart-frame__skeleton span:nth-child(1) {
  height: 42%;
}

.dashboard-chart-frame__skeleton span:nth-child(2) {
  height: 78%;
  animation-delay: 120ms;
}

.dashboard-chart-frame__skeleton span:nth-child(3) {
  height: 58%;
  animation-delay: 240ms;
}

.dashboard-chart-frame__footer {
  display: flex;
  flex: 0 0 auto;
  align-items: center;
  min-width: 0;
  padding-top: var(--space-md);
  border-top: 1px solid var(--border-color);
  color: var(--text-secondary);
  font-size: 13px;
  line-height: 1.4;
}

@keyframes dashboard-chart-frame-pulse {
  50% {
    opacity: 0.36;
  }
}

@media (prefers-reduced-motion: reduce) {
  .dashboard-chart-frame__skeleton span {
    animation: none;
  }
}
</style>
