import {
  VIEWPORTS,
  closeSession,
  configuredRoutes,
  intersects,
  openRoute,
  pageFailures,
  setupSession,
} from './dashboardVisualHarness.mjs'

const failures = []
const tolerance = 1
const scrollOverflowTolerance = 4
const headerOverflowTolerance = 4

function outside(inner, outer) {
  return inner.left < outer.left - tolerance
    || inner.top < outer.top - tolerance
    || inner.right > outer.right + tolerance
    || inner.bottom > outer.bottom + tolerance
}

function exceedsScrollContainer(candidate) {
  const container = candidate.scrollContainer
  if (!container) return true
  const outsideX = candidate.left < container.left - tolerance || candidate.right > container.right + tolerance
  const outsideY = candidate.top < container.top - tolerance || candidate.bottom > container.bottom + tolerance
  return (outsideX && !container.allowsScrollX) || (outsideY && !container.allowsScrollY)
}

function shrink(rect) {
  return { left: rect.left + tolerance, top: rect.top + tolerance, right: rect.right - tolerance, bottom: rect.bottom - tolerance }
}

function clipped(element) {
  return element.scrollWidth > element.clientWidth + headerOverflowTolerance
    || element.scrollHeight > element.clientHeight + headerOverflowTolerance
}

function headerOutside(element, header, root) {
  return outside(element, header) || outside(element, root)
}

