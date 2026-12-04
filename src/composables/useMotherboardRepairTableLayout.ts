import { nextTick, onMounted, onUnmounted, type Ref } from 'vue'

// 8 行包含 ALL 汇总行；超过的明细仍保留在滚动区域中。
export const MOTHERBOARD_REPAIR_TABLE_BODY_ROWS = 8
const MIN_ROW_HEIGHT_PX = 28

function measureAvailableHeight(wrapper: HTMLElement): number {
  const section = wrapper.closest('.section-card[data-surface="table"]')
  if (!(section instanceof HTMLElement)) return 0

  const sectionStyle = getComputedStyle(section)
  const paddingTop = parseFloat(sectionStyle.paddingTop) || 0
  const paddingBottom = parseFloat(sectionStyle.paddingBottom) || 0

  const title = section.querySelector('.section-title')
  const titleHeight = title instanceof HTMLElement ? title.offsetHeight : 0
  const titleMarginBottom =
    title instanceof HTMLElement ? parseFloat(getComputedStyle(title).marginBottom) || 0 : 0

  return Math.max(
    0,
    section.clientHeight - paddingTop - paddingBottom - titleHeight - titleMarginBottom,
  )
}

function applyRowHeight(target: HTMLElement, rowHeight: number) {
  const value = `${rowHeight}px`
  target.style.setProperty('--repair-table-row-height', value)
  target.style.setProperty('--repair-table-head-row-height', value)
  target.style.setProperty('--dash-font-table', `${Math.min(24, Math.max(18, Math.floor(rowHeight * 0.4)))}px`)
}

export function useMotherboardRepairTableLayout(wrapperRef: Ref<HTMLElement | null>) {
  let resizeObserver: ResizeObserver | undefined

  function layout() {
    const wrapper = wrapperRef.value
    if (!wrapper) return

    const available = measureAvailableHeight(wrapper)
    if (available <= 0) return

    const totalVisibleRows = 1 + MOTHERBOARD_REPAIR_TABLE_BODY_ROWS
    const rowHeight = Math.max(MIN_ROW_HEIGHT_PX, Math.floor(available / totalVisibleRows))
    const wrapHeight = rowHeight * totalVisibleRows

    applyRowHeight(wrapper, rowHeight)

    const table = wrapper.querySelector('.tech-table--sticky-head')
    if (table instanceof HTMLElement) {
      applyRowHeight(table, rowHeight)
    }

    wrapper.dataset.detailRowSnap = 'managed'
    wrapper.style.flex = '0 0 auto'
    wrapper.style.height = `${wrapHeight}px`
    wrapper.style.maxHeight = `${wrapHeight}px`
    wrapper.style.minHeight = '0'
    wrapper.style.overflow = 'auto'
    wrapper.style.setProperty(
      '--detail-table-scroll-padding-top',
      `${rowHeight * 2}px`,
    )

    requestAnimationFrame(() => {
      const max = Math.max(0, wrapper.scrollHeight - wrapper.clientHeight)
      if (wrapper.scrollTop > max + 0.5) wrapper.scrollTop = max
    })
  }

  function scheduleLayout() {
    nextTick(() => {
      requestAnimationFrame(layout)
    })
  }

  onMounted(() => {
    scheduleLayout()

    const section = wrapperRef.value?.closest('.section-card[data-surface="table"]')
    resizeObserver = new ResizeObserver(scheduleLayout)
    if (section instanceof HTMLElement) resizeObserver.observe(section)
    if (wrapperRef.value) resizeObserver.observe(wrapperRef.value)

    window.addEventListener('dashboard:scaleChange', scheduleLayout)
    window.addEventListener('resize', scheduleLayout)
  })

  onUnmounted(() => {
    resizeObserver?.disconnect()
    window.removeEventListener('dashboard:scaleChange', scheduleLayout)
    window.removeEventListener('resize', scheduleLayout)
  })

  return { refreshLayout: scheduleLayout }
}
