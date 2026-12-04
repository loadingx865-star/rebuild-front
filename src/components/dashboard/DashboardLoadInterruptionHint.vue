<script setup lang="ts">
/**
 * 「数据加载中断」提示（R61 / 2026-09-28，「通用-中控看板」第 4 条）
 *
 * 用户口径：
 *   「右上角的数据加载时间中断要有提示；（中断提示位于第一行，2026/09/28星期一 数据加载时间19:05:11
 *     在它下面，这两个向下移动调整）」
 *
 * 裁定（本轮 Q7' / Q20 / Q29 / Q32）：
 *   · 这个提示**原本不存在** —— 全仓 `src/`+`dist/` 里「中断」二字命中 0 次；历史上那版文字提示
 *     已被「按加载时间着色」替代（`DashboardHeaderChrome.vue` 的 `stale` / `staleMinutes`
 *     两个 prop 因此被标 `@deprecated`，注释：「时效提示已改为加载时间着色」）。
 *     故本组件是**新增**提示，不是搬迁既有元素。
 *   · 触发阈值沿用现成的两级 SLA：>5 分钟＝橙色警告、>10 分钟＝红色严重
 *     （与 `DashboardHeaderChrome.vue` 的 `LOAD_TIME_WARN_MS` / `LOAD_TIME_CRITICAL_MS` 同值）。
 *   · 正常态第 1 行显示中性文字「数据正常」（Q29），避免大屏上出现常有空洞。
 *   · **不带重试按钮**：大屏现场无人操作，且 `DashboardSnapshotStatusBanner` 已提供重试入口。
 *
 * 为什么不做成 `DashboardHeaderChrome.vue` 的可选 prop：
 *   那个组件在**已过审闭包**内（144 文件之一，被 5 块已过审看板共用）。做成独立组件由看板
 *   自己在 header 里挂一行，可以做到**闭包文件零改动** —— 比「改共享组件 + 刷新闭包基线」
 *   风险更低，且不需要动治理基线（本轮 Q32 因此作废）。
 *
 * 使用方：目前只有 `CentralControlDashboard.vue`（第 4 条只出现在「通用-中控」的需求清单里）。
 */
import { computed, onMounted, onUnmounted, ref } from 'vue'

/** 与 `DashboardHeaderChrome.vue` 保持同值：>5 分钟警告、>10 分钟严重。 */
const LOAD_TIME_WARN_MS = 5 * 60_000
const LOAD_TIME_CRITICAL_MS = 10 * 60_000

const props = withDefaults(
  defineProps<{
    loadedAt?: string | null
  }>(),
  { loadedAt: null },
)

const now = ref(Date.now())
let clockTimer: ReturnType<typeof setInterval> | null = null

onMounted(() => {
  clockTimer = setInterval(() => {
    now.value = Date.now()
  }, 1_000)
})

onUnmounted(() => {
  if (clockTimer !== null) {
    clearInterval(clockTimer)
    clockTimer = null
  }
})

const loadAgeMs = computed(() => {
  const timestamp = props.loadedAt ? Date.parse(props.loadedAt) : Number.NaN
  if (!Number.isFinite(timestamp)) return 0
  void now.value
  return Math.max(0, Date.now() - timestamp)
})

const tone = computed(() => {
  if (loadAgeMs.value > LOAD_TIME_CRITICAL_MS) return 'critical'
  if (loadAgeMs.value > LOAD_TIME_WARN_MS) return 'warning'
  return 'normal'
})

const label = computed(() => {
  if (tone.value === 'normal') return '数据正常'
  // 至少 1 分钟：刚越过阈值时不要显示「0 分钟」。
  const minutes = Math.max(1, Math.round(loadAgeMs.value / 60_000))
  return `数据加载中断 ${minutes} 分钟`
})
</script>

<template>
  <p class="load-interruption-hint" :class="`is-${tone}`" role="status" aria-live="polite" data-load-interruption-hint>
    <i class="load-interruption-hint__dot" aria-hidden="true" />
    <span>{{ label }}</span>
  </p>
</template>

<style scoped>
/*
 * 字号/字色都从外层继承（`.header-time` 那一块，字号 = `--dash-font-header`），
 * 因此这里不写死字号 —— 否则会和「看板头字号唯一真值」的口径分叉。
 * 不使用 color-mix：Chrome 70 需要回退，纯 rgba/var 最稳。
 */
.load-interruption-hint {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 7px;
  margin: 0;
  font-weight: 600;
  line-height: 1.25;
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}

.load-interruption-hint__dot {
  flex: 0 0 auto;
  width: 0.42em;
  height: 0.42em;
  border-radius: 999px;
  background: currentColor;
}

.is-normal {
  color: rgba(140, 180, 230, 0.72);
}

.is-warning {
  color: var(--accent-orange, #f5a524);
}

.is-critical {
  color: var(--accent-red, #f5222d);
}
</style>
