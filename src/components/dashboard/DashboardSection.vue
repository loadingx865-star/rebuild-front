<script setup lang="ts">
import { useId } from 'vue'

export type DashboardContentState = 'ready' | 'loading' | 'empty' | 'error'

const props = withDefaults(
  defineProps<{
    title: string
    description?: string
    compact?: boolean
    state?: DashboardContentState
    loadingLabel?: string
    emptyLabel?: string
    errorLabel?: string
    stateMessage?: string
  }>(),
  {
    description: '',
    compact: false,
    state: 'ready',
    loadingLabel: '正在加载',
    emptyLabel: '暂无数据',
    errorLabel: '数据加载失败',
    stateMessage: '',
  },
)

const headingId = `dashboard-section-${useId()}`

const stateCopy = {
  loading: () => ({ label: props.loadingLabel, message: props.stateMessage || '正在获取最新数据，请稍候' }),
  empty: () => ({ label: props.emptyLabel, message: props.stateMessage || '调整筛选条件后重试' }),
  error: () => ({ label: props.errorLabel, message: props.stateMessage || '请稍后重试或联系系统管理员' }),
} as const

const getStateCopy = (state: DashboardContentState) =>
  state === 'ready' ? { label: '', message: '' } : stateCopy[state]()
</script>

<template>
  <section
    class="dashboard-section"
    :class="{ compact, [`is-${state}`]: state !== 'ready' }"
    :aria-busy="state === 'loading'"
    :aria-labelledby="headingId"
    :aria-describedby="description ? `${headingId}-description` : undefined"
  >
    <header class="dashboard-section__header">
      <div class="dashboard-section__heading">
        <span class="dashboard-section__marker" aria-hidden="true" />
        <div>
          <h2 :id="headingId">{{ title }}</h2>
          <p v-if="description" :id="`${headingId}-description`">{{ description }}</p>
        </div>
      </div>
      <div v-if="$slots.actions" class="dashboard-section__actions">
        <slot name="actions" />
      </div>
    </header>
    <div class="dashboard-section__content" :class="{ 'has-state': state !== 'ready' }">
      <slot v-if="state === 'ready'" />
      <slot v-else :name="state">
        <div
          class="dashboard-state"
          :class="`is-${state}`"
          :role="state === 'error' ? 'alert' : 'status'"
          :aria-live="state === 'error' ? 'assertive' : 'polite'"
        >
          <span class="dashboard-state__icon" aria-hidden="true">
            {{ state === 'loading' ? '◌' : state === 'error' ? '!' : '∅' }}
          </span>
          <span class="dashboard-state__copy">
            <strong class="dashboard-state__label">{{ getStateCopy(state).label }}</strong>
            <span class="dashboard-state__message">{{ getStateCopy(state).message }}</span>
          </span>
        </div>
      </slot>
    </div>
  </section>
</template>

<style scoped>
.dashboard-section {
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  padding: 16px;
  border: 1px solid var(--ui-card-border, var(--border-color));
  border-radius: var(--radius-card, 8px);
  background: var(--ui-card-surface, var(--card-bg-solid, rgba(14, 30, 53, 0.92)));
  box-shadow: var(--ui-panel-shadow, var(--shadow-card));
  transition:
    border-color var(--ui-transition, 180ms ease),
    box-shadow var(--ui-transition, 180ms ease);
}

.dashboard-section.compact {
  padding: 12px;
}

.dashboard-section__header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  min-width: 0;
  padding-bottom: 8px;
  border-bottom: 1px solid var(--ui-divider, var(--border-color));
  background: linear-gradient(90deg, rgba(7, 49, 83, 0.3), transparent 62%);
}

.dashboard-section__heading {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  min-width: 0;
}

.dashboard-section__marker {
  width: 3px;
  min-height: 18px;
  margin-top: 1px;
  border-radius: 999px;
  background: linear-gradient(180deg, var(--ui-title-marker, var(--accent-cyan)), var(--accent-blue));
  box-shadow: 0 0 9px color-mix(in srgb, var(--ui-title-marker, var(--accent-cyan)) 42%, transparent);
}

h2,
p {
  margin: 0;
}

h2 {
  min-width: 0;
  color: var(--text-primary);
  font-size: 16px;
  line-height: 1.35;
  font-weight: 700;
  overflow-wrap: anywhere;
  /* text-wrap 是「不认识就忽略」的声明，老内核（Chrome 70）只会丢弃这一行、
     退化为默认换行，不需要也不应该删除——删掉只会让现代浏览器失去平衡换行。 */
  text-wrap: balance;
  text-shadow: 0 0 8px rgba(46, 219, 255, 0.12);
}

p {
  margin-top: 2px;
  color: var(--text-muted);
  font-size: 12px;
  line-height: 1.35;
  overflow-wrap: anywhere;
  /* 同上：保留给现代浏览器，Chrome 70 忽略。 */
  text-wrap: pretty;
}

.dashboard-section__actions {
  flex: 0 0 auto;
  min-width: 0;
}

.dashboard-section__content {
  display: flex;
  flex: 1;
  min-width: 0;
  min-height: 0;
  padding-top: 10px;
  overflow: hidden;
}

.dashboard-section__content.has-state {
  align-items: stretch;
  justify-content: center;
}
.dashboard-section__content > :deep(*) {
  min-width: 0;
  max-width: 100%;
}

.dashboard-section__actions :deep(:is(a, button, input, select, textarea, [tabindex])):focus-visible {
  outline: 2px solid var(--ui-focus-ring, var(--accent-cyan));
  outline-offset: 3px;
  box-shadow: 0 0 0 4px rgba(44, 205, 255, 0.12);
}

.dashboard-state {
  display: grid;
  flex: 1;
  min-width: 0;
  min-height: 72px;
  place-items: center;
  align-content: center;
  gap: 5px;
  padding: 16px;
  border: 1px dashed var(--ui-divider, var(--border-color));
  border-radius: var(--radius-card, 8px);
  background: var(--ui-state-surface, transparent);
  color: var(--text-secondary);
  text-align: center;
  overflow-wrap: anywhere;
}

.dashboard-state__icon {
  display: inline-grid;
  width: 24px;
  height: 24px;
  place-items: center;
  border: 1px solid currentColor;
  border-radius: 50%;
  color: var(--accent-cyan);
  font-size: 14px;
  font-weight: 700;
  line-height: 1;
}

.dashboard-state__copy {
  display: grid;
  min-width: 0;
  gap: 3px;
}

.dashboard-state__label,
.dashboard-state__message {
  min-width: 0;
  overflow-wrap: anywhere;
}

.dashboard-state__label {
  color: var(--text-primary);
  font-size: 13px;
}

.dashboard-state__message {
  color: var(--text-muted);
  font-size: 12px;
  line-height: 1.45;
}

.dashboard-state.is-loading .dashboard-state__icon {
  animation: dashboard-section-pulse 1.1s ease-in-out infinite;
}

.dashboard-state.is-error {
  border-color: color-mix(in srgb, var(--accent-red) 55%, var(--ui-divider, var(--border-color)));
}

.dashboard-state.is-empty .dashboard-state__icon {
  color: var(--text-muted);
}

.dashboard-state.is-error .dashboard-state__icon,
.dashboard-state.is-error .dashboard-state__label {
  color: var(--accent-red);
}

@keyframes dashboard-section-pulse {
  50% {
    opacity: 0.35;
  }
}

@media (prefers-reduced-motion: reduce) {
  .dashboard-section {
    transition: none;
  }

  .dashboard-state.is-loading .dashboard-state__icon {
    animation: none;
  }
}
</style>
