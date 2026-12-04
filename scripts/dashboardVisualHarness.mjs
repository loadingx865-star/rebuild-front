import { spawnSync } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'

export const VIEWPORTS = [
  { name: '2k', width: 2560, height: 1440 },
  { name: 'fhd', width: 1920, height: 1080 },
  { name: 'wxga', width: 1366, height: 768 },
  { name: 'hd', width: 1280, height: 720 },
]

export const DASHBOARD_ROUTES = [
  { id: 'smt-paste-head-usage', path: '/smt-paste-head-usage' },
  { id: 'paste-head-usage', path: '/paste-head-usage' },
  { id: 'stencil-status', path: '/stencil-status' },
  { id: 'equipment-maintenance', path: '/equipment-maintenance' },
  { id: 'feeder-maintenance', path: '/feeder-maintenance' },
  { id: 'smt-material-deduction', path: '/smt-material-deduction' },
  { id: 'zero-defect', path: '/zero-defect' },
  { id: 'motherboard-repair', path: '/motherboard-repair' },
  { id: 'smt-repair-workorder', path: '/smt-repair-workorder' },
]

export function configuredRoutes() {
  const raw = process.env.DASHBOARD_VISUAL_ROUTES
  if (!raw) {
    throw new Error('DASHBOARD_VISUAL_ROUTES is required: direct dashboard routes must include their business-required query dimensions')
  }
  try {
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed) || parsed.some((item) => !item || typeof item.id !== 'string' || typeof item.path !== 'string')) {
      throw new Error('must be an array of { id, path }')
    }
    return parsed
  } catch (error) {
    throw new Error(`DASHBOARD_VISUAL_ROUTES is invalid: ${error instanceof Error ? error.message : String(error)}`)
  }
}

export function dashboardBaseUrl() {
  const value = process.env.DASHBOARD_BASE_URL?.replace(/\/$/, '')
  if (!value) throw new Error('DASHBOARD_BASE_URL is required, for example http://127.0.0.1:5176')
  return value
}

function cli(command, args = [], options = {}) {
  const commandArgs = ['--yes', '--package', '@playwright/cli', 'playwright-cli', '-s=dashboard-visual', command, ...args]
  const result = spawnSync('npx', commandArgs, { cwd: process.cwd(), encoding: 'utf8', ...options })
  const output = `${result.stdout ?? ''}${result.stderr ?? ''}`
  if (result.status !== 0) throw new Error(`playwright-cli ${command} failed:\n${output}`)
  return output
}

