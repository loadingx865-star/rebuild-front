import { nextTick, onMounted, onUnmounted, watch, type Ref } from 'vue'

export type DetailTableRowSnapOptions = {
  sectionSelector?: string
  excludeSelectors?: string[]
  rowSelector?: string
  headerSelector?: string
  stickyBodyRowCount?: number
  headerOutsideScroll?: boolean
  defaultRowHeight?: number
  defaultHeaderHeight?: number
  resizeHeight?: boolean
  scrollSnap?: boolean
  /** 固定展示 tbody 行数（含 ALL 汇总行），表头另计一行。 */
  targetBodyRowCount?: number
  minRowHeight?: number
  rowHeightCssVar?: string
  headHeightCssVar?: string
}

type AttachedSnap = ReturnType<typeof attachDetailTableRowSnap>

const DEFAULT_SECTION_SELECTORS = [
  '.section-card',
  '.tech-card',
  '.dashboard-surface',
  '.panel-section',
  '.beat-table',
  '.dt-table',
  '.defect-table',
  '.bottom-section',
  '.summary-card',
  '.summary-table-wrap',
  '.right-panel',
  '.left-panel',
  '.order-panel',
  '.reference-table-area',
  '.production-table-panel',
  '.detail-orders-panel',
  '.detail-table-panel',
  '.table-card',
  '.table-container',
  '.sub-section',
  '.periodic-plan-overview',
  '.main-content',
  '.content-grid',
].join(', ')

const DEFAULT_EXCLUDE_SELECTORS = [
  '.section-title',
  '.panel-title',
  '.dashboard-panel-title',
  '.table-toolbar',
  '.feeder-detail-pagination',
  '.usage-table-header',
  '.sub-title',
  '.chart-container',
  '.matrix-title',
]

const DEFAULT_ROW_SELECTOR =
  'tbody tr:not(.empty-row):not(.detail-table-pad-row):not(.table-empty-row):not(.summary-empty-row)'

export const DETAIL_TABLE_SCROLL_CONTAINER_SELECTORS = [
  '.table-wrap',
  '.table-wrapper',
  '.dashboard-table-wrap',
  '.detail-table-wrap',
  '.detail-orders-table-wrap',
  '.timely-rate-table-wrap',
  '.summary-table-wrap',
  '.usage-table-body',
  '.feeder-detail-table-shell',
  '.table-shell',
  '.table-container',
  '.sub-section',
  '.periodic-plan-overview',
  '.detail-table-scroll',
  '.reference-table-scroll',
].join(', ')

const EXCLUDED_ANCESTOR_SELECTORS = [
  '.portal-sidebar',
  '.portal-filter-host',
  '.filter-panel',
  '.multi-combobox',
  '.combobox',
  '.raw-json',
]

const attachedByRoot = new WeakMap<HTMLElement, Map<HTMLElement, AttachedSnap>>()

function blockHeight(el: HTMLElement): number {
  const style = getComputedStyle(el)
  const margin = (parseFloat(style.marginTop) || 0) + (parseFloat(style.marginBottom) || 0)
  return el.offsetHeight + margin
}

function findSection(wrapper: HTMLElement, sectionSelector: string): HTMLElement | null {
  for (const selector of sectionSelector.split(',')) {
    const trimmed = selector.trim()
    if (!trimmed) continue
    const found = wrapper.closest(trimmed)
    if (found instanceof HTMLElement) return found
  }

  let node: HTMLElement | null = wrapper.parentElement
  while (node) {
    if (
      node.classList.contains('tech-dashboard')
      || node.classList.contains('dashboard-container')
      || node.classList.contains('reference-board')
    ) {
      return wrapper.parentElement
    }
    node = node.parentElement
  }

  return wrapper.parentElement
}

function dataRows(wrapper: HTMLElement, rowSelector: string): HTMLElement[] {
  return Array.from(wrapper.querySelectorAll(rowSelector)) as HTMLElement[]
}

