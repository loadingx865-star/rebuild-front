import { nextTick, onMounted, onUnmounted, type Ref } from 'vue'

const MAX_MEASURE_ROWS = 32

function measureCellWidth(cell: HTMLElement): number {
  const previousWhiteSpace = cell.style.whiteSpace
  cell.style.whiteSpace = 'nowrap'
  const width = Math.ceil(Math.max(cell.scrollWidth, cell.getBoundingClientRect().width))
  cell.style.whiteSpace = previousWhiteSpace
  return width
}

function measureColumnWidths(table: HTMLTableElement): number[] {
  const headerCells = Array.from(table.querySelectorAll('thead th')) as HTMLElement[]
  const columnCount = headerCells.length
  if (columnCount === 0) return []

  const widths = headerCells.map((cell) => measureCellWidth(cell))
  const bodyRows = Array.from(table.querySelectorAll('tbody tr')).slice(0, MAX_MEASURE_ROWS) as HTMLTableRowElement[]

  for (const row of bodyRows) {
    if (row.classList.contains('detail-table-pad-row')) continue

    Array.from(row.children).forEach((cell, index) => {
      if (!(cell instanceof HTMLTableCellElement) || index >= columnCount) return
      if (cell.colSpan > 1) return
      widths[index] = Math.max(widths[index], measureCellWidth(cell))
    })
  }

  return widths.map((width) => Math.max(width, 28))
}

function applyColgroup(table: HTMLTableElement, widths: number[]) {
  let colgroup = table.querySelector('colgroup')
  if (!colgroup) {
    colgroup = document.createElement('colgroup')
    table.prepend(colgroup)
  }
  const signature = widths.join(',')
  if (colgroup.dataset.widthSignature === signature) return

  colgroup.dataset.widthSignature = signature
  colgroup.replaceChildren(
    ...widths.map((width) => {
      const col = document.createElement('col')
      col.style.width = `${width}px`
      return col
    }),
  )
}

function fitColumnWidths(minWidths: number[], availableWidth: number): number[] {
  const minTotal = minWidths.reduce((sum, width) => sum + width, 0)
  if (availableWidth <= 0 || minTotal >= availableWidth) return minWidths

  const extra = availableWidth - minTotal
  const weights = minWidths.map((width) => width / minTotal)
  return minWidths.map((width, index) => Math.ceil(width + extra * weights[index]))
}

function distributeColumnWidths(minWidths: number[], availableWidth: number, minColWidth = 28): number[] {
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

function syncColumns(shell: HTMLElement) {
  const table = shell.querySelector('.detail-table')
  if (!(table instanceof HTMLTableElement)) return

  table.style.tableLayout = 'auto'
  table.style.width = 'max-content'
  table.querySelector('colgroup')?.remove()

  const minWidths = measureColumnWidths(table)
  if (minWidths.length === 0) return

  const availableWidth = Math.max(0, shell.clientWidth)
  const columnWidths = distributeColumnWidths(minWidths, availableWidth)

  table.style.tableLayout = 'fixed'
  table.style.width = '100%'
  table.style.maxWidth = '100%'
  table.style.minWidth = '0'
  shell.style.overflowX = 'hidden'
  applyColgroup(table, columnWidths)
}

export function useFeederDetailTableColumnSync(shellRef: Ref<HTMLElement | null>) {
  let resizeObserver: ResizeObserver | undefined
  let debounceTimer: ReturnType<typeof window.setTimeout> | undefined
  let syncing = false

  function refreshColumnSync() {
    void nextTick(() => {
      if (syncing) return
      const shell = shellRef.value
      if (!shell) return

      syncing = true
      try {
        syncColumns(shell)
      } finally {
        syncing = false
      }
    })
  }

  function scheduleColumnSync() {
    if (debounceTimer) window.clearTimeout(debounceTimer)
    debounceTimer = window.setTimeout(refreshColumnSync, 80)
  }

  onMounted(() => {
    const shell = shellRef.value
    if (!shell) return

    resizeObserver = new ResizeObserver(scheduleColumnSync)
    const panel = shell.closest('.dashboard-surface')
    if (panel instanceof HTMLElement) {
      resizeObserver.observe(panel)
    }

    scheduleColumnSync()
  })

  onUnmounted(() => {
    if (debounceTimer) window.clearTimeout(debounceTimer)
    resizeObserver?.disconnect()
  })

  return { refreshColumnSync: scheduleColumnSync }
}
