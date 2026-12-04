#!/usr/bin/env node
/**
 * 线体看板 筛选级联「是否逐级缩小范围」实测抓取（两个入口）。
 *
 * 配套：`scripts/acceptance/verify-cascade-scope.mts`（用真实路由索引做 ⊆ 交叉验证）。
 *
 * 抓取策略：对每一级取 2 个**同级兄弟**分支，比较兄弟分支的子级候选是否不同
 * （不同 ⇒ 候选受父级裁剪，而不是恒定全集）；并记录每一级的候选全集，
 * 供 `probe-line-cascade-scope-check.mjs` 与真实路由数据交叉验证（子集关系）。
 *
 * 用法：ACC_USER=admin ACC_PASS=*** node scripts/acceptance/line-cascade-scope.mjs \
 *   --base=http://127.0.0.1:4180 --out=artifacts/line-cascade-scope
 */
import { writeFileSync } from 'node:fs'
import { baseUrl, ensureDir, launch, login, outDir } from './lib.mjs'

const BASE = baseUrl()
const OUT = ensureDir(outDir('line-cascade-scope'))
const account = process.env.ACC_USER ?? 'admin'
const password = process.env.ACC_PASS
if (!password) throw new Error('ACC_PASS 未设置')

const BOARDS = (process.env.BOARDS ?? '线体看板-通用,线体看板-HMI').split(',').map((v) => v.trim()).filter(Boolean)

const { browser, page } = await launch({ viewport: { width: 2560, height: 1440 } })
await login(page, BASE, account, password)
const save = (o) => writeFileSync(`${OUT}/scope.json`, JSON.stringify(o, null, 1))

async function openBoard(portalName) {
  await page.goto(`${BASE}/portal`, { waitUntil: 'domcontentloaded' })
  await page.waitForSelector('.category-btn', { timeout: 30000 })
  for (const cat of await page.$$eval('.category-btn', (ns) => ns.map((n) => n.querySelector('.category-name')?.textContent?.trim() ?? ''))) {
    await page.evaluate((t) => {
      const b = [...document.querySelectorAll('.category-btn')].find((n) => n.querySelector('.category-name')?.textContent?.trim() === t)
      if (b && !b.classList.contains('active')) b.click()
    }, cat)
    await page.waitForTimeout(150)
    const ok = await page.evaluate((name) => {
      const link = [...document.querySelectorAll('.dashboard-list .dashboard-link')].find((n) => n.querySelector('.dashboard-name')?.textContent?.trim() === name)
      if (!link) return false
      link.click()
      return true
    }, portalName)
    if (ok) return true
  }
  return false
}

/** 打开某字段下拉读候选（不选中），随后点面板标题收起。 */
async function readOptions(fieldId) {
  const row = page.locator('.filter-panel .scope-row').filter({ has: page.locator(`#${fieldId}`) }).first()
  if ((await row.count()) === 0) return { present: false, options: [] }
  const disabled = await row.evaluate((el) => {
    const combo = el.querySelector('.combobox')
    const input = el.querySelector('input')
    return (combo?.classList.contains('is-disabled') ?? false) || !!input?.disabled
  }).catch(() => true)
  if (disabled) return { present: true, disabled: true, options: [] }
  await row.locator('.combobox-input, .combobox-caret, .multi-combobox__control').first().click({ timeout: 6000 }).catch(() => {})
  await page.waitForTimeout(2400)
  const options = (await row.locator('.combobox-option').allTextContents().catch(() => []))
    .map((v) => v.trim())
    .filter(Boolean)
  await page.locator('.filter-panel .panel-heading').first().click({ timeout: 4000 }).catch(() => {})
  await page.waitForTimeout(250)
  return { present: true, disabled: false, options }
}

async function selectOption(fieldId, text) {
  const row = page.locator('.filter-panel .scope-row').filter({ has: page.locator(`#${fieldId}`) }).first()
  await row.locator('.combobox-input, .combobox-caret, .multi-combobox__control').first().click({ timeout: 6000 }).catch(() => {})
  await page.waitForTimeout(1300)
  const opts = (await row.locator('.combobox-option').allTextContents().catch(() => [])).map((v) => v.trim())
  const pick = text ? opts.find((v) => v === text) ?? opts.find((v) => v.includes(text)) : opts[0]
  if (!pick) return null
  await row.locator('.combobox-option').filter({ hasText: pick }).first().click({ timeout: 6000 }).catch(() => {})
  await page.waitForTimeout(2000)
  return pick
}

