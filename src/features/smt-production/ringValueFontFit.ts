import { onUnmounted, watch, type Ref } from 'vue'

/**
 * 线体看板-通用 A9「一次良率 / 最终良率」圆环**中间数值**的字号自适应。
 *
 * 用户口径（2026-10-23，原话）：「一次良率与最终良率环形图中间字体太大，需要与环形图适配，
 * 数值字体左右不要贴着内环，需要等比放大缩小适配（注：之前显示隐藏功能会放大该区域环形图）」。
 *
 * 为什么必须用 JS 量、不能用纯 CSS：
 *   · 圆环直径不是常量 —— 卡片高度来自 `grid-template-rows: 48px minmax(0,1fr) 40px`，
 *     关掉 TOP3 / ESD / 温湿度后右列重新分配，实测同一块卡片的圆环画布从 **178px 高变成 436px**
 *     （约 2.4 倍），字号写死就会「小卡溢出、大卡显小」；
 *   · 现场 Chrome 70 是硬门槛（见 `agent.md` §1）：`clamp()` / `min()` / `max()`、
 *     `@container` / `cqmin` 全部不可用，CSS 里没有「相对容器宽高」的字号单位；
 *   · `font-size: N%` 相对的是**父元素字号**，与环大小无关，也解决不了。
 *
 * 内圈直径怎么来：`ringOption()` 的 `radius: ['66%', '82%']`，ECharts 饼图半径百分比相对
 * `min(画布宽, 画布高) / 2`，所以 **内圈直径 = 0.66 × min(宽, 高)**。
 * 这两个占比定义在本文件（`RING_*_RADIUS_PERCENT`），`ringOption()` 反向引用 ——
 * 以后调环宽时字号公式自动跟着变，不会出现「改了半径忘了改字号」。
 *
 * 尺寸一律取**布局像素**（`clientWidth` / `offsetWidth`），不取 `getBoundingClientRect()`
 * 的视觉像素：看板画布是 2K + `transform: scale()`，两者只在 2K 上相等（见 `agent.md` §1「尺寸量测」）。
 */

/**
 * `ringOption()` 的半径占比（相对 `min(画布宽, 画布高) / 2`）。
 * 用整数百分数而不是 0.66 这种小数：`0.66 * 100` 在 IEEE754 下是 `66.00000000000001`，
 * 拼进 `radius` 字符串会变成 `'66.00000000000001%'`。
 */
export const RING_INNER_RADIUS_PERCENT = 66
export const RING_OUTER_RADIUS_PERCENT = 82
/** 内圈半径占比 —— 字号公式用比例，`radius` 用百分数，两处同源。 */
export const RING_INNER_RADIUS_RATIO = RING_INNER_RADIUS_PERCENT / 100

/**
 * 数值文字**宽度**上限 = 内圈直径 × 本比例。
 *
 * 0.8 的来历：数值块上下各占约 0.18 × 内圈直径，该高度处的内圈弦长 ≈ 0.94 × 直径，
 * 取 0.8 可以留下**肉眼可见**的左右留白（用户要求的「不要贴着内环」）。
 * 改前实测：178px 画布下 `99.93%` 宽 132.2px / 内径 117.5px = 112%（左右各溢出 7px），
 * 按 0.8 收敛后是 94.0px / 117.5px = 80%。
 */
export const RING_VALUE_FILL_RATIO = 0.8
/**
 * 数值文字**高度**上限 = 内圈直径 × 本比例。
 * 只管短文本（无数据时是单个「—」）：不设这条，`—` 会被「宽度填满内圈」拉到 70px 以上。
 * 0.3 让常见的 6 字数值（`99.93%` / `100.0%`）走不到这条上限，只有 1–3 字的短文本才命中。
 */
export const RING_VALUE_MAX_HEIGHT_RATIO = 0.3
/** 兜底上下限（px）：极小卡片不糊成一点，极大卡片不至于离谱。 */
export const RING_VALUE_MIN_FONT_SIZE_PX = 10
export const RING_VALUE_MAX_FONT_SIZE_PX = 72
/** 字号写在圆形图容器这个自定义属性上，CSS 侧 `font-size: var(...)`（Chrome 49+ 支持自定义属性）。 */
export const RING_VALUE_FONT_SIZE_PROPERTY = '--ring-value-font-size'
/** 量宽度时临时套用的字号：100px 下字形量测的相对误差最小（保留 1 位小数即可）。 */
const MEASURE_FONT_SIZE_PX = 100

export interface RingValueFontFitMetrics {
  /** 图表画布的布局宽（`clientWidth`） */
  chartWidth: number
  /** 图表画布的布局高（`clientHeight`） */
  chartHeight: number
  /** 该字号下数值文字的实测布局宽度（px） */
  textWidth: number
  /** 实测文字宽度时生效的字号（px） */
  currentFontSize: number
}

/**
 * 按「环多大 → 字多大」算出数值字号（px，整数）。**纯函数**：不碰 DOM，便于单测。
 *
 * 等比放大缩小 = 字号与内圈直径成正比（同一条文字、同一套字体时 `字宽 / 字号` 是常量），
 * 所以先按「当前字号 × 可用宽度 ÷ 当前字宽」得到期望字号，再用高度/上下限收敛。
 * 任一侧量不到有效值（隐藏、宽高 0、文字为空）返回 `null`，调用方应回退到 CSS 兜底字号。
 */
