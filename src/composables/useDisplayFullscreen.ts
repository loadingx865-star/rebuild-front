import { onMounted, onUnmounted, ref } from 'vue'
import {
  enterDisplayFullscreen,
  exitDisplayFullscreen,
  isDisplayFullscreenActive,
  onDisplayFullscreenChange,
} from '@/utils/displayFullscreen'

export function useDisplayFullscreen() {
  const isDisplayFullscreen = ref(isDisplayFullscreenActive())

  let removeListener: (() => void) | undefined

  onMounted(() => {
    removeListener = onDisplayFullscreenChange(() => {
      isDisplayFullscreen.value = isDisplayFullscreenActive()
    })
  })

  onUnmounted(() => {
    removeListener?.()
    removeListener = undefined
  })

  return {
    isDisplayFullscreen,
    enterDisplayFullscreen,
    exitDisplayFullscreen,
  }
}
