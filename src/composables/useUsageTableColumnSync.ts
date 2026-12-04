import { nextTick, onMounted, onUnmounted, type Ref, watch } from 'vue'

function dataRows(bodyTable: HTMLTableElement): HTMLTableRowElement[] {
  return Array.from(bodyTable.querySelectorAll('tbody tr')).filter(
    (row) => !row.querySelector('.table-empty-row'),
  ) as HTMLTableRowElement[]
}

function measureCellWidth(cell: HTMLElement): number {
  return Math.ceil(Math.max(cell.scrollWidth, cell.offsetWidth, cell.getBoundingClientRect().width))
}

function measureColumnWidths(
  headerTable: HTMLTableElement,
  bodyTable: HTMLTableElement,
  minCellWidth = 48,
): number[] {
  const headerCells = Array.from(headerTable.querySelectorAll('thead th')) as HTMLElement[]
  const colCount = headerCells.length
  if (colCount === 0) return []

  const widths = Array.from({ length: colCount }, () => 0)
  headerCells.forEach((cell, index) => {
    widths[index] = Math.max(widths[index], measureCellWidth(cell))
  })

  for (const row of dataRows(bodyTable)) {
    Array.from(row.children).forEach((cell, index) => {
      if (!(cell instanceof HTMLElement) || index >= colCount) return
      widths[index] = Math.max(widths[index], measureCellWidth(cell))
    })
  }

  return widths.map((width) => Math.max(width, minCellWidth))
}

function applyColgroup(table: HTMLTableElement, widths: number[]) {
  let colgroup = table.querySelector('colgroup')
  if (!colgroup) {
    colgroup = document.createElement('colgroup')
    table.prepend(colgroup)
  }

  // `Element.replaceChildren()` was added in Chromium 86. The dashboards still
  // run on Chromium 70 devices, where calling it throws before either the
  // header or body table receives its measured column widths. Build the small
  // colgroup with the older DOM primitives instead.
  while (colgroup.firstChild) colgroup.removeChild(colgroup.firstChild)
  widths.forEach((width) => {
    const col = document.createElement('col')
    col.style.width = `${width}px`
    colgroup.appendChild(col)
  })
}

function fitColumnWidths(minWidths: number[], availableWidth: number): number[] {
  const minTotal = minWidths.reduce((sum, width) => sum + width, 0)
  if (availableWidth <= 0 || minTotal >= availableWidth) return minWidths

  const extra = availableWidth - minTotal
  const weights = minWidths.map((width) => width / minTotal)
  return minWidths.map((width, index) => Math.ceil(width + extra * weights[index]))
}

function distributeColumnWidths(minWidths: number[], availableWidth: number, minColWidth = 32): number[] {
  if (minWidths.length === 0 || availableWidth <= 0) return minWidths

  const minTotal = minWidths.reduce((sum, width) => sum + width, 0)
  if (minTotal <= availableWidth) return fitColumnWidths(minWidths, availableWidth)

  const widths = minWidths.map((width) => Math.max(minColWidth, Math.floor((width / minTotal) * availableWidth)))
  let overflow = widths.reduce((sum, width) => sum + width, 0) - availableWidth

  while (overflow > 0) {
    const shrinkable = widths
      .map((width, index) => ({ index, width }))
      .filter((item) => item.width > minColWidth)
      .sort((left, right) => right.width - left.width)

    if (shrinkable.length === 0) break

    for (const item of shrinkable) {
      if (overflow <= 0) break
      widths[item.index] -= 1
      overflow -= 1
    }
  }

  let deficit = availableWidth - widths.reduce((sum, width) => sum + width, 0)
  let index = 0
  while (deficit > 0) {
    widths[index % widths.length] += 1
    deficit -= 1
    index += 1
  }

  return widths
}

export interface UsageTableColumnSyncOptions {
  /** 禁止横向滚动，列宽压缩在容器内 */
  noHorizontalScroll?: boolean
  /** 自动缩小字号直至各列内容宽度可容纳 */
  adaptiveFontSize?: {
    min?: number
    max?: number
    cssVar?: string
    /** 在能容纳全量内容时优先使用 max */
    preferMax?: boolean
    /**
     * 字号按全量数据测量后锁定，轮播换页时不再缩小；
     * 仅在容器宽度变化或 dataKey 变化时重算。
     */
    stable?: boolean
  }
  /** 用于测量列宽/字号的隐藏全量表（避免分页 DOM 导致字号来回跳） */
  measurementBodySelector?: string
  /** 数据集变化时用于重置稳定字号，如 `() => rows.length` */
  dataKey?: () => string | number
  /** distributeColumnWidths 的最小列宽 */
  minColumnWidth?: number
}

