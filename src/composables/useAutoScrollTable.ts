/**
 * 表格「自动缓慢向下滚动 + 鼠标悬浮暂停」—— 两块中控看板的「项目参数信息」共用（R68）
 *
 * 用户口径（2026-09-29 清单，通用 #4 / HMI #3）：
 * > 「项目参数信息自动缓慢向下滚动，鼠标悬浮表格上暂停」（HMI 另加「向下滚动时，表头也要透明」）
 *
 * ## 设计
 *
 * - **rAF 驱动** `scrollTop` 增量（Chrome 70 支持 `requestAnimationFrame`），
 *   不依赖任何新内核 API；不用 `scroll-behavior: smooth`（那要 Chrome 61+，且无法精确控速）。
 * - **速度**：`speedPxPerSecond`（默认 12px/s ≈ 通用 55px 行高 4.6s/行、HMI 78px 行高 6.5s/行）。
 *   按**真实经过时间**累加（不是「每帧 +1px」），掉帧/切后台回来都不会一下跳一大段
 *   （`elapsedMs` 上限 120ms）。
 * - **循环**：向下滚到底 → 停 `pauseMs`（默认 1.6s）→ 跳回顶部 → 再滚。用户只说了「向下」，
 *   所以不做反向回滚（那种来回摆动在大屏上更晃眼）。
 * - **鼠标悬浮暂停**：容器上的 `mouseenter` / `mouseleave`。
 * - **自门控**：每帧检查 `scrollHeight > clientHeight + 1`；不可滚的表格（真实后端常见 3~5 条项目）
 *   什么都不做并把 `scrollTop` 归零 —— 调用方不需要自己判断「是否可滚」。
 * - **元素卸载 / `enabled` 变 false** 时 `cancelAnimationFrame` 并解绑监听，不留悬挂循环。
 *
 * ## 为什么不接 `prefers-reduced-motion`（有意为之）
 *
 * 第一版按无障碍惯例接了：`prefers-reduced-motion: reduce` 时整体不滚。**实测风险大于收益**：
 * Windows 10/11 的「显示动画」开关关掉后，Chrome 就会报 `reduce` —— 现场大屏机器谁也不会去检查这一项，
 * 于是「自动滚动」会**静默失效**，用户只会看到「没滚动」，而这是本轮明确点名的需求。
 * 本动效是 12px/s 的匀速平移（无缩放/无闪烁），不是前庭敏感类动效，故不接该开关。
 * 若将来要接，只需在 `start()` 里加回一行判断。
 *
 * ⚠️ 只动 `scrollTop`，不改表格结构 / 行高 / 容器高（R58-③ / R60 的「2 行表头 + 5 行正文 = 固定高」
 *    契约不受影响）。
 * ⚠️ 不要把本 composable 接进任何共享表格组件（`useDetailTableRowSnap` 等在已过审闭包内）——
 *    它只操作调用方传进来的那一个容器。
 */

import { onBeforeUnmount, onMounted, ref, watch, type Ref } from 'vue'

export interface AutoScrollTableOptions {
  /** 需要自动滚动的容器（就是原本 `overflow-y: auto` 的那个元素）。 */
  container: Ref<HTMLElement | null>
  /** 关闭开关（可选；默认始终开启）。 */
  enabled?: Ref<boolean>
  /** 滚动速度，像素/秒。 */
  speedPxPerSecond?: number
  /** 滚到底之后停顿多久再跳回顶部（毫秒）。 */
  pauseMs?: number
}

export interface AutoScrollTableHandle {
  /** 当前是否处于用户悬浮暂停态（验收脚本可读）。 */
  paused: Ref<boolean>
  /** 立即把进度归零并重新开始。 */
  reset: () => void
}

