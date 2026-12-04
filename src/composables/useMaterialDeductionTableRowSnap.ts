import { onMounted, onUnmounted, type Ref } from 'vue'
import { releaseDetailTableRowSnapForElement } from '@/composables/useDetailTableRowSnap'
import { fitMaterialDeductionReelNumbers } from '@/composables/materialDeductionReelFont'

/** 明细表可视区域内固定显示的数据行数（不含表头）；超出后通过鼠标滚动查看。 */
export const MATERIAL_DEDUCTION_VISIBLE_BODY_ROWS = 13
/** 与 SMTMaterialDeductionDashboard .material-deduction-table th/td height 一致（动态覆盖） */
export const MATERIAL_DEDUCTION_TABLE_ROW_HEIGHT_PX = 30
export const MATERIAL_DEDUCTION_TABLE_HEADER_HEIGHT_PX = 30

/**
 * 字号上限（px）——不是被行高卡住，而是被**最窄表头列的宽度**卡住。
 *
 * 2560×1440 画布下 `table-layout: fixed` 的列宽是确定的：
 *   colgroup 1500px 总和按比例摊到表宽（实测 2506px，宽表场景下 ~2528px）→
 *   「料卷剩余数量」/「下一料卷数量」两列各 150/1500 → 约 250.6px（~252.8px），
 *   减去左右各 10px 内边距，可用约 230.6px（~232.8px）。
 * 「料卷剩余数量」= 6 个汉字，字距 0.02em，实测宽度：
 *   36px → 219.6px（余量 ~11px）；37px → 225.6px（余量 ~5px）；38px → 231.6px（余量 ~1px，
 *   任何字体回退都会裁字）。
 * 行高换算下来的比例值远大于列宽能容纳的值，所以这里以上限封顶。
 *
 * 🔴 0928 提单调窄「站位」列（280 → 160 单位）时，六列 colgroup 之和仍保持 1500：
 *   「料卷剩余数量」「下一料卷数量」的 150 单位没动，所以 36/37px 这个封顶继续成立。
 *   谁要再动列宽，先回来改这里，并同步跑 `scripts/acceptance/kbn04-table-columns.mjs`
 *   的 B4 断言（它直接盯着这三列的实测宽度）。
 */
// 正文放大以便大屏阅读；表头仍由窄列的37px上限保护。
const MATERIAL_DEDUCTION_BODY_FONT_MAX_PX = 48
const MATERIAL_DEDUCTION_HEADER_FONT_MAX_PX = 37

function fontSizeForRowHeight(rowHeight: number, ratio = 0.7, maxSize = 22): number {
  return Math.max(12, Math.min(maxSize, Math.round(rowHeight * ratio) + 6))
}

function availableWrapperHeight(section: HTMLElement): number {
  const sectionStyle = getComputedStyle(section)
  const paddingTop = parseFloat(sectionStyle.paddingTop) || 0
  const paddingBottom = parseFloat(sectionStyle.paddingBottom) || 0
  return Math.max(0, section.clientHeight - paddingTop - paddingBottom)
}

function dataRows(wrapper: HTMLElement): HTMLElement[] {
  const table = wrapper.closest('.material-deduction-table')
  const root = table ?? wrapper
  return Array.from(root.querySelectorAll('tbody tr:not(.empty-row)')) as HTMLElement[]
}

// 大屏容器通过 transform 缩放：DOM rect 是屏幕像素，scrollTop/CSS height 是布局像素。
function wrapperScale(wrapper: HTMLElement): number {
  return wrapper.offsetHeight > 0 ? wrapper.getBoundingClientRect().height / wrapper.offsetHeight : 1
}

function measureHeaderHeight(wrapper: HTMLElement, fallback: number): number {
  const header = wrapper.closest('.material-deduction-table')?.querySelector('thead')
  if (header instanceof HTMLElement) {
    const height = header.getBoundingClientRect().height / wrapperScale(wrapper)
    if (height > 0) return height
  }
  return fallback
}

function measureRowStride(wrapper: HTMLElement, fallback: number): number {
  const rows = dataRows(wrapper)
  if (rows.length >= 2) {
    const stride = rows[1].offsetTop - rows[0].offsetTop
    if (stride > 0) return stride
  }
  if (rows.length >= 1) {
    const height = rows[0].getBoundingClientRect().height / wrapperScale(wrapper)
    if (height > 0) return height
  }

  const headerRow = wrapper.querySelector('.material-deduction-table thead tr')
  if (headerRow instanceof HTMLElement) {
    const headerHeight = headerRow.getBoundingClientRect().height / wrapperScale(wrapper)
    if (headerHeight > 0) return headerHeight
  }

  return fallback
}

function rowSnapOffsets(wrapper: HTMLElement): number[] {
  const rows = dataRows(wrapper)
  if (rows.length === 0) return [0]

  const offsets = new Set<number>([0])
  const baselineTop = rows[0].getBoundingClientRect().top
  const scale = wrapperScale(wrapper)
  for (let index = 0; index < rows.length; index += 1) {
    offsets.add(Math.max(0, (rows[index].getBoundingClientRect().top - baselineTop) / scale))
  }

  const max = Math.max(0, wrapper.scrollHeight - wrapper.clientHeight)
  offsets.add(max)

  return [...offsets].sort((left, right) => left - right)
}

