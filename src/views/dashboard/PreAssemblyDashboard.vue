<script setup lang="ts">
import type { ActiveScope } from '@/types/auth'
import SmtProductionPage from '@/features/smt-production/SmtProductionPage.vue'

withDefaults(defineProps<{
  previewQuery?: Record<string, string>
  previewScope?: ActiveScope
}>(), {
  previewQuery: () => ({}),
  previewScope: () => ({}),
})
</script>

<template>
  <SmtProductionPage
    default-process-section="预组段"
    default-line="22G19"
    :preview-query="previewQuery"
    :preview-scope="previewScope"
  />
</template>