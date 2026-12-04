import { onMounted, onUnmounted, type Ref } from 'vue'
import { releaseDetailTableRowSnapForElement } from '@/composables/useDetailTableRowSnap'

/** 钢网明细表最小行高（内容不低于此值时才继续增行） */
export const TECH_TABLE_ROW_HEIGHT_PX = 48
/** 超过此行数时跳过逐行测量，避免大表打开时阻塞主线程。 */
const TECH_TABLE_LAYOUT_ROW_CAP = 120
/** 钢网明细表表头高度默认值（22px 字体 + 排序控件 + 遮罩留白） */
export const TECH_TABLE_HEADER_HEIGHT_PX = 52

type TechTableRowSnapOptions = {
  sectionSelector?: string
  toolbarSelector?: string
  rowSelector?: string
  headerSelector?: string
  defaultRowHeight?: number
  defaultHeaderHeight?: number
  /** 同一批数据使用稳定的统一行高，仅在视口或缩放变化时重新测量。 */
  stableRowHeight?: boolean
  /** 用户滚动优先：不吸附行边界，也不执行自动翻页。 */
  manualScrollOnly?: boolean
}

function toolbarBlock(toolbar: HTMLElement): number {
  const style = getComputedStyle(toolbar)
  return toolbar.offsetHeight + (parseFloat(style.marginBottom) || 0)
}

function dataRows(wrapper: HTMLElement, rowSelector: string): HTMLElement[] {
  return Array.from(wrapper.querySelectorAll(rowSelector)) as HTMLElement[]
}

function setFixedHeaderHeight(
  wrapper: HTMLElement,
  fallback: number,
): number {
  // The stencil header is a visual contract, not an adaptive row.  Feeding an
  // occasionally broken table-row measurement back into this variable made one
  // transient expansion permanent and eventually let the header consume the
  // entire detail viewport.  Keep the scroll offset and CSS height stable.
  const headerHeight = Math.max(1, Math.ceil(fallback))
  wrapper.style.setProperty('--tech-table-header-height', `${headerHeight}px`)
  return headerHeight
}

function offsetTopWithinScroller(scroller: HTMLElement, el: HTMLElement): number {
  const table = el.closest('table')
  if (table instanceof HTMLElement && scroller.contains(table)) {
    return table.offsetTop + el.offsetTop
  }

  let top = 0
  let node: HTMLElement | null = el
  while (node && node !== scroller) {
    top += node.offsetTop
    const parent: HTMLElement | null = node.offsetParent instanceof HTMLElement ? node.offsetParent : null
    if (!parent) break
    if (!scroller.contains(parent)) {
      let fallback = 0
      let walk: HTMLElement | null = el
      while (walk && walk !== scroller) {
        fallback += walk.offsetTop
        walk = walk.parentElement
        if (walk && !scroller.contains(walk)) break
      }
      return fallback
    }
    node = parent
  }
  return top
}

function rowSnapScrollTop(wrapper: HTMLElement, row: HTMLElement, headerHeight: number): number {
  return Math.max(0, Math.round(offsetTopWithinScroller(wrapper, row) - headerHeight))
}

function measureRowStride(wrapper: HTMLElement, rowSelector: string, headerSelector: string, fallback: number): number {
  const rows = dataRows(wrapper, rowSelector)
  if (rows.length >= 2) {
    const stride = offsetTopWithinScroller(wrapper, rows[1]) - offsetTopWithinScroller(wrapper, rows[0])
    if (stride > 0) return stride
  }
  if (rows.length >= 1) {
    const height = rows[0].offsetHeight
    if (height > 0) return height
  }

  const headerRow = wrapper.querySelector(`${headerSelector} tr`)
  if (headerRow instanceof HTMLElement) {
    const headerHeight = headerRow.offsetHeight
    if (headerHeight > 0) return headerHeight
  }

  return fallback
}

function rowsOnScreen(bodyViewport: number, dataRowCount: number, minRowHeight: number): number {
  const minSlots = Math.max(1, Math.floor(bodyViewport / minRowHeight))
  if (dataRowCount <= 0) return minSlots
  return Math.max(1, Math.min(dataRowCount, minSlots))
}

