<script setup lang="ts">
/**
 * HMI-线体看板
 *
 * 使用“线体看板”的统一渲染器，固定为示例客户单一 HMI 看板；制程段决定布局，
 * 线体仅决定当前数据范围，不再通过制程段 + 线体切换不同看板入口。
 * 该页面替代原有独立 HMI 实现，避免两套线体看板在数据、布局和主题上分叉。
 */
import { computed } from 'vue'
import { useRoute } from 'vue-router'
import type { ActiveScope } from '@/types/auth'
import { resolveDashboardTitle } from '@/config/smtLayoutProfiles'
import { resolveHmiLineDashboardPreviewQuery } from '@/api/hmiLineDashboardPortalSnapshot'
import { readPortalPreviewSession } from '@/utils/portalPreviewSession'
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

const route = useRoute()
const DEFAULT_demoCustomer_CONTEXT = {
  processSection: 'SMT',
  line: '24S04',
} as const

/**
 * 先恢复已确认的 HMI 查询，再交给共享 KBN-01D 数据入口；完整直达链接优先。
 */
const demoCustomerPreviewQuery = computed<Record<string, string>>(() =>
  resolveHmiLineDashboardPreviewQuery({
    routeQuery: route.meta.directDashboard ? route.query : {},
    previewQuery: props.previewQuery,
    session: route.meta.directDashboard ? readPortalPreviewSession() : null,
  }),
)

/**
 * R2 / #2：标题必须跟随制程段，不能恒定显示贴片看板的名字。
 *
 * 之前只用固定字符串覆盖了 SMT 一个制程段，于是选「组装」会显示通用口径的
 * 「组装生产达成看板」而不是 HMI 口径；选其它段也会各自漂移。
 *
 * 两个家族的用语：0926 用户裁定后**统一不带 SMT 前缀**，两个入口在 SMT 制程段都叫
 * 「贴片生产达成看板」（此前通用侧保留 SMT 前缀，已被客户复核推翻）。
 *
 * 制程段 → 两字短名映射（用户已裁定「按筛选的制程段切换前两个字」，此处显式列出，
 * 避免「组装-维修」截前两字后与「组装」重名）：
 *   SMT        → 贴片    → 贴片生产达成看板
 *   TEST       → 板测    → 板测生产达成看板
 *   预组段      → 预组    → 预组生产达成看板
 *   组装        → 组装    → 组装生产达成看板
 *   组装-维修   → 维修    → 维修生产达成看板
 *   二测        → 二测    → 二测生产达成看板
 *   包装        → 包装    → 包装生产达成看板
 */
const HMI_SECTION_TITLE_OVERRIDES: Record<string, string> = {
  SMT: '贴片生产达成看板',
  TEST: '板测生产达成看板',
  预组段: '预组生产达成看板',
  组装: '组装生产达成看板',
  '维修': '维修生产达成看板',
  二测: '二测生产达成看板',
  包装: '包装生产达成看板',
}
const boardTitle = computed(() => {
  const section = demoCustomerPreviewQuery.value.processSection ?? DEFAULT_demoCustomer_CONTEXT.processSection
  return HMI_SECTION_TITLE_OVERRIDES[section] ?? resolveDashboardTitle(section)
})
</script>

<template>
  <SmtProductionPage
    default-process-section="SMT"
    default-line="24S04"
    :fixed-title="boardTitle"
    presentation-variant="demo-hmi"
    container-grid-aligned
    :preview-query="demoCustomerPreviewQuery"
    :preview-scope="previewScope"
  />
</template>
