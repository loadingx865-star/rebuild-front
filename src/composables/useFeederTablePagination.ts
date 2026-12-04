import { computed, ref, watch, type Ref } from 'vue'
import { useBoardCarousel } from '@/composables/useBoardCarousel'

export interface FeederTablePaginationOptions {
  /**
   * 是否跟随大屏轮播自动翻页（默认 `true`：Feeder 保养预警看板的规格/预警/超期三张表依赖它每 15s 翻一页）。
   *
   * 传 `false` 时只保留手动翻页，并且**不挂** `useBoardCarousel` 的定时器 ——
   * 值班盯的列表（如 KBN-15 制程段状态监控）不希望刚找到的行被自动翻走。
   */
  autoAdvance?: boolean
}

export function useFeederTablePagination<T>(
  source: Ref<T[]>,
  pageSize: Ref<number>,
  options: FeederTablePaginationOptions = {},
) {
  const currentPage = ref(1)
  const pageInput = ref('1')

  const totalPages = computed(() => {
    const size = Math.max(1, pageSize.value)
    const total = source.value.length
    return total === 0 ? 1 : Math.ceil(total / size)
  })

  const paginatedItems = computed(() => {
    const size = Math.max(1, pageSize.value)
    const start = (currentPage.value - 1) * size
    return source.value.slice(start, start + size)
  })

  function syncPageInput() {
    pageInput.value = String(currentPage.value)
  }

  function goToPage(page: number) {
    const total = totalPages.value
    if (total <= 0) return
    currentPage.value = Math.min(Math.max(1, Math.trunc(page)), total)
    syncPageInput()
  }

  function commitPageInput() {
    const parsed = Number.parseInt(pageInput.value, 10)
    if (Number.isFinite(parsed)) {
      goToPage(parsed)
      restartCarouselTimer()
      return
    }
    syncPageInput()
  }

  function advancePage() {
    if (totalPages.value <= 1) return
    goToPage(currentPage.value >= totalPages.value ? 1 : currentPage.value + 1)
  }

  // 常量分支（同一调用点每次 setup 都走同一支），关掉轮播的看板完全不创建定时器。
  const carousel = options.autoAdvance === false ? null : useBoardCarousel(advancePage)
  const restartCarouselTimer = () => carousel?.restartBoardCarouselTimer()

  function handleFirstPage() {
    goToPage(1)
    restartCarouselTimer()
  }

  function handlePreviousPage() {
    goToPage(currentPage.value - 1)
    restartCarouselTimer()
  }

  function handleNextPage() {
    goToPage(currentPage.value + 1)
    restartCarouselTimer()
  }

  function handleLastPage() {
    goToPage(totalPages.value)
    restartCarouselTimer()
  }

  function resetPage() {
    goToPage(1)
    restartCarouselTimer()
  }

  watch([source, pageSize], () => {
    if (currentPage.value > totalPages.value) {
      goToPage(totalPages.value)
      return
    }
    syncPageInput()
  })

  return {
    currentPage,
    pageInput,
    totalPages,
    paginatedItems,
    commitPageInput,
    handleFirstPage,
    handlePreviousPage,
    handleNextPage,
    handleLastPage,
    resetPage,
  }
}
