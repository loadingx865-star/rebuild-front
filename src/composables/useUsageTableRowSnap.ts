import { onMounted, onUnmounted, type Ref } from 'vue'
import { releaseDetailTableRowSnapForElement } from '@/composables/useDetailTableRowSnap'

/** 与 .usage-table th/td 的 height 一致（实测失败时的回退值） */
export const USAGE_TABLE_ROW_HEIGHT_PX = 52
export const USAGE_TABLE_HEADER_HEIGHT_PX = 52

function sectionTitleBlock(section: HTMLElement): number {
  const title = section.querySelector(':scope > .section-title, :scope > .dashboard-panel-title')
  if (!(title instanceof HTMLElement)) return 0
  const titleStyle = getComputedStyle(title)
  return title.offsetHeight + (parseFloat(titleStyle.marginBottom) || 0)
}

function availableBodyHeight(bodyEl: HTMLElement, measureFromParent = false): number {
  const shell = bodyEl.closest('.usage-table-shell')
  if (!(shell instanceof HTMLElement)) return bodyEl.clientHeight

  const header = shell.querySelector('.usage-table-header')
  const headerHeight = header instanceof HTMLElement ? header.offsetHeight : USAGE_TABLE_HEADER_HEIGHT_PX

  const section = shell.parentElement
  if (section instanceof HTMLElement) {
    const sectionStyle = getComputedStyle(section)
    const paddingTop = parseFloat(sectionStyle.paddingTop) || 0
    const paddingBottom = parseFloat(sectionStyle.paddingBottom) || 0
    const fromSection = section.clientHeight - paddingTop - paddingBottom - sectionTitleBlock(section)
    if (measureFromParent || fromSection > shell.clientHeight) {
      if (fromSection > headerHeight + 1) {
        return Math.max(0, fromSection - headerHeight)
      }
    }
  }

  if (shell.clientHeight > headerHeight + 1) {
    return Math.max(0, shell.clientHeight - headerHeight)
  }

  if (!(section instanceof HTMLElement)) return bodyEl.clientHeight

  const sectionStyle = getComputedStyle(section)
  const paddingTop = parseFloat(sectionStyle.paddingTop) || 0
  const paddingBottom = parseFloat(sectionStyle.paddingBottom) || 0
  const forShell = section.clientHeight - paddingTop - paddingBottom - sectionTitleBlock(section)

  return Math.max(0, forShell - headerHeight)
}

function dataRows(bodyEl: HTMLElement): HTMLElement[] {
  return Array.from(bodyEl.querySelectorAll('.usage-table tbody tr'))
    .filter((row) => !row.querySelector('.table-empty-row')) as HTMLElement[]
}

function measureRowStride(bodyEl: HTMLElement): number {
  const rows = dataRows(bodyEl)
  if (rows.length >= 2) {
    const stride = rows[1].offsetTop - rows[0].offsetTop
    if (stride > 0) return Math.round(stride)
  }
  if (rows.length >= 1) {
    const height = rows[0].getBoundingClientRect().height
    if (height > 0) return Math.round(height)
  }

  const shell = bodyEl.closest('.usage-table-shell')
  const headerRow = shell?.querySelector('.usage-table-header thead tr')
  if (headerRow instanceof HTMLElement) {
    const headerHeight = headerRow.getBoundingClientRect().height
    if (headerHeight > 0) return Math.round(headerHeight)
  }

  return USAGE_TABLE_ROW_HEIGHT_PX
}

function rowSnapOffsets(bodyEl: HTMLElement): number[] {
  const rows = dataRows(bodyEl)
  if (rows.length === 0) return [0]

  const offsets = rows.map((row) => row.offsetTop)
  const unique = [...new Set(offsets)].sort((a, b) => a - b)
  return unique.length > 0 ? unique : [0]
}

function applyRowHeights(rows: HTMLElement[], stride: number) {
  for (const row of rows) {
    row.style.height = `${stride}px`
    row.style.maxHeight = `${stride}px`
    for (const cell of row.children) {
      if (cell instanceof HTMLElement) {
        cell.style.height = `${stride}px`
        cell.style.maxHeight = `${stride}px`
      }
    }
  }
}

function clearRowHeights(rows: HTMLElement[]) {
  for (const row of rows) {
    row.style.height = ''
    row.style.maxHeight = ''
    for (const cell of row.children) {
      if (cell instanceof HTMLElement) {
        cell.style.height = ''
        cell.style.maxHeight = ''
      }
    }
  }
}