function measureHeaderHeight(
  wrapper: HTMLElement,
  headerSelector: string,
  fallback: number,
): number {
  const header = wrapper.querySelector(headerSelector)
  if (header instanceof HTMLElement) {
    const height = header.getBoundingClientRect().height
    if (height > 0) return Math.round(height)
  }
  return fallback
}

function measureRowStride(
  wrapper: HTMLElement,
  rowSelector: string,
  headerSelector: string,
  fallback: number,
): number {
  const rows = dataRows(wrapper, rowSelector)
  if (rows.length >= 2) {
    const stride = rows[1].offsetTop - rows[0].offsetTop
    if (stride > 0) return Math.round(stride)
  }
  if (rows.length >= 1) {
    const height = rows[0].getBoundingClientRect().height
    if (height > 0) return Math.round(height)
  }

  const headerRow = wrapper.querySelector(`${headerSelector} tr`)
  if (headerRow instanceof HTMLElement) {
    const headerHeight = headerRow.getBoundingClientRect().height
    if (headerHeight > 0) return Math.round(headerHeight)
  }

  return fallback
}

function shouldExcludeInsideWrapper(node: HTMLElement, wrapper: HTMLElement, section: HTMLElement): boolean {
  if (section === wrapper) return wrapper.contains(node)
  return !wrapper.contains(node)
}

function availableWrapperHeight(
  wrapper: HTMLElement,
  section: HTMLElement,
  excludeSelectors: string[],
): number {
  const host = section === wrapper && section.parentElement instanceof HTMLElement
    ? section.parentElement
    : section

  const hostStyle = getComputedStyle(host)
  const padding =
    (parseFloat(hostStyle.paddingTop) || 0) + (parseFloat(hostStyle.paddingBottom) || 0)
  let excluded = 0

  for (const selector of excludeSelectors) {
    section.querySelectorAll(selector).forEach((node) => {
      if (node instanceof HTMLElement && shouldExcludeInsideWrapper(node, wrapper, section)) {
        excluded += blockHeight(node)
      }
    })
  }

  if (section === wrapper && host !== section) {
    for (const child of host.children) {
      if (child instanceof HTMLElement && child !== wrapper) {
        excluded += blockHeight(child)
      }
    }
  }

  return Math.max(0, host.clientHeight - padding - excluded)
}

function resolveAvailableHeight(
  wrapper: HTMLElement,
  sectionSelector: string,
  excludeSelectors: string[],
  minHeight: number,
): number {
  let section: HTMLElement | null = findSection(wrapper, sectionSelector)

  while (section) {
    const available = availableWrapperHeight(wrapper, section, excludeSelectors)
    if (available >= minHeight) return available
    section = section.parentElement
  }

  return Math.max(wrapper.clientHeight, minHeight)
}

function usageBodyAvailableHeight(wrapper: HTMLElement): number {
  const shell = wrapper.closest('.usage-table-shell')
  const section = shell?.parentElement
  if (!(shell instanceof HTMLElement) || !(section instanceof HTMLElement)) {
    return wrapper.clientHeight
  }

  const sectionStyle = getComputedStyle(section)
  const padding =
    (parseFloat(sectionStyle.paddingTop) || 0) + (parseFloat(sectionStyle.paddingBottom) || 0)

  const title = section.querySelector(':scope > .section-title, :scope > .dashboard-panel-title')
  const titleBlock =
    title instanceof HTMLElement
      ? title.offsetHeight + (parseFloat(getComputedStyle(title).marginBottom) || 0)
      : 0

  const header = shell.querySelector('.usage-table-header')
  const headerHeight =
    header instanceof HTMLElement ? header.offsetHeight : measureHeaderHeight(wrapper, 'thead', 37)

  return Math.max(0, section.clientHeight - padding - titleBlock - headerHeight)
}

