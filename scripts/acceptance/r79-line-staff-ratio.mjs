#!/usr/bin/env node
/**
 * R79（2026-09-30 用户口径）线体看板「当班岗位人员」卡片：staff-copy 60% / 头像 40% + 右侧内边距 1px。
 *
 * 用户原文：
 *   「线体看板-HMI、线体看板-通用 两个看板中：图片区域 staff-copy 的右边 padding 调整为 1，
 *     占父容器的比例调整 60%；旁边图片 40%」
 *
 * 契约（本脚本断言的真值）：
 *   · `.staff-card` 的网格列 = **60% / 40%**（实测 copy 宽 / 卡片宽 = 0.60 ± 0.005、头像 = 0.40 ± 0.005）
 *   · `.staff-copy` 的 `padding-right` = **1px**（两块看板都算：通用走基础样式、HMI 有自己的覆盖）
 *   · 头像**不被卡片裁切**（改前 HMI 头像写死 104px 而列宽 94px → 右侧被 `overflow: hidden` 裁掉 10px）
 *   · 手机号那行仍不截断（`scrollWidth ≤ clientWidth`）—— 右边距从 8/10px 收到 1px 正是为了给它让宽
 *   · 同一模板族的其它线体看板（包装/板测/…）继承同一条比例（抽一张包装线体看板验证）
 *
 * 用法：
 *   node scripts/acceptance/r79-line-staff-ratio.mjs --base=http://127.0.0.1:5321 --out=artifacts/r79
 *   node scripts/acceptance/r79-line-staff-ratio.mjs --server=dist --out=artifacts/r79-dist   # dist-mock
 */

import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { resolve } from 'node:path'
import { isIgnorableApiError, login, resolveChromium, resolvePlaywright, VIEWPORTS } from './lib.mjs'

const arg = (name, fallback = null) => {
  const hit = process.argv.find((v) => v.startsWith(`--${name}=`))
  return hit ? hit.slice(name.length + 3) : fallback
}
const SERVER_MODE = arg('server', '')
const PORT = Number(arg('port', '5333'))
const BASE = SERVER_MODE
  ? `http://127.0.0.1:${PORT}`
  : (arg('base', process.env.ACC_BASE ?? 'http://127.0.0.1:5321')).replace(/\/$/, '')
const OUT = resolve(process.cwd(), arg('out', `artifacts/r79-line-staff-ratio${SERVER_MODE ? `-${SERVER_MODE}` : ''}`))
const TAG = arg('tag', 'run')
const SCOPES = (arg('viewports', '2k,fhd') || '').split(',').map((v) => v.trim()).filter(Boolean)
mkdirSync(OUT, { recursive: true })

const EXPECT = { copyRatio: 0.6, photoRatio: 0.4, ratioTolerance: 0.005, paddingRight: 1, paddingTolerance: 0.5 }
/** 两块被点名的看板 + 一张同模板族的兄弟看板（证明 60/40 是模板级的比例，不是某个面板的宽度巧合）。 */
const BOARDS = [
  { id: '线体看板-HMI', path: '/line-body?customer=%E5%B0%8F%E7%B1%B3&processSection=SMT&line=24S04&date=2026-09-26' },
  { id: '线体看板-通用', path: '/smt-production?processSection=SMT&line=24S04&date=2026-09-26' },
  { id: '包装线体看板（同族抽查）', path: '/packaging?processSection=%E5%8C%85%E8%A3%85&line=22P03&date=2026-09-26' },
]

const PROBE = `(() => {
  const card = document.querySelector('.staff-card')
  if (!card) return null
  const copy = card.querySelector('.staff-copy')
  const photo = card.querySelector('img, .avatar-fallback')
  const small = copy ? copy.querySelector('small') : null
  const cs = (el) => (el ? getComputedStyle(el) : null)
  const width = (el) => (el ? el.getBoundingClientRect().width : null)
  const cardWidth = width(card)
  return {
    cardWidth,
    gridColumns: cs(card) ? cs(card).gridTemplateColumns : null,
    copyWidth: width(copy),
    photoWidth: width(photo),
    copyRatio: cardWidth && copy ? width(copy) / cardWidth : null,
    photoRatio: cardWidth && photo ? width(photo) / cardWidth : null,
    copyPaddingRight: cs(copy) ? Number.parseFloat(cs(copy).paddingRight) : null,
    copyPaddingLeft: cs(copy) ? Number.parseFloat(cs(copy).paddingLeft) : null,
    phoneFontSize: cs(small) ? cs(small).fontSize : null,
    phoneText: small ? small.textContent.trim() : null,
    phoneTruncated: small ? small.scrollWidth > small.clientWidth + 1 : null,
    /* 头像右边缘相对卡片右边缘（> 0 表示被 overflow:hidden 裁掉） */
    photoOverflowRight: photo ? photo.getBoundingClientRect().right - card.getBoundingClientRect().right : null,
    /* 文字可用宽（copy 内容盒）与手机号文字宽，用于解释「为什么能不截断」 */
    copyContentWidth: copy ? copy.clientWidth : null,
    phoneTextWidth: small ? small.scrollWidth : null,
    staffCards: document.querySelectorAll('.staff-card').length,
  }
})()`

