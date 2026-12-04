#!/usr/bin/env node
/**
 * 「筛选项提示恒为『请选择XXX』」四档验收（压缩构建 + 真实后端）。
 *
 * 用户 2026-09-27 报案：
 *   设备保养看板　「筛选项的提示 无论在什么情况下都是 请选择XXX，不要出现技术用语」
 *   人员资质看板　「也是同样的情况」
 *   零缺陷看板　　「也需要修改」
 *
 * 改前同一个格子会出现三种文案，且多含现场看不懂的接户口径：
 *   未选父级 → 「请先选择基地」；已选父级 → 「账套（AMS 编号经 sourceSystemCode 映射为客户统称）」/
 *   「选择基地后加载账套（factoryCode）」；搜索态 → 「输入X关键字模糊查询」。
 * 改后：这些字段一律渲染 `请选择{label}`（`plainPlaceholder` + `applyPlainPlaceholder`）。
 *
 * 断言（每块看板 × 每个阶段 × 四档视口）：
 *   采样分两类：值为空 → `placeholder`（渲染出的提示），值非空 → `value`（当前值）；两者不可混用。
 *   P1 仅对 `placeholder` 采样断言 `text === 请选择{字段label}`（含禁用/可用两种状态）；
 *   P2 仅对 `placeholder` 采样的文本做技术用语指纹检查（sourceSystemCode/bigsscode/factoryCode/
 *      segcode/sscode/AMS/MES/「加载」「模糊查询」「对齐」…）；
 *   P3 同一 (字段, 阶段, sampleKind) 的文本跨四档视口完全一致。
 *
 * 用法：
 *   ACC_USER=admin ACC_PASS=*** node scripts/acceptance/filter-placeholder-plain.mjs \
 *     --base=http://127.0.0.1:4180 --out=artifacts/filter-placeholder-plain --viewports=2k,fhd,wxga,hd
 */

import { arg, baseUrl, ensureDir, isolateFilterPreset, launch, login, outDir, selectViewports } from './lib.mjs'

const BASE = baseUrl()
const OUT = ensureDir(outDir('filter-placeholder-plain'))
const SETTLE_MS = Number(arg('settle', '3000'))
const BASE_VALUE = arg('base-value', '惠州')
const BOARDS = (arg('boards', '') || '设备保养看板,人员资质看板,零缺陷看板')
  .split(',')
  .map((value) => value.trim())
  .filter(Boolean)

/** 现场看不懂的接户口径（出现即判失败）。 */
const JARGON = [
  'sourceSystemCode',
  'bigsscode',
  'factoryCode',
  'segcode',
  'sscode',
  'AMS',
  'MES',
  'C#',
  '加载',
  '模糊查询',
  '对齐',
  '未选时',
  '默认全部',
  '留空',
  '请先选择',
]

const results = []
function check(name, ok, detail = '') {
  results.push({ name, ok, detail })
  console.log(`${ok ? 'ok  ' : 'FAIL'} - ${name}${detail ? ` :: ${detail}` : ''}`)
}