function measureStickyBodyRowCount(wrapper: HTMLElement, rowSelector: string): number {
  const rows = dataRows(wrapper, rowSelector)
  let count = 0

  for (const row of rows) {
    const cell = row.querySelector('td')
    if (!(cell instanceof HTMLElement)) break
    if (getComputedStyle(cell).position !== 'sticky') break
    count += 1
  }

  return count
}

function rowSnapOffsets(
  wrapper: HTMLElement,
  rowSelector: string,
  frozenHeight: number,
  stickyBodyRowCount: number,
): number[] {
  const rows = dataRows(wrapper, rowSelector)
  if (rows.length === 0) return [0]

  const offsets = new Set<number>([0])
  const startIndex = Math.max(0, stickyBodyRowCount)
  for (let index = startIndex; index < rows.length; index += 1) {
    offsets.add(Math.max(0, rows[index].offsetTop - frozenHeight))
  }

  const max = Math.max(0, wrapper.scrollHeight - wrapper.clientHeight)
  offsets.add(max)

  return [...offsets].sort((left, right) => left - right)
}

function allowsVerticalScroll(el: HTMLElement): boolean {
  const style = getComputedStyle(el)
  if (style.overflowY === 'auto' || style.overflowY === 'scroll') return true
  return style.overflow === 'auto' || style.overflow === 'scroll'
}

function containsTable(el: HTMLElement): boolean {
  return el.querySelector('table') instanceof HTMLTableElement
}

function shouldSkipAutoAttach(el: HTMLElement): boolean {
  if (el.dataset.detailRowSnap === 'managed') return true
  if (el.dataset.fixedBodyRows) return true
  if (el.classList.contains('line-summary-shell')) return true
  // 线体看板工单区已用 sticky thead，勿叠加行吸附（会 scrollTop=0 并遮挡首行）。
  if (el.classList.contains('order-panel__viewport')) return true
  // HMI 工单区由固定 Grid 行约束高度，仅需面板内滚动；自动回写高度会触发布局振荡。
  if (el.classList.contains('hmi-work-order-panel')) return true
  // 板测产值分析由三等分 Grid 约束高度，良率数据只驱动仪表盘，不参与表格行高吸附。
  if (el.classList.contains('value-analysis-panel')) return true
  // 板测当班人员使用图片在上、信息在下的卡片 Grid；原始 SQL 表不直接展示，勿回写面板高度。
  if (el.classList.contains('detail-staff-panel')) return true

  for (const selector of EXCLUDED_ANCESTOR_SELECTORS) {
    if (el.closest(selector)) return true
  }

  const style = getComputedStyle(el)
  if (style.overflowY === 'hidden' && style.overflow !== 'auto' && style.overflow !== 'scroll') {
    return true
  }

  return false
}

function shouldDisableScrollSnap(el: HTMLElement): boolean {
  return el.classList.contains('table-container--carousel')
}

function pruneNestedContainers(containers: HTMLElement[]): HTMLElement[] {
  return containers.filter((container) =>
    !containers.some((other) => other !== container && container.contains(other)),
  )
}

export function resolveDetailTableRowSnapOptions(wrapper: HTMLElement): DetailTableRowSnapOptions {
  const headerOutsideScroll = wrapper.classList.contains('usage-table-body')
  const rowStride = measureRowStride(wrapper, DEFAULT_ROW_SELECTOR, 'thead', 30)
  const stickyBodyRowCount = headerOutsideScroll
    ? 0
    : measureStickyBodyRowCount(wrapper, DEFAULT_ROW_SELECTOR)

  return {
    sectionSelector: DEFAULT_SECTION_SELECTORS,
    excludeSelectors: DEFAULT_EXCLUDE_SELECTORS,
    rowSelector: DEFAULT_ROW_SELECTOR,
    headerSelector: 'thead',
    stickyBodyRowCount,
    headerOutsideScroll,
    defaultRowHeight: rowStride,
    defaultHeaderHeight: rowStride,
    resizeHeight: true,
    scrollSnap: !shouldDisableScrollSnap(wrapper),
  }
}

