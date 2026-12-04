#!/usr/bin/env node
/**
 * 全看板「筛选面板标题 vs 看板顶部标题」一致性排查。
 *
 * 背景（用户上报）：线体看板-通用 点开筛选面板时，
 *   #2 `.panel-dashboard-name` 显示「贴片生产达成看板」（配置静态名），
 *   #3 `.dashboard-title`(h2)   显示「板测生产达成看板」（随筛选的制程段）→ 不一致。
 * 要求：**所有看板**的 #2 与 #3 必须同值（中控看板现状正确，作为参照）。
 * （#4 看板内部标题不在本轮范围。）
 *
 * ⚠️ 口径已演进（2026-09-27 在制工单-HMI / 2026-09-28 通用线体看板）：线体族的 #2 与 #3
 * **都固定为入口名**（「线体看板-通用」/「线体看板-HMI」），**不随筛选的制程段变化**，
 * 只有看板内部标题（#4）随制程段变。本脚本的判据（#2 == #3）不变，仍能拦住分叉。
 *
 * 做法：给每个看板注入「上次预设」(`portal-filter-last-preset-v1`)，点侧栏入口 → 面板打开 →
 * 读 #2（面板标题）→ 点「确认」→ 等 h2 → 读 #3 → 比对。预设值取自
 * `artifacts/derived-urls/urls.json`（由生产级联函数推导，键名==Portal 字段 key）。
 *
 * 用法：
 *   ACC_USER=admin ACC_PASS=*** node scripts/acceptance/title-consistency.mjs \
 *     --base=http://127.0.0.1:4180 --out=artifacts/title-consistency \
 *     [--urls-file=artifacts/derived-urls/urls.json] [--boards=line-body,smt-production]
 */

import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { arg, baseUrl, ensureDir, launch, login, outDir, BOARD_SPECS, writeReport } from './lib.mjs'

const BASE = baseUrl()
const OUT = ensureDir(outDir('title-consistency'))
const SETTLE_MS = Number(arg('settle', '2500'))

const urlsFile = resolve(arg('urls-file', 'artifacts/derived-urls/urls.json'))
const URLS = existsSync(urlsFile) ? JSON.parse(readFileSync(urlsFile, 'utf8')).urls : {}
const ONLY = (arg('boards', '') || '').split(',').map((v) => v.trim()).filter(Boolean)

/** 一个侧栏入口只测一次（贴片头/吸嘴共用一个入口）。 */
const ENTRIES = [...new Map(BOARD_SPECS.map((spec) => [spec.portalName, spec])).values()].filter(
  (spec) => ONLY.length === 0 || ONLY.includes(spec.id),
)

/** 直连 URL 的 query → Portal 字段值（去掉 routeId，它不是筛选字段）。 */
function presetFromUrl(url) {
  if (!url) return null
  const query = new URLSearchParams(url.split('?')[1] ?? '')
  const values = {}
  for (const [key, value] of query.entries()) {
    if (key === 'routeId') continue
    if (value && String(value).trim()) values[key] = value
  }
  return Object.keys(values).length ? values : null
}

async function namespaceOf(page) {
  return page.evaluate(() => {
    const raw = localStorage.getItem('mioc-auth-snapshot') || ''
    let snap = raw
    for (let i = 0; i < 4 && typeof snap === 'string'; i += 1) {
      try {
        snap = JSON.parse(snap)
      } catch {
        break
      }
    }
    const userId = snap?.userProfile?.userId || snap?.userProfile?.account || snap?.token || 'anonymous'
    return `${userId}:${JSON.stringify(snap?.activeScope || {})}`
  })
}

/** 预设键用 **Portal code**：线体族（`spec.code === 'KBN01'`）的 Portal 预设键是
 *  `hmi_line_dashboard` / `smt_production_achievement`，按 `code` 播种会全部落空（#3 永远取不到）。 */
function presetKeyOf(spec) {
  return spec.portalCode ?? spec.code
}

async function seedPresets(page, namespace, entries) {
  const seeded = {}
  for (const spec of entries) {
    const values = presetFromUrl(URLS[spec.id])
    if (!values) continue
    seeded[presetKeyOf(spec)] = values
  }
  await page.evaluate(
    ({ ns, payload }) => {
      const KEY = 'portal-filter-last-preset-v1'
      const store = JSON.parse(localStorage.getItem(KEY) || '{}')
      for (const [code, values] of Object.entries(payload)) {
        store[`${ns}::${code}`] = { filterValues: values, savedAt: Date.now() }
      }
      localStorage.setItem(KEY, JSON.stringify(store))
    },
    { ns: namespace, payload: seeded },
  )
  return seeded
}

async function openEntry(page, portalName) {
  for (const category of await page.$$eval('.category-btn', (nodes) =>
    nodes.map((node) => node.querySelector('.category-name')?.textContent?.trim() ?? ''),
  )) {
    await page.evaluate((target) => {
      const section = [...document.querySelectorAll('.category-section')].find(
        (node) => node.querySelector('.category-btn .category-name')?.textContent?.trim() === target,
      )
      const button = section?.querySelector('.category-btn')
      if (button && !button.classList.contains('active')) button.click()
    }, category)
    await page.waitForTimeout(160)
    const clicked = await page.evaluate((name) => {
      const link = [...document.querySelectorAll('.dashboard-list .dashboard-link')].find(
        (node) => node.querySelector('.dashboard-name')?.textContent?.trim() === name,
      )
      if (!link) return false
      link.click()
      return true
    }, portalName)
    if (clicked) return true
  }
  return false
}

