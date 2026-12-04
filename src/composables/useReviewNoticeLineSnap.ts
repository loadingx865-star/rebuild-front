import { onMounted, onUnmounted, type Ref } from 'vue'

/** 预警框行高适配的目标可视行数（长告警可换行） */
export const REVIEW_NOTICE_VISIBLE_LINES = 9
const REVIEW_NOTICE_BASE_PADDING_BOTTOM_PX = 6
const REVIEW_NOTICE_BASE_PADDING_TOP_PX = 6

/**
 * 字号上限（px）。行高按可用内容高度均分为 REVIEW_NOTICE_VISIBLE_LINES 行，
 * 帆软原型里预警行的「汉字墨高 / 行距」≈ 0.55 → 汉字字号 ≈ 0.63 × 行距 ≈ 34px；
 * 行框 54px 容纳 34px 汉字（墨高约 30px）上下各留 12px，不裁字、不撑行。
 * 行距更小时比例值自然变小，上限只在 2K/大屏上生效。
 */
const REVIEW_NOTICE_FONT_MAX_PX = 34

function fontSizeForLineHeight(lineHeight: number, ratio = 0.72): number {
  const maxByLine = Math.floor(lineHeight * ratio)
  return Math.max(14, Math.min(REVIEW_NOTICE_FONT_MAX_PX, maxByLine))
}

export function useReviewNoticeLineSnap(containerRef: Ref<HTMLElement | null>) {
  // 告警可换行且含分类间距，仅适配字号和行高，滚动位置由浏览器原生管理。
  let resizeObserver: ResizeObserver | undefined
  let observedSection: HTMLElement | null = null

  function updateLayout(): void {
    const el = containerRef.value
    if (!el) return

    el.style.paddingTop = `${REVIEW_NOTICE_BASE_PADDING_TOP_PX}px`
    el.style.paddingBottom = `${REVIEW_NOTICE_BASE_PADDING_BOTTOM_PX}px`

    const contentArea = Math.max(
      0,
      el.clientHeight - REVIEW_NOTICE_BASE_PADDING_TOP_PX - REVIEW_NOTICE_BASE_PADDING_BOTTOM_PX,
    )
    const lineHeight = contentArea > 0 ? contentArea / REVIEW_NOTICE_VISIBLE_LINES : 20
    const fontSize = fontSizeForLineHeight(lineHeight)

    el.style.setProperty('--review-notice-line-height', `${lineHeight}px`)
    el.style.setProperty('--review-notice-font-size', `${fontSize}px`)

  }

  onMounted(() => {
    const el = containerRef.value
    if (!el) return

    observedSection = el.closest('.top-section')
    if (!(observedSection instanceof HTMLElement)) {
      observedSection = el.parentElement
    }

    updateLayout()

    resizeObserver = new ResizeObserver(updateLayout)
    if (observedSection) resizeObserver.observe(observedSection)
    resizeObserver.observe(el)
  })

  onUnmounted(() => {
    resizeObserver?.disconnect()
    observedSection = null
  })

  return { refreshLayout: updateLayout }
}
