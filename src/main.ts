import { SCREEN_CONFIG } from '@/config/screen.config'
import { createApp } from 'vue'
import AppLayout from '@/layouts/AppLayout.vue'
import router from '@/router'
import { pinia } from '@/store'
import { useAuthStore } from '@/store/auth'
import { fetchUserProfile, reportActivity } from '@/api/auth'
import { startAuthSessionRenewal } from '@/security/authSessionRenewal'
import { installChunkLoadRecovery } from '@/utils/chunkLoadRecovery'
import { installRuntimeCompat } from '@/utils/runtimeCompat'
import { installDashboardTitleTooltip } from '@/utils/dashboardTitleTooltip'
import '@/styles/index.css'
import '@/styles/dialog-transition.css'

// 内核能力探测（`no-dvh` / `no-flex-gap` 类名 + `--app-height`）必须**最先**执行：
// 它决定所有旧内核兜底样式是否命中，晚一步就会先按现代样式画一帧再跳。
installRuntimeCompat()
installDashboardTitleTooltip()

// 懒加载 chunk 404（整目录替换式发布后旧页面拿旧哈希）时自动刷新一次，避免大屏停在看板加载失败。
// `app.use(router)` 会立刻开始解析初始路由（可能触发懒加载），因此必须在它之前安装监听器。
installChunkLoadRecovery()

const app = createApp(AppLayout)

app.use(pinia)
app.use(router)

const authStore = useAuthStore(pinia)
authStore.initialize()
if (authStore.token) {
  void fetchUserProfile().then((response) => {
    if (response.success && response.data) authStore.setUserProfile(response.data)
  })
}
if (typeof window !== 'undefined') {
  // 同一标签页刷新/切换入口也保留节流时间，不保存令牌或个人信息。
  let lastActivityAt = Number(sessionStorage.getItem('mioc-last-activity-at')) || 0
  const onActivity = (event: Event) => {
    if (!event.isTrusted || !useAuthStore(pinia).isLoggedIn || Date.now() - lastActivityAt < 60_000) return
    lastActivityAt = Date.now()
    sessionStorage.setItem('mioc-last-activity-at', String(lastActivityAt))
    void reportActivity().catch(() => undefined)
  }
  window.addEventListener('click', onActivity, { passive: true })
  window.addEventListener('keydown', onActivity, { passive: true })
}
startAuthSessionRenewal()
// 全局错误兜底：防止未捕获异常导致大屏白屏
app.config.errorHandler = (err, instance, info) => {
  console.error('[Dashboard Error]', {
    error: err instanceof Error ? err.message : String(err),
    component: instance?.$options?.name ?? instance?.$options?.__name ?? 'Anonymous',
    info,
  })
}

app.mount('#app')

if (import.meta.env.DEV) {
  window.__SCREEN_CONFIG__ = SCREEN_CONFIG
}
