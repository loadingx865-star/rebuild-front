#!/usr/bin/env node
/** Verify every matrix separator in rendered pixels, including fractional display scaling. */
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { resolvePlaywright, resolveChromium } from './lib.mjs'

const arg = (key, fallback) => process.argv.find(v => v.startsWith(`--${key}=`))?.slice(key.length + 3) ?? fallback
const port = Number(arg('port', '5197'))
const out = resolve(arg('out', '/tmp/kbn10-matrix-pixel-lines'))
mkdirSync(out, { recursive: true })
const server = spawn('./node_modules/.bin/vite', ['--host', '127.0.0.1', '--port', String(port), '--strictPort'], {
  env: { ...process.env, VITE_DATA_SOURCE: 'mock' }, stdio: 'ignore',
})
const base = `http://127.0.0.1:${port}`
const { chromium } = resolvePlaywright()
const report = []
let browser

async function verify(page, label) {
  await page.waitForSelector('.nozzle-slot-board.has-screen-pixel-lines')
  await page.waitForTimeout(120)
  // Positions come from the actual DOM, independently of the SVG path geometry.
  const points = await page.evaluate(() => {
    const dpr = devicePixelRatio
    return [...document.querySelectorAll('.nozzle-line__slots')].flatMap(column => {
      const cells = [...column.querySelectorAll('.nozzle-slot')]
      assertRows(cells)
      return cells.slice(0, -1).flatMap((cell, i) => {
        const box = cell.getBoundingClientRect(), next = cells[i + 1].getBoundingClientRect()
        const y = Math.floor((box.bottom + next.top) / 2 * dpr)
        return [0.2, 0.8].map(t => ({ x: Math.floor((box.left + box.width * t) * dpr), y }))
      })
    })
    function assertRows(cells) { if (cells.length !== 34) throw new Error(`Expected 34 slots, got ${cells.length}`) }
  })
  assert.equal(points.length, 8 * 33 * 2, label)
  const actual = await page.screenshot({ path: `${out}/${label}.png` })
  const hidden = await page.addStyleTag({ content: '.screen-pixel-table-lines { visibility: hidden !important; }' })
  const background = await page.screenshot()
  await hidden.evaluate(el => el.remove())
  const result = await page.evaluate(async ({ actual, background, points }) => {
    async function read(png) {
      const img = new Image(); img.src = 'data:image/png;base64,' + png
      await new Promise((resolve, reject) => { img.onload = resolve; img.onerror = reject })
      const canvas = document.createElement('canvas'); canvas.width = img.width; canvas.height = img.height
      const ctx = canvas.getContext('2d'); ctx.drawImage(img, 0, 0)
      return points.map(p => [...ctx.getImageData(p.x, p.y, 1, 1).data].slice(0, 3))
    }
    const a = await read(actual), b = await read(background)
    const errors = a.map((rgb, i) => Math.max(...rgb.map((v, c) => Math.abs(v - (b[i][c] * 0.54 + [6, 103, 159][c] * 0.46)))))
    return { maxError: Math.max(...errors), missing: errors.filter(v => v > 3).length,
      // This must reject missing/hidden strokes rather than just checking SVG nodes exist.
      mutationError: Math.max(...b.map(rgb => Math.max(...rgb.map((v, c) => Math.abs(v - (v * 0.54 + [6, 103, 159][c] * 0.46)))))) }
  }, { actual: actual.toString('base64'), background: background.toString('base64'), points })
  assert.equal(result.missing, 0, `${label}: ${JSON.stringify(result)}`)
  assert.ok(result.mutationError > 3, `${label}: missing-line mutation was not detected`)
  report.push({ label, samples: points.length, ...result })
}

try {
  for (let n = 0; n < 100; n++) {
    if (server.exitCode !== null) throw new Error(`Server exited ${server.exitCode}`)
    try { if ((await fetch(base)).ok) break } catch { /* starting */ }
    await new Promise(resolve => setTimeout(resolve, 100))
  }
  browser = await chromium.launch({ executablePath: resolveChromium() })
  for (const [name, width, height, dpr] of [
    ['customer', 1900, 1000, 1], ['fhd', 1920, 1080, 1], ['hd', 1280, 720, 1],
    ['wxga', 1366, 768, 1], ['2k', 2560, 1440, 1], ['windows125', 1536, 864, 1.25], ['retina', 1366, 768, 2],
  ]) {
    const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: dpr })
    await context.addInitScript(() => localStorage.setItem('mioc-auth-snapshot', JSON.stringify({
      token: 'matrix-fixture', scopeSelected: true, activeScope: {}, userProfile: { displayName: 'Fixture' },
    })))
    const page = await context.newPage(), errors = []
    page.on('pageerror', error => errors.push(error.message))
    for (const [board, route] of [
      ['nozzle', '/paste-head-usage?routeId=MOCK_SMT_SUCTION_NOZZLE_USAGE_HZ'],
      ['head', '/smt-paste-head-usage?routeId=MOCK_SMT_PASTE_HEAD_USAGE_HZ'],
    ]) {
      await page.goto(base + route, { waitUntil: 'networkidle' })
      await verify(page, `${name}-${board}`)
    }
    await page.setViewportSize({ width: width - 17, height: height - 13 })
    await page.waitForTimeout(200)
    await verify(page, `${name}-resized`)
    if (name === 'customer') {
      await page.locator('body').click({ position: { x: 3, y: 3 } })
      await page.evaluate(() => document.documentElement.requestFullscreen())
      await verify(page, `${name}-fullscreen`)
      await page.evaluate(() => document.exitFullscreen())
      await page.evaluate(() => {
        const mask = document.createElement('div'); mask.className = 'snapshot-loading-overlay'; mask.id = 'matrix-test-mask'
        document.querySelector('.screen-layout-canvas').appendChild(mask)
      })
      await page.waitForFunction(() => !document.querySelector('.screen-pixel-table-lines'))
      await page.evaluate(() => document.getElementById('matrix-test-mask').remove())
      await verify(page, `${name}-after-loading`)
    }
    await page.goto(base + '/dashboards')
    assert.equal(await page.locator('.screen-pixel-table-lines').count(), 0, 'Matrix strokes leaked after leaving dashboard')
    assert.deepEqual(errors, [])
    await context.close()
  }
  writeFileSync(`${out}/report.json`, JSON.stringify(report, null, 2))
  process.stdout.write(`PASS: ${report.length} captures; every row separator is one physical pixel; resize, fullscreen, loading, cleanup and missing-line mutation passed\n`)
} finally {
  await browser?.close()
  server.kill()
}