export function resolveRingValueFontSize(metrics: RingValueFontFitMetrics): number | null {
  const { chartWidth, chartHeight, textWidth, currentFontSize } = metrics
  const minSide = Math.min(chartWidth, chartHeight)
  if (!Number.isFinite(minSide) || minSide <= 0) return null
  if (!Number.isFinite(textWidth) || textWidth <= 0) return null
  if (!Number.isFinite(currentFontSize) || currentFontSize <= 0) return null

  const holeDiameter = RING_INNER_RADIUS_RATIO * minSide
  const available = holeDiameter * RING_VALUE_FILL_RATIO
  const fitted = (currentFontSize * available) / textWidth
  const capped = Math.min(fitted, holeDiameter * RING_VALUE_MAX_HEIGHT_RATIO, RING_VALUE_MAX_FONT_SIZE_PX)
  return Math.max(Math.round(capped), RING_VALUE_MIN_FONT_SIZE_PX)
}

/**
 * 实测文字的布局宽度。
 *
 * 为什么用 `Range` 而不是 canvas `measureText`：Range 量的是**真实渲染**结果 ——
 * 同一套字体回退链、同一个 `font-weight`、以及页面上的 `font-variant-numeric: tabular-nums`
 * （画布 2D 没有这个开关，按它算出来的字宽会系统性偏窄）。`getBoundingClientRect()`
 * 给的是视觉像素，所以按画布缩放比换算回布局像素。
 */
function measureTextLayoutWidth(value: HTMLElement, scale: number): number {
  if (typeof document === 'undefined') return 0
  const range = document.createRange()
  range.selectNodeContents(value)
  const rect = range.getBoundingClientRect()
  // `Range.detach()` 在 Chrome 70 上还存在，新内核已移除 —— 有就调，没有就跳过。
  const detachable = range as Range & { detach?: () => void }
  if (typeof detachable.detach === 'function') detachable.detach()
  if (!Number.isFinite(rect.width) || rect.width <= 0) return 0
  return rect.width / (scale > 0 ? scale : 1)
}

/**
 * 把容器内所有 `.ring-chart-wrap`（通用侧 A9 双圆环）的数值字号重新量一遍并写回 CSS 变量。
 * 幂等：每次都从固定的 100px 基准量起，不依赖上一次的落值，因此反复调用不会漂移。
 */
export function fitRingValueFonts(root: HTMLElement | null | undefined): void {
  if (!root) return
  const wraps = Array.from(root.querySelectorAll<HTMLElement>('.ring-chart-wrap'))
  for (const wrap of wraps) {
    const value = wrap.querySelector<HTMLElement>('strong')
    if (!value) continue
    // 画布尺寸就是 ECharts 解析 `radius` 百分比用的尺寸；拿不到画布时退回容器尺寸。
    const chart = wrap.querySelector<HTMLElement>('canvas')
    const chartWidth = chart?.clientWidth || wrap.clientWidth
    const chartHeight = chart?.clientHeight || wrap.clientHeight
    const layoutWidth = wrap.offsetWidth
    if (!layoutWidth) continue
    const scale = wrap.getBoundingClientRect().width / layoutWidth

    // 量宽度用的临时字号：同一个同步任务里改完立刻量再改回，浏览器不会中途绘制。
    wrap.style.setProperty(RING_VALUE_FONT_SIZE_PROPERTY, `${MEASURE_FONT_SIZE_PX}px`)
    const textWidth = measureTextLayoutWidth(value, scale)
    const fontSize = resolveRingValueFontSize({
      chartWidth,
      chartHeight,
      textWidth,
      currentFontSize: MEASURE_FONT_SIZE_PX,
    })
    if (fontSize === null) wrap.style.removeProperty(RING_VALUE_FONT_SIZE_PROPERTY)
    else wrap.style.setProperty(RING_VALUE_FONT_SIZE_PROPERTY, `${fontSize}px`)
  }
}

/**
 * 把 `fitRingValueFonts()` 挂到质量面板上：容器尺寸变化（显示/隐藏区域、窗口缩放）、
 * 圆环节点重建（`v-if` 换分支、图表重挂）、数值换了一批（刷新）都会重新量一次。
 *
 * 观察器只订阅 `childList` / `characterData`：写回的字号是容器上的 `style` 属性，
 * 不在订阅范围内，因此**不会自己触发自己**；数值 `<strong>` 是绝对定位，
 * 字号变化不改容器尺寸，`ResizeObserver` 也不会被字号写回反过来唤醒。
 */
export function useRingValueFontFit(host: Ref<HTMLElement | null>): void {
  let resizeObserver: ResizeObserver | undefined
  let mutationObserver: MutationObserver | undefined

  const refit = (): void => fitRingValueFonts(host.value)

  const disconnect = (): void => {
    resizeObserver?.disconnect()
    resizeObserver = undefined
    mutationObserver?.disconnect()
    mutationObserver = undefined
  }

  const connect = (root: HTMLElement | null): void => {
    disconnect()
    if (!root) return
    if (typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver(() => refit())
      resizeObserver.observe(root)
      Array.from(root.querySelectorAll<HTMLElement>('.ring-chart-wrap')).forEach((wrap) =>
        resizeObserver?.observe(wrap),
      )
    }
    if (typeof MutationObserver !== 'undefined') {
      mutationObserver = new MutationObserver(() => connect(root))
      mutationObserver.observe(root, { childList: true, characterData: true, subtree: true })
    }
    refit()
  }

  // `flush: 'post'`：等 DOM 落地后再量，`v-if` 换分支时拿到的是**新的**那一个面板。
  watch(host, (root) => connect(root), { flush: 'post', immediate: true })
  onUnmounted(disconnect)
}