function setShellFontSize(shell: HTMLElement, cssVar: string, fontSize: number) {
  shell.style.setProperty(cssVar, `${fontSize}px`)
}

function resolveMeasureBodyTable(
  shell: HTMLElement,
  bodyTable: HTMLTableElement,
  options: UsageTableColumnSyncOptions,
): HTMLTableElement {
  const selector = options.measurementBodySelector
  if (!selector) return bodyTable

  const measureTable = shell.querySelector(selector)
  return measureTable instanceof HTMLTableElement ? measureTable : bodyTable
}

function resolveAdaptiveFontSize(
  shell: HTMLElement,
  headerTable: HTMLTableElement,
  bodyTable: HTMLTableElement,
  availableWidth: number,
  options: UsageTableColumnSyncOptions,
): number | null {
  const adaptive = options.adaptiveFontSize
  if (!adaptive) return null

  const cssVar = adaptive.cssVar ?? '--usage-table-adaptive-font-size'
  const minFont = adaptive.min ?? 10
  const maxFont = adaptive.max ?? 26
  const minCellWidth = options.minColumnWidth ?? 24
  let chosen = minFont

  const fitsAt = (fontSize: number) => {
    setShellFontSize(shell, cssVar, fontSize)
    const minWidths = measureColumnWidths(headerTable, bodyTable, minCellWidth)
    const minTotal = minWidths.reduce((sum, width) => sum + width, 0)
    return minTotal <= availableWidth
  }

  if (adaptive.preferMax && fitsAt(maxFont)) {
    chosen = maxFont
  } else {
    for (let fontSize = maxFont; fontSize >= minFont; fontSize -= 1) {
      if (fitsAt(fontSize)) {
        chosen = fontSize
        break
      }
    }
  }

  setShellFontSize(shell, cssVar, chosen)
  return chosen
}