export function attachDetailTableRowSnap(
  wrapper: HTMLElement,
  options: DetailTableRowSnapOptions = {},
): { cleanup: () => void; refreshLayout: () => void } {
  const {
    sectionSelector = DEFAULT_SECTION_SELECTORS,
    excludeSelectors = DEFAULT_EXCLUDE_SELECTORS,
    rowSelector = DEFAULT_ROW_SELECTOR,
    headerSelector = 'thead',
    stickyBodyRowCount = measureStickyBodyRowCount(wrapper, rowSelector),
    headerOutsideScroll = wrapper.classList.contains('usage-table-body'),
    defaultRowHeight = 30,
    defaultHeaderHeight = 30,
    resizeHeight = true,
    scrollSnap = !shouldDisableScrollSnap(wrapper),
  } = options

  let rowStride = defaultRowHeight
  let headerHeight = defaultHeaderHeight
  let frozenHeight = 0
  let scrollEndTimer: ReturnType<typeof window.setTimeout> | undefined
  let observedSection: HTMLElement | null = null

  wrapper.dataset.detailRowSnap = 'attached'

  function snapScrollTop() {
    if (!scrollSnap || rowStride <= 0) return

    const offsets = rowSnapOffsets(wrapper, rowSelector, frozenHeight, stickyBodyRowCount)
    const max = Math.max(0, wrapper.scrollHeight - wrapper.clientHeight)
    const current = wrapper.scrollTop

    let target = offsets[0]
    let minDistance = Math.abs(current - target)
    for (const offset of offsets) {
      if (offset > max + 0.5) break
      const distance = Math.abs(current - offset)
      if (distance < minDistance) {
        minDistance = distance
        target = offset
      }
    }

    const next = Math.min(max, Math.max(0, target))
    if (Math.abs(wrapper.scrollTop - next) > 0.5) wrapper.scrollTop = next
  }

  function applyRowHeightVars(stride: number) {
    const rowVar = options.rowHeightCssVar ?? '--repair-table-row-height'
    const headVar = options.headHeightCssVar ?? '--repair-table-head-row-height'
    wrapper.style.setProperty(rowVar, `${stride}px`)
    wrapper.style.setProperty(headVar, `${stride}px`)
  }

  function updateLayout() {
    const {
      targetBodyRowCount,
      minRowHeight = 22,
    } = options

    rowStride = measureRowStride(wrapper, rowSelector, headerSelector, defaultRowHeight)
    headerHeight = headerOutsideScroll
      ? 0
      : measureHeaderHeight(wrapper, headerSelector, defaultHeaderHeight)
    frozenHeight = headerOutsideScroll
      ? 0
      : headerHeight + stickyBodyRowCount * rowStride

    wrapper.style.setProperty('--detail-table-scroll-padding-top', `${frozenHeight}px`)

    if (resizeHeight && rowStride > 0) {
      const available = headerOutsideScroll
        ? usageBodyAvailableHeight(wrapper)
        : resolveAvailableHeight(wrapper, sectionSelector, excludeSelectors, rowStride)

      if (targetBodyRowCount != null) {
        const totalVisibleRows = 1 + targetBodyRowCount
        rowStride = Math.max(minRowHeight, Math.floor(available / totalVisibleRows))
        headerHeight = rowStride
        frozenHeight = headerOutsideScroll
          ? 0
          : headerHeight + stickyBodyRowCount * rowStride
        applyRowHeightVars(rowStride)
        wrapper.style.setProperty('--detail-table-scroll-padding-top', `${frozenHeight}px`)

        const snappedHeight = rowStride * totalVisibleRows
        wrapper.style.flex = '0 0 auto'
        wrapper.style.height = `${snappedHeight}px`
        wrapper.style.maxHeight = `${snappedHeight}px`
        wrapper.style.minHeight = '0'
      } else {
        const scrollableViewport = Math.max(0, available - frozenHeight)
        const visibleRows = Math.max(1, Math.floor(scrollableViewport / rowStride))
        const snappedHeight = frozenHeight + visibleRows * rowStride

        wrapper.style.flex = '0 0 auto'
        wrapper.style.height = `${snappedHeight}px`
        wrapper.style.maxHeight = `${snappedHeight}px`
        wrapper.style.minHeight = '0'
      }

      if (headerOutsideScroll) {
        const shell = wrapper.closest('.usage-table-shell')
        const header = shell?.querySelector('.usage-table-header')
        if (header instanceof HTMLElement) {
          const scrollbarWidth = Math.max(0, wrapper.offsetWidth - wrapper.clientWidth)
          header.style.paddingRight = `${scrollbarWidth}px`
        }
      }
    }

    requestAnimationFrame(() => {
      const max = Math.max(0, wrapper.scrollHeight - wrapper.clientHeight)
      if (wrapper.scrollTop > max + 0.5) wrapper.scrollTop = max
      snapScrollTop()
    })
  }

  function onScroll() {
    if (!scrollSnap) return
    if (scrollEndTimer) window.clearTimeout(scrollEndTimer)
    scrollEndTimer = window.setTimeout(snapScrollTop, 100)
  }

  observedSection = findSection(wrapper, sectionSelector)
  updateLayout()

  const resizeObserver = new ResizeObserver(updateLayout)
  if (observedSection) resizeObserver.observe(observedSection)
  resizeObserver.observe(wrapper)

  if (scrollSnap) {
    wrapper.addEventListener('scrollend', snapScrollTop)
    wrapper.addEventListener('scroll', onScroll, { passive: true })
  }

  const cleanup = () => {
    if (scrollEndTimer) window.clearTimeout(scrollEndTimer)
    resizeObserver?.disconnect()
    if (scrollSnap) {
      wrapper.removeEventListener('scrollend', snapScrollTop)
      wrapper.removeEventListener('scroll', onScroll)
    }
    delete wrapper.dataset.detailRowSnap
    delete (wrapper as HTMLElement & { __detailTableRowSnapCleanup?: () => void }).__detailTableRowSnapCleanup
  }

  ;(wrapper as HTMLElement & { __detailTableRowSnapCleanup?: () => void }).__detailTableRowSnapCleanup = cleanup

  return {
    cleanup,
    refreshLayout: updateLayout,
  }
}

