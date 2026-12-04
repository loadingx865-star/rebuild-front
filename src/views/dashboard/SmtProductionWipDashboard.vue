<script setup lang="ts">
import { computed } from 'vue'
import type { ActiveScope } from '@/types/auth'
import { smtLineBoardStaticTables } from '@/config/dashboards/smt_production_achievement'
import SmtProductionPage from '@/features/smt-production/SmtProductionPage.vue'

const props = withDefaults(
  defineProps<{
    previewQuery?: Record<string, string>
    previewScope?: ActiveScope
  }>(),
  {
    previewQuery: () => ({}),
    previewScope: () => ({}),
  },
)

const wipPreviewQuery = computed(() => ({
  ...props.previewQuery,
  a6Variant: 'WIP',
}))
</script>

<template>
  <SmtProductionPage
    default-process-section="SMT"
    default-line="34S06"
    emphasize-text
    container-grid-aligned
    :static-line-tables="smtLineBoardStaticTables"
    :preview-query="wipPreviewQuery"
    :preview-scope="previewScope"
  />
</template>
