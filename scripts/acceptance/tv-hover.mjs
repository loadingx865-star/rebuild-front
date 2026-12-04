/**
 * 安卓电视原生 title 兜底与 HMI 旧浮窗复用的浏览器回归（隔离 Mock 构建）。
 * PW_MODULE=/path/to/playwright PW_CHROME=/path/to/chrome node scripts/acceptance/tv-hover.mjs \
 *   --mock --base=http://127.0.0.1:5361 --before=http://127.0.0.1:5360
 * --before 可选：同一断言必须拒绝修改前构建；--viewports 默认四档。
 * 除已有 HMI 工单外，合成表格只用于覆盖超长文字、视口边缘和生命周期，不替换产品组件。
 */
import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { arg, VIEWPORTS, resolvePlaywright, resolveChromium } from './lib.mjs'
if (!process.argv.includes('--mock'))
  throw new Error('此脚本仅支持隔离的 Mock 构建；必须传 --mock')
const BASE = arg('base', 'http://127.0.0.1:5361'),
  BEFORE = arg('before', '')
const OUT = resolve(arg('out', 'artifacts/tv-hover')),
  SELECTED = arg('viewports', '2k,fhd,wxga,hd').split(',')
assert.ok(SELECTED.length && SELECTED.every((n) => VIEWPORTS[n]), '未知分辨率')
mkdirSync(OUT, { recursive: true })
const LINE_URL = '/line-body?processSection=SMT&line=24S04'
const BOARD_URL =
  '/board-test-status?' +
  new URLSearchParams({
    routeId: 'hz~23T05',
    base: '惠州',
    department: '惠州-制造-制造三部【二期】',
    majorLine: '制造三部',
    workshop: 'SMT',
    line: '23T05',
  })
const { chromium } = resolvePlaywright()
const browser = await chromium.launch({
  headless: true,
  executablePath: resolveChromium(),
})
const ua =
  'Mozilla/5.0 (Linux; Android 9; TV) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/70.0.3538.110 Safari/537.36'