export function releaseDetailTableRowSnapForElement(element: HTMLElement) {
  const cleanup = (element as HTMLElement & { __detailTableRowSnapCleanup?: () => void }).__detailTableRowSnapCleanup
  cleanup?.()
}

export function useDetailTableRowSnap(
  wrapperRef: Ref<HTMLElement | null>,
  options: DetailTableRowSnapOptions = {},
) {
  let attached: AttachedSnap | undefined

  onMounted(() => {
    const wrapper = wrapperRef.value
    if (!wrapper) return
    releaseDetailTableRowSnapForElement(wrapper)
    attached = attachDetailTableRowSnap(wrapper, options)
  })

  onUnmounted(() => {
    attached?.cleanup()
    attached = undefined
  })

  return {
    refreshLayout: () => {
      attached?.refreshLayout()
    },
  }
}

function collectScrollContainers(root: HTMLElement): HTMLElement[] {
  const nodes = new Set<HTMLElement>()

  root.querySelectorAll(DETAIL_TABLE_SCROLL_CONTAINER_SELECTORS).forEach((node) => {
    if (!(node instanceof HTMLElement)) return
    if (shouldSkipAutoAttach(node)) return
    if (!allowsVerticalScroll(node)) return
    if (!containsTable(node)) return
    nodes.add(node)
  })

  root.querySelectorAll('*').forEach((node) => {
    if (!(node instanceof HTMLElement)) return
    if (nodes.has(node)) return
    if (shouldSkipAutoAttach(node)) return
    if (!allowsVerticalScroll(node)) return
    if (!containsTable(node)) return
    nodes.add(node)
  })

  return pruneNestedContainers([...nodes])
}

