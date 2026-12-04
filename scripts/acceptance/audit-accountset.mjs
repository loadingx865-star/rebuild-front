#!/usr/bin/env node
/**
 * 全看板「基地 → 账套」匹配审计。
 *
 * 背景（用户上报）：零缺陷看板基地只有南昌；中控看板-HMI 惠州下无账套；
 * 板测制程段测试状态监控看板账套无匹配项 → 需要**全量**排查各看板「基地 → 账套」是否匹配成功。
 *
 * 做法：逐入口点侧栏 → 打开筛选面板 → 读「基地」候选 → **逐个选中每个基地** →
 * 再读「账套」候选（含「无匹配选项」文案检测），记录每个 (看板, 基地) 的账套项数与取值。
 * 只读操作，不改任何代码/数据。
 *
 * 用法：
 *   ACC_USER=admin ACC_PASS=*** node scripts/acceptance/audit-accountset.mjs \
 *     --base=http://127.0.0.1:4180 --out=artifacts/audit-accountset
 */

import { arg, baseUrl, ensureDir, launch, login, outDir, BOARD_SPECS, writeReport } from './lib.mjs'

const BASE = baseUrl()
const OUT = ensureDir(outDir('audit-accountset'))
const SETTLE_MS = Number(arg('settle', '2500'))
const ONLY = (arg('boards', '') || '').split(',').map((v) => v.trim()).filter(Boolean)

/** 一个侧栏入口只测一次（贴片头/吸嘴共用一个入口）。 */
const ENTRIES = [...new Map(BOARD_SPECS.map((s) => [s.portalName, s])).values()].filter(
  (s) => ONLY.length === 0 || ONLY.includes(s.id),
)

async function openEntry(page, portalName) {
  for (const category of await page.$$eval('.category-btn', (nodes) =>
    nodes.map((n) => n.querySelector('.category-name')?.textContent?.trim() ?? ''),
  )) {
    await page.evaluate((t) => {
      const s = [...document.querySelectorAll('.category-section')].find(
        (n) => n.querySelector('.category-btn .category-name')?.textContent?.trim() === t,
      )
      const b = s?.querySelector('.category-btn')
      if (b && !b.classList.contains('active')) b.click()
    }, category)
    await page.waitForTimeout(150)
    const ok = await page.evaluate((name) => {
      const link = [...document.querySelectorAll('.dashboard-list .dashboard-link')].find(
        (n) => n.querySelector('.dashboard-name')?.textContent?.trim() === name,
      )
      if (!link) return false
      link.click()
      return true
    }, portalName)
    if (ok) return true
  }
  return false
}

/** 打开某字段的下拉并读候选（含「无匹配选项」） */
async function optionsOf(page, fieldId) {
  const row = page.locator('.filter-panel .scope-row').filter({ has: page.locator(`#${fieldId}`) }).first()
  if ((await row.count()) === 0) return { present: false, options: [], text: '' }
  await row.locator('.combobox-input, .combobox-caret').first().click({ timeout: 6000 }).catch(() => {})
  await page.waitForTimeout(1500)
  const res = await page.evaluate(() => {
    const opts = [...document.querySelectorAll('.filter-panel .combobox-dropdown .combobox-option')].map((n) =>
      n.textContent.trim(),
    )
    const empty = [...document.querySelectorAll('.filter-panel .combobox-dropdown')].map((n) =>
      n.textContent.replace(/\s+/g, ' ').trim().slice(0, 40),
    )
    return { opts, empty }
  })
  // ⚠️ 不能用 Escape 收起下拉：FilterPanel 把 Escape 当作「关闭面板」，会导致后续字段读不到。
  // 改为点面板标题处（面板内、非下拉）收起，并确认面板仍在。
  await page.locator('.filter-panel .panel-heading').first().click({ timeout: 4000 }).catch(() => {})
  await page.waitForTimeout(250)
  const panelAlive = await page.locator('.filter-panel .scope-row').count()
  return { present: true, options: res.opts, dropdownText: res.empty.join(' | '), panelAlive }
}

async function selectOption(page, fieldId, text) {
  if ((await page.locator('.filter-panel .scope-row').count()) === 0) return false
  const row = page.locator('.filter-panel .scope-row').filter({ has: page.locator(`#${fieldId}`) }).first()
  await row.locator('.combobox-input, .combobox-caret').first().click({ timeout: 6000 }).catch(() => {})
  await page.waitForTimeout(900)
  const clicked = await page
    .locator('.filter-panel .combobox-option')
    .filter({ hasText: text })
    .first()
    .click({ timeout: 6000 })
    .then(() => true)
    .catch(() => false)
  await page.waitForTimeout(SETTLE_MS)
  return clicked
}

