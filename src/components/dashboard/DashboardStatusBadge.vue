<script setup lang="ts">
export type DashboardStatus = 'normal' | 'success' | 'warning' | 'danger' | 'muted'

withDefaults(
  defineProps<{
    status: DashboardStatus
    label: string
    announce?: boolean
    title?: string
  }>(),
  {
    announce: false,
    title: '',
  },
)
</script>

<template>
  <span
    class="dashboard-status-badge"
    :class="`is-${status}`"
    :title="title || label"
    :aria-label="label"
    :role="announce ? 'status' : undefined"
    :aria-live="announce ? 'polite' : undefined"
  >
    <span class="dashboard-status-badge__dot" aria-hidden="true" />
    <span class="dashboard-status-badge__label">{{ label }}</span>
  </span>
</template>

<style scoped>
.dashboard-status-badge {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  max-width: 100%;
  min-height: 22px;
  padding: 3px 8px;
  border: 1px solid currentColor;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 600;
  line-height: 1.2;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.dashboard-status-badge__dot {
  width: 6px;
  height: 6px;
  flex: 0 0 auto;
  border-radius: 50%;
  background: currentColor;
  box-shadow: 0 0 0 2px color-mix(in srgb, currentColor 14%, transparent);
}

.dashboard-status-badge.is-normal,
.dashboard-status-badge.is-muted {
  color: var(--text-secondary);
  background: color-mix(in srgb, var(--text-secondary) 8%, transparent);
}
.dashboard-status-badge.is-success {
  color: var(--accent-green);
  background: color-mix(in srgb, var(--accent-green) 12%, transparent);
}
.dashboard-status-badge.is-warning {
  color: var(--accent-orange);
  background: color-mix(in srgb, var(--accent-orange) 12%, transparent);
}
.dashboard-status-badge.is-danger {
  color: var(--accent-red);
  background: color-mix(in srgb, var(--accent-red) 12%, transparent);
}
</style>
