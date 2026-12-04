import { onBeforeUnmount, onUpdated, ref, watch, type Ref } from 'vue'

/** 表头与独立滚动的 tbody 共享列宽，兼容占位滚动条和系统浮动滚动条。 */
export function useTableBodyScrollbarGutter(bodyRef: Ref<HTMLElement | null>) {
  const scrollbarGutter = ref(0)
  let observer: ResizeObserver | undefined

  function measure() {
    const body = bodyRef.value
    scrollbarGutter.value = body ? Math.max(0, body.offsetWidth - body.clientWidth) : 0
  }

  watch(bodyRef, (body) => {
    observer?.disconnect()
    measure()
    if (!body || typeof ResizeObserver === 'undefined') return
    observer = new ResizeObserver(measure)
    observer.observe(body)
  }, { flush: 'post' })

  onUpdated(measure)
  onBeforeUnmount(() => observer?.disconnect())

  return scrollbarGutter
}
