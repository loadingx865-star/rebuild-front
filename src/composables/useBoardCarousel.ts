import { onActivated, onDeactivated, onMounted, onUnmounted, ref, type Ref } from 'vue'

export const BOARD_CAROUSEL_INTERVAL_MS = 15_000

/**
 * 贴片头/吸嘴看板统一轮播定时器。
 * 数据翻页不受 prefers-reduced-motion 影响；图表动效由调用方根据 prefersReducedMotion 关闭。
 * 不使用鼠标悬停暂停，避免大屏与触摸设备轮播卡死。
 */
export function useBoardCarousel(advance: () => void): {
  prefersReducedMotion: Ref<boolean>
  restartBoardCarouselTimer: () => void
} {
  let boardCarouselTimer: ReturnType<typeof window.setInterval> | undefined
  let motionQuery: MediaQueryList | null = null
  let onMotionChange: ((event: MediaQueryListEvent) => void) | null = null

  const prefersReducedMotion = ref(false)
  let active = false

  const clearBoardCarouselTimer = () => {
    if (boardCarouselTimer !== undefined) {
      window.clearInterval(boardCarouselTimer)
      boardCarouselTimer = undefined
    }
  }

  const tick = () => {
    if (!active || document.hidden) return
    advance()
  }

  const startBoardCarouselTimer = () => {
    clearBoardCarouselTimer()
    if (!active) return
    boardCarouselTimer = window.setInterval(tick, BOARD_CAROUSEL_INTERVAL_MS)
  }

  const restartBoardCarouselTimer = () => {
    startBoardCarouselTimer()
  }

  const onVisibilityChange = () => {
    if (!active || document.hidden) return
    advance()
    startBoardCarouselTimer()
  }

  onMounted(() => {
    active = true
    motionQuery = window.matchMedia('(prefers-reduced-motion: reduce)')
    prefersReducedMotion.value = motionQuery.matches
    onMotionChange = (event: MediaQueryListEvent) => {
      prefersReducedMotion.value = event.matches
    }
    motionQuery.addEventListener('change', onMotionChange)
    startBoardCarouselTimer()
    document.addEventListener('visibilitychange', onVisibilityChange)
  })

  onDeactivated(() => {
    active = false
    clearBoardCarouselTimer()
    document.removeEventListener('visibilitychange', onVisibilityChange)
  })
  onActivated(() => {
    if (active) return
    active = true
    startBoardCarouselTimer()
    document.addEventListener('visibilitychange', onVisibilityChange)
  })
  onUnmounted(() => {
    active = false
    clearBoardCarouselTimer()
    if (motionQuery && onMotionChange) {
      motionQuery.removeEventListener('change', onMotionChange)
    }
    document.removeEventListener('visibilitychange', onVisibilityChange)
  })

  return { prefersReducedMotion, restartBoardCarouselTimer }
}
