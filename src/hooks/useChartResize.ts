import { onActivated, onDeactivated, onMounted, onUnmounted } from 'vue'
import debounce from 'lodash.debounce'
import { SCREEN_CONFIG } from '@/config/screen.config'

interface UseChartResizeOptions {
  resize: () => void
  container?: () => HTMLElement | null
}

export function useChartResize(options: UseChartResizeOptions) {
  let resizeObserver: ResizeObserver | null = null
  let active = false

  const triggerResize = debounce(() => {
    if (active) options.resize()
  }, SCREEN_CONFIG.chartResizeDebounce)

  const onScaleChanged = () => {
    triggerResize()
  }

  const attach = () => {
    if (active) return
    active = true
    window.addEventListener(SCREEN_CONFIG.eventName, onScaleChanged)
    window.addEventListener('resize', onScaleChanged)
    document.addEventListener('fullscreenchange', onScaleChanged)

    const target = options.container?.()
    if (target && 'ResizeObserver' in window) {
      resizeObserver = new ResizeObserver(() => {
        triggerResize()
      })
      resizeObserver.observe(target)
    }
  }

  const detach = () => {
    active = false
    triggerResize.cancel()
    window.removeEventListener(SCREEN_CONFIG.eventName, onScaleChanged)
    window.removeEventListener('resize', onScaleChanged)
    document.removeEventListener('fullscreenchange', onScaleChanged)

    resizeObserver?.disconnect()
    resizeObserver = null
  }
  onMounted(attach)
  onActivated(() => {
    if (active) return
    attach()
    triggerResize()
  })
  onDeactivated(detach)
  onUnmounted(detach)

  return {
    triggerResize,
  }
}
