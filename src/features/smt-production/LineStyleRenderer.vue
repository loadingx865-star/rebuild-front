<script setup lang="ts">
import ProductionDashboardRenderer from './ProductionDashboardRenderer.vue'
import type { SmtLineBoardStaticTables } from '@/config/dashboards/smt_production_achievement'
import type { SmtDashboardRouteContext, SmtProductionResponse } from '@/types/smtProduction'

defineProps<{
  response: SmtProductionResponse
  routeContext: SmtDashboardRouteContext
  title: string
  presentationVariant?: 'default' | 'demo-hmi'
  emphasizeText?: boolean
  containerGridAligned?: boolean
  staticLineTables?: SmtLineBoardStaticTables
  sourceUpdatedAt?: string | null
  apiMode?: boolean
  dataStale?: boolean
  /** #25：维修线专属样式开关，由 SmtProductionPage 按线体编码解析后透传。 */
  isRepairLine?: boolean
}>()
</script>

<template>
  <ProductionDashboardRenderer
    :response="response"
    :route-context="routeContext"
    :title="title"
    :presentation-variant="presentationVariant"
    :emphasize-text="emphasizeText"
    style-variant="LINE_STYLE"
    :container-grid-aligned="containerGridAligned"
    :static-line-tables="staticLineTables"
    :source-updated-at="sourceUpdatedAt"
    :api-mode="apiMode"
    :data-stale="dataStale"
    :is-repair-line="isRepairLine"
  />
</template>