/**
 * 浏览器侧执行：读筛选面板每行的当前值（key → value），供报告记录。
 *
 * 候选型字段渲染成展示层 `div.combobox-input-display`（无 `input`），只读 `input.value`
 * 会让这些字段从预览里静默消失；展示层空值时 span 文本是 placeholder，非空时才是当前值，
 * 这里只取「非空值」，与实际筛选状态对齐。
 * 函数体由 Playwright 序列化进页面执行，不能引用模块作用域。
 */
function readFilterFieldsPreview() {
  const out = {}
  for (const row of document.querySelectorAll('.filter-panel .scope-row')) {
    const display = row.querySelector('.combobox-input-display')
    const select = row.querySelector('select.scope-input')
    const input = row.querySelector('input')
    const id = select?.id || input?.id || display?.id || ''
    if (!id) continue
    const value = display
      ? display.classList.contains('is-placeholder')
        ? ''
        : display.querySelector('.combobox-input-display-text')?.textContent ?? ''
      : select?.value ?? input?.value ?? ''
    out[id.replace('filter-field-', '')] = value.trim()
  }
  return out
}

async function main() {
  const account = process.env.ACC_USER ?? 'admin'
  const password = process.env.ACC_PASS
  if (!password) throw new Error('ACC_PASS 未设置（口令只从环境变量读取）')
  const { browser, page, state } = await launch()
  await login(page, BASE, account, password)
  const namespace = await namespaceOf(page)
  const seeded = await seedPresets(page, namespace, ENTRIES)

  const results = []
  for (const spec of ENTRIES) {
    await page.goto(`${BASE}/portal`, { waitUntil: 'domcontentloaded' })
    await page.waitForSelector('.category-btn', { timeout: 30000 })
    const opened = await openEntry(page, spec.portalName)
    const panelSeen = await page
      .waitForSelector('.filter-panel .scope-row', { timeout: 20000 })
      .then(() => true)
      .catch(() => false)
    await page.waitForTimeout(1200)

    const panelTitle = await page.evaluate(
      () => document.querySelector('.filter-panel .panel-dashboard-name')?.textContent?.trim() ?? null,
    )
    // ⚠️ 只读一次会拿到「改筛选前的旧值」。正确做法：
    //   ① 先在面板里把最后一个依赖字段（制程段/工单等）改一下，看 #2 是否实时跟随；
    //   ② 确认后再重开面板读一次 #2，与此时可见的 #3 对照。
    // 本脚本采用 ②（不依赖具体字段名），并在报告里同时保留 ① 的初值以供定位。
    const fieldsPreview = await page.evaluate(readFilterFieldsPreview)
    const confirmDisabled = await page.evaluate(() => {
      const button = document.querySelector('.filter-panel .panel-footer .btn-primary')
      return button ? button.disabled : null
    })

    let confirmed = false
    if (confirmDisabled === false) {
      await page.click('.filter-panel .panel-footer .btn-primary', { timeout: 8000 }).catch(() => {})
      confirmed = await page
        .waitForFunction(() => !!document.querySelector('.dashboard-title'), null, { timeout: 25000 })
        .then(() => true)
        .catch(() => false)
      await page.waitForTimeout(SETTLE_MS)
    }

    const h2Title = await page.evaluate(
      () => document.querySelector('.dashboard-title')?.textContent?.trim() ?? null,
    )
    // 确认后重开面板，读「与 #3 同时可见」的 #2
    let panelTitleReopened = null
    if (confirmed) {
      await openEntry(page, spec.portalName)
      await page.waitForSelector('.filter-panel .scope-row', { timeout: 15000 }).catch(() => {})
      await page.waitForTimeout(SETTLE_MS)
      panelTitleReopened = await page.evaluate(
        () => document.querySelector('.filter-panel .panel-dashboard-name')?.textContent?.trim() ?? null,
      )
    }
    const h2TitleFinal = await page.evaluate(
      () => document.querySelector('.dashboard-title')?.textContent?.trim() ?? null,
    )
    const record = {
      id: spec.id,
      portalName: spec.portalName,
      code: spec.code,
      opened,
      panelSeen,
      seededPreset: seeded[presetKeyOf(spec)] ?? null,
      fieldsPreview,
      confirmDisabled,
      confirmed,
      panelTitleFirstOpen: panelTitle, // #2 初次打开（可能早于筛选变更）
      panelTitle: panelTitleReopened ?? panelTitle, // #2 与 #3 同时可见时的值
      h2Title, // #3（确认后）
      h2TitleFinal,
      consistent:
        (panelTitleReopened ?? panelTitle) !== null && h2TitleFinal !== null
          ? (panelTitleReopened ?? panelTitle) === h2TitleFinal
          : null,
      dialogs: state.dialogs.slice(-2),
    }
    results.push(record)
    const flag = record.consistent === true ? 'OK  ' : record.consistent === false ? 'DIFF' : 'SKIP'
    console.log(
      `${flag} ${spec.portalName.padEnd(22)} #2=${String(record.panelTitle).padEnd(24)} #3=${String(record.h2TitleFinal ?? record.h2Title).padEnd(24)} ${record.consistent === null ? `(未取到：opened=${opened} panel=${panelSeen} confirm=${confirmDisabled} confirmed=${confirmed})` : ''}`,
    )
  }

  writeReport(OUT, 'report.json', { generatedAt: new Date().toISOString(), base: BASE, namespace, results })
  await browser.close()
  const diff = results.filter((item) => item.consistent === false)
  console.log(`\n共 ${results.length} 个入口：一致 ${results.filter((r) => r.consistent === true).length}｜不一致 ${diff.length}｜未取到 ${results.filter((r) => r.consistent === null).length}`)
  if (diff.length) console.log(`不一致入口：${diff.map((r) => r.portalName).join('、')}`)
  console.log(`报告：${OUT}/report.json`)
}

main().catch((error) => {
  console.error('标题一致性排查失败：', error)
  process.exitCode = 1
})
