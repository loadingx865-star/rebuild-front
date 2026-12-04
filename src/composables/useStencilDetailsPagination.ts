import { computed, ref, toValue, watch, type MaybeRefOrGetter } from 'vue'
import { fetchStencilStatusDetailsPage } from '@/api/legacyDashboardSnapshots'
import { useDashboardSnapshot } from '@/hooks/useDashboardSnapshot'
import { KBN12_SNAPSHOT_REFRESH_MS } from '@/api/kbn12StencilPortal'

export function useStencilDetailsPagination(options: {
  query: () => Record<string, unknown>
  resetKey: MaybeRefOrGetter<string>
  sortStack: MaybeRefOrGetter<readonly { column: string; direction: 'asc' | 'desc' }[]>
  serverEnabled: MaybeRefOrGetter<boolean>
  localTotal: MaybeRefOrGetter<number>
}) {
  const pageSize = 100
  const currentPage = ref(1)
  const pageInput = ref('1')
  const lastTotal = ref(0)
  const lastTotalPages = ref(0)
  let snapshotVersion = ''
  const serverEnabled = computed(() => toValue(options.serverEnabled))

  // Register before the request scope watcher, so a changed sort/scope starts
  // at page one and cannot display an old page with the new sort priority.
  watch(() => toValue(options.resetKey), () => {
    currentPage.value = 1
    pageInput.value = '1'
    snapshotVersion = ''
    lastTotal.value = 0
    lastTotalPages.value = 0
  }, { flush: 'sync' })

  const requestScope = computed(() => JSON.stringify({
    context: toValue(options.resetKey),
    page: currentPage.value,
    pageSize,
  }))
  const snapshot = useDashboardSnapshot(
    (refreshOptions) => fetchStencilStatusDetailsPage(
      options.query(), currentPage.value, pageSize, toValue(options.sortStack), refreshOptions,
    ),
    {
      enabled: serverEnabled,
      refreshMs: KBN12_SNAPSHOT_REFRESH_MS,
      scopeKey: requestScope,
      getSourceUpdatedAt: (data) => data.sourceUpdatedAt,
    },
  )
  const total = computed(() => serverEnabled.value ? lastTotal.value : toValue(options.localTotal))
  const totalPages = computed(() => serverEnabled.value
    ? lastTotalPages.value
    : Math.ceil(total.value / pageSize))
  const displayedPage = computed(() => totalPages.value === 0
    ? 0
    : Math.min(currentPage.value, totalPages.value))

  function setPage(page: number): void {
    if (!Number.isFinite(page)) return
    const next = Math.min(Math.max(1, Math.floor(page)), Math.max(1, totalPages.value))
    currentPage.value = next
    pageInput.value = String(next)
  }
  function commitPage(): void {
    const input = pageInput.value.trim()
    const parsed = /^\d+$/.test(input) ? Number(input) : NaN
    setPage(Number.isSafeInteger(parsed) ? parsed : currentPage.value)
  }

  watch(snapshot.data, (data) => {
    if (!data) return
    lastTotal.value = data.total
    lastTotalPages.value = data.totalPages
    const versionChanged = snapshotVersion !== '' && data.snapshotVersion !== ''
      && snapshotVersion !== data.snapshotVersion
    snapshotVersion = data.snapshotVersion
    if (versionChanged && currentPage.value > 1) {
      setPage(1)
      return
    }
    if (currentPage.value > Math.max(1, data.totalPages)) {
      setPage(Math.max(1, data.totalPages))
      return
    }
    pageInput.value = data.totalPages === 0 ? '0' : String(currentPage.value)
  })
  watch(serverEnabled, (enabled) => {
    if (enabled) snapshot.start()
    else {
      snapshot.stop()
      snapshot.data.value = null
    }
  })
  watch(totalPages, (pages) => {
    if (!serverEnabled.value && currentPage.value > Math.max(1, pages)) setPage(1)
  })

  return { pageSize, currentPage, pageInput, snapshot, total, totalPages, displayedPage, setPage, commitPage }
}