export function parseJsonResult(output) {
  const matched = output.match(/### Result\s*\n(.*?)\s*\n### Ran Playwright code/s)
  if (!matched) throw new Error(`Unable to read Playwright result:\n${output}`)
  const text = matched[1].trim()
  const decoded = text.startsWith('"') ? JSON.parse(text) : text
  return JSON.parse(decoded)
}

export function evalPage(expression) {
  return parseJsonResult(cli('eval', [expression]))
}

export function setupSession() {
  const baseUrl = dashboardBaseUrl()
  cli('open', [`${baseUrl}/login`])
  cli('run-code', [`async (page) => { await page.addInitScript(${JSON.stringify(`(() => {
    window.__dashboardVisualAsyncErrors = []
    window.addEventListener('error', (event) => {
      window.__dashboardVisualAsyncErrors.push(event.message || 'window error')
    })
    window.addEventListener('unhandledrejection', (event) => {
      window.__dashboardVisualAsyncErrors.push(String(event.reason || 'unhandled rejection'))
    })
  })()` )}); }`])
  const authSnapshot = process.env.DASHBOARD_VISUAL_AUTH_SNAPSHOT
  if (authSnapshot) cli('localstorage-set', ['mioc-auth-snapshot', authSnapshot])
}

export function openRoute(route, viewport) {
  const baseUrl = dashboardBaseUrl()
  cli('resize', [String(viewport.width), String(viewport.height)])
  const baseline = pageFailures()
  cli('goto', [`${baseUrl}${route.path}`])
  return evalPage(`async () => {
    const navigationBaseline = ${JSON.stringify(baseline)}
    const expectedPath = ${JSON.stringify(new URL(`${baseUrl}${route.path}`).pathname)}
    const deadline = performance.now() + 8000
    while ((!document.querySelector('.tech-dashboard') || location.pathname !== expectedPath) && performance.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 50))
    }
    const root = document.querySelector('.tech-dashboard')
    if (!root) return JSON.stringify({ url: location.href, root: false, expectedPath, regions: [], scrollContainers: [], candidates: [], baseline: navigationBaseline })
    await document.fonts.ready
    window.scrollTo({ top: 0, left: 0, behavior: 'instant' })
    const style = document.createElement('style')
    style.dataset.dashboardVisualMotion = 'true'
    style.textContent = '* { animation-duration: 0.001ms !important; animation-iteration-count: 1 !important; transition-duration: 0.001ms !important; }'
    document.head.append(style)
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    await new Promise((resolve) => setTimeout(resolve, 250))
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    const rect = (element) => {
      const value = element.getBoundingClientRect()
      return { left: value.left, top: value.top, right: value.right, bottom: value.bottom, width: value.width, height: value.height }
    }
    const visible = (element) => {
      const style = getComputedStyle(element)
      const value = rect(element)
      return style.display !== 'none' && style.visibility !== 'hidden' && value.width > 0 && value.height > 0
    }
    const inertForVisualAudit = (element) => Boolean(element.closest('[aria-hidden="true"], .usage-table-measure, .usage-table__visually-hidden'))
    const allowsScroll = (value) => /auto|scroll/.test(value)
    const rootRect = rect(root)
    const headerNodes = [...root.querySelectorAll('.tech-header-wrapper.header-reference-contract')]
    const headerElement = headerNodes[0]
    const inspectHeaderElement = (element) => {
      if (!element) return null
      const computed = getComputedStyle(element)
      return {
        text: (element.textContent || '').trim(),
        visible: visible(element),
        ...rect(element),
        scrollWidth: element.scrollWidth,
        clientWidth: element.clientWidth,
        scrollHeight: element.scrollHeight,
        clientHeight: element.clientHeight,
        style: {
          fontSize: computed.fontSize,
          fontWeight: computed.fontWeight,
          lineHeight: computed.lineHeight,
          letterSpacing: computed.letterSpacing,
          width: computed.width,
          height: computed.height,
        },
      }
    }
    const logoElement = headerElement?.querySelector('img.tech-header-brand')
    const header = {
      count: headerNodes.length,
      element: inspectHeaderElement(headerElement),
      title: inspectHeaderElement(headerElement?.querySelector('h1.tech-title')),
      logo: logoElement
        ? {
            ...inspectHeaderElement(logoElement),
            src: logoElement.getAttribute('src') || '',
            alt: logoElement.getAttribute('alt') || '',
            complete: logoElement.complete,
            naturalWidth: logoElement.naturalWidth,
          }
        : null,
      date: inspectHeaderElement(headerElement?.querySelector('.header-time__date')),
      loadLabel: inspectHeaderElement(headerElement?.querySelector('.header-time__label')),
      loadTime: inspectHeaderElement(headerElement?.querySelector('.header-time__load time')),
    }
    const scrollContainers = [...root.querySelectorAll('[data-visual-scroll-container]')]
      .filter((element) => {
        return element instanceof HTMLElement && visible(element)
      })
      .map((element) => {
        const style = getComputedStyle(element)
        return {
          element,
          ...rect(element),
          scrollWidth: element.scrollWidth,
          clientWidth: element.clientWidth,
          scrollHeight: element.scrollHeight,
          clientHeight: element.clientHeight,
          allowsScrollX: allowsScroll(style.overflowX),
          allowsScrollY: allowsScroll(style.overflowY),
        }
      })
    const intersectsRect = (left, right) => (
      Math.max(0, Math.min(left.right, right.right) - Math.max(left.left, right.left))
      * Math.max(0, Math.min(left.bottom, right.bottom) - Math.max(left.top, right.top))
    )
    const visibleInsideOwnScrollViewport = (element) => {
      const container = scrollContainers.find((item) => item.element !== element && item.element.contains(element))
      return !container || intersectsRect(rect(element), rect(container.element)) > 0
    }
    const candidateElements = [...root.querySelectorAll('[data-visual-region], table, canvas, svg')]
      .filter((element) => visible(element) && !inertForVisualAudit(element))
    const candidates = candidateElements.map((element) => {
      const value = rect(element)
      const scrollContainer = scrollContainers.find((container) => container.element !== element && container.element.contains(element))
      return {
        tag: element.tagName.toLowerCase(),
        region: element.getAttribute('data-visual-region'),
        ...value,
        scrollContainer: scrollContainer
          ? { name: scrollContainer.element.getAttribute('data-visual-scroll-container'), ...rect(scrollContainer.element), allowsScrollX: scrollContainer.allowsScrollX, allowsScrollY: scrollContainer.allowsScrollY }
          : null,
      }
    })
    const tableCells = [...root.querySelectorAll('th, td')]
      .filter((element) => visible(element) && !inertForVisualAudit(element) && visibleInsideOwnScrollViewport(element))
      .map((element) => ({
        tag: element.tagName.toLowerCase(),
        text: (element.textContent || '').trim().slice(0, 120),
        ...rect(element),
        scrollWidth: element.scrollWidth,
        clientWidth: element.clientWidth,
        scrollHeight: element.scrollHeight,
        clientHeight: element.clientHeight,
      }))
    const tableRows = [...root.querySelectorAll('table')]
      .filter((table) => visible(table) && !inertForVisualAudit(table))
      .map((table) => ({ label: table.getAttribute('aria-label') || table.className || 'table', rows: table.querySelectorAll('tbody tr').length }))
    const stencilTable = root.matches("[data-dashboard-kind='stencil-status']")
      ? (() => {
          const wrapper = root.querySelector("[data-visual-scroll-container='stencil-status-table-scroll']")
          const header = wrapper?.querySelector('thead tr')
          const table = wrapper?.querySelector('table.tech-table')
          if (!(wrapper instanceof HTMLElement) || !(header instanceof HTMLElement) || !(table instanceof HTMLElement)) return null
          return {
            wrapper: rect(wrapper),
            header: rect(header),
            headerHeight: rect(header).height,
            bodyRows: table.querySelectorAll('tbody tr').length,
            headerHeightVariable: getComputedStyle(wrapper).getPropertyValue('--tech-table-header-height').trim(),
          }
        })()
      : null
    const stickyHeaderOverlaps = [...root.querySelectorAll('table')]
      .filter((table) => visible(table) && !inertForVisualAudit(table))
      .flatMap((table) => {
        const firstRow = [...table.querySelectorAll('tbody tr')].find(visible)
        if (!firstRow) return []
        const rowRect = rect(firstRow)
        return [...table.querySelectorAll('thead th')]
          .filter((cell) => visible(cell) && getComputedStyle(cell).position === 'sticky')
          .map((cell) => ({ header: (cell.textContent || '').trim().slice(0, 120), headerRect: rect(cell), rowRect }))
      })
    const rowCount = tableRows.reduce((count, table) => count + table.rows, 0)
    return JSON.stringify({
      url: location.href,
      expectedPath,
      root: true,
      rootRect,
      header,
      rowCount,
      asyncErrors: window.__dashboardVisualAsyncErrors,
      baseline: navigationBaseline,
      regions: [...root.querySelectorAll('[data-visual-region]')].filter(visible).map((element) => {
        const value = rect(element)
        return { name: element.getAttribute('data-visual-region'), ...value }
      }),
      scrollContainers: scrollContainers.map(({ element, ...container }) => ({ name: element.getAttribute('data-visual-scroll-container'), ...container })),
      candidates,
      tableCells,
      tableRows,
      stencilTable,
      stickyHeaderOverlaps,
    })
  }`)
}

export function pageFailures(baseline = { consoleErrors: 0, failedRequests: 0 }) {
  const consoleOutput = cli('console', ['error'])
  const requestOutput = cli('requests')
  const totalConsoleErrors = Number(consoleOutput.match(/Errors:\s*(\d+)/)?.[1] ?? 0)
  const failedRequests = [...requestOutput.matchAll(/^(\d+)\. \[[^\]]+\] (\S+) => \[FAILED\]/gm)]
    .map(([, id, url]) => ({ id: Number(id), url }))
  const baselineFailedRequestIds = baseline.failedRequestIds ?? []
  const sameOriginFailedRequests = failedRequests.filter(({ id, url }) => {
    if (baselineFailedRequestIds.includes(id)) return false
    try {
      return new URL(url).origin === new URL(dashboardBaseUrl()).origin
    } catch {
      return false
    }
  })
  const consoleErrors = Math.max(0, totalConsoleErrors - baseline.consoleErrors)
  return { consoleErrors, failedRequests: sameOriginFailedRequests.length, failedRequestIds: failedRequests.map(({ id }) => id), consoleOutput, requestOutput }
}

export function intersects(left, right) {
  return Math.max(0, Math.min(left.right, right.right) - Math.max(left.left, right.left))
    * Math.max(0, Math.min(left.bottom, right.bottom) - Math.max(left.top, right.top))
}

export function ensureArtifactDirectory() {
  const path = resolve('artifacts/dashboard-screenshots')
  mkdirSync(path, { recursive: true })
  return path
}

export function captureScreenshot() {
  const output = cli('screenshot')
  const path = output.match(/\]\((\.playwright-cli\/[^)]+\.png)\)/)?.[1]
  if (!path) throw new Error(`Unable to read screenshot path:\n${output}`)
  return resolve(path)
}

export function closeSession() {
  try {
    cli('close')
  } catch {
    // Cleanup must not hide the assertion that originally failed.
  }
}