const report = { tag: TAG, base: BASE, expect: EXPECT, startedAt: new Date().toISOString(), checks: [], scopes: {} }
let failures = 0
let skipped = 0
function check(scope, name, ok, detail) {
  report.checks.push({ scope, name, ok: Boolean(ok), detail })
  if (!ok) failures += 1
  console.log(`${ok ? 'PASS' : 'FAIL'} ${scope} :: ${name}${ok ? '' : `  → ${JSON.stringify(detail)}`}`)
}
function skip(scope, name, detail) {
  skipped += 1
  console.log(`SKIP ${scope} :: ${name}  → ${JSON.stringify(detail)}`)
}

const { chromium } = resolvePlaywright()
if (SERVER_MODE === 'dist' && !existsSync(resolve(process.cwd(), 'dist-mock/index.html'))) {
  throw new Error('缺少 dist-mock/index.html —— 先跑 `VITE_DATA_SOURCE=mock npx vite build --outDir dist-mock`')
}
const server = SERVER_MODE === 'dist'
  ? spawn('node', ['server.cjs'], {
      cwd: process.cwd(),
      env: { ...process.env, PORT: String(PORT), DIST_DIR: 'dist-mock', BACKEND_URL: 'http://127.0.0.1:9' },
      stdio: 'ignore',
    })
  : null
if (server) console.log(`[r79] server: dist-mock @ ${BASE}`)
const MOCK_AUTH_SNAPSHOT = JSON.stringify({
  token: 'r79-mock-token',
  tokenExpiresAt: new Date(Date.now() + 86_400_000).toISOString(),
  scopeSelected: true,
  activeScope: {},
  userProfile: { account: 'r79-mock', displayName: 'R79 Mock', allowedScopes: { factories: [], workshops: [], lines: [], shifts: [] } },
})
const browser = await chromium.launch({ executablePath: resolveChromium() })

