<script setup lang="ts">
import TechHeader from '@/components/common/TechHeader.vue'
import { computed, onMounted, ref, shallowRef, watch } from 'vue'
import { fetchKbn01Routes, fetchKbn01Snapshot, isKbn01UnavailableCode } from '@/api/kbn01'
import type { Kbn01ApiError, Kbn01RouteOption, Kbn01Snapshot, Kbn01UnavailableCode } from '@/types/kbn01'

const routes = ref<Kbn01RouteOption[]>([])
const selectedRouteId = ref('')
const routeStatus = ref<number | null>(null)
const snapshotStatus = ref<number | null>(null)
const snapshot = shallowRef<Kbn01Snapshot | null>(null)
const routeError = ref<Kbn01ApiError | null>(null)
const snapshotError = ref<Kbn01ApiError | null>(null)
const routesLoading = ref(false)
const snapshotLoading = ref(false)
const snapshotEtag = ref<string | undefined>()
const snapshotNotModified = ref(false)

const selectedRoute = computed(() => routes.value.find((route) => route.routeId === selectedRouteId.value) ?? null)
const rawSnapshot = computed<string>(() => {
  const current = snapshot.value
  return current ? JSON.stringify(current as unknown, null, 2) : ''
})
const unavailableCode = computed<Kbn01UnavailableCode | null>(() => {
  if (snapshotStatus.value !== 503) return null
  return isKbn01UnavailableCode(snapshotError.value?.code) ? snapshotError.value.code : 'DATA_TEMPORARILY_UNAVAILABLE'
})

function routeLabel(route: Kbn01RouteOption): string {
  return `${route.factoryCode} / ${route.sscode} / ${route.kanbanType}`
}

async function loadRoutes(): Promise<void> {
  routesLoading.value = true
  routeError.value = null

  const result = await fetchKbn01Routes()
  routeStatus.value = result.status
  routeError.value = result.error
  routes.value = result.data ?? []
  routesLoading.value = false

  if (routes.value.length > 0 && !routes.value.some((route) => route.routeId === selectedRouteId.value)) {
    selectedRouteId.value = routes.value[0].routeId
  }
}

async function loadSnapshot(): Promise<void> {
  if (!selectedRouteId.value) return

  snapshotLoading.value = true
  snapshotError.value = null
  snapshotNotModified.value = false
  const result = await fetchKbn01Snapshot(selectedRouteId.value)
  snapshotStatus.value = result.status
  snapshot.value = result.data
  snapshotError.value = result.error
  snapshotEtag.value = result.etag
  snapshotNotModified.value = Boolean(result.notModified)
  snapshotLoading.value = false
}

watch(selectedRouteId, () => {
  void loadSnapshot()
})

onMounted(() => {
  void loadRoutes()
})
</script>

<template>
  <main class="kbn01-dashboard">
    <TechHeader height="104px" right-width="320px" tech-title="线体看板通用数据接入" reference-contract>
      <template #right>
        <button type="button" class="secondary-button" :disabled="routesLoading" @click="loadRoutes">
          {{ routesLoading ? '加载路由中…' : '重新加载路由' }}
        </button>
      </template>
    </TechHeader>
    <p class="eyebrow">KBN-01D integration</p>
    <p class="subtitle">仅显示后端已授权的 routeId 及其原始快照；浏览器不传递数据源或数据库参数。</p>

    <section class="panel route-panel" aria-labelledby="route-heading">
      <div class="panel-heading">
        <h2 id="route-heading">已授权路由</h2>
        <span class="status">HTTP {{ routeStatus ?? '—' }}</span>
      </div>
      <p v-if="routeError" class="error">{{ routeError.code }}: {{ routeError.message }}</p>
      <label for="kbn01-route">路由</label>
      <select id="kbn01-route" v-model="selectedRouteId" :disabled="routesLoading || routes.length === 0">
        <option v-if="routes.length === 0" value="">暂无可用路由</option>
        <option v-for="route in routes" :key="route.routeId" :value="route.routeId">
          {{ routeLabel(route) }}
        </option>
      </select>
      <dl v-if="selectedRoute" class="route-details">
        <div>
          <dt>routeId</dt>
          <dd>{{ selectedRoute.routeId }}</dd>
        </div>
        <div>
          <dt>工厂</dt>
          <dd>{{ selectedRoute.factoryCode }}</dd>
        </div>
        <div>
          <dt>线体</dt>
          <dd>{{ selectedRoute.sscode }}</dd>
        </div>
        <div>
          <dt>ESD</dt>
          <dd>{{ selectedRoute.esdApplicable ? '适用' : '不适用' }}</dd>
        </div>
      </dl>
    </section>

    <section class="panel snapshot-panel" aria-labelledby="snapshot-heading">
      <div class="panel-heading">
        <h2 id="snapshot-heading">原始快照</h2>
        <div class="snapshot-actions">
          <span class="status">HTTP {{ snapshotStatus ?? '—' }}</span>
          <button
            type="button"
            class="primary-button"
            :disabled="!selectedRouteId || snapshotLoading"
            @click="loadSnapshot"
          >
            {{ snapshotLoading ? '加载快照中…' : '刷新快照' }}
          </button>
        </div>
      </div>

      <div v-if="unavailableCode" class="unavailable" role="status">
        <strong>{{ unavailableCode }}</strong>
        <p>
          {{
            unavailableCode === 'DATA_WARMING_UP'
              ? '源数据正在预热；服务尚未发布可读取的快照。'
              : '源数据暂时不可用；Oracle/SQL Server 未就绪时不会显示模拟生产数据。'
          }}
        </p>
      </div>
      <p v-else-if="snapshotError" class="error">{{ snapshotError.code }}: {{ snapshotError.message }}</p>
      <p v-else-if="snapshotNotModified" class="hint">服务返回 304 Not Modified，正在显示已缓存的快照。</p>
      <p v-else-if="snapshotLoading" class="hint">正在请求快照…</p>
      <pre v-if="rawSnapshot" class="raw-json">{{ rawSnapshot }}</pre>
      <p v-else-if="!snapshotLoading && !snapshotError" class="hint">请选择一条路由以加载快照。</p>
      <p v-if="snapshotEtag" class="etag">ETag: {{ snapshotEtag }}</p>
    </section>
  </main>
