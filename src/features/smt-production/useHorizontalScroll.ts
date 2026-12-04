import { onUnmounted, ref, type Ref } from 'vue'

/**
 * 「列多于可视宽度时可左右滑动」的通用控制器 —— 线体看板两张 FPY/PY 明细表共用：
 *   · 通用侧 `线体看板-通用` → 容器 `.station-table-viewport`（列宽 121px）
 *   · HMI 侧 `线体看板-HMI`  → 容器 `.hmi-station-table`（列宽 130px）
 *
 * ── 为什么不能只靠原生滚动条（2026-09-28 实测量化）────────────────────────
 *
 * | 操作（大屏前最自然的动作） | 通用侧（22C22，6 列） | HMI 侧（22F03，4 列） |
 * |---|---|---|
 * | 普通鼠标滚轮（竖轮） | `0px` ✗ | `0px` ✗ |
 * | 鼠标拖拽表格 | `0px` ✗ | `0px` ✗ |
 * | 横向滚轮 / 触控板横滑 | `240px` ✓（但要会 Shift+滚轮） | 最大 `1px`（内容溢出 1px） |
 *
 * 即：用户要的「左右滑动」在**鼠标**场景下基本等于滑不动，而两张表都是常驻大屏。
 * 同文件里的 A10 设备面板（`.hmi-device-viewport`）早已实现 drag + wheel + 键盘，
 * 这里把同一套做法抽成控制器，两张表共用一份实现。
 *
 * ── 约定 ─────────────────────────────────────────────────────────────────
 *   · **仅当真溢出时**才拦截滚轮、给 grab 手型、接管方向键；不溢出时行为与改动前一致
 *     （滚轮照常滚页面）——保证「列不多」这一最常见场景**零回归**；
 *   · 拖拽位移按画布 `transform: scale()` 的实际缩放比换算，任何分辨率下都 1:1；
 *   · 拖动过程中才 `user-select: none`（不夺走平时的文本选择能力）；
 *   · 不设容器 `title`：大屏上原生 tooltip 会一直盖住单元格，可发现性交给
 *     「可见的主题滚动条 + grab 手型 + 滚轮直接可用」。
 *
 * @param stepPx 方向键单次滚动步长（通用侧传入 242px，按两列步进）
 */
export interface HorizontalScrollController {
  /** 绑到滚动容器（模板 `ref`）。 */
  viewport: Ref<HTMLElement | null>
  /** 是否真溢出（决定手型/提示/是否拦截滚轮）。 */
  isScrollable: Ref<boolean>
  /** 是否正在拖动（决定 grabbing 手型与 user-select）。 */
  isDragging: Ref<boolean>
  /** 重新量一次是否溢出（列数变化后必须调用；容器尺寸变化由 ResizeObserver 覆盖）。 */
  measure: () => void
  onWheel: (event: WheelEvent) => void
  onPointerDown: (event: PointerEvent) => void
  onPointerMove: (event: PointerEvent) => void
  onPointerUp: () => void
  onKeydown: (event: KeyboardEvent) => void
}

export function useHorizontalScroll(stepPx = 242): HorizontalScrollController {
  const viewport = ref<HTMLElement | null>(null)
  const isScrollable = ref(false)
  const isDragging = ref(false)
  let pointerStartX = 0
  let startScrollLeft = 0
  let observer: ResizeObserver | undefined
  let observedElement: HTMLElement | null = null

  /** 溢出判定用布局像素（不受画布 transform 影响）。 */
  function measure(): void {
    const element = viewport.value
    isScrollable.value = Boolean(element && element.scrollWidth > element.clientWidth + 1)
    if (!element || typeof ResizeObserver === 'undefined') return
    observer ??= new ResizeObserver(() => measure())
    // 同一视口无需重复订阅，否则 ResizeObserver 的初始通知会触发无限循环。
    if (observedElement !== element) {
      observer.disconnect()
      observer.observe(element)
      observedElement = element
    }
  }

  /** 画布 transform 缩放比：指针位移是屏幕像素，scrollLeft 是布局像素。 */
  function scale(): number {
    const element = viewport.value
    if (!element || !element.offsetWidth) return 1
    const ratio = element.getBoundingClientRect().width / element.offsetWidth
    return ratio > 0 ? ratio : 1
  }

  function onWheel(event: WheelEvent): void {
    const element = viewport.value
    if (!element || !isScrollable.value) return
    // 竖轮也映射为横滑：大屏操作员不需要知道 Shift+滚轮。
    const delta = event.deltaX || event.deltaY
    if (!delta) return
    event.preventDefault()
    element.scrollLeft += delta
  }

  function onPointerDown(event: PointerEvent): void {
    const element = viewport.value
    if (!element || !isScrollable.value) return
    isDragging.value = true
    pointerStartX = event.clientX
    startScrollLeft = element.scrollLeft
  }

  function onPointerMove(event: PointerEvent): void {
    const element = viewport.value
    if (!isDragging.value || !element) return
    event.preventDefault()
    element.scrollLeft = startScrollLeft - (event.clientX - pointerStartX) / scale()
  }

  function onPointerUp(): void {
    isDragging.value = false
  }

  function onKeydown(event: KeyboardEvent): void {
    const element = viewport.value
    if (!element || !isScrollable.value) return
    if (event.key === 'ArrowRight') element.scrollBy({ left: stepPx, behavior: 'smooth' })
    if (event.key === 'ArrowLeft') element.scrollBy({ left: -stepPx, behavior: 'smooth' })
  }

  onUnmounted(() => {
    observer?.disconnect()
    observer = undefined
  })

  return { viewport, isScrollable, isDragging, measure, onWheel, onPointerDown, onPointerMove, onPointerUp, onKeydown }
}