try {
  if (server) {
    const deadline = Date.now() + 60_000
    let ready = false
    while (Date.now() < deadline) {
      if (server.exitCode !== null) throw new Error(`server.cjs 提前退出（code ${server.exitCode}）`)
      try {
        const response = await fetch(`${BASE}/`)
        if (response.ok) {
          ready = true
          break
        }
      } catch {
        /* 还在启动 */
      }
      await new Promise((r) => setTimeout(r, 250))
    }
    if (!ready) throw new Error(`server 未在 ${BASE} 就绪`)
  }

  for (const scope of SCOPES) {
    const viewport = VIEWPORTS[scope]
    if (!viewport) throw new Error(`未知视口档：${scope}`)
    const context = await browser.newContext({ viewport, deviceScaleFactor: 1 })
    if (SERVER_MODE === 'dist') {
      await context.addInitScript(
        ([key, value]) => {
          try {
            window.localStorage.setItem(key, value)
          } catch {
            /* ignore */
          }
        },
        ['mioc-auth-snapshot', MOCK_AUTH_SNAPSHOT],
      )
    }
    const page = await context.newPage()
    const consoleErrors = []
    const pageErrors = []
    const apiErrors = []
    page.on('console', (m) => {
      if (m.type() === 'error') consoleErrors.push(m.text().slice(0, 300))
    })
    page.on('pageerror', (e) => pageErrors.push(String(e.message ?? e).slice(0, 300)))
    page.on('response', (r) => {
      if (!r.url().includes('/api/')) return
      if (r.status() >= 400) apiErrors.push({ status: r.status(), url: r.url().slice(0, 160) })
    })

    if (SERVER_MODE === 'dist') {
      await page.goto(`${BASE}/login`, { waitUntil: 'domcontentloaded' })
      await page.waitForTimeout(1200)
    } else if (process.env.ACC_USER && process.env.ACC_PASS) {
      await login(page, BASE, process.env.ACC_USER, process.env.ACC_PASS)
    } else {
      await page.goto(`${BASE}/login`, { waitUntil: 'domcontentloaded' })
      await page.fill('input[type="text"]', 'admin')
      await page.fill('input[type="password"]', 'mock-password')
      await page.click('button')
      await page.waitForTimeout(2000)
    }
    report.scopes[scope] = {}

    for (const board of BOARDS) {
      await page.goto(`${BASE}${board.path}`, { waitUntil: 'domcontentloaded' })
      let ready = true
      try {
        await page.waitForSelector('.staff-card', { timeout: 30000 })
        await page.waitForTimeout(2800)
      } catch {
        ready = false
        check(scope, `${board.id} 渲染出当班人员卡片`, false, { url: page.url() })
      }
      if (!ready) continue
      const data = await page.evaluate(PROBE)
      report.scopes[scope][board.id] = data
      const label = `${board.id}`

      check(
        scope,
        `${label} staff-copy 占卡片 = ${EXPECT.copyRatio * 100}%（±${EXPECT.ratioTolerance * 100}%）`,
        Math.abs((data.copyRatio ?? 0) - EXPECT.copyRatio) <= EXPECT.ratioTolerance,
        { copyWidth: Math.round(data.copyWidth * 100) / 100, cardWidth: Math.round(data.cardWidth * 100) / 100, ratio: data.copyRatio, gridColumns: data.gridColumns },
      )
      check(
        scope,
        `${label} 旁边图片占卡片 = ${EXPECT.photoRatio * 100}%（±${EXPECT.ratioTolerance * 100}%）`,
        Math.abs((data.photoRatio ?? 0) - EXPECT.photoRatio) <= EXPECT.ratioTolerance,
        { photoWidth: Math.round(data.photoWidth * 100) / 100, cardWidth: Math.round(data.cardWidth * 100) / 100, ratio: data.photoRatio },
      )
      check(
        scope,
        `${label} staff-copy 右边 padding = ${EXPECT.paddingRight}px`,
        Math.abs((data.copyPaddingRight ?? -1) - EXPECT.paddingRight) <= EXPECT.paddingTolerance,
        { paddingRight: data.copyPaddingRight, paddingLeft: data.copyPaddingLeft },
      )
      check(
        scope,
        `${label} 头像不被卡片裁切（改前 HMI 被裁 10px）`,
        (data.photoOverflowRight ?? 1) <= 0.5,
        { photoOverflowRight: data.photoOverflowRight },
      )
      check(
        scope,
        `${label} 手机号那行不截断（右 padding 收到 1px 后文字可用宽变宽）`,
        data.phoneTruncated === false,
        { phoneText: data.phoneText, phoneFontSize: data.phoneFontSize, copyContentWidth: data.copyContentWidth, phoneTextWidth: data.phoneTextWidth },
      )
      await page.screenshot({ path: `${OUT}/${TAG}-${scope}-${encodeURIComponent(board.id)}.png` })
    }

    const fatalApi = apiErrors.filter((item) => item.status !== 503 && item.status !== 429 && !isIgnorableApiError(item))
    const realConsoleErrors = consoleErrors.filter(
      (text) => !/Failed to load resource/.test(text) || !/\b(503|429)\b/.test(text),
    )
    check(scope, `${scope} 无 console error / page error`, realConsoleErrors.length === 0 && pageErrors.length === 0, {
      consoleErrors: realConsoleErrors.slice(0, 3),
      pageErrors: pageErrors.slice(0, 3),
    })
    check(scope, `${scope} 无致命 API 错误`, fatalApi.length === 0, fatalApi.slice(0, 3))
    await context.close()
  }
} catch (error) {
  console.error('验收中断：', error)
  failures += 1
}

await browser.close()
if (server) server.kill()

report.finishedAt = new Date().toISOString()
report.summary = { total: report.checks.length, failures, skipped }
writeFileSync(resolve(OUT, `report-${TAG}.json`), JSON.stringify(report, null, 2))
console.log(`\n== R79 线体看板人员卡比例验收（${TAG} @ ${BASE}）：${report.checks.length} 条断言 / ${failures} 条失败 / ${skipped} 条跳过 ==`)
process.exit(failures > 0 ? 1 : 0)