/** 横向滚动条占用高度（宽表常见）；避免最后一行被滚动条遮住。 */
function horizontalScrollbarReserve(wrapper: HTMLElement): number {
  const layoutReserve = wrapper.offsetHeight - wrapper.clientHeight
  if (layoutReserve > 0.5) return Math.ceil(layoutReserve)

  if (wrapper.scrollWidth <= wrapper.clientWidth + 0.5) return 0

  const style = getComputedStyle(wrapper)
  const overflowX = style.overflowX
  if (overflowX !== 'auto' && overflowX !== 'scroll' && overflowX !== 'overlay') return 0

  const reserved = parseFloat(style.getPropertyValue('--tech-table-h-scrollbar-size'))
  if (Number.isFinite(reserved) && reserved > 0) return reserved

  return 22
}

function applyAdaptiveRowHeights(
  wrapper: HTMLElement,
  bodyViewport: number,
  headerHeight: number,
  dataRowCount: number,
  minRowHeight: number,
): number {
  const capacity = Math.max(1, Math.floor(bodyViewport / minRowHeight))
  const visibleSlots = dataRowCount > 0 ? Math.max(1, Math.min(dataRowCount, capacity)) : capacity
  const rawRowHeight = dataRowCount > 0 && dataRowCount < capacity
    ? minRowHeight
    : bodyViewport / visibleSlots
  const rowHeight = Math.max(minRowHeight, Math.round(rawRowHeight * 100) / 100)
  wrapper.style.setProperty('--tech-table-row-height', `${rowHeight}px`)
  wrapper.style.setProperty('--tech-table-scroll-padding-top', `${Math.ceil(headerHeight)}px`)
  wrapper.style.setProperty('--detail-table-scroll-padding-top', `${Math.ceil(headerHeight)}px`)
  return rowHeight
}

/** 全屏缩放后若首行被表头压住或末行露出半行，逐步减小行高直至整行可见。 */
function shrinkRowsUntilFullyVisible(
  wrapper: HTMLElement,
  rowSelector: string,
  headerHeight: number,
  minRowHeight: number,
): void {
  const rows = dataRows(wrapper, rowSelector)
  if (rows.length === 0) return

  const headerBottom = headerHeight
  const hScrollbar = horizontalScrollbarReserve(wrapper)
  const viewportBottom = wrapper.clientHeight - hScrollbar

  let rowHeight = parseFloat(getComputedStyle(wrapper).getPropertyValue('--tech-table-row-height'))
  if (!Number.isFinite(rowHeight) || rowHeight <= 0) rowHeight = minRowHeight

  const hasClippedRow = () => {
    for (const row of rows) {
      const top = offsetTopWithinScroller(wrapper, row) - wrapper.scrollTop
      const bottom = top + row.offsetHeight
      if (bottom <= headerBottom + 0.5) continue
      if (top >= viewportBottom - 0.5) break
      if (top < headerBottom - 0.5) return true
      if (bottom > viewportBottom + 0.5) return true
    }
    return false
  }

  while (hasClippedRow() && rowHeight > minRowHeight) {
    rowHeight = Math.max(minRowHeight, Math.round((rowHeight - 0.5) * 100) / 100)
    wrapper.style.setProperty('--tech-table-row-height', `${rowHeight}px`)
  }
}

function alignScrollToRowBoundary(
  wrapper: HTMLElement,
  rowSelector: string,
  headerHeight: number,
): void {
  const rows = dataRows(wrapper, rowSelector)
  if (rows.length === 0) return

  const headerBottom = headerHeight
  const max = Math.max(0, wrapper.scrollHeight - wrapper.clientHeight)
  const first = rows[0]
  const firstTop = offsetTopWithinScroller(wrapper, first)
  const minScroll = Math.max(0, firstTop - headerBottom)
  const target = Math.min(max, Math.max(minScroll, wrapper.scrollTop))

  if (Math.abs(wrapper.scrollTop - target) > 0.5) {
    wrapper.scrollTop = target
  }

  if (firstVisibleRowOverlapsHeader(wrapper, rowSelector, headerHeight)) {
    wrapper.scrollTop = Math.min(max, minScroll)
  }
}