export interface UsageTableRowSnapOptions {
  /** 撑满可用高度并拉伸行高；默认 snap 仅显示整行并允许底部留白 */
  layout?: 'snap' | 'fill' | 'fixed-rows'
  /** 可视区域固定显示完整行数（配合 layout: 'fixed-rows'） */
  visibleRowCount?: number
  minFontSize?: number
  maxFontSize?: number
  /** 行高 → 字号比例，默认 0.42 */
  fontSizeRatio?: number
  /** 由列宽同步负责字号时不写入自适应字号 */
  skipAdaptiveFont?: boolean
  /** 滚停时按行吸附；规格表等需自由滚动时关闭 */
  enableScrollSnap?: boolean
  /** 可视区域严格等于 visibleRowCount 行高，不滚动，由外部分页 */
  exactVisibleRows?: boolean
  /** 从父容器分配高度测量可用行区，避免表体高度反馈导致行数缩水 */
  measureBodyFromParent?: boolean
  /** 固定行布局的表头占用行数；按 shell 布局高度一次分配，不依赖百分比表头测量。 */
  fixedHeaderRowCount?: number
}

function clearAdaptiveTableMetrics(shell: HTMLElement | null) {
  if (!shell) return
  shell.style.removeProperty('--usage-table-adaptive-font-size')
  shell.style.removeProperty('--usage-table-adaptive-row-h')
}

function applyAdaptiveTableMetrics(
  shell: HTMLElement | null,
  rowStride: number,
  options: UsageTableRowSnapOptions,
) {
  if (!shell) return
  shell.style.setProperty('--usage-table-adaptive-row-h', `${rowStride}px`)
  if (options.skipAdaptiveFont) return

  const minFont = options.minFontSize ?? 11
  const maxFont = options.maxFontSize ?? 24
  const fontRatio = options.fontSizeRatio ?? 0.42
  const fontSize = Math.min(maxFont, Math.max(minFont, Math.round(rowStride * fontRatio)))
  shell.style.setProperty('--usage-table-adaptive-font-size', `${fontSize}px`)
}

