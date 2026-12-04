import { getDisplayFullscreenElement, onDisplayFullscreenChange } from './displayFullscreen'

/** Android/WebView 不绘制原生 title 气泡，即便接了鼠标也一样；不能用 hover 媒体查询判断。 */
export function needsDashboardTitleTooltip(userAgent: string): boolean {
  return /Android|Smart[ -]?TV|HbbTV|Tizen|Web[O0]S|NetCast|AFT\w+|Linux.*(?:aarch64|armv\d)/i.test(userAgent)
}

const DASHBOARD_ROOT = '.screen-layout-viewport, .portal-display-root'
// 这些区域已有自己的完整信息浮窗，继续交给原有交互。
const CUSTOM_TOOLTIP = '.maintenance-cell, [role="tooltip"]'

/** 只接管电视端看板里的原生 title；不修改标题属性、布局或已有自定义浮窗。 */
export function installDashboardTitleTooltip(): () => void {
  if (!needsDashboardTitleTooltip(navigator.userAgent)) return () => {}

  let target: HTMLElement | null = null
  let tooltip: HTMLDivElement | null = null
  let timer = 0
  let observer: MutationObserver | null = null

  function hide(): void {
    window.clearTimeout(timer)
    timer = 0
    observer?.disconnect()
    observer = null
    tooltip?.remove()
    tooltip = null
    target = null
  }

  function findTarget(node: EventTarget | null): HTMLElement | null {
    if (!(node instanceof Element) || node.closest(CUSTOM_TOOLTIP)) return null
    const candidate = node.closest<HTMLElement>('[title]')
    if (!candidate?.getAttribute('title')?.trim() || !candidate.closest(DASHBOARD_ROOT)) return null
    return candidate
  }

  function show(): void {
    timer = 0
    const anchor = target
    const text = anchor?.getAttribute('title')
    if (!anchor?.isConnected || !text?.trim()) return hide()
    const fullscreen = getDisplayFullscreenElement()
    if (fullscreen && !fullscreen.contains(anchor)) return hide()

    tooltip = document.createElement('div')
    tooltip.className = 'dashboard-title-tooltip'
    tooltip.setAttribute('role', 'tooltip')
    // 用 textContent 保留原文，后端内容不能作为 HTML 执行。
    tooltip.textContent = text
    const rect = anchor.getBoundingClientRect()
    const scale = anchor.offsetWidth > 0 ? rect.width / anchor.offsetWidth : 1
    const fontSize = Math.max(12, Math.min(24, 20 * scale))
    Object.assign(tooltip.style, {
      position: 'fixed', left: '0', top: '0', zIndex: '2147483647',
      boxSizing: 'border-box', pointerEvents: 'none',
      maxWidth: `${Math.max(1, Math.min(520 * scale, window.innerWidth - 16))}px`,
      maxHeight: `${Math.max(1, window.innerHeight - 16)}px`, overflow: 'hidden',
      padding: '6px 8px', border: '1px solid #77819a', borderRadius: '3px',
      background: '#29324e', color: '#fff', fontSize: `${fontSize}px`,
      fontFamily: "'Microsoft YaHei', 'PingFang SC', sans-serif", fontWeight: '400',
      lineHeight: '1.35', whiteSpace: 'pre-wrap', wordBreak: 'break-word',
      boxShadow: '0 2px 8px rgba(0,0,0,.3)', visibility: 'hidden',
    })
    // 跳出画布 transform/overflow；全屏时必须放在全屏元素内。
    ;(fullscreen ?? document.body).appendChild(tooltip)
    const { width, height } = tooltip.getBoundingClientRect()
    const above = rect.top - height - 6
    tooltip.style.left = `${Math.max(8, Math.min(rect.left, window.innerWidth - width - 8))}px`
    tooltip.style.top = `${Math.max(8, Math.min(above >= 8 ? above : rect.bottom + 6, window.innerHeight - height - 8))}px`
    tooltip.style.visibility = 'visible'
  }

  function start(next: HTMLElement | null): void {
    if (next === target) return
    hide()
    if (!next) return
    target = next
    timer = window.setTimeout(show, 450)
    const originalTitle = next.getAttribute('title')
    // 轮询换行/切换筛选/组件卸载时，不让浮窗继续指向旧数据。
    observer = new MutationObserver(() => {
      if (!next.isConnected || next.getAttribute('title') !== originalTitle) hide()
    })
    const root = next.closest(DASHBOARD_ROOT)
    if (root) observer.observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ['title'] })
  }

  const onOver = (event: MouseEvent) => start(findTarget(event.target))
  const onOut = (event: MouseEvent) => {
    if (!target?.contains(event.relatedTarget instanceof Node ? event.relatedTarget : null)) hide()
  }
  const onFocus = (event: FocusEvent) => start(findTarget(event.target))
  const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') hide() }
  const onScroll = (event: Event) => {
    // 只关闭随当前滚动容器移动的提示；其他面板自动滚动不能打断这里的悬浮。
    if (target && (!(event.target instanceof Element) || event.target.contains(target))) hide()
  }
  // Chrome70 的 mouse 事件在接鼠标的 Android 电视上可用；不依赖 PointerEvent 或 hover:hover。
  document.addEventListener('mouseover', onOver)
  document.addEventListener('mouseout', onOut)
  document.addEventListener('focusin', onFocus)
  document.addEventListener('focusout', hide)
  document.addEventListener('keydown', onKey)
  document.addEventListener('scroll', onScroll, true)
  window.addEventListener('resize', hide)
  window.addEventListener('blur', hide)
  const removeFullscreenListener = onDisplayFullscreenChange(hide)
  return () => {
    hide()
    document.removeEventListener('mouseover', onOver)
    document.removeEventListener('mouseout', onOut)
    document.removeEventListener('focusin', onFocus)
    document.removeEventListener('focusout', hide)
    document.removeEventListener('keydown', onKey)
    document.removeEventListener('scroll', onScroll, true)
    window.removeEventListener('resize', hide)
    window.removeEventListener('blur', hide)
    removeFullscreenListener()
  }
}