function rowSnapOffsets(
  wrapper: HTMLElement,
  rowSelector: string,
  headerHeight: number,
  includeBottomAnchor: boolean,
): number[] {
  const rows = dataRows(wrapper, rowSelector)
  if (rows.length === 0) return [0]

  const offsets = new Set<number>()
  for (const row of rows) {
    offsets.add(rowSnapScrollTop(wrapper, row, headerHeight))
  }

  if (includeBottomAnchor) {
    const max = Math.max(0, wrapper.scrollHeight - wrapper.clientHeight)
    offsets.add(max)
  }

  return [...offsets].sort((left, right) => left - right)
}

function firstVisibleRowOverlapsHeader(
  wrapper: HTMLElement,
  rowSelector: string,
  headerHeight: number,
): boolean {
  const headerBottom = headerHeight
  for (const row of dataRows(wrapper, rowSelector)) {
    const top = offsetTopWithinScroller(wrapper, row) - wrapper.scrollTop
    const bottom = top + row.offsetHeight
    if (bottom <= headerBottom + 0.5) continue
    return top < headerBottom - 0.5
  }
  return false
}

function hasPartialVisibleRow(
  wrapper: HTMLElement,
  rowSelector: string,
  headerHeight: number,
): boolean {
  const rows = dataRows(wrapper, rowSelector)
  if (rows.length === 0) return false

  const headerBottom = headerHeight
  const hScrollbar = horizontalScrollbarReserve(wrapper)
  const viewportBottom = wrapper.clientHeight - hScrollbar

  for (const row of rows) {
    const top = offsetTopWithinScroller(wrapper, row) - wrapper.scrollTop
    const bottom = top + row.offsetHeight
    if (bottom <= headerBottom + 0.5) continue
    if (top >= viewportBottom - 0.5) break
    const visibleHeight = Math.min(bottom, viewportBottom) - Math.max(top, headerBottom)
    if (visibleHeight > 0.5 && visibleHeight < row.offsetHeight - 0.5) return true
  }
  return false
}

/** 仅在出现半行时轻量吸附，避免自由滚动过程中频繁跳动。 */
function correctPartialRowScroll(
  wrapper: HTMLElement,
  rowSelector: string,
  headerHeight: number,
): void {
  if (!hasPartialVisibleRow(wrapper, rowSelector, headerHeight)) return

  const max = Math.max(0, wrapper.scrollHeight - wrapper.clientHeight)
  const current = wrapper.scrollTop
  const offsets = rowSnapOffsets(wrapper, rowSelector, headerHeight, true)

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

  if (firstVisibleRowOverlapsHeader(wrapper, rowSelector, headerHeight)) {
    for (const row of dataRows(wrapper, rowSelector)) {
      const candidate = rowSnapScrollTop(wrapper, row, headerHeight)
      if (candidate <= wrapper.scrollTop + 0.5) continue
      wrapper.scrollTop = Math.min(max, candidate)
      break
    }
  }
}

function measureStableRowHeight(
  wrapper: HTMLElement,
  rowSelector: string,
  headerHeight: number,
  minRowHeight: number,
): number {
  const hScrollbar = horizontalScrollbarReserve(wrapper)
  const bodyViewport = Math.max(0, wrapper.clientHeight - headerHeight - hScrollbar)
  const rows = dataRows(wrapper, rowSelector)
  const sampleRows = rows.length > TECH_TABLE_LAYOUT_ROW_CAP
    ? rows.slice(0, TECH_TABLE_LAYOUT_ROW_CAP)
    : rows
  const naturalRowHeight = sampleRows.reduce(
    (height, row) => Math.max(height, row.offsetHeight),
    minRowHeight,
  )
  const visibleRows = Math.max(1, Math.floor(bodyViewport / naturalRowHeight))
  return Math.max(
    naturalRowHeight,
    Math.floor((bodyViewport / visibleRows) * 100) / 100,
  )
}