async function openBoard(page, portalName) {
  await page.goto(`${BASE}/portal`, { waitUntil: 'domcontentloaded' })
  await page.waitForSelector('.category-btn', { timeout: 30000 })
  for (const category of await page.$$eval('.category-btn', (nodes) =>
    nodes.map((node) => node.querySelector('.category-name')?.textContent?.trim() ?? ''),
  )) {
    await page.evaluate((target) => {
      const button = [...document.querySelectorAll('.category-btn')].find(
        (node) => node.querySelector('.category-name')?.textContent?.trim() === target,
      )
      if (button && !button.classList.contains('active')) button.click()
    }, category)
    await page.waitForTimeout(200)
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
 * 读筛选面板里每个字段**真正渲染出来**的「提示」与「当前值」。
 *
 * 三种渲染形态的读数位置不同，读错就拿不到提示：
 *   - 真 `input`（可输入 / 数字 / 日期）：提示在 `placeholder` 属性、当前值在 `value`；
 *   - `display`（`div.combobox-input-display`，不可输入展示层）：提示与当前值是**同一个 span 的
 *     两种状态** —— 容器带 `.is-placeholder` 时 span 文本才是提示；否则是已选值
 *     （`title` 放的也是值，不能当提示读）；
 *   - `MultiCombobox`：`.multi-combobox__value.is-placeholder` 时文本是提示，否则是已选值；
 *     filterable 变体没有这个 span，回落到 `input.multi-combobox__input`。
 *
 * 因此每条采样必须带 `sampleKind` 把两种状态拆开：值为空 → `placeholder`（参与 P1/P2）；
 * 值非空 → `value`（只参与 P3 的跨档一致性）。
 */
async function readFields(page) {
  return page.evaluate(() => {
    const text = (node) => (node?.textContent ?? '').replace(/\s+/g, ' ').trim()
    const rows = [...document.querySelectorAll('.filter-panel .scope-row')]
    return rows.map((row) => {
      const combo = row.querySelector('.combobox')
      const multi = row.querySelector('.multi-combobox')
      const select = row.querySelector('select.scope-input')
      const input = row.querySelector('input')
      const labelText = text(row.querySelector('.scope-label'))
      const display = combo?.querySelector('.combobox-input-display')
      const multiValue = multi?.querySelector('.multi-combobox__value')
      let placeholder = ''
      let value = ''
      let renderKind = 'other'
      if (display) {
        renderKind = 'display'
        const shown = text(display.querySelector('.combobox-input-display-text'))
        if (display.classList.contains('is-placeholder')) placeholder = shown
        else value = shown
      } else if (multiValue) {
        renderKind = 'multi'
        const shown = text(multiValue)
        if (multiValue.classList.contains('is-placeholder')) placeholder = shown
        else value = shown
      } else if (select) {
        renderKind = 'select'
        placeholder = text(select.querySelector('option[value=""]'))
        value = (select.value ?? '').trim()
      } else if (input) {
        renderKind = multi ? 'multi-input' : combo ? 'combobox-input' : 'input'
        placeholder = (input.placeholder ?? '').trim()
        value = (input.value ?? '').trim()
      }
      const sampleKind = value ? 'value' : 'placeholder'
      return {
        id: select?.id || input?.id || display?.id || '',
        label: labelText.replace('*', '').trim(),
        required: labelText.includes('*'),
        kind: combo ? 'combobox' : multi ? 'multi' : select ? 'select' : input?.type === 'checkbox' ? 'checkbox' : 'text',
        disabled: (combo?.classList.contains('is-disabled') ?? false)
          || (multi?.classList.contains('is-disabled') ?? false)
          || !!select?.disabled
          || !!input?.disabled,
        placeholder,
        value,
        sampleKind,
        text: sampleKind === 'placeholder' ? placeholder : value,
        renderKind,
      }
    })
  })
}

async function selectOption(page, fieldId, text) {
  const row = page.locator('.filter-panel .scope-row').filter({ has: page.locator(`#${fieldId}`) }).first()
  await row.locator('.combobox-input, .combobox-caret, .multi-combobox__control').first().click({ timeout: 6000 }).catch(() => {})
  await page.waitForTimeout(1200)
  const options = (await row.locator('.combobox-option').allTextContents().catch(() => [])).map((value) => value.trim())
  const pick = text
    ? options.find((value) => value === text) ?? options.find((value) => value.includes(text))
    : options[0]
  if (!pick) return null
  await row.locator('.combobox-option').filter({ hasText: pick }).first().click({ timeout: 6000 }).catch(() => {})
  await page.waitForTimeout(2200)
  return pick
}

const viewports = selectViewports()
const { browser, page, state } = await launch()
// 提示必须在「未选任何筛选」「已选基地」两种状态下都成立 → 每档视口从空筛选态开始。
await isolateFilterPreset(page)
const account = process.env.ACC_USER ?? 'admin'
const password = process.env.ACC_PASS
if (!password) throw new Error('ACC_PASS 未设置（口令只从环境变量读取）')

const report = { generatedAt: new Date().toISOString(), base: BASE, results: [], hintsByBoard: {}, state: null }

try {
  const { loginStatus } = await login(page, BASE, account, password)
  check('登录成功', loginStatus === 200, `HTTP ${loginStatus}`)

  for (const board of BOARDS) {
    /** 指纹：`${board}::${label}::${stage}::${sampleKind}` → Set(text)，用于 P3「文本不随分辨率变化」。 */
    const hintIndex = new Map()
    for (const viewport of viewports) {
      await page.setViewportSize({ width: viewport.width, height: viewport.height })
      const opened = await openBoard(page, board)
      check(`[${board}/${viewport.name}] 侧栏可打开该看板`, opened)
      if (!opened) continue
      await page.waitForSelector('.filter-panel .scope-row', { timeout: 30000 })
      await page.waitForTimeout(SETTLE_MS)

      const stages = [{ stage: '未选任何筛选', fields: await readFields(page) }]
      const pickedBase = await selectOption(page, 'filter-field-base', BASE_VALUE)
      await page.waitForTimeout(1500)
      stages.push({ stage: `已选基地=${pickedBase}`, fields: await readFields(page) })

      await page.locator('.filter-panel').screenshot({ path: `${OUT}/${board}-${viewport.name}.png` }).catch(() => {})
      report.results.push({ board, viewport: viewport.name, size: { ...viewport }, pickedBase, stages })

      for (const stage of stages) {
        for (const field of stage.fields) {
          // P1/P2 只作用于「提示」采样：值非空的字段（如已选基地）显示的是当前值，不是提示。
          if (field.sampleKind === 'placeholder') {
            const expected = `请选择${field.label}`
            const jargon = JARGON.filter((token) => field.text.includes(token))
            check(
              `[${board}/${viewport.name}] ${stage.stage} :: ${field.label} 提示必须为「${expected}」`,
              field.text === expected && jargon.length === 0,
              `hint="${field.text}" value="${field.value}" kind=${field.kind} render=${field.renderKind} disabled=${field.disabled}`
                + (jargon.length ? ` jargon=${JSON.stringify(jargon)}` : ''),
            )
          }
          // P3：同一 (字段, 阶段, 采样种类) 的文本跨四档完全一致。
          // 值态采样同样纳入——若已选值随分辨率跳动，说明选项/级联不稳定，也要拦下。
          const key = `${board}::${field.label}::${stage.stage}::${field.sampleKind}`
          if (!hintIndex.has(key)) hintIndex.set(key, new Set())
          hintIndex.get(key).add(field.text)
        }
      }
    }
    report.hintsByBoard[board] = Object.fromEntries([...hintIndex].map(([key, value]) => [key, [...value]]))
    for (const [key, texts] of hintIndex) {
      const [, label, stage, sampleKind] = key.split('::')
      check(
        `[${board}] ${label} @ ${stage} (${sampleKind}) 的文本不随分辨率变化`,
        texts.size === 1,
        JSON.stringify([...texts]),
      )
    }
  }

  report.state = { consoleErrors: state.consoleErrors, pageErrors: state.pageErrors, apiErrors: state.apiErrors }
  check('[全局] 无页面/接口错误', state.pageErrors.length === 0 && state.consoleErrors.length === 0,
    JSON.stringify({ pageErrors: state.pageErrors, consoleErrors: state.consoleErrors.slice(0, 3) }))
} finally {
  const failed = results.filter((result) => !result.ok)
  report.summary = { total: results.length, failed: failed.length, failures: failed }
  const { writeFileSync } = await import('node:fs')
  writeFileSync(`${OUT}/report.json`, JSON.stringify(report, null, 2))
  console.log(`\n${results.length - failed.length}/${results.length} 通过；报告：${OUT}/report.json`)
  await browser.close()
  if (failed.length > 0) process.exit(1)
}
