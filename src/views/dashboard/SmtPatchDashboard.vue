<script setup lang="ts">
import type { ActiveScope } from '@/types/auth'
import { smtLineBoardStaticTables } from '@/config/dashboards/smt_production_achievement'
import SmtProductionPage from '@/features/smt-production/SmtProductionPage.vue'

withDefaults(
  defineProps<{
    previewQuery?: Record<string, string>
    previewScope?: ActiveScope
  }>(),
  {
    previewQuery: () => ({}),
    previewScope: () => ({}),
  },
)
</script>

<template>
  <SmtProductionPage
    default-process-section=""
    default-line=""
    emphasize-text
    container-grid-aligned
    :static-line-tables="smtLineBoardStaticTables"
    :preview-query="previewQuery"
    :preview-scope="previewScope"
  />
</template>