/**
 * 浏览器侧执行：读指定筛选字段的「是否存在 + 提示文本（placeholder）」。
 *
 * 候选型字段是展示层 `div.combobox-input-display`，**没有** `placeholder` 属性：
 * 提示只在该容器带 `is-placeholder` 时渲染进 `span.combobox-input-display-text`；
 * 一旦有值，DOM 里根本不渲染提示（`title` 放的是当前值，不是提示）→ 返回 null。
 * 函数体由 Playwright 序列化进页面执行，不能引用模块作用域。
 */
function readFieldPlaceholders(ids) {
  const out = {}
  for (const id of ids) {
    const node = document.getElementById(id)
    const row = node?.closest('.scope-row')
    const display = row?.querySelector('.combobox-input-display')
    const select = row?.querySelector('select.scope-input')
    const input = row?.querySelector('input')
    let placeholder = null
    if (display) {
      if (display.classList.contains('is-placeholder')) {
        placeholder = display.querySelector('.combobox-input-display-text')?.textContent?.trim() ?? ''
      }
    } else if (select) {
      placeholder = [...select.options].find((option) => option.value === '')?.textContent?.trim() ?? null
    } else {
      placeholder = input?.placeholder ?? null
    }
    out[id] = { present: Boolean(node), placeholder }
  }
  return out
}

async function main() {
  const account = process.env.ACC_USER ?? 'admin'
  const password = process.env.ACC_PASS
  if (!password) throw new Error('ACC_PASS 未设置（口令只从环境变量读取）')
  const { browser, page, state } = await launch()
  await login(page, BASE, account, password)

  const results = []
  for (const spec of ENTRIES) {
    await page.goto(`${BASE}/portal`, { waitUntil: 'domcontentloaded' })
    await page.waitForSelector('.category-btn', { timeout: 30000 })
    const opened = await openEntry(page, spec.portalName)
    await page.waitForSelector('.filter-panel .scope-row', { timeout: 20000 }).catch(() => {})
    await page.waitForTimeout(SETTLE_MS)

    const labels = await page.$$eval('.filter-panel .scope-row .scope-label', (nodes) =>
      nodes.map((n) => n.textContent.replace(/\s+/g, ' ').replace('*', '').trim()),
    )
    const fieldMeta = await page.evaluate(readFieldPlaceholders, [
      'filter-field-base',
      'filter-field-accountSet',
      'filter-field-department',
    ])
    const baseField = {
      base: fieldMeta['filter-field-base']?.present ?? false,
      accountSet: fieldMeta['filter-field-accountSet']?.present ?? false,
      department: fieldMeta['filter-field-department']?.present ?? false,
      accountSetPlaceholder: fieldMeta['filter-field-accountSet']?.placeholder ?? null,
      departmentPlaceholder: fieldMeta['filter-field-department']?.placeholder ?? null,
    }

    const perBase = []
    if (baseField.base) {
      const baseOptions = (await optionsOf(page, 'filter-field-base')).options
      for (const base of baseOptions) {
        const selected = await selectOption(page, 'filter-field-base', base)
        const acct = await optionsOf(page, 'filter-field-accountSet')
        const dep = await optionsOf(page, 'filter-field-department')
        perBase.push({
          base,
          selected,
          panelAliveAfterSelect: await page.locator('.filter-panel .scope-row').count(),
          accountSet: acct.present ? acct.options : null,
          accountSetEmptyText: acct.dropdownText ?? '',
          department: dep.present ? dep.options : null,
          departmentEmptyText: dep.dropdownText ?? '',
        })
      }
    }

    const record = { id: spec.id, portalName: spec.portalName, code: spec.code, opened, labels, baseField, perBase }
    results.push(record)
    const summary = perBase
      .map((b) => {
        const n = b.accountSet ? b.accountSet.length : b.department ? b.department.length : -1
        return `${b.base}:${n}`
      })
      .join(' | ')
    console.log(`${String(spec.portalName).padEnd(22)} 账套字段=${baseField.accountSet ? 'accountSet' : baseField.department ? 'department' : '无'} 基地→账套项数: ${summary || '(无基地字段)'}`)
  }

  writeReport(OUT, 'report.json', { generatedAt: new Date().toISOString(), base: BASE, results })
  await browser.close()
  console.log(`\n报告：${OUT}/report.json`)
  const bad = results.filter((r) => r.perBase.some((b) => (b.accountSet ?? b.department ?? []).length === 0))
  console.log(`存在「无匹配项」的入口 ${bad.length} 个：${bad.map((r) => r.portalName).join('、') || '无'}`)
}

main().catch((error) => {
  console.error('账套审计失败：', error)
  process.exitCode = 1
})