export function useAutoScrollTable(options: AutoScrollTableOptions): AutoScrollTableHandle {
  const speed = Math.max(1, options.speedPxPerSecond ?? 12)
  const pauseMs = Math.max(0, options.pauseMs ?? 1600)
  const paused = ref(false)

  let frameId: number | null = null
  let lastTimestamp = 0
  let pauseUntil = 0
  /** 到底后等 `pauseMs` 到点再跳回顶部（不能在同一帧里「到底又跳回」，那用户根本看不到底部）。 */
  let awaitingLoopRestart = false
  /**
   * 当前滚动进度（**浮点累加器**）。
   *
   * ⚠️ 不能每帧读 `node.scrollTop` 再加一点：浏览器会把 scrollTop 量化到整数/1-64 单位，
   *    12px/s ÷ 60fps ≈ 0.2px/帧 → 写回去被抹成同一个整数 → 下一帧再 +0.2 又抹掉 → **永远卡在原地**。
   *    （实测：通用 `scrollTop` 停在 6、HMI 停在 19 不再动，就是这个原因。）
   * 所以进度自己累加，每帧只把结果写给 DOM；若发现 DOM 的值与自己差了 > 2px
   * （用户手动拖动、容器尺寸变化、动画无关的外部改写），以 DOM 为准重新对齐。
   */
  let progress = 0
  let attached: HTMLElement | null = null

  const schedule = (): void => {
    if (frameId !== null) return
    frameId = requestAnimationFrame(tick)
  }

  const tick = (timestamp: number): void => {
    frameId = null
    const node = options.container.value
    if (!node) return
    if (!lastTimestamp) lastTimestamp = timestamp
    const elapsedMs = Math.min(120, Math.max(0, timestamp - lastTimestamp))
    lastTimestamp = timestamp

    if (paused.value || (options.enabled ? !options.enabled.value : false)) {
      schedule()
      return
    }

    // 不可滚（真实后端常见 ≤5 条项目）→ 保证停在顶部，什么都不做。
    if (node.scrollHeight <= node.clientHeight + 1) {
      progress = 0
      if (node.scrollTop !== 0) node.scrollTop = 0
      awaitingLoopRestart = false
      schedule()
      return
    }

    const maxScrollTop = node.scrollHeight - node.clientHeight
    /* 外部改写过滚动位置（手动拖动 / 容器尺寸变化）→ 以 DOM 为准重新对齐。 */
    if (Math.abs(node.scrollTop - progress) > 2) progress = node.scrollTop
    progress = Math.min(progress, maxScrollTop)

    if (awaitingLoopRestart) {
      if (timestamp < pauseUntil) {
        schedule()
        return
      }
      progress = 0
      node.scrollTop = 0
      awaitingLoopRestart = false
      schedule()
      return
    }
    if (progress >= maxScrollTop - 0.5) {
      progress = maxScrollTop
      node.scrollTop = maxScrollTop
      awaitingLoopRestart = true
      pauseUntil = timestamp + pauseMs
      schedule()
      return
    }
    progress = Math.min(maxScrollTop, progress + (speed * elapsedMs) / 1000)
    node.scrollTop = progress
    schedule()
  }

  const onMouseEnter = (): void => {
    paused.value = true
  }
  const onMouseLeave = (): void => {
    paused.value = false
    // elapsedMs 有 120ms 上限，所以恢复后不会「一次跳一大段」。
  }

  const detach = (): void => {
    if (!attached) return
    attached.removeEventListener('mouseenter', onMouseEnter)
    attached.removeEventListener('mouseleave', onMouseLeave)
    attached = null
  }

  const attach = (node: HTMLElement | null): void => {
    if (node === attached) return
    detach()
    if (!node) {
      if (frameId !== null) {
        cancelAnimationFrame(frameId)
        frameId = null
      }
      lastTimestamp = 0
      return
    }
    attached = node
    progress = node.scrollTop
    node.addEventListener('mouseenter', onMouseEnter)
    node.addEventListener('mouseleave', onMouseLeave)
    schedule()
  }

  const reset = (): void => {
    const node = options.container.value
    progress = 0
    if (node) node.scrollTop = 0
    awaitingLoopRestart = false
    pauseUntil = 0
  }

  const start = (): void => {
    attach(options.container.value)
  }

  onMounted(start)

  watch(options.container, (node) => {
    attach(node)
  })

  if (options.enabled) {
    watch(options.enabled, (value) => {
      if (value) schedule()
    })
  }

  onBeforeUnmount(() => {
    if (frameId !== null) {
      cancelAnimationFrame(frameId)
      frameId = null
    }
    lastTimestamp = 0
    detach()
  })

  return { paused, reset }
}