function applyRowMetrics(
  el: HTMLElement,
  rowHeight: number,
): { headerHeight: number; rowStride: number } {
  const bodyFontSize = fontSizeForRowHeight(rowHeight, 0.74, MATERIAL_DEDUCTION_BODY_FONT_MAX_PX)
  const headerFontSize = fontSizeForRowHeight(rowHeight, 0.76, MATERIAL_DEDUCTION_HEADER_FONT_MAX_PX)

  el.style.setProperty('--material-deduction-row-height', `${rowHeight}px`)
  el.style.setProperty('--material-deduction-font-size', `${bodyFontSize}px`)
  el.style.setProperty('--material-deduction-header-font-size', `${headerFontSize}px`)
  el.style.setProperty('--material-deduction-header-height', `${rowHeight}px`)

  // 让 13 行（加表头）共同铺满滚动视口；数据超过 13 行时，tbody 的
  // 固有高度会继续增长，由 tbody 的 overflow-y 提供鼠标滚动。
  const table = el.closest('.material-deduction-table')
  if (table instanceof HTMLElement) {
    table.style.setProperty('--material-deduction-row-height', `${rowHeight}px`)
    table.style.setProperty('--material-deduction-font-size', `${bodyFontSize}px`)
    table.style.setProperty('--material-deduction-header-font-size', `${headerFontSize}px`)
    table.style.setProperty('--material-deduction-header-height', `${rowHeight}px`)
    table.querySelectorAll('thead tr, tbody tr:not(.empty-row)').forEach((row) => {
      if (row instanceof HTMLElement) row.style.height = `${rowHeight}px`
    })
  }

  return { headerHeight: rowHeight, rowStride: rowHeight }
}

export function useMaterialDeductionTableRowSnap(wrapperRef: Ref<HTMLElement | null>) {
  let resizeObserver: ResizeObserver | undefined
  let observedSection: HTMLElement | null = null
  let rowStride = MATERIAL_DEDUCTION_TABLE_ROW_HEIGHT_PX
  let headerHeight = MATERIAL_DEDUCTION_TABLE_HEADER_HEIGHT_PX

  function snapScrollTop() {
    const el = wrapperRef.value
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

  function updateLayout() {
    const el = wrapperRef.value
    if (!el) return

    const section = el.closest('.bottom-section .section-card')
    if (!(section instanceof HTMLElement)) return

    // 直接以表格外层 viewport 的内容高度计算，排除 section-card 的边框/内边距误差。
    // 这样表头 + 13 行数据始终恰好落在可视区域内，最后一行不会被卡片裁掉。
    const tableViewport = el.closest('.table-wrapper')
    const available = tableViewport instanceof HTMLElement
      ? tableViewport.clientHeight
      : availableWrapperHeight(section)

    el.style.flex = '0 0 auto'
    el.style.minHeight = '0'

    const viewportHeight = el.clientHeight
    // 为阈值分组的 2px 分割线预留空间，避免最后一行被视口底部裁掉。
    const separatorAllowance = 4
    const rowHeight = viewportHeight > 0
      ? Math.max(1, (available - separatorAllowance) / (MATERIAL_DEDUCTION_VISIBLE_BODY_ROWS + 1))
      : MATERIAL_DEDUCTION_TABLE_ROW_HEIGHT_PX
    // 表头固定在 tbody 外，滚动区只容纳 13 行数据。
    const bodyHeight = rowHeight * MATERIAL_DEDUCTION_VISIBLE_BODY_ROWS + separatorAllowance
    el.style.height = `${bodyHeight}px`
    el.style.maxHeight = `${bodyHeight}px`
    const metrics = applyRowMetrics(el, rowHeight)
    fitMaterialDeductionReelNumbers(el)
    headerHeight = metrics.headerHeight
    rowStride = metrics.rowStride

    requestAnimationFrame(() => {
      headerHeight = measureHeaderHeight(el, rowHeight)
      rowStride = measureRowStride(el, rowHeight)
      el.style.setProperty('--material-deduction-header-height', `${headerHeight}px`)

      const max = Math.max(0, el.scrollHeight - el.clientHeight)
      if (el.scrollTop > max + 0.5) el.scrollTop = max
    })
  }

  function advanceCarouselPage() {
    const el = wrapperRef.value
    if (!el || rowStride <= 0) return

    const offsets = rowSnapOffsets(el)
    const max = Math.max(0, el.scrollHeight - el.clientHeight)
    if (offsets.length <= 1 || max <= 0) return

    const visibleRows = MATERIAL_DEDUCTION_VISIBLE_BODY_ROWS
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

  onMounted(() => {
    const el = wrapperRef.value
    if (!el) return
    el.dataset.detailRowSnap = 'managed'
    releaseDetailTableRowSnapForElement(el)

    observedSection = el.closest('.bottom-section')
    if (!(observedSection instanceof HTMLElement)) {
      observedSection = el.parentElement
    }

    updateLayout()
    // 字体加载完成后重测实际字宽；卸载后不再操作 DOM。
    void document.fonts?.ready.then(() => {
      if (observedSection) updateLayout()
    })

    resizeObserver = new ResizeObserver(updateLayout)
    // 只观察外层可用空间；tbody 高度由 updateLayout 设置，观察自身会重复触发布局。
    if (observedSection) resizeObserver.observe(observedSection)
    // 手动滚动保持浏览器原生行为，不在 scroll / scrollend 时强制吸附到整行。
  })

  onUnmounted(() => {
    resizeObserver?.disconnect()
    observedSection = null
  })

  return { refreshLayout: updateLayout, advanceCarouselPage, snapScrollTop }
}
