/**
 * 懒加载 chunk 加载失败（`Failed to fetch dynamically imported module ...`）的统一兜底。
 *
 * ## 为什么会「偶发」失败
 * 客户现场是**长期不关的大屏**：页面打开后 `index.html` 与入口 chunk 一直留在内存里，
 * 只有在**切看板**（路由 / `defineAsyncComponent` 懒加载）时才会去取对应的
 * `assets/EquipmentMaintenanceDashboard-<hash>.js`。而这台机器上的 `dist/` 是**整目录替换式发布**的，
 * 每次 `vite build` 都会重新算哈希 → 旧的 `-CzckDJWx.js` 在新版本里**根本不存在**。
 * 于是「旧页面 + 新服务器」这一次请求必然 404，浏览器报的就是
 * `Failed to fetch dynamically imported module: .../EquipmentMaintenanceDashboard-CzckDJWx.js`。
 *
 * 两种失败必须区分开，否则兜底会帮倒忙：
 * - **构建过期**（资源已 404）→ 唯一出路是重新加载 `index.html` 拿到新哈希，重试无意义；
 * - **网络抖动**（资源还在，只是这次没取到）→ 重试即可，**绝不能**刷新页面
 *   （网络真断时刷新只会跳浏览器自带的断网页，比留在看板里显示占位更糟）。
 *
 * 所以本模块只用「HEAD 探测资源是否真的不存在」来判定是否允许自动刷新，
 * 并且用 sessionStorage 时间戳做冷却，保证**不会无限刷新**。
 */

/** 自动刷新冷却窗口：窗口内只允许刷新一次，避免构建正常但网络坏时来回刷。 */
export const CHUNK_RELOAD_COOLDOWN_MS = 60_000

/** 同一次加载内的重试间隔：只用来吸收局域网抖动。 */
export const CHUNK_LOAD_RETRY_DELAY_MS = 400

const CHUNK_RELOAD_GUARD_KEY = 'realtime-dashboard:chunk-reload-at'

/** 各浏览器/内核在动态 import 失败时给出的消息形态。 */
const CHUNK_LOAD_ERROR_PATTERNS = [
  'failed to fetch dynamically imported module',
  'error loading dynamically imported module',
  'importing a module script failed',
  'unable to preload css',
  'unable to preload',
  'failed to load module script',
  'dynamically imported module',
]

/** 从错误消息里抠出失败的资源绝对地址（构建产物都是 .js / .css）。 */
const FAILED_ASSET_URL_PATTERN = /(https?:\/\/[^\s'"()]+\.(?:js|mjs|css))(?:\?[^\s'"()]*)?/

export function isChunkLoadError(error: unknown): boolean {
  const message = error instanceof Error ? `${error.name}: ${error.message}` : String(error ?? '')
  const normalized = message.toLowerCase()
  return CHUNK_LOAD_ERROR_PATTERNS.some((pattern) => normalized.includes(pattern))
}

export function extractFailedAssetUrl(error: unknown): string | null {
  const message = error instanceof Error ? error.message : String(error ?? '')
  const matched = FAILED_ASSET_URL_PATTERN.exec(message)
  return matched ? matched[1] : null
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms)
  })
}

function readLastReloadAt(): number {
  try {
    const raw = window.sessionStorage.getItem(CHUNK_RELOAD_GUARD_KEY)
    const parsed = Number(raw)
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0
  } catch {
    // 隐私模式 / 被禁用 storage：退化成「本页生命周期内只允许一次」由调用方保证。
    return 0
  }
}

function writeLastReloadAt(timestamp: number): void {
  try {
    window.sessionStorage.setItem(CHUNK_RELOAD_GUARD_KEY, String(timestamp))
  } catch {
    /* 忽略：拿不到 storage 不应阻塞恢复流程 */
  }
}

/**
 * 探测失败的 chunk 是否真的已从服务端消失。
 *
 * `fetch` 本身抛错代表**网络不可达**（不是构建过期），返回 `false`，
 * 让调用方走「显示错误占位」而不是刷新页面。
 */