try {
  setupSession()
  for (const route of configuredRoutes()) {
    for (const viewport of VIEWPORTS) {
      const page = openRoute(route, viewport)
      if (!page.root) {
        failures.push(`${route.id}/${viewport.name}: expected ${page.expectedPath}, rendered ${page.url}`)
        continue
      }
      if (new URL(page.url).pathname !== page.expectedPath) failures.push(`${route.id}/${viewport.name}: navigation did not reach its route (${page.url})`)
      if (page.header.count !== 1 || !page.header.element?.visible) {
        failures.push(`${route.id}/${viewport.name}: expected one visible steel-reference header`)
      } else {
        const { element: header, title, logo, date, loadLabel, loadTime } = page.header
        if (outside(header, page.rootRect)) failures.push(`${route.id}/${viewport.name}: header exceeds dashboard bounds`)
        for (const [name, element] of Object.entries({ title, logo, date, loadLabel, loadTime })) {
          if (!element?.visible) {
            failures.push(`${route.id}/${viewport.name}: ${name} is missing or hidden in header`)
            continue
          }
          if (headerOutside(element, header, page.rootRect)) failures.push(`${route.id}/${viewport.name}: ${name} exceeds header bounds`)
          if (clipped(element)) failures.push(`${route.id}/${viewport.name}: ${name} is clipped in header`)
        }
        if (title?.style.fontSize !== '40px' || title.style.fontWeight !== '700' || title.style.lineHeight !== '48px' || title.style.letterSpacing !== '3px') {
          failures.push(`${route.id}/${viewport.name}: title typography differs from steel reference`)
        }
        if (logo?.src !== '/brand-mark.svg' || logo.alt !== 'MANUFACTURING OPS' || !logo.complete || logo.naturalWidth <= 0) {
          failures.push(`${route.id}/${viewport.name}: MANUFACTURING OPS logo asset is invalid`)
        }
        // 「统一全部调整」口径：基准 = 01 贴片头_吸嘴看板 160×32 → ×1.2 = 192×38.4（0926），
        // 2026-09-28 用户要求再 ×1.2 → **230.4×46.08**；宽高令牌在 `src/styles/tech-theme.css`（全仓唯一真值）。
        // 用解析后的数值比较（`46.08px` 这类小数在各内核上字符串化不完全一致）。
        const logoW = Number.parseFloat(logo?.style.width || '')
        const logoH = Number.parseFloat(logo?.style.height || '')
        if (Math.abs(logoW - 230.4) > 0.05 || Math.abs(logoH - 46.08) > 0.05) {
          failures.push(`${route.id}/${viewport.name}: logo dimensions differ from unified spec (230.4x46.08), got ${logo?.style.width}x${logo?.style.height}`)
        }
        if (date?.style.fontSize !== '16px' || loadTime?.style.fontSize !== '16px') {
          failures.push(`${route.id}/${viewport.name}: date or data-load time font differs from steel reference`)
        }
        if (!title?.text || !date?.text || !loadTime?.text || loadTime.text === '—' || loadLabel?.text !== '数据加载时间') {
          failures.push(`${route.id}/${viewport.name}: header date or data-load content is incomplete`)
        }
        if (title && logo && intersects(shrink(title), shrink(logo)) > 0) failures.push(`${route.id}/${viewport.name}: logo overlaps title`)
        if (title && date && intersects(shrink(title), shrink(date)) > 0) failures.push(`${route.id}/${viewport.name}: title overlaps date`)
        if (title && loadTime && intersects(shrink(title), shrink(loadTime)) > 0) failures.push(`${route.id}/${viewport.name}: title overlaps data-load time`)
      }
      if (process.env.DASHBOARD_VISUAL_REQUIRE_NONEMPTY === 'true') {
        const emptyTables = page.tableRows.filter((table) => table.rows === 0)
        if (emptyTables.length > 0) failures.push(`${route.id}/${viewport.name}: representative fixture produced empty table(s): ${emptyTables.map((table) => table.label).join(', ')}`)
      }
      if (route.id === 'stencil-status') {
        if (!page.stencilTable) {
          failures.push(`${route.id}/${viewport.name}: detail table geometry is unavailable`)
        } else {
          const { wrapper, header, headerHeight, bodyRows, headerHeightVariable } = page.stencilTable
          if (headerHeight > 56) failures.push(`${route.id}/${viewport.name}: detail header exceeds its 52px height contract (${headerHeight}px)`)
          if (headerHeightVariable !== '52px') failures.push(`${route.id}/${viewport.name}: detail header CSS height drifted to ${headerHeightVariable || 'an empty value'}`)
          if (bodyRows > 0 && wrapper.height - headerHeight <= 48) failures.push(`${route.id}/${viewport.name}: detail header consumes its body viewport`)
          if (outside(header, wrapper)) failures.push(`${route.id}/${viewport.name}: detail header exceeds its scroll viewport`)
        }
      }
      for (const region of page.regions) {
        if (outside(region, page.rootRect)) failures.push(`${route.id}/${viewport.name}: ${region.name} exceeds dashboard bounds`)
      }
      for (const container of page.scrollContainers) {
        if (outside(container, page.rootRect)) failures.push(`${route.id}/${viewport.name}: scroll container ${container.name} exceeds dashboard bounds`)
        const overflowsX = container.scrollWidth > container.clientWidth + scrollOverflowTolerance
        const overflowsY = container.scrollHeight > container.clientHeight + scrollOverflowTolerance
        if ((overflowsX && !container.allowsScrollX) || (overflowsY && !container.allowsScrollY)) {
          failures.push(`${route.id}/${viewport.name}: declared scroll container ${container.name} clips overflowing content`)
        }
      }
      for (const candidate of page.candidates) {
        if (outside(candidate, page.rootRect) && exceedsScrollContainer(candidate)) {
          failures.push(`${route.id}/${viewport.name}: ${candidate.region || candidate.tag} overflows without a scroll container`)
        }
      }
      for (const cell of page.tableCells) {
        if (cell.scrollWidth > cell.clientWidth + tolerance || cell.scrollHeight > cell.clientHeight + tolerance) {
          failures.push(`${route.id}/${viewport.name}: ${cell.tag} cell is clipped (${cell.text || 'empty value'})`)
        }
      }
      for (const overlap of page.stickyHeaderOverlaps) {
        if (intersects(shrink(overlap.headerRect), shrink(overlap.rowRect)) > 0) {
          failures.push(`${route.id}/${viewport.name}: sticky header covers first data row (${overlap.header || 'unnamed header'})`)
        }
      }
      const zeroSize = page.regions.filter((region) => region.width <= 0 || region.height <= 0)
      for (const region of zeroSize) failures.push(`${route.id}/${viewport.name}: ${region.name} has no visible size`)
      for (let index = 0; index < page.regions.length; index += 1) {
        for (let otherIndex = index + 1; otherIndex < page.regions.length; otherIndex += 1) {
          const area = intersects(shrink(page.regions[index]), shrink(page.regions[otherIndex]))
          if (area > 0) failures.push(`${route.id}/${viewport.name}: ${page.regions[index].name} overlaps ${page.regions[otherIndex].name} by ${Math.round(area)}px²`)
        }
      }
      if (page.asyncErrors.length > 0) {
        failures.push(`${route.id}/${viewport.name}: page error(s): ${page.asyncErrors.join(' | ')}`)
      }
      const network = pageFailures(page.baseline)
      if (network.consoleErrors > 0) failures.push(`${route.id}/${viewport.name}: ${network.consoleErrors} console error(s)`)
      if (network.failedRequests > 0) failures.push(`${route.id}/${viewport.name}: ${network.failedRequests} failed request(s)`)
    }
  }
} finally {
  closeSession()
}

if (failures.length > 0) {
  console.error(['Dashboard visual UI validation failed:', ...failures.map((item) => `- ${item}`)].join('\n'))
  process.exitCode = 1
} else {
  console.log(`Dashboard visual UI validation passed (${configuredRoutes().length} routes × ${VIEWPORTS.length} viewports).`)
}