const F = {
  base: 'filter-field-base',
  department: 'filter-field-department',
  majorLine: 'filter-field-majorLine',
  workshop: 'filter-field-workshop',
  line: 'filter-field-line',
  processSection: 'filter-field-processSection',
}

const report = { generatedAt: new Date().toISOString(), base: BASE, boards: [] }

for (const board of BOARDS) {
  console.log(`\n########## ${board} ##########`)
  const opened = await openBoard(board)
  const bres = { board, opened, samples: {} }
  if (!opened) { report.boards.push(bres); save(report); continue }
  await page.waitForSelector('.filter-panel .scope-row', { timeout: 30000 })
  await page.waitForTimeout(2600)

  // ① 两个基地各自的账套候选
  const bases = (await readOptions(F.base)).options
  bres.samples.baseOptions = bases
  const basePick = bases.filter((v) => v === '惠州' || v === '南昌')
  bres.samples.departmentsByBase = {}
  for (const baseValue of basePick.length ? basePick : bases.slice(0, 2)) {
    await selectOption(F.base, baseValue)
    await page.waitForTimeout(1800)
    const departments = await readOptions(F.department)
    bres.samples.departmentsByBase[baseValue] = departments.options
    console.log(`  基地=${baseValue} → 账套(${departments.options.length}): ${JSON.stringify(departments.options)}`)
  }

  // ② 同一基地下两个账套各自的制造部候选
  const huizhou = bres.samples.departmentsByBase['惠州'] ?? []
  const acctPicks = huizhou.slice(0, 2)
  bres.samples.majorLinesByAccountSet = {}
  bres.samples.workshopsByMajorLine = {}
  bres.samples.linesByWorkshop = {}
  bres.samples.sectionsByLine = {}
  await selectOption(F.base, '惠州')
  await page.waitForTimeout(1500)
  for (const acct of acctPicks) {
    await selectOption(F.department, acct)
    await page.waitForTimeout(2200)
    const majorLines = (await readOptions(F.majorLine)).options
    bres.samples.majorLinesByAccountSet[acct] = majorLines
    console.log(`  账套=${acct} → 制造部(${majorLines.length}): ${JSON.stringify(majorLines)}`)

    const majorPicks = majorLines.slice(0, 2)
    for (const major of majorPicks) {
      await selectOption(F.majorLine, major)
      await page.waitForTimeout(2200)
      const workshops = (await readOptions(F.workshop)).options
      bres.samples.workshopsByMajorLine[`${acct}|${major}`] = workshops
      console.log(`    制造部=${major} → 车间(${workshops.length}): ${JSON.stringify(workshops.slice(0, 6))}${workshops.length > 6 ? ' …' : ''}`)

      const shopPicks = workshops.slice(0, 2)
      for (const shop of shopPicks) {
        await selectOption(F.workshop, shop)
        await page.waitForTimeout(2200)
        const lines = (await readOptions(F.line)).options
        bres.samples.linesByWorkshop[`${acct}|${major}|${shop}`] = lines
        console.log(`      车间=${shop} → 线体(${lines.length}): ${JSON.stringify(lines.slice(0, 6))}${lines.length > 6 ? ' …' : ''}`)

        const linePicks = lines.slice(0, 2)
        for (const line of linePicks) {
          await selectOption(F.line, line)
          await page.waitForTimeout(2200)
          const sections = (await readOptions(F.processSection)).options
          bres.samples.sectionsByLine[`${acct}|${major}|${shop}|${line}`] = sections
          console.log(`        线体=${line} → 工段(${sections.length}): ${JSON.stringify(sections)}`)
        }
      }
    }
  }
  report.boards.push(bres)
  save(report)
}

save(report)
console.log('\n抓取结果:', `${OUT}/scope.json`)
await browser.close()