function refreshAutoAttached(
  root: HTMLElement,
  resolveOptions?: (el: HTMLElement) => DetailTableRowSnapOptions,
) {
  let attached = attachedByRoot.get(root)
  if (!attached) {
    attached = new Map()
    attachedByRoot.set(root, attached)
  }

  const seen = new Set<HTMLElement>()

  for (const container of collectScrollContainers(root)) {
    if (container.dataset.detailRowSnap === 'managed') {
      if (attached.has(container)) {
        attached.get(container)?.cleanup()
        attached.delete(container)
      }
      continue
    }

    seen.add(container)
    if (attached.has(container)) {
      attached.get(container)?.refreshLayout()
      continue
    }

    const options = resolveOptions ? resolveOptions(container) : resolveDetailTableRowSnapOptions(container)
    attached.set(container, attachDetailTableRowSnap(container, options))
  }

  for (const [container, state] of attached.entries()) {
    if (seen.has(container)) continue
    state.cleanup()
    attached.delete(container)
  }
}

export function useDetailTableRowSnapAll(
  rootRef: Ref<HTMLElement | null>,
  options: {
    resolveOptions?: (el: HTMLElement) => DetailTableRowSnapOptions
  } = {},
) {
  let mutationObserver: MutationObserver | undefined
  let debounceTimer: ReturnType<typeof window.setTimeout> | undefined

  function clearAttached(root: HTMLElement): void {
    attachedByRoot.get(root)?.forEach((state) => state.cleanup())
    attachedByRoot.delete(root)
  }

  function isStencilDashboardMounted(root: HTMLElement): boolean {
    return root.querySelector('[data-dashboard-kind="stencil-status"]') instanceof HTMLElement
  }

  function scheduleRefresh() {
    const root = rootRef.value
    // The stencil dashboard owns its table layout and deliberately marks its
    // body with data-fixed-body-rows. Avoid traversing every descendant on each
    // snapshot DOM patch; the Portal-wide observer otherwise turns a 10s poll
    // into a full-tree scan for a potentially very large table.
    if (root && isStencilDashboardMounted(root)) {
      clearAttached(root)
      return
    }
    if (debounceTimer) window.clearTimeout(debounceTimer)
    debounceTimer = window.setTimeout(refresh, 120)
  }

  function refresh() {
    const root = rootRef.value
    if (!root) return
    if (isStencilDashboardMounted(root)) {
      clearAttached(root)
      return
    }
    refreshAutoAttached(root, options.resolveOptions)
  }

  onMounted(() => {
    scheduleRefresh()

    mutationObserver = new MutationObserver(scheduleRefresh)
    if (rootRef.value) {
      mutationObserver.observe(rootRef.value, { childList: true, subtree: true })
    }

    window.addEventListener('dashboard:scaleChange', scheduleRefresh)
    window.addEventListener('resize', scheduleRefresh)
  })

  watch(rootRef, (root, previous) => {
    if (previous) {
      attachedByRoot.get(previous)?.forEach((state) => state.cleanup())
      attachedByRoot.delete(previous)
    }
    if (mutationObserver) {
      mutationObserver.disconnect()
      if (root) mutationObserver.observe(root, { childList: true, subtree: true })
    }
    scheduleRefresh()
  })

  onUnmounted(() => {
    if (debounceTimer) window.clearTimeout(debounceTimer)
    mutationObserver?.disconnect()
    window.removeEventListener('dashboard:scaleChange', scheduleRefresh)
    window.removeEventListener('resize', scheduleRefresh)

    const root = rootRef.value
    if (!root) return
    clearAttached(root)
  })

  return { refreshLayout: () => nextTick(refresh) }
}