async function isFailedAssetMissing(url: string): Promise<boolean> {
  try {
    const response = await fetch(url, { method: 'HEAD', cache: 'no-store' })
    if (response.status === 404 || response.status === 410) return true
    // 有些部署会把找不到的路径回落到 index.html（SPA fallback）：
    // 状态码是 200，但对 `.js` 请求返回 `text/html` —— 同样等于「资源已不存在」。
    const contentType = response.headers?.get?.('content-type') ?? ''
    return response.status === 200 && contentType.toLowerCase().includes('text/html')
  } catch {
    return false
  }
}

/** 冷却窗口内是否已经自动刷新过一次。 */
export function hasRecentlyReloadedForChunkError(now = Date.now()): boolean {
  return now - readLastReloadAt() < CHUNK_RELOAD_COOLDOWN_MS
}

/**
 * 尝试用「自动刷新一次」从过期构建里恢复。
 * @returns 是否真的触发了刷新（`false` = 命中冷却保护，调用方应改为显示错误占位）
 */
export function reloadOnceForChunkError(source: string): boolean {
  if (hasRecentlyReloadedForChunkError()) return false
  writeLastReloadAt(Date.now())
  console.warn(`[chunk-recovery] ${source} 加载失败，自动刷新以获取最新构建`)
  window.location.reload()
  return true
}

/**
 * 判定「资源已 404（构建过期）」并刷新页面。
 * @returns 是否触发了刷新
 */
export async function recoverFromStaleChunk(error: unknown, source: string): Promise<boolean> {
  const failedUrl = extractFailedAssetUrl(error)
  if (!failedUrl) return false
  if (!(await isFailedAssetMissing(failedUrl))) return false
  return reloadOnceForChunkError(`${source} → ${failedUrl}`)
}

/**
 * 看板组件懒加载包装：先重试一次吸收抖动，仍失败且确认资源已 404 时自动刷新。
 *
 * 刷新前返回一个**永不 resolve** 的 Promise：Vue 会一直停在 `loadingComponent`，
 * 避免在页面跳转前闪一下「看板加载失败」占位。
 */
export async function loadWithChunkRecovery<T>(loader: () => Promise<T>, source: string): Promise<T> {
  try {
    return await loader()
  } catch (error) {
    if (!isChunkLoadError(error)) throw error

    await delay(CHUNK_LOAD_RETRY_DELAY_MS)
    try {
      return await loader()
    } catch (retryError) {
      if (await recoverFromStaleChunk(retryError, source)) {
        return new Promise<T>(() => {})
      }
      throw retryError
    }
  }
}

/**
 * 全局兜底：Vite 的 `__vitePreload` 在任何懒加载 chunk 失败时都会派发 `vite:preloadError`，
 * 因此**路由级**懒加载（`src/router/index.ts`）与 `defineAsyncComponent` 都能被这一处覆盖。
 *
 * 这里**故意不调用 `event.preventDefault()`**：Vite 的 `__vitePreload` 是
 * 「dispatch 后立刻同步检查 `defaultPrevented`」，而本模块要先 await 一次 HEAD 探测，
 * 异步再调用 preventDefault 已经太晚；更重要的是，preventDefault 会让
 * `__vitePreload` 把 `undefined` 当成模块返回，反而掩盖真实错误。
 * 保持原样抛出，错误仍会进 `app.config.errorHandler` 并落到看板错误占位，
 * 本监听器只负责「确认资源 404 时抢先刷新一次」。
 */
export function installChunkLoadRecovery(): void {
  if (typeof window === 'undefined') return

  window.addEventListener('vite:preloadError', (event) => {
    const payload = (event as Event & { payload?: unknown }).payload
    if (!isChunkLoadError(payload)) return
    void recoverFromStaleChunk(payload, 'vite:preloadError')
  })
}
