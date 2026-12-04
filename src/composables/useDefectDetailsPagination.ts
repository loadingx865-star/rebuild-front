import { computed, nextTick, onMounted, onScopeDispose, ref, shallowRef, watch, type Ref } from 'vue'
import { useFeederTablePagination } from '@/composables/useFeederTablePagination'
import type { DefectDetailRow, DefectRankingType } from '@/types/defectDetails'

const textFields = ['sn', 'moCode', 'sscode', 'failureDescription', 'status'] as const
type TextField = typeof textFields[number]
export type DefectDetailPage = {
  rows: DefectDetailRow[]
  firstRecord: number
  lastRecord: number
  continuation?: { part: number; total: number; fields: TextField[] }
}

/** Measure complete rows first. Only an individually overheight row can become continuation pages. */
export function paginateDefectDetails(
  rows: readonly DefectDetailRow[], height: number, measure: (row: DefectDetailRow) => number,
): DefectDetailPage[] {
  const pages: DefectDetailPage[] = []
  let used = 0
  let page: DefectDetailPage | undefined
  rows.forEach((row, index) => {
    const rowHeight = measure(row)
    if (rowHeight <= height) {
      if (!page || used + rowHeight > height) {
        page = { rows: [], firstRecord: index + 1, lastRecord: index + 1 }
        pages.push(page)
        used = 0
      }
      page.rows.push(row)
      page.lastRecord = index + 1
      used += rowHeight
      return
    }
    page = undefined
    used = 0
    const blank = { rankNo: row.rankNo, sn: '', moCode: '', sscode: '', failureDescription: '', status: '' }
    if (measure(blank) > height) throw new Error('可用空间不足，请扩大窗口或进入全屏后重试')
    const fields = textFields.filter(field => measure({ ...blank, [field]: row[field] }) > height)
    if (!fields.length) throw new Error('可用空间不足，请扩大窗口或进入全屏后重试')
    const remaining = Object.fromEntries(fields.map(field => [field, Array.from(row[field] ?? '')])) as Partial<Record<TextField, string[]>>
    const parts: DefectDetailRow[] = []
    while (fields.some(field => remaining[field]!.length > 0)) {
      const candidate = (length: number) => {
        const result = { ...row }
        for (const field of fields) result[field] = remaining[field]!.slice(0, length).join('')
        return result
      }
      let low = 0
      let high = Math.max(...fields.map(field => remaining[field]!.length))
      while (low < high) {
        const middle = Math.ceil((low + high) / 2)
        if (measure(candidate(middle)) <= height) low = middle
        else high = middle - 1
      }
      if (low === 0) throw new Error('可用空间不足，请扩大窗口或进入全屏后重试')
      parts.push(candidate(low))
      for (const field of fields) remaining[field] = remaining[field]!.slice(low)
    }
    parts.forEach((part, i) => pages.push({
      rows: [part], firstRecord: index + 1, lastRecord: index + 1,
      continuation: { part: i + 1, total: parts.length, fields },
    }))
  })
  return pages
}

export function useDefectDetailsPagination(
  rows: () => DefectDetailRow[], resetKey: () => readonly [boolean, DefectRankingType], viewport: Ref<HTMLElement | null>,
) {
  const pages = shallowRef<DefectDetailPage[]>([])
  const ready = ref(false)
  const error = ref('')
  const pager = useFeederTablePagination(pages, ref(1), { autoAdvance: false })
  let observer: ResizeObserver | undefined
  let disposed = false
  let revision = 0

  async function rebuild(resetPage = true) {
    const version = ++revision
    if (resetPage) ready.value = false
    error.value = ''
    if (resetPage) pager.resetPage()
    await nextTick()
    if (disposed || version !== revision) return
    const host = viewport.value
    const table = host?.querySelector('table')
    if (!host || !table) return
    // A single invisible measurement row uses the real table's widths, scoped styles and fonts.
    // It is removed synchronously; source data never goes into HTML or any persistent storage.
    const shell = table.parentElement!.cloneNode(false) as HTMLElement
    shell.setAttribute('aria-hidden', 'true')
    Object.assign(shell.style, {
      position: 'absolute', visibility: 'hidden', pointerEvents: 'none', top: '0', left: '0',
      width: `${table.offsetWidth}px`, height: 'auto', flex: 'none', overflow: 'visible',
    })
    const probe = table.cloneNode(false) as HTMLTableElement
    probe.appendChild(table.querySelector('thead')!.cloneNode(true))
    const body = document.createElement('tbody')
    const tr = document.createElement('tr')
    const cellTemplate = table.querySelector('td')!
    const cells = Array.from({ length: 6 }, () => {
      const cell = cellTemplate.cloneNode(false) as HTMLTableCellElement
      cell.removeAttribute('colspan')
      tr.appendChild(cell)
      return cell
    })
    body.appendChild(tr)
    // Keep the measured row out of :last-child so its bottom border is included in the budget.
    // Actual final rows can be shorter; a multirow page must never be taller than its measured sum.
    body.appendChild(document.createElement('tr'))
    probe.appendChild(body)
    shell.appendChild(probe)
    host.appendChild(shell)
    try {
      const budget = host.clientHeight - probe.tHead!.offsetHeight - 4
      const measure = (row: DefectDetailRow) => {
        const values = [String(row.rankNo), ...textFields.map(field => row[field] ?? '—')]
        cells.forEach((cell, index) => { cell.textContent = values[index]! })
        return tr.offsetHeight
      }
      if (table.offsetWidth <= 0 || budget <= 0 || measure({ rankNo: 1, sn: '', moCode: '', sscode: '', failureDescription: '', status: '' }) <= 0) {
        throw new Error('可用空间不足，请扩大窗口或进入全屏后重试')
      }
      pages.value = paginateDefectDetails(rows(), budget, measure)
      ready.value = true
    } catch (cause) {
      pages.value = []
      error.value = cause instanceof Error ? cause.message : '明细分页失败，请重试'
    } finally {
      shell.remove()
    }
  }

  watch([rows, resetKey], () => { void rebuild() }, { flush: 'sync' })
  watch(viewport, () => {
    observer?.disconnect()
    if (viewport.value && observer) observer.observe(viewport.value)
    void rebuild()
  }, { flush: 'post' })
  onMounted(() => {
    if (typeof ResizeObserver !== 'undefined') observer = new ResizeObserver(() => { void rebuild(false) })
    if (viewport.value) observer?.observe(viewport.value)
    void rebuild()
    void document.fonts?.ready.then(() => { if (!disposed) void rebuild(false) })
  })
  onScopeDispose(() => { disposed = true; revision++; observer?.disconnect() })
  return { ...pager, ready, error, rebuild, page: computed(() => pager.paginatedItems.value[0]) }
}
