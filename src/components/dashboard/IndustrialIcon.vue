<script setup lang="ts">
import { computed } from 'vue'
import { dashboardIconMap } from '@/config/dashboardIcons'
import type { DashboardIconName } from '@/config/dashboardIcons'

export type IndustrialIconTone = 'default' | 'primary' | 'info' | 'success' | 'warning' | 'danger' | 'muted'

const props = withDefaults(
  defineProps<{
    name: DashboardIconName
    size?: number | string
    stroke?: number | string
    label?: string
    decorative?: boolean
    tone?: IndustrialIconTone
  }>(),
  {
    size: 18,
    stroke: 1.8,
    label: '',
    decorative: false,
    tone: 'default',
  },
)

const iconComponent = computed(() => dashboardIconMap[props.name])
const normalizedStroke = computed(() => String(props.stroke))
const accessibleLabel = computed(() => props.label.trim())
const isHiddenFromAssistiveTechnology = computed(() => props.decorative || accessibleLabel.value.length === 0)
</script>

<template>
  <component
    :is="iconComponent"
    class="industrial-icon"
    :class="`is-${tone}`"
    :size="size"
    :stroke="normalizedStroke"
    :role="isHiddenFromAssistiveTechnology ? undefined : 'img'"
    :aria-label="isHiddenFromAssistiveTechnology ? undefined : accessibleLabel"
    :aria-hidden="isHiddenFromAssistiveTechnology ? 'true' : undefined"
    focusable="false"
  />
</template>

<style scoped>
.industrial-icon {
  display: inline-block;
  flex: 0 0 auto;
  color: currentColor;
  line-height: 1;
  vertical-align: middle;
}

.industrial-icon.is-primary {
  color: var(--accent-blue);
}

.industrial-icon.is-info {
  color: var(--accent-cyan);
}

.industrial-icon.is-success {
  color: var(--accent-green);
}

.industrial-icon.is-warning {
  color: var(--accent-orange);
}

.industrial-icon.is-danger {
  color: var(--accent-red);
}

.industrial-icon.is-muted {
  color: var(--text-muted);
}
</style>
