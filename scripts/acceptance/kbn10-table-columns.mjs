#!/usr/bin/env node
// Run against dev:mock with PW_MODULE / PW_CHROME configured (see lib.mjs).
// Missing replaceChildren must not interrupt header/body column synchronization.
import assert from 'node:assert/strict'
import { baseUrl, launch, VIEWPORTS } from './lib.mjs'

const { browser, page, state } = await launch()
try {
  for (const missingReplaceChildren of [false, true]) {
    await page.addInitScript((missing) => {
      if (missing) delete Element.prototype.replaceChildren
      localStorage.setItem('mioc-auth-snapshot', JSON.stringify({
        token: 'mock-token', scopeSelected: true, activeScope: {},
        userProfile: { displayName: 'Mock', permissions: [] },
      }))
    }, missingReplaceChildren)

    for (const [path, routeId] of [
      ['/paste-head-usage', 'MOCK_SMT_SUCTION_NOZZLE_USAGE_HZ'],
      ['/smt-paste-head-usage', 'MOCK_SMT_PASTE_HEAD_USAGE_HZ'],
    ]) {
      await page.goto(`${baseUrl()}${path}?routeId=${routeId}`, { waitUntil: 'networkidle' })
      for (const viewport of [VIEWPORTS.hd, VIEWPORTS.fhd, VIEWPORTS['2k']]) {
        await page.setViewportSize(viewport)
        await page.waitForFunction(() => {
          const shells = document.querySelectorAll('.spec-table-shell, .usage-table-shell--detail')
          return shells.length === 2 && Array.from(shells).every((shell) => {
            const head = shell.querySelector('.usage-table-header table')
            const body = shell.querySelector('.usage-table-body table')
            return head?.querySelectorAll('col').length > 0
              && head.querySelectorAll('col').length === body?.querySelectorAll('col').length
          })
        }, null, { timeout: 10000 })
        // ResizeObserver -> rAF column sync needs to finish before measuring.
        await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))))
        const measurements = await page.evaluate(() => Array.from(
          document.querySelectorAll('.spec-table-shell, .usage-table-shell--detail'),
        ).map((shell) => {
          const headers = Array.from(shell.querySelectorAll('.usage-table-header thead th'))
          const cells = Array.from(shell.querySelectorAll('.usage-table-body tbody tr:not(:has(.table-empty-row))'))
            .flatMap((row) => Array.from(row.children).map((cell, index) => {
              const header = headers[index].getBoundingClientRect()
              const body = cell.getBoundingClientRect()
              return Math.max(Math.abs(header.left - body.left), Math.abs(header.right - body.right))
            }))
          return { shell: shell.className, columns: headers.length, maxDelta: Math.max(...cells) }
        }))
        for (const measured of measurements) {
          assert.ok(measured.maxDelta <= 1, `${path} ${viewport.width}px missing=${missingReplaceChildren}: ${JSON.stringify(measured)}`)
        }
        console.log(JSON.stringify({ path, width: viewport.width, missingReplaceChildren, measurements }))
      }
    }
  }
  assert.deepEqual(state.pageErrors, [])
  console.log('KBN-10 table column alignment passed (modern / missing replaceChildren, 3 viewports).')
} finally {
  await browser.close()
}
