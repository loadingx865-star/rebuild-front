/**
 * 运行时内核能力探测 —— 现场老内核（Chrome 70 / 73 / 75）的 CSS 缺口兜底开关。
 *
 * ── 为什么要有这个文件 ──────────────────────────────────────────────────
 *
 * 现场最低内核是 QQ 浏览器 QB10（Chromium 70），实测设备内核 Chrome 73/75。
 * 本项目的构建期降级（`build.target` / `cssTarget` / `plugin-legacy`）只能处理
 * **语法**与**能被 lightningcss 降级的值**；下面两类缺口**在构建期无解**，
 * 因为它们是「同一条声明在新内核上要生效、在旧内核上要让位」的渐进增强：
 *
 *   1. `100dvh`（Chrome 108）—— 旧内核**整条声明丢弃**，回落到上一行裸 `100vh`；
 *      而安卓的 `100vh` 按「地址栏收起」算，比可见区高一条地址栏（实测 56px）。
 *      ⇒ 容器比屏幕高，锚在底部的按钮被切掉、`.panel-content` 被裁。
 *   2. flex `gap`（Chrome 84）—— 旧内核上间距塌成 0，门户到处贴在一起。
 *      ⚠️ 这一条**不能用 `@supports (gap: 1px)` 判**：属性名 `gap` 在 grid 里是支持的，
 *      于是 `CSS.supports('gap','10px')` 在 Chrome 73 上返回 **true**，
 *      `@supports not (gap:1px)` 的真值分支永远不触发。**只能量真实布局。**
 *
 * 做法：在这里探测一次，把结果写成 `<html>` 上的类名（`no-dvh` / `no-flex-gap`），
 * 源码里所有兜底样式都以这两个类为前缀。于是：
 *   · 新内核**不加类** ⇒ 兜底规则一条都不命中，视觉与现代浏览器完全一致（零回归）；
 *   · 旧内核加类 ⇒ 走兜底分支。
 *
 * 这个开关同时替代了「用 `@supports` 分叉」的写法 —— 后者还有第二个隐患：
 * lightningcss 在 `cssTarget: chrome70` 下会**按目标内核求值 `@supports` 条件**
 * 并内联/删除整块，可能把只该给旧内核的规则泄漏给所有内核。
 * 类名开关不经过 CSS 求值通道，构建器无从改写。
 *
 * ── 谁在用这两个类 ──────────────────────────────────────────────────────
 *
 *   · `html.no-dvh`      → `.portal-container` / `.dashboard-layout` / `.login-page` /
 *                          `.forbidden-page` 的 `height: var(--app-height)` 兜底
 *   · `html.no-flex-gap` → `scripts/vite-flex-gap-fallback.mjs` 在构建期，
 *                          为每条「flex 容器 + gap」规则追加的相邻兄弟 margin 兜底
 */

import { reactive } from 'vue'

/** 视口高度写入的 CSS 变量名；`--app-height` = 实测 `innerHeight`（px）。 */
const APP_HEIGHT_VARIABLE = '--app-height'

/**
 * 诊断：对象展开语法（`{ ...x }`）展开一个**响应式对象**是否可靠。
 *
 * 2026-09-30 现场实测（Chrome 73 机顶盒 + legacy 包）：同一次同步执行里
 * `Object.keys(x).length === 15` 而 `Object.keys({ ...x }).length === 0`；
 * 把值换成普通对象浅拷贝后，同一个写入点立刻从「写进 4 个空键」变成「16 键全保」。
 * 这条把筛选面板打死了（链式后果见 `src/utils/plainRecord.ts` 的注释）。
 *
 * 应用侧已经**不再依赖**这个行为（对响应式记录的拷贝一律走 `copyRecord()`），
 * 这里只探测一次并挂到 `<html>` 的类名与 `window.__RS_COMPAT__` 上 ——
 * **让下一轮真机复测一行就能判定**，不用再拆堆栈。
 */
export function supportsReactiveObjectSpread(): boolean {
  try {
    const sample = reactive({ a: '1', b: '2', c: '3' })
    return Object.keys({ ...sample }).length === 3
  } catch {
    return false
  }
}