export function useTechTableRowSnap(
  wrapperRef: Ref<HTMLElement | null>,
  options: TechTableRowSnapOptions = {},
) {
  const {
    sectionSelector = '.section-card',
    toolbarSelector = '.table-toolbar',
    rowSelector = '.tech-table tbody tr:not(.empty-row):not(.virtual-spacer-row)',
    headerSelector = '.tech-table thead',
    defaultRowHeight = TECH_TABLE_ROW_HEIGHT_PX,
    defaultHeaderHeight = TECH_TABLE_HEADER_HEIGHT_PX,
    stableRowHeight = false,
    manualScrollOnly = false,
  } = options

  let scrollEndTimer: ReturnType<typeof window.setTimeout> | undefined
  let resizeObserver: ResizeObserver | undefined
  let observedSection: HTMLElement | null = null
  let rowStride = defaultRowHeight
  let headerHeight = defaultHeaderHeight
  let userHasScrolled = false
  let layoutGeneration = 0
  let carouselPageIndex = 0
  let stableRowHeightPx = defaultRowHeight
  let stableRowHeightNeedsMeasure = stableRowHeight
  let lastStableLayoutViewport = -1

  function countRowsPerPage(el: HTMLElement): number {
    const rows = dataRows(el, rowSelector)
    if (rows.length === 0) return 1

    const headerBottom = headerHeight
    const hScrollbar = horizontalScrollbarReserve(el)
    const viewportBottom = el.clientHeight - hScrollbar
    let count = 0
    for (const row of rows) {
      const top = offsetTopWithinScroller(el, row) - el.scrollTop
      const bottom = top + row.offsetHeight
      if (bottom <= headerBottom + 0.5) continue
      if (top >= viewportBottom - 0.5) break
      if (bottom > viewportBottom + 0.5) break
      count += 1
    }

    return Math.max(1, count)
  }

  function visibleRowCapacity(el: HTMLElement, dataRowCount: number): number {
    const measured = countRowsPerPage(el)
    if (dataRowCount <= 0) return measured
    return Math.max(1, Math.min(dataRowCount, measured))
  }

  function getCarouselPageOffsets(): number[] {
    const el = wrapperRef.value
    if (!el) return [0]

    const rows = dataRows(el, rowSelector)
    if (rows.length === 0) return [0]

    const capacity = visibleRowCapacity(el, rows.length)
    const offsets = new Set<number>([0])

    for (let rowIndex = capacity; rowIndex < rows.length; rowIndex += capacity) {
      offsets.add(rowSnapScrollTop(el, rows[rowIndex], headerHeight))
    }

    const sorted = [...offsets].sort((left, right) => left - right)
    return sorted
  }

  function syncCarouselPageIndex() {
    const el = wrapperRef.value
    if (!el) return

    const offsets = getCarouselPageOffsets()
    if (offsets.length === 0) return

    const current = el.scrollTop
    let bestIndex = 0
    let bestDistance = Math.abs(current - offsets[0])
    for (let index = 1; index < offsets.length; index += 1) {
      const distance = Math.abs(current - offsets[index])
      if (distance < bestDistance) {
        bestDistance = distance
        bestIndex = index
      }
    }
    carouselPageIndex = bestIndex
  }

  function advanceCarouselPage() {
    if (manualScrollOnly) return
    const el = wrapperRef.value
    if (!el) return

    const offsets = getCarouselPageOffsets()
    if (offsets.length <= 1) return

    carouselPageIndex = (carouselPageIndex + 1) % offsets.length
    userHasScrolled = true
    el.scrollTop = offsets[carouselPageIndex] ?? 0
    alignScrollToRowBoundary(el, rowSelector, headerHeight)
  }

  function restartCarouselPage() {
    if (manualScrollOnly) return
    carouselPageIndex = 0
    const el = wrapperRef.value
    if (!el) return
    userHasScrolled = true
    el.scrollTop = 0
    alignScrollToRowBoundary(el, rowSelector, headerHeight)
  }

  function resetScrollTop(el: HTMLElement) {
    el.scrollTop = 0
    el.scrollLeft = 0
  }

  function snapScrollTop(includeBottomAnchor = true) {
    const el = wrapperRef.value
    if (!el || rowStride <= 0 || !userHasScrolled) return

    const offsets = rowSnapOffsets(el, rowSelector, headerHeight, includeBottomAnchor)
    const max = Math.max(0, el.scrollHeight - el.clientHeight)
    const current = el.scrollTop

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
    if (Math.abs(el.scrollTop - next) > 0.5) el.scrollTop = next

    if (firstVisibleRowOverlapsHeader(el, rowSelector, headerHeight)) {
      const rows = dataRows(el, rowSelector)
      for (const row of rows) {
        const candidate = rowSnapScrollTop(el, row, headerHeight)
        if (candidate <= el.scrollTop + 0.5) continue
        el.scrollTop = Math.min(max, candidate)
        break
      }
    }
  }

  function updateLayout() {
    const el = wrapperRef.value
    if (!el) return

    const section = el.closest(sectionSelector)
    const toolbar = section?.querySelector(toolbarSelector)
    if (!(section instanceof HTMLElement) || !(toolbar instanceof HTMLElement)) return

    const generation = ++layoutGeneration
    const scrollTopBeforeLayout = el.scrollTop

    el.style.flex = '1 1 0'
    el.style.minHeight = '0'
    el.style.height = ''
    el.style.maxHeight = ''

    headerHeight = setFixedHeaderHeight(el, defaultHeaderHeight)
    const dataRowCount = dataRows(el, rowSelector).length
    const headerBlock = headerHeight

    if (dataRowCount > TECH_TABLE_LAYOUT_ROW_CAP) {
      el.style.setProperty('--tech-table-row-height', `${defaultRowHeight}px`)
      el.style.setProperty('--tech-table-scroll-padding-top', `${Math.ceil(headerHeight)}px`)
      el.style.setProperty('--tech-table-scroll-padding-bottom', `${horizontalScrollbarReserve(el)}px`)
      rowStride = defaultRowHeight
      return
    }

    if (stableRowHeight) {
      const hScrollbar = horizontalScrollbarReserve(el)
      el.style.setProperty('--tech-table-row-height', `${stableRowHeightPx}px`)
      el.style.setProperty('--tech-table-scroll-padding-bottom', `${hScrollbar}px`)
    } else {
      for (let pass = 0; pass < 4; pass += 1) {
        const hScrollbar = horizontalScrollbarReserve(el)
        const bodyViewport = Math.max(0, el.clientHeight - headerBlock - hScrollbar)
        applyAdaptiveRowHeights(el, bodyViewport, headerHeight, dataRowCount, defaultRowHeight)
        el.style.setProperty('--tech-table-scroll-padding-bottom', `${hScrollbar}px`)
      }
    }

    rowStride = measureRowStride(el, rowSelector, headerSelector, defaultRowHeight)

    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        if (generation !== layoutGeneration) return
        const current = wrapperRef.value
        if (!current) return

        headerHeight = setFixedHeaderHeight(current, defaultHeaderHeight)
        const hScrollbar = horizontalScrollbarReserve(current)
        current.style.setProperty('--tech-table-scroll-padding-bottom', `${hScrollbar}px`)
        if (stableRowHeight) {
          const bodyViewport = Math.max(0, current.clientHeight - headerHeight - hScrollbar)
          const viewportChanged = Math.abs(bodyViewport - lastStableLayoutViewport) > 0.5
          if (stableRowHeightNeedsMeasure || viewportChanged) {
            stableRowHeightPx = measureStableRowHeight(
              current,
              rowSelector,
              headerHeight,
              defaultRowHeight,
            )
            lastStableLayoutViewport = bodyViewport
            stableRowHeightNeedsMeasure = false
          }
          current.style.setProperty('--tech-table-row-height', `${stableRowHeightPx}px`)
          shrinkRowsUntilFullyVisible(current, rowSelector, headerHeight, defaultRowHeight)
        } else {
          const dataRowCountAfterPaint = dataRows(current, rowSelector).length
          const headerBlock = headerHeight
          const bodyViewport = Math.max(0, current.clientHeight - headerBlock - hScrollbar)
          applyAdaptiveRowHeights(current, bodyViewport, headerHeight, dataRowCountAfterPaint, defaultRowHeight)
          shrinkRowsUntilFullyVisible(current, rowSelector, headerHeight, defaultRowHeight)
        }
        rowStride = measureRowStride(current, rowSelector, headerSelector, defaultRowHeight)

        if (manualScrollOnly) {
          const max = Math.max(0, current.scrollHeight - current.clientHeight)
          current.scrollTop = Math.min(max, Math.max(0, scrollTopBeforeLayout))
          correctPartialRowScroll(current, rowSelector, headerHeight)
          return
        }
        alignScrollToRowBoundary(current, rowSelector, headerHeight)

        const max = Math.max(0, current.scrollHeight - current.clientHeight)
        if (!userHasScrolled) {
          resetScrollTop(current)
          alignScrollToRowBoundary(current, rowSelector, headerHeight)
          return
        }

        if (current.scrollTop > max + 0.5) current.scrollTop = max
        snapScrollTop()
        syncCarouselPageIndex()
        const carouselOffsets = getCarouselPageOffsets()
        if (carouselOffsets.length > 0) {
          carouselPageIndex = Math.min(carouselPageIndex, carouselOffsets.length - 1)
          current.scrollTop = carouselOffsets[carouselPageIndex] ?? current.scrollTop
          alignScrollToRowBoundary(current, rowSelector, headerHeight)
        }
      })
    })
  }

  function onScrollEnd() {
    const el = wrapperRef.value
    if (!el) return
    if (manualScrollOnly) {
      correctPartialRowScroll(el, rowSelector, headerHeight)
      return
    }
    snapScrollTop()
  }

  function onScroll(event: Event) {
    if (event.isTrusted) {
      userHasScrolled = true
      syncCarouselPageIndex()
    }
    if (scrollEndTimer) window.clearTimeout(scrollEndTimer)
    scrollEndTimer = window.setTimeout(onScrollEnd, 100)
  }

  function onScaleChange() {
    stableRowHeightNeedsMeasure = stableRowHeight
    lastStableLayoutViewport = -1
    updateLayout()
  }

  onMounted(() => {
    const el = wrapperRef.value
    if (!el) return
    el.dataset.detailRowSnap = 'managed'
    releaseDetailTableRowSnapForElement(el)
    userHasScrolled = false
    resetScrollTop(el)

    observedSection = el.closest(sectionSelector)
    if (!(observedSection instanceof HTMLElement)) {
      observedSection = el.parentElement
    }

    updateLayout()

    resizeObserver = new ResizeObserver(updateLayout)
    if (observedSection) resizeObserver.observe(observedSection)
    const toolbar = observedSection?.querySelector(toolbarSelector)
    if (toolbar instanceof HTMLElement) resizeObserver.observe(toolbar)
    resizeObserver.observe(el)

    el.addEventListener('scrollend', onScrollEnd)
    el.addEventListener('scroll', onScroll, { passive: true })
    window.addEventListener('dashboard:scaleChange', onScaleChange)
  })

  onUnmounted(() => {
    const el = wrapperRef.value
    if (scrollEndTimer) window.clearTimeout(scrollEndTimer)
    resizeObserver?.disconnect()
    observedSection = null
    layoutGeneration += 1
    window.removeEventListener('dashboard:scaleChange', onScaleChange)
    if (!el) return
    el.removeEventListener('scrollend', onScrollEnd)
    el.removeEventListener('scroll', onScroll)
  })

  return {
    refreshLayout: (options?: { remeasure?: boolean }) => {
      if (options?.remeasure) {
        stableRowHeightNeedsMeasure = stableRowHeight
        lastStableLayoutViewport = -1
      }
      updateLayout()
    },
    advanceCarouselPage,
    restartCarouselPage,
  }
}