export function useUsageTableRowSnap(
  bodyWrapperRef: Ref<HTMLElement | null>,
  options: UsageTableRowSnapOptions = {},
) {
  let scrollEndTimer: ReturnType<typeof window.setTimeout> | undefined
  let layoutFrame: number | undefined
  let resizeObserver: ResizeObserver | undefined
  let observedSection: HTMLElement | null = null
  let rowStride = USAGE_TABLE_ROW_HEIGHT_PX
  let lastLayoutHeight = -1
  const scrollSnapEnabled = options.enableScrollSnap !== false
  const lockRowStride = options.exactVisibleRows === true

  function updateLayout() {
    const el = bodyWrapperRef.value
    if (!el) return

    const preservedScrollTop = scrollSnapEnabled ? 0 : el.scrollTop

    const rows = dataRows(el)
    const minStride = measureRowStride(el)
    const exactRows = options.exactVisibleRows === true
    const available = availableBodyHeight(el, exactRows || options.measureBodyFromParent === true)
    const shell = el.closest('.usage-table-shell')

    if (options.layout === 'fixed-rows') {
      const visibleCount = Math.max(1, options.visibleRowCount ?? 18)
      const headerRows = Math.max(0, options.fixedHeaderRowCount ?? 0)
      const fixedHeader = shell?.querySelector('.usage-table-header')
      const allocateHeader = headerRows > 0 && shell instanceof HTMLElement
        && fixedHeader instanceof HTMLElement && shell.clientHeight > 0
      const nextStride = Math.max(1, Math.floor(allocateHeader
        ? shell.clientHeight / (visibleCount + headerRows)
        : available / visibleCount))
      if (!lockRowStride || Math.abs(nextStride - rowStride) >= 1 || rows.length === 0) {
        rowStride = nextStride
      }
      const snappedHeight = visibleCount * rowStride

      if (allocateHeader) {
        const headerHeight = `${headerRows * rowStride}px`
        fixedHeader.style.flex = `0 0 ${headerHeight}`
        fixedHeader.style.height = headerHeight
        fixedHeader.style.minHeight = headerHeight
        fixedHeader.style.maxHeight = headerHeight
      }

      el.style.flex = exactRows ? '0 0 auto' : '1 1 auto'
      el.style.minHeight = '0'
      el.style.height = `${snappedHeight}px`
      el.style.maxHeight = `${snappedHeight}px`
      el.style.overflowY = exactRows ? 'hidden' : 'auto'
      if (exactRows) {
        applyRowHeights(rows, rowStride)
      } else {
        clearRowHeights(rows)
      }
      applyAdaptiveTableMetrics(shell instanceof HTMLElement ? shell : null, rowStride, options)
    } else if (options.layout === 'fill') {
      const rowCount = rows.length
      const maxVisibleAtMin = Math.max(1, Math.floor(available / minStride))

      el.style.flex = '1 1 auto'
      el.style.minHeight = '0'
      el.style.height = `${available}px`
      el.style.maxHeight = `${available}px`
      el.style.overflowY = 'auto'

      if (rowCount === 0) {
        rowStride = minStride
        clearRowHeights(rows)
      } else if (rowCount <= maxVisibleAtMin) {
        rowStride = Math.max(minStride, Math.floor(available / rowCount))
        applyRowHeights(rows, rowStride)
      } else {
        rowStride = minStride
        clearRowHeights(rows)
      }
      if (!options.skipAdaptiveFont) {
        applyAdaptiveTableMetrics(shell instanceof HTMLElement ? shell : null, rowStride, options)
      }
    } else {
      rowStride = minStride
      const visibleRows = Math.max(1, Math.floor(available / rowStride))
      const snappedHeight = visibleRows * rowStride

      el.style.flex = '0 0 auto'
      el.style.minHeight = ''
      el.style.height = `${snappedHeight}px`
      el.style.maxHeight = `${snappedHeight}px`
      el.style.overflowY = ''
      clearRowHeights(rows)
      clearAdaptiveTableMetrics(shell instanceof HTMLElement ? shell : null)
    }

    const shellForHeader = el.closest('.usage-table-shell')
    const header = shellForHeader?.querySelector('.usage-table-header')
    if (header instanceof HTMLElement) {
      const scrollbarWidth = Math.max(0, el.offsetWidth - el.clientWidth)
      header.style.paddingRight = `${scrollbarWidth}px`
    }

    if (!scrollSnapEnabled) {
      el.scrollTop = preservedScrollTop
    } else {
      requestAnimationFrame(snapScrollTop)
    }
  }

  function scheduleLayout() {
    if (layoutFrame !== undefined) return
    layoutFrame = requestAnimationFrame(() => {
      layoutFrame = undefined
      updateLayout()
    })
  }

  function snapScrollTop() {
    const el = bodyWrapperRef.value
    if (!el || rowStride <= 0) return

    const offsets = rowSnapOffsets(el)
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
  }

  function onScroll() {
    if (!scrollSnapEnabled) return
    if (scrollEndTimer) window.clearTimeout(scrollEndTimer)
    scrollEndTimer = window.setTimeout(snapScrollTop, 100)
  }

  function advanceCarouselPage() {
    const el = bodyWrapperRef.value
    if (!el || rowStride <= 0) return

    const offsets = rowSnapOffsets(el)
    const max = Math.max(0, el.scrollHeight - el.clientHeight)
    if (offsets.length <= 1 || max <= 0) return

    const visibleRows = options.layout === 'fixed-rows'
      ? Math.max(1, options.visibleRowCount ?? 18)
      : Math.max(1, Math.floor(el.clientHeight / rowStride))
    const current = el.scrollTop

    let currentIndex = 0
    for (let index = 0; index < offsets.length; index += 1) {
      if (offsets[index] <= current + 0.5) currentIndex = index
    }

    const nextIndex = currentIndex + visibleRows
    if (nextIndex >= offsets.length || current >= max - 0.5) {
      el.scrollTop = 0
      return
    }

    el.scrollTop = offsets[nextIndex]
  }

  function onSectionResize(entries: ResizeObserverEntry[]) {
    const entry = entries[0]
    if (!entry) return
    const nextHeight = entry.contentRect.height
    if (Math.abs(nextHeight - lastLayoutHeight) < 0.5) return
    lastLayoutHeight = nextHeight
    scheduleLayout()
  }

  onMounted(() => {
    const el = bodyWrapperRef.value
    if (!el) return
    el.dataset.detailRowSnap = 'managed'
    releaseDetailTableRowSnapForElement(el)

    observedSection = el.closest('.right-section, .panel-section, .spec-table-card, .left-section')
    if (!(observedSection instanceof HTMLElement)) {
      observedSection = el.parentElement
    }

    updateLayout()
    if (observedSection instanceof HTMLElement) {
      lastLayoutHeight = observedSection.getBoundingClientRect().height
    }

    resizeObserver = new ResizeObserver(lockRowStride ? onSectionResize : scheduleLayout)
    if (observedSection) resizeObserver.observe(observedSection)

    if (scrollSnapEnabled) {
      el.addEventListener('scrollend', snapScrollTop)
      el.addEventListener('scroll', onScroll, { passive: true })
    }
  })

  onUnmounted(() => {
    const el = bodyWrapperRef.value
    if (scrollEndTimer) window.clearTimeout(scrollEndTimer)
    if (layoutFrame !== undefined) cancelAnimationFrame(layoutFrame)
    resizeObserver?.disconnect()
    observedSection = null
    if (!el) return
    const shell = el.closest('.usage-table-shell')
    clearAdaptiveTableMetrics(shell instanceof HTMLElement ? shell : null)
    if (scrollSnapEnabled) {
      el.removeEventListener('scrollend', snapScrollTop)
      el.removeEventListener('scroll', onScroll)
    }
  })

  return { refreshLayout: updateLayout, advanceCarouselPage }
}