export function useUsageTableColumnSync(
  shellRef: Ref<HTMLElement | null>,
  bodyWrapperRef: Ref<HTMLElement | null>,
  watchSource?: () => unknown,
  options: UsageTableColumnSyncOptions = {},
) {
  let resizeObserver: ResizeObserver | undefined
  let resizeFrame: number | undefined
  let syncingScroll = false
  let stableFontSize: number | null = null
  let stableDataKey: string | number | null = null
  let lastShellWidth = -1
  let lastObservedShellWidth = -1
  let cachedMinWidths: number[] | null = null
  let cachedDataKey: string | number | null = null

  function applyMeasuredColumns(
    shell: HTMLElement,
    headerTable: HTMLTableElement,
    bodyTable: HTMLTableElement,
    bodyWrapper: HTMLElement,
    columnWidths: number[],
    tableWidth: number,
    fitToContainer: boolean,
  ) {
    for (const table of [headerTable, bodyTable]) {
      table.style.tableLayout = 'fixed'
      table.style.width = `${tableWidth}px`
      table.style.maxWidth = fitToContainer ? '100%' : ''
      applyColgroup(table, columnWidths)
    }

    bodyWrapper.style.overflowX = options.noHorizontalScroll ? 'hidden' : ''

    const header = shell.querySelector('.usage-table-header')
    if (header instanceof HTMLElement) {
      const scrollbarWidth = Math.max(0, bodyWrapper.offsetWidth - bodyWrapper.clientWidth)
      header.style.paddingRight = `${scrollbarWidth}px`
    }
  }

  function syncColumns() {
    const shell = shellRef.value
    const bodyWrapper = bodyWrapperRef.value
    if (!shell || !bodyWrapper) return

    const headerTable = shell.querySelector('.usage-table-header .usage-table')
    const bodyTable = shell.querySelector('.usage-table-body .usage-table')
    if (!(headerTable instanceof HTMLTableElement) || !(bodyTable instanceof HTMLTableElement)) return

    const scrollbarWidth = Math.max(0, bodyWrapper.offsetWidth - bodyWrapper.clientWidth)
    const availableWidth = Math.max(0, shell.clientWidth - scrollbarWidth)
    const widthChanged = lastShellWidth < 0 || Math.abs(availableWidth - lastShellWidth) >= 1
    const fitToContainer = options.noHorizontalScroll
      || shell.classList.contains('usage-table-shell--fit')

    const measureBodyTable = resolveMeasureBodyTable(shell, bodyTable, options)
    const adaptive = options.adaptiveFontSize
    const cssVar = adaptive?.cssVar ?? '--usage-table-adaptive-font-size'
    const dataKey = options.dataKey?.() ?? null
    const dataKeyChanged = cachedDataKey === null || dataKey !== cachedDataKey
    const fontDataKeyChanged = stableFontSize === null || dataKey !== stableDataKey

    if (adaptive?.stable) {
      if (fontDataKeyChanged) {
        const chosen = resolveAdaptiveFontSize(shell, headerTable, measureBodyTable, availableWidth, options)
        if (chosen !== null) {
          stableFontSize = chosen
          stableDataKey = dataKey
        }
      } else if (stableFontSize !== null) {
        setShellFontSize(shell, cssVar, stableFontSize)
      }
    } else {
      resolveAdaptiveFontSize(shell, headerTable, measureBodyTable, availableWidth, options)
    }

    const minColWidth = options.minColumnWidth ?? (fitToContainer ? 28 : 32)
    let minWidths = cachedMinWidths

    if (!minWidths || dataKeyChanged || widthChanged) {
      for (const table of [headerTable, bodyTable]) {
        table.style.tableLayout = 'auto'
        table.style.width = 'max-content'
        table.querySelector('colgroup')?.remove()
      }

      minWidths = measureColumnWidths(headerTable, measureBodyTable, minColWidth)
      cachedMinWidths = minWidths
      cachedDataKey = dataKey
      lastShellWidth = availableWidth
    }

    if (minWidths.length === 0) return

    const columnWidths = fitToContainer
      ? distributeColumnWidths(minWidths, availableWidth, minColWidth)
      : fitColumnWidths(minWidths, availableWidth)
    const tableWidth = fitToContainer
      ? availableWidth
      : columnWidths.reduce((sum, width) => sum + width, 0)

    applyMeasuredColumns(shell, headerTable, bodyTable, bodyWrapper, columnWidths, tableWidth, fitToContainer)
  }

  function onBodyScroll() {
    const shell = shellRef.value
    const bodyWrapper = bodyWrapperRef.value
    const header = shell?.querySelector('.usage-table-header')
    if (!(bodyWrapper instanceof HTMLElement) || !(header instanceof HTMLElement)) return
    if (syncingScroll) return
    syncingScroll = true
    header.scrollLeft = bodyWrapper.scrollLeft
    syncingScroll = false
  }

  function scheduleColumnSync() {
    if (resizeFrame !== undefined) cancelAnimationFrame(resizeFrame)
    resizeFrame = requestAnimationFrame(() => {
      resizeFrame = undefined
      syncColumns()
      onBodyScroll()
    })
  }

  function onShellResize(entries: ResizeObserverEntry[]) {
    const entry = entries[0]
    if (!entry) return
    const nextWidth = entry.contentRect.width
    if (lastObservedShellWidth >= 0 && Math.abs(nextWidth - lastObservedShellWidth) < 0.5) return
    lastObservedShellWidth = nextWidth
    scheduleColumnSync()
  }

  function refreshColumnSync() {
    void nextTick(() => {
      scheduleColumnSync()
    })
  }

  onMounted(() => {
    const shell = shellRef.value
    const bodyWrapper = bodyWrapperRef.value
    if (!shell || !bodyWrapper) return

    lastShellWidth = shell.clientWidth
    lastObservedShellWidth = shell.clientWidth
    resizeObserver = new ResizeObserver(onShellResize)
    resizeObserver.observe(shell)
    bodyWrapper.addEventListener('scroll', onBodyScroll, { passive: true })
    refreshColumnSync()
  })

  onUnmounted(() => {
    if (resizeFrame !== undefined) cancelAnimationFrame(resizeFrame)
    resizeObserver?.disconnect()
    bodyWrapperRef.value?.removeEventListener('scroll', onBodyScroll)
  })

  if (watchSource) {
    watch(watchSource, refreshColumnSync, { deep: true })
  }

  return { refreshColumnSync }
}
