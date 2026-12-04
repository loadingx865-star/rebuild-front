<script setup lang="ts">
defineProps<{
  title: string
}>()
</script>

<template>
  <div class="dashboard-panel-title section-title">
    <span v-if="$slots.icon" class="dashboard-panel-title__icon" aria-hidden="true">
      <slot name="icon" />
    </span>
    <h2 class="dashboard-panel-title__text">{{ title }}</h2>
  </div>
</template>

<style scoped>
.dashboard-panel-title {
  box-sizing: border-box;
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  justify-content: flex-start;
  gap: 8px;
  height: var(--panel-title-height, 36px);
  min-height: var(--panel-title-height, 36px);
  margin: 0 0 10px;
  padding: 0 12px;
  border: 1px solid color-mix(in srgb, var(--refresh-line) 82%, transparent);
  border-radius: 4px;
  background:
    linear-gradient(
      90deg,
      color-mix(in srgb, var(--refresh-blue) 16%, var(--refresh-surface-raised)) 0%,
      color-mix(in srgb, var(--refresh-blue) 7%, var(--refresh-surface-raised)) 100%
    );
  box-shadow: inset 0 1px 0 color-mix(in srgb, var(--text-primary) 6%, transparent);
  color: var(--refresh-ink);
  font-size: 14px;
  font-weight: 700;
  line-height: 1;
}

.dashboard-panel-title__icon {
  display: inline-grid;
  flex: 0 0 18px;
  width: 18px;
  height: 18px;
  place-items: center;
  color: var(--accent-cyan);
}

.dashboard-panel-title__icon :deep(svg) {
  width: 18px;
  height: 18px;
}

.dashboard-panel-title__text {
  margin: 0;
  min-width: 0;
  overflow: hidden;
  font: inherit;
  letter-spacing: 0.02em;
  text-overflow: ellipsis;
  white-space: nowrap;
}
</style>
