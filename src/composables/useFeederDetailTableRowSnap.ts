import { nextTick, onMounted, onUnmounted, ref, type Ref } from 'vue'
import { releaseDetailTableRowSnapForElement } from '@/composables/useDetailTableRowSnap'

const DEFAULT_HEADER_HEIGHT_PX = 46
const DEFAULT_ROW_HEIGHT_PX = 36
const DEFAULT_PAGINATION_HEIGHT_PX = 38
/** 18px 字体配合 line-height 1.1 与上下 2px 内边距时的可读行高下限。 */
const MIN_ROW_HEIGHT_PX = 24
/** 预留底部间隙，避免末行边框/亚像素渲染被容器裁切。 */
const TABLE_BOTTOM_BUFFER_PX = 2

/** Feeder 明细表固定每页行数（相对旧版 20 行让出 2 行给顶部汇总区）。 */
export const FEEDER_DETAIL_TABLE_ROWS_PER_PAGE = 18
export const FEEDER_DETAIL_TABLE_RELEASED_ROWS = 20 - FEEDER_DETAIL_TABLE_ROWS_PER_PAGE

function panelHeadingHeight(panel: HTMLElement): number {
  const heading = panel.querySelector('.panel-heading')
  return heading instanceof HTMLElement ? heading.offsetHeight : 0
}

function paginationFooterHeight(body: HTMLElement): number {
  const footer = body.querySelector('.feeder-detail-pagination')
  if (!(footer instanceof HTMLElement)) return DEFAULT_PAGINATION_HEIGHT_PX
  const style = getComputedStyle(footer)
  const marginTop = parseFloat(style.marginTop) || 0
  return footer.offsetHeight + marginTop
}

function measureHeaderHeight(shell: HTMLElement): number {
  const headerRow = shell.querySelector('thead tr')
  if (headerRow instanceof HTMLElement) {
    // offsetHeight stays in layout pixels; getBoundingClientRect is scaled under portal transform.
    const height = headerRow.offsetHeight
    if (height > 0) return Math.round(height)
  }
  return DEFAULT_HEADER_HEIGHT_PX
}

function panelBodyBudget(panel: HTMLElement): number {
  const panelStyle = getComputedStyle(panel)
  const padding =
    (parseFloat(panelStyle.paddingTop) || 0) + (parseFloat(panelStyle.paddingBottom) || 0)
  return Math.max(0, panel.clientHeight - panelHeadingHeight(panel) - padding)
}

function availableBodyHeight(shell: HTMLElement): number {
  const body = shell.closest('.detail-table-panel__body')
  const panel = shell.closest('.dashboard-surface')
  const paginationHeight = body instanceof HTMLElement
    ? paginationFooterHeight(body)
    : DEFAULT_PAGINATION_HEIGHT_PX

  if (panel instanceof HTMLElement && panel.clientHeight > 0) {
    const panelBudget = panelBodyBudget(panel)
    if (panelBudget <= 0) return 0

    if (body instanceof HTMLElement && body.clientHeight > 0) {
      const bodyBudget = Math.max(0, body.clientHeight - paginationHeight)
      return Math.min(bodyBudget, Math.max(0, panelBudget - paginationHeight))
    }

    return Math.max(0, panelBudget - paginationHeight)
  }

  if (body instanceof HTMLElement && body.clientHeight > 0) {
    return Math.max(0, body.clientHeight - paginationHeight)
  }

  return 0
}

export function useFeederDetailTableRowSnap(shellRef: Ref<HTMLElement | null>) {
  const visibleRowCount = ref(FEEDER_DETAIL_TABLE_ROWS_PER_PAGE)
  let resizeObserver: ResizeObserver | undefined
  let debounceTimer: ReturnType<typeof window.setTimeout> | undefined
  let observedBody: HTMLElement | null = null
  let layoutSignature = ''
  let updatingLayout = false

  function updateLayout() {
    const shell = shellRef.value
    if (!shell || updatingLayout) return

    const headerHeight = measureHeaderHeight(shell)
    const bodyAvailable = availableBodyHeight(shell)
    if (bodyAvailable <= headerHeight) return

    const rowBudget = Math.max(
      0,
      bodyAvailable - headerHeight - TABLE_BOTTOM_BUFFER_PX,
    )
    const rowHeight = Math.max(
      MIN_ROW_HEIGHT_PX,
      Math.floor(rowBudget / FEEDER_DETAIL_TABLE_ROWS_PER_PAGE),
    )
    const snappedHeight = Math.min(
      bodyAvailable,
      headerHeight + FEEDER_DETAIL_TABLE_ROWS_PER_PAGE * rowHeight,
    )
    const nextSignature = `${bodyAvailable}:${snappedHeight}:${rowHeight}:${headerHeight}`
    if (nextSignature === layoutSignature) return

    updatingLayout = true
    visibleRowCount.value = FEEDER_DETAIL_TABLE_ROWS_PER_PAGE
    layoutSignature = nextSignature
    shell.style.setProperty('--feeder-detail-row-height', `${rowHeight}px`)
    shell.style.flex = '0 0 auto'
    shell.style.height = `${snappedHeight}px`
    shell.style.maxHeight = `${snappedHeight}px`
    shell.style.minHeight = '0'
    shell.style.overflowY = 'hidden'
    updatingLayout = false

    requestAnimationFrame(() => {
      const table = shell.querySelector('table')
      if (!(table instanceof HTMLElement)) return

      // scrollHeight/offsetHeight match clientHeight budgeting; getBoundingClientRect is scaled in portal preview.
      const measuredHeight = Math.ceil(Math.max(table.offsetHeight, table.scrollHeight, shell.scrollHeight))
      const fittedHeight = Math.min(bodyAvailable, measuredHeight)
      if (fittedHeight > snappedHeight) {
        shell.style.height = `${fittedHeight}px`
        shell.style.maxHeight = `${fittedHeight}px`
        shell.style.overflowY = 'hidden'
      } else if (measuredHeight > fittedHeight + 0.5) {
        shell.style.overflowY = 'auto'
      }
    })
  }

  function refreshLayout() {
    nextTick(updateLayout)
  }

  function scheduleLayout() {
    if (debounceTimer) window.clearTimeout(debounceTimer)
    debounceTimer = window.setTimeout(refreshLayout, 80)
  }

  onMounted(() => {
    const shell = shellRef.value
    if (!shell) return
    shell.dataset.detailRowSnap = 'managed'
    releaseDetailTableRowSnapForElement(shell)

    observedBody = shell.closest('.detail-table-panel__body')
    if (!(observedBody instanceof HTMLElement)) {
      observedBody = shell.closest('.dashboard-surface')
    }

    scheduleLayout()

    resizeObserver = new ResizeObserver(scheduleLayout)
    const panel = shell.closest('.dashboard-surface')
    if (panel instanceof HTMLElement) resizeObserver.observe(panel)
    if (observedBody) resizeObserver.observe(observedBody)
    resizeObserver.observe(shell)
  })

  onUnmounted(() => {
    if (debounceTimer) window.clearTimeout(debounceTimer)
    resizeObserver?.disconnect()
    observedBody = null
  })

  return { refreshLayout: scheduleLayout, visibleRowCount }
}
