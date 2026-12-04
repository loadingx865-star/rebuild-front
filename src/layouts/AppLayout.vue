<!--
  应用布局组件
  
  职责：提供应用整体布局结构
  
  @module layouts/AppLayout
-->
<script setup lang="ts">
import { computed, defineAsyncComponent, provide, ref } from 'vue'
import { RouterView, useRoute } from 'vue-router'
import ScreenLayout from '@/layouts/ScreenLayout.vue'
import { DASHBOARD_REQUERY_KEY, dashboardQueryKey } from '@/utils/dashboardRequery'
import AppMessage from '@/components/common/AppMessage.vue'

const route = useRoute()
const PortalModal = defineAsyncComponent(() => import('@/views/Portal.vue'))
const dashboardRevision = ref(0)
const reactiveQueryPaths = new Set([
  '/smt-production', '/smt-patch', '/board-test', '/pre-assembly', '/assembly',
  '/assembly-repair', '/final-test', '/packaging', '/smt-production-wip', '/line-body',
])
const dashboardKey = computed(() => {
  const key = reactiveQueryPaths.has(route.path) ? route.path : dashboardQueryKey(route.path, route.query)
  return `${key}:${dashboardRevision.value}`
})
provide(DASHBOARD_REQUERY_KEY, () => { dashboardRevision.value += 1 })

const isDashboardRoute = computed(() => !route.path.startsWith('/admin') && !['/dashboards', '/login', '/403'].includes(route.path))
</script>

<template>
  <div class="dashboard-layout">
    <AppMessage />
    <main class="dashboard-content">
      <RouterView v-slot="{ Component }">
        <div v-if="isDashboardRoute" class="dashboard-stage">
          <ScreenLayout><component :is="Component" :key="dashboardKey" /></ScreenLayout>
          <PortalModal v-if="typeof route.query.editDashboard === 'string'" modal-only />
        </div>
        <component :is="Component" v-else />
      </RouterView>
    </main>
  </div>
</template>

<style scoped>
.dashboard-layout {
  width: 100%;
  height: 100%;
  display: flex;
  flex-direction: column;
}

/*
 * Chrome 70/73/75 兜底：这些内核没有 `dvh`（Chrome 108），而安卓的 `100vh` 按
 * 「地址栏收起」算 —— 实测比可见区高 56px，于是看板内容区整体比屏幕高一截，
 * 底部被裁。`--app-height` 是 src/utils/runtimeCompat.ts 实测的 `innerHeight`，
 * 只有探测到「不支持 dvh」时才会被写入（类名 `no-dvh` 同源）。
 * 新内核不加类 ⇒ 本块完全不命中，样式与现代浏览器一致。
 */
html.no-dvh .dashboard-layout {
  height: var(--app-height, 100vh);
}

.dashboard-content {
  flex: 1;
  overflow: hidden;
}
.dashboard-content:fullscreen,
.dashboard-content:-webkit-full-screen {
  width: 100vw;
  height: 100vh;
  background: #0a1628;
}
.dashboard-stage { position: relative; width: 100%; height: 100%; overflow: hidden; }
</style>
