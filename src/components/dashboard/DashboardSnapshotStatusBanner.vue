<script setup lang="ts">
import { computed } from 'vue'
import IconX from '@tabler/icons-vue/dist/esm/icons/IconX.mjs'
import type { DashboardSnapshotStatusView } from '@/utils/dashboardSnapshotStatus'

const props = defineProps<{
  status: DashboardSnapshotStatusView
  refreshCount?: number
  warmingRetryCount?: number
  lastUpdatedAt?: string | null
  fullBleed?: boolean
}>()
const emit = defineEmits<{ retry: [], cancel: [], close: [] }>()
const progress = computed(() => Math.round(Math.max(0, Math.min(100, props.status.progress))))
const inProgress = computed(() => ['loading', 'warming', 'queue'].includes(props.status.tone))
const showActions = computed(() => props.status.showRetry || props.status.showCancel)
</script>

<template>
  <section
    class="snapshot-loading-overlay"
    :class="[`is-${status.tone}`, { 'is-fading-out': status.fadingOut, 'is-full-bleed': fullBleed }]"
    role="status"
    aria-live="polite"
    :aria-label="status.progressLabel || status.title"
  >
    <div class="snapshot-loading-card">
      <button
        type="button"
        class="snapshot-loading-close"
        aria-label="关闭提示"
        title="关闭"
        @click="emit('close')"
      >
        <IconX :size="20" aria-hidden="true" />
      </button>
      <div v-if="inProgress" class="snapshot-loading-ring" :style="{ '--progress': `${progress}%` }">
        <strong>{{ progress }}<small>%</small></strong>
      </div>
      <p class="snapshot-loading-label">{{ status.title || status.progressLabel }}</p>
      <p v-if="status.hint" class="snapshot-loading-hint">{{ status.hint }}</p>
      <div v-if="inProgress" class="snapshot-loading-track" aria-hidden="true">
        <div class="snapshot-loading-fill" :style="{ width: `${progress}%` }" />
        <div class="snapshot-loading-shimmer" />
      </div>
      <ol v-if="status.timeline.length > 0 && status.tone !== 'error' && status.tone !== 'empty'" class="snapshot-loading-timeline">
        <li v-for="step in status.timeline" :key="step.id" :class="`is-${step.status}`">
          <span>{{ step.status === 'done' ? '✓' : step.status === 'active' ? '●' : '○' }}</span>{{ step.label }}
        </li>
      </ol>
      <p v-if="status.detail" class="snapshot-loading-detail">{{ status.detail }}</p>
      <div v-if="showActions" class="snapshot-loading-actions">
        <button
          v-if="status.showCancel"
          type="button"
          class="snapshot-loading-cancel"
          @click="emit('cancel')"
        >
          取消
        </button>
        <button
          v-if="status.showRetry"
          type="button"
          class="snapshot-loading-retry"
          @click="emit('retry')"
        >
          重试
        </button>
      </div>
    </div>
  </section>
</template>

<style scoped>
/* 定位用 top/right/bottom/left 长写而**不用 `inset` 简写**：`inset` 需 Chrome 87，
   而 `vite build` 的 lightningcss（cssTarget=chrome70）才会把它展开 —— `vite dev`
   不过 lightningcss，简写会原样发给浏览器并被整条丢弃。后果是本 overlay 退回 static
   position（它是 .dashboard-container 这个 flex 容器的子元素）→ 收缩成 shrink-to-fit
   贴在左上角，加载卡片随之失去水平垂直居中。长写在 dev/dist 两个通道里行为一致。 */
