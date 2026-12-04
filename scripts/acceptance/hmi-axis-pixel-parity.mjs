#!/usr/bin/env node
/** HMI 细轴线验收：采样屏幕截图中的 RGB，覆盖分辨率、DPR、缩放、全屏与卸载。 */
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { resolvePlaywright, resolveChromium } from './lib.mjs'

const arg = (key, fallback) => process.argv.find(v => v.startsWith(`--${key}=`))?.slice(key.length + 3) ?? fallback
const mode = arg('server', 'dev')
const port = Number(arg('port', '5325'))
const out = resolve(arg('out', '/tmp/hmi-axis-pixel-parity'))
mkdirSync(out, { recursive: true })
const app = spawn(mode === 'dev' ? './node_modules/.bin/vite' : 'node',
  mode === 'dev' ? ['--port', String(port), '--strictPort', '--host', '127.0.0.1'] : ['server.cjs'],
  { env: { ...process.env, VITE_DATA_SOURCE: 'mock', PORT: String(port), DIST_DIR: 'dist' }, stdio: 'ignore' })
const base = `http://127.0.0.1:${port}`
const { chromium } = resolvePlaywright()
const report = []
let browser
const routes = {
  central: '/packaging-production?' + new URLSearchParams({ customer: '示例客户', base: '惠州', accountSet: '惠州-制造-制造三部【二期】', department: '制造三部', workshop: 'SMT2(贴片)', routeId: 'kbn03-hz-smt-demoCustomer~SMT2' }),
  station: '/line-body?processSection=SMT&line=24S04&routeId=KBN01_LCT_MESSMT_SMT_24S04',
}
const auth = { token: 'pixel-check', tokenExpiresAt: new Date(Date.now() + 86400000).toISOString(), scopeSelected: true, activeScope: {}, userProfile: { account: 'fixture', displayName: 'Local Verification', allowedScopes: { factories: [], workshops: [], lines: [], shifts: [] } } }

async function sample(page) {
  const points = await page.evaluate(() => [...document.querySelectorAll('.screen-pixel-axes line')].flatMap(line => {
    const x1 = Number(line.getAttribute('x1')), x2 = Number(line.getAttribute('x2'))
    const y1 = Number(line.getAttribute('y1')), y2 = Number(line.getAttribute('y2'))
    return [0.25, 0.5, 0.75].map(t => ({ x: x1 + (x2 - x1) * t, y: y1 + (y2 - y1) * t }))
  }))
  const png = await page.screenshot()
  const pixels = await page.evaluate(async ({ png, points }) => {
    const img = new Image()
    img.src = 'data:image/png;base64,' + png
    await new Promise((resolve, reject) => { img.onload = resolve; img.onerror = reject })
    const canvas = document.createElement('canvas')
    canvas.width = img.width; canvas.height = img.height
    const ctx = canvas.getContext('2d'); ctx.drawImage(img, 0, 0)
    return points.map(p => [...ctx.getImageData(Math.floor(p.x * devicePixelRatio), Math.floor(p.y * devicePixelRatio), 1, 1).data].slice(0, 3))
  }, { png: png.toString('base64'), points })
  return { pixels, png }
}
async function verify(page, label, expectedLines) {
  await page.waitForFunction(n => document.querySelectorAll('.screen-pixel-axes line').length === n, expectedLines)
  await page.waitForTimeout(200)
  const { pixels, png } = await sample(page)
  assert.equal(pixels.length, expectedLines * 3, label)
  assert.ok(pixels.every(rgb => rgb.every(v => v === 255)), `${label}: ${JSON.stringify(pixels)}`)
  writeFileSync(`${out}/${label}.png`, png)
  report.push({ label, samples: pixels })
}
try {
  for (let n = 0; n < 100; n++) {
    if (app.exitCode !== null) throw new Error(`Server exited ${app.exitCode}`)
    try { if ((await fetch(base)).ok) break } catch { /* starting */ }
    await new Promise(resolve => setTimeout(resolve, 100))
  }
  browser = await chromium.launch({ executablePath: resolveChromium() })
  for (const [name, width, height, dpr] of [
    ['2k', 2560, 1440, 1], ['fhd', 1920, 1080, 1], ['wxga', 1366, 768, 1],
    ['hd', 1280, 720, 1], ['customer-large', 2930, 1452, 1], ['retina', 1366, 768, 2],
  ]) {
    const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: dpr })
    await context.addInitScript(value => localStorage.setItem('mioc-auth-snapshot', JSON.stringify(value)), auth)
    const page = await context.newPage()
    const errors = []; page.on('pageerror', e => errors.push(e.message))
    for (const [board, route] of Object.entries(routes)) {
      await page.goto(base + route)
      await verify(page, `${mode}-${name}-${board}`, board === 'central' ? 6 : 2)
      assert.equal(await page.evaluate(() => [...document.querySelectorAll('.screen-pixel-axes')].every(e => getComputedStyle(e).pointerEvents === 'none')), true)
    }
    // Existing chart resize handlers must update the screen layer without a page reload.
    await page.setViewportSize({ width: width - 13, height: height - 17 })
    await page.waitForTimeout(500)
    await verify(page, `${mode}-${name}-resized`, 2)
    // The comparison must detect the original scaled Canvas lines being restored.
    if (name === 'customer-large') {
      await page.evaluate(() => {
        const mask = document.createElement('div')
        mask.className = 'snapshot-loading-overlay'
        mask.id = 'axis-loading-mask-check'
        document.querySelector('.screen-layout-canvas').appendChild(mask)
      })
      await page.waitForFunction(() => document.querySelectorAll('.screen-pixel-axes').length === 0)
      await page.evaluate(() => document.getElementById('axis-loading-mask-check').remove())
      await verify(page, `${mode}-${name}-after-loading`, 2)
      const hide = await page.addStyleTag({ content: '.screen-pixel-axes { visibility: hidden !important; }' })
      const original = await sample(page)
      assert.ok(original.pixels.some(rgb => rgb.some(v => v < 250)), 'Reverse check failed to detect faint scaled axes')
      await hide.evaluate(e => e.remove())
      await verify(page, `${mode}-${name}-restored`, 2)
      await page.locator('body').click({ position: { x: 3, y: 3 } })
      await page.evaluate(() => document.documentElement.requestFullscreen())
      await page.waitForTimeout(500)
      await verify(page, `${mode}-${name}-fullscreen`, 2)
      await page.evaluate(() => document.exitFullscreen())
    }
    await page.goto(base + '/dashboards')
    assert.equal(await page.locator('.screen-pixel-axes').count(), 0, 'Axis layer leaked after leaving the dashboard')
    assert.deepEqual(errors, [])
    await context.close()
  }
  writeFileSync(`${out}/report.json`, JSON.stringify(report, null, 2))
  process.stdout.write(`PASS ${mode}: ${report.length} screen captures, every X/Y axis sample is RGB(255,255,255); resize, fullscreen, reverse and cleanup passed\n`)
} finally {
  await browser?.close()
  app.kill()
}