async function page(
  base = BASE,
  android = true,
  prefix = false,
  viewport = { width: 1920, height: 1080 },
) {
  const c = await browser.newContext({
    viewport,
    ...(android ? { userAgent: ua, hasTouch: true } : {}),
  })
  await c.addInitScript((prefix) => {
    localStorage.setItem(
      'mioc-auth-snapshot',
      JSON.stringify({
        token: 'mock-token',
        scopeSelected: true,
        activeScope: {},
        userProfile: {
          allowedScopes: {
            factories: [],
            workshops: [],
            lines: [],
            shifts: [],
          },
        },
      }),
    )
    if (prefix) {
      Object.defineProperty(document, 'fullscreenElement', {
        get: () => null,
        configurable: true,
      })
      Object.defineProperty(document, 'webkitFullscreenElement', {
        get: () => document.querySelector('.dashboard-stage'),
        configurable: true,
      })
    }
  }, prefix)
  const p = await c.newPage()
  await p.goto(`${base}${LINE_URL}`)
  await p.waitForTimeout(850)
  return p
}
async function fixture(p) {
  await p.evaluate(() => {
    const el = document.createElement('table')
    el.id = 'tip-fixture'
    el.style.cssText =
      'position:fixed;right:0;bottom:0;width:160px;height:45px;background:#032142;z-index:99999'
    el.innerHTML =
      '<tbody><tr title="parent"><td title="完整工单ABC123&lt;img src=x onerror=window.bad=1&gt;\n第二行"><span>工单…</span></td></tr></tbody>'
    document.querySelector('.screen-layout-viewport').append(el)
  })
}
async function visible(p) {
  const t = p.locator('.dashboard-title-tooltip')
  await t.waitFor({ state: 'visible', timeout: 1200 })
  const r = await t.boundingBox(),
    v = p.viewportSize()
  assert.ok(
    r.x >= 0 &&
      r.y >= 0 &&
      r.x + r.width <= v.width + 1 &&
      r.y + r.height <= v.height + 1,
  )
  return t
}
async function hover(p) {
  await p.locator('#tip-fixture td span').hover()
  return visible(p)
}
async function gone(p) {
  await p
    .locator('.dashboard-title-tooltip')
    .waitFor({ state: 'detached', timeout: 1200 })
}
try {
  for (const [name, viewport] of Object.entries(VIEWPORTS).filter(([name]) =>
    SELECTED.includes(name),
  )) {
    const p = await page(BASE, true, false, viewport)
    await fixture(p)
    let t = await hover(p)
    assert.equal(
      await t.innerText(),
      await p.locator('#tip-fixture td').getAttribute('title'),
    )
    assert.equal(await t.locator('img').count(), 0)
    assert.equal(await p.evaluate(() => window.bad), undefined)
    await p.screenshot({ path: `${OUT}/${name}-fallback-edge.png` })
    // 别处的自动滚动不能打断当前浮窗。
    await p.evaluate(() => {
      const other = document.createElement('div')
      document.querySelector('.screen-layout-viewport').append(other)
      other.dispatchEvent(new Event('scroll'))
      other.remove()
    })
    await visible(p)
    await p.keyboard.press('Escape')
    await gone(p)
    await p.mouse.move(0, 0)
    await hover(p)
    await p
      .locator('#tip-fixture td')
      .evaluate((e) => (e.title = '换行后的另一工单'))
    await gone(p)
    await p.mouse.move(0, 0)
    await hover(p)
    await p.locator('#tip-fixture').evaluate((e) => e.remove())
    await gone(p)
    await fixture(p)
    await p.mouse.move(0, 0)
    await hover(p)
    await p.evaluate(() => window.dispatchEvent(new Event('resize')))
    await gone(p)
    await p.mouse.move(0, 0)
    await hover(p)
    await p.evaluate(() =>
      document
        .querySelector('#tip-fixture')
        .dispatchEvent(new Event('scroll', { bubbles: false })),
    )
    await gone(p)
    await p.mouse.move(0, 0)
    await p.locator('#tip-fixture').evaluate((e) => e.remove())
    await p
      .locator('.hmi-work-order-panel tbody td:first-child')
      .first()
      .hover()
    const order = p.locator('.order-cell-tooltip')
    await order.waitFor({ state: 'visible' })
    assert.equal(
      await order.innerText(),
      await p
        .locator('.hmi-work-order-panel tbody td:first-child .order-cell-text')
        .first()
        .innerText(),
    )
    await p.screenshot({ path: `${OUT}/${name}-hmi-order.png` })
    await p.mouse.move(0, 0)
    await order.waitFor({ state: 'detached' })
    await p.evaluate(() =>
      document.querySelector('.dashboard-stage').requestFullscreen(),
    )
    await fixture(p)
    await p.mouse.move(0, 0)
    t = await hover(p)
    assert.ok(await t.evaluate((e) => document.fullscreenElement.contains(e)))
    await p.evaluate(() => document.exitFullscreen())
    await gone(p)
    await p.context().close()
    console.log('PASS edges/fullscreen', name)
  }
  // desktop 原生提示不被安卓兼容层接管。
  let p = await page(BASE, false)
  await fixture(p)
  await p.locator('#tip-fixture span').hover()
  await p.waitForTimeout(600)
  assert.equal(await p.locator('.dashboard-title-tooltip').count(), 0)
  await p.context().close()
  // 同样断言必须拒绝改前版本。
  if (BEFORE) {
    p = await page(BEFORE, true)
    await fixture(p)
    await p.locator('#tip-fixture span').hover()
    await assert.rejects(() => visible(p))
    await p
      .locator('.hmi-work-order-panel tbody td:first-child')
      .first()
      .hover()
    await assert.rejects(() =>
      p
        .locator('.order-cell-tooltip')
        .waitFor({ state: 'visible', timeout: 1000 }),
    )
    await p.context().close()
  }
  // 真实 DOM 变异：浮窗被隐藏时，门禁必须报红。
  p = await page()
  await fixture(p)
  await hover(p)
  await p.addStyleTag({
    content: '.dashboard-title-tooltip{display:none!important}',
  })
  await assert.rejects(() => visible(p))
  await p.context().close()
  // 仅有 webkitFullscreenElement 的初始化场景；板测浮窗应在该节点内。
  p = await page(BASE, true, true)
  await fixture(p)
  let t = await hover(p)
  assert.ok(
    await t.evaluate((e) => document.webkitFullscreenElement.contains(e)),
  )
  await p.goto(BASE + BOARD_URL)
  await p.locator('.model-name').first().waitFor()
  await p.locator('.model-name').first().hover()
  t = p.locator('.history-tooltip')
  await t.waitFor({ state: 'visible' })
  assert.ok(
    await t.evaluate((e) => document.webkitFullscreenElement.contains(e)),
    'prefixed fullscreen board-test target',
  )
  await p.context().close()
  console.log(
    'PASS lifecycle/XSS/desktop/native-fullscreen/webkit-fullscreen/reverse/mutation',
  )
} finally {
  await browser.close()
}