/** `100dvh` 是否可用（Chrome 108+）。 */
export function supportsDynamicViewportHeight(): boolean {
  if (typeof CSS === 'undefined' || typeof CSS.supports !== 'function') return false
  try {
    return CSS.supports('height', '100dvh')
  } catch {
    return false
  }
}

/**
 * flex 布局的 `gap` 是否真的生效。
 *
 * **必须用真实布局量，不能信 `CSS.supports('gap', ...)`** —— 后者测的是属性名，
 * grid 的 gap 支持会让它返回 true（见文件头）。这里造一个离屏 flex 容器，
 * 两个子元素，量它们的实际间距。
 */
export function supportsFlexGap(): boolean {
  if (typeof document === 'undefined') return true
  const host = document.createElement('div')
  // left: -9999px 而不是 display:none —— 后者不产生布局盒，量不到间距。
  host.setAttribute(
    'style',
    'position:absolute;left:-9999px;top:0;display:flex;gap:10px;width:100px',
  )
  const first = document.createElement('i')
  const second = document.createElement('i')
  first.setAttribute('style', 'width:10px;height:1px')
  second.setAttribute('style', 'width:10px;height:1px')
  host.appendChild(first)
  host.appendChild(second)
  const appended = document.body || document.documentElement
  appended.appendChild(host)
  let working = false
  try {
    const rect = second.getBoundingClientRect()
    const firstRect = first.getBoundingClientRect()
    working = rect.left - firstRect.right > 1
  } finally {
    host.parentNode?.removeChild(host)
  }
  return working
}

/**
 * 安装兜底：写类名 + （无 `dvh` 时）把实测视口高度写进 `--app-height`。
 *
 * 返回值是卸载函数，主要供单测使用；应用入口不需要卸载。
 */
export function installRuntimeCompat(): () => void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return () => {}

  const root = document.documentElement
  const hasDvh = supportsDynamicViewportHeight()
  const hasFlexGap = supportsFlexGap()
  const reactiveSpread = supportsReactiveObjectSpread()

  // 类名开关：**只在缺口存在时加**。新内核上不加类 ⇒ 兜底规则全部不命中。
  root.classList.toggle('no-dvh', !hasDvh)
  root.classList.toggle('no-flex-gap', !hasFlexGap)
  root.classList.toggle('no-reactive-spread', !reactiveSpread)

  // 不参与业务逻辑：只给真机复测留一条「一行就能看」的判据。
  ;(window as unknown as Record<string, unknown>).__RS_COMPAT__ = {
    dvh: hasDvh,
    flexGap: hasFlexGap,
    reactiveSpread,
    innerHeight: window.innerHeight,
  }

  if (hasDvh) return () => {}

  let pending = 0
  const applyHeight = () => {
    pending = 0
    // `innerHeight` 就是「此刻真正可见的那一块」，正是 `dvh` 的语义。
    root.style.setProperty(APP_HEIGHT_VARIABLE, `${window.innerHeight}px`)
  }
  const scheduleHeight = () => {
    if (pending) return
    // rAF 只是合并抖动；老内核上 rAF 被降频时仍有下面的同步首帧兜底。
    pending = window.requestAnimationFrame
      ? window.requestAnimationFrame(applyHeight)
      : window.setTimeout(applyHeight, 0)
  }

  applyHeight()
  window.addEventListener('resize', scheduleHeight)
  window.addEventListener('orientationchange', scheduleHeight)
  // 地址栏伸缩在部分内核上只触发 visualViewport 的 resize。
  window.visualViewport?.addEventListener('resize', scheduleHeight)

  return () => {
    window.removeEventListener('resize', scheduleHeight)
    window.removeEventListener('orientationchange', scheduleHeight)
    window.visualViewport?.removeEventListener('resize', scheduleHeight)
    if (pending) {
      if (window.cancelAnimationFrame) window.cancelAnimationFrame(pending)
      else window.clearTimeout(pending)
    }
    root.classList.remove('no-dvh')
    root.style.removeProperty(APP_HEIGHT_VARIABLE)
  }
}