.snapshot-loading-overlay { --accent: #02d7e9; position:absolute; top:0px; right:0; bottom:0; left:0; z-index:10; display:flex; align-items:center; justify-content:center; padding:32px 24px 48px; background:rgba(1,9,19,.72); opacity:1; transition:opacity .32s ease; }

/* 毛玻璃改为渐进增强：chrome70 上 backdrop-filter 需 Chrome 76，任何前缀都无效，
   裸声明会被丢弃且**不影响**下方 rgba(1,9,19,.72) 的兜底底色。 */
@supports (backdrop-filter: blur(2px)) {
  .snapshot-loading-overlay { backdrop-filter: blur(2px); }
}
.snapshot-loading-overlay.is-full-bleed { top:0; right:0; bottom:0; left:0; }
.snapshot-loading-overlay.is-fading-out { opacity:0; pointer-events:none; }
/* chrome70 回退（静态值，按参考视口 1920×1080 求值：94vw=1804.8px，min 取 460px）。
   `min()` 需 Chrome 79，旧内核解析期即丢弃整条声明 → 卡片宽度退回 auto。 */
.snapshot-loading-card { position:relative; width:540px; width:min(540px,94vw); padding:34px; border:1px solid color-mix(in srgb,var(--accent) 35%,transparent); border-radius:20px; background:radial-gradient(circle at 50% 0%,rgba(17,124,255,.16),transparent 58%),linear-gradient(180deg,rgba(8,28,56,.96),rgba(5,31,63,.94)); box-shadow:0 24px 80px rgba(0,0,0,.45); text-align:center; }
.snapshot-loading-close { position:absolute; top:10px; right:12px; width:30px; height:30px; padding:0; border:0; background:transparent; color:rgba(226,232,240,.78); cursor:pointer; display:flex; align-items:center; justify-content:center; }
.snapshot-loading-close:hover { color:#fff; }
.snapshot-loading-close:focus { outline:2px solid var(--accent); outline-offset:2px; }
.snapshot-loading-ring { width:132px; height:132px; margin:0 auto 18px; border-radius:50%; display:grid; place-items:center; background:conic-gradient(var(--accent) var(--progress),rgba(119,152,181,.22) 0); }
.snapshot-loading-ring::before { content:''; grid-area:1/1; width:112px; height:112px; border-radius:50%; background:#0b2345; }
.snapshot-loading-ring strong { grid-area:1/1; z-index:1; color:#eef7ff; font-size:34px; }
.snapshot-loading-ring small { font-size:16px; color:rgba(199,214,228,.88); }
.snapshot-loading-label { margin:0 0 8px; color:#e6f4ff; font-size:18px; font-weight:600; letter-spacing:.08em; }
.snapshot-loading-hint,.snapshot-loading-detail { margin:0 0 16px; color:rgba(140,180,230,.9); font-size:20px; line-height:1.5; }
.snapshot-loading-track { position:relative; height:8px; overflow:hidden; border-radius:999px; background:rgba(119,152,181,.18); }
.snapshot-loading-fill { height:100%; border-radius:inherit; background:linear-gradient(90deg,#117cff,var(--accent)); transition:width .28s linear; }
.snapshot-loading-shimmer { position:absolute; top:0; right:auto; bottom:0; left:0; width:42%; background:linear-gradient(90deg,transparent,rgba(255,255,255,.42),transparent); animation:shimmer 1.8s ease-in-out infinite; }
.snapshot-loading-timeline { display:grid; gap:10px; margin:22px 0 0; padding:0; list-style:none; text-align:left; color:rgba(140,170,200,.72); font-size:20px; }
.snapshot-loading-timeline li { display:flex; gap:10px; align-items:center; }.snapshot-loading-timeline .is-active { color:#e6f4ff; }.snapshot-loading-timeline .is-done { color:var(--accent); }
.snapshot-loading-actions { display:flex; justify-content:center; gap:10px; margin-top:18px; }
.snapshot-loading-cancel,
.snapshot-loading-retry { min-width:148px; height:46px; border-radius:999px; cursor:pointer; font-size:22px; }
.snapshot-loading-cancel { border:1px solid color-mix(in srgb, var(--text-secondary) 35%, transparent); background:rgba(148,163,184,.12); color:rgba(226,232,240,.92); }
.snapshot-loading-cancel:hover { border-color:color-mix(in srgb, var(--text-secondary) 55%, transparent); background:rgba(148,163,184,.2); }
.snapshot-loading-retry { border:1px solid color-mix(in srgb,var(--accent) 42%,transparent); background:rgba(17,124,255,.16); color:#e6f4ff; }
.snapshot-loading-retry:hover { background:rgba(17,124,255,.24); }
.is-warming { --accent:#ffd36b; }.is-queue { --accent:#ffb4b4; }.is-error,.is-empty { --accent:#ff9a95; }
@keyframes shimmer { from { transform:translateX(-120%); } to { transform:translateX(320%); } }
</style>