</template>

<style scoped>
.kbn01-dashboard {
  /*
   * 画布内不要用 vh。
   *
   * 本看板位于 2560×1440 画布**内部**，画布整体靠 transform: scale() 适配面板。
   * 于是 `100vh` 有两个问题：
   *   1. 它是按**物理面板**高度测量的，却被当作**画布像素**使用；
   *   2. 之后还会被缩放系数再乘一次。
   * 在 3840×2160 大屏上 100vh = 2160 画布像素，而画布只有 1440 高 ——
   * 多出的 720px 会被 ScreenLayout 的 overflow: hidden 直接裁掉，
   * 同一看板在 4K 屏上比 1080p 屏高出 33%（在 1080p 上则是 1080，又矮了 25%）。
   * 画布内应使用相对画布的 100%。
   */
  min-height: 100%;
  padding: 32px;
  color: #eef7ff;
  background: #020913;
  font-family: Inter, 'Microsoft YaHei', sans-serif;
}
.panel-heading,
.snapshot-actions {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
}
.kbn01-dashboard > .tech-header-wrapper {
  margin-bottom: 16px;
}
.eyebrow {
  margin: 0 0 6px;
  color: #00d8f3;
  font-size: 12px;
  font-weight: 700;
  letter-spacing: 0.12em;
  text-transform: uppercase;
}
h2,
p {
  margin-top: 0;
}
h2 {
  margin-bottom: 0;
  font-size: 18px;
}
.subtitle,
.hint,
.etag {
  color: #c7d6e4;
}
.subtitle {
  margin-bottom: 24px;
  max-width: 760px;
}
.panel {
  margin-bottom: 20px;
  padding: 20px;
  border: 1px solid #06679f;
  border-radius: 12px;
  background: linear-gradient(145deg, #051f3f, #020d1e);
  box-shadow: inset 0 0 24px rgb(0 110 196 / 9%);
}
.route-panel label {
  display: block;
  margin: 20px 0 8px;
  color: #c7d6e4;
}
select {
  width: min(720px, 100%);
  padding: 10px 12px;
  border: 1px solid #06679f;
  border-radius: 6px;
  color: #eef7ff;
  background: #020d1e;
}
.route-details {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 12px;
  margin: 20px 0 0;
}
.route-details div {
  padding: 12px;
  border-radius: 8px;
  background: #051f3f;
}
dt {
  color: #7798b5;
  font-size: 12px;
}
dd {
  margin: 5px 0 0;
  overflow-wrap: anywhere;
}
.status {
  padding: 4px 8px;
  border-radius: 999px;
  color: #00d8f3;
  background: #051f3f;
  font-size: 12px;
  white-space: nowrap;
}
button {
  padding: 9px 14px;
  border: 0;
  border-radius: 6px;
  font: inherit;
  cursor: pointer;
}
button:disabled {
  cursor: not-allowed;
  opacity: 0.55;
}
.primary-button {
  color: #020913;
  background: #00d8f3;
}
.secondary-button {
  color: #c7d6e4;
  background: #051f3f;
}
.unavailable {
  margin-top: 20px;
  padding: 16px;
  border: 1px solid #ffb21a;
  border-radius: 8px;
  color: #ffb21a;
  background: rgb(255 178 26 / 10%);
}
.unavailable p {
  margin: 8px 0 0;
}
.error {
  margin: 16px 0 0;
  color: #ff4236;
}
.raw-json {
  max-height: 58vh;
  margin: 20px 0 0;
  padding: 16px;
  overflow: auto;
  border-radius: 8px;
  color: #c7d6e4;
  background: #020d1e;
  font-family: 'SFMono-Regular', Consolas, monospace;
  font-size: 13px;
  line-height: 1.5;
  white-space: pre-wrap;
}
.etag {
  margin: 12px 0 0;
  font-family: monospace;
  font-size: 12px;
}
@media (max-width: 720px) {
  .kbn01-dashboard {
    padding: 18px;
  }
  .header,
  .panel-heading {
    align-items: flex-start;
    flex-direction: column;
  }
  .snapshot-actions {
    width: 100%;
    justify-content: space-between;
  }
  .route-details {
    grid-template-columns: 1fr 1fr;
  }
}
</style>
