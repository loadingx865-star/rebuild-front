#!/usr/bin/env node
/**
 * 线体看板筛选级联验收（压缩构建 + 真实后端）。
 *
 * 背景（用户 2026-09-27 上报「线体看板-通用 / 线体看板-HMI：选完筛选项加载不成功」）：
 * 修复前 `车间`/`线体` 在父级未选时**可点可用但候选恒为空** —— 用户敲线体编码只得到
 * 「无匹配选项」，工段拿不到候选，确认按钮永久置灰，看板打不开。
 *
 * 断言的核心契约（两个入口 × 四档视口）：
 *   C0 Portal 会恢复「上次确认的筛选预设」，因此先点「清空」把面板复位再断言空态；
 *   C1 组织链 `基地 → 账套 → 制造部 → 车间 → 线体` 逐级禁用，绝不允许「可用但零候选」；
 *   C2 组织链上的字段**可用即候选非空**（`项目` 是自由输入字段，不在本断言内）；
 *   C3 上游未选时 placeholder 必须写明「请先选择X」；
 *   C4 全链走完后：线体候选非空 → 工段候选非空 → 确认可用 → 看板渲染出图、无 `.dashboard-error`；
 *   C5 搜索无匹配时给出上游核对提示（Combobox emptyHint 非空）。
 *
 * 用法：
 *   ACC_USER=admin ACC_PASS=*** node scripts/acceptance/line-board-filter-cascade.mjs \
 *     --base=http://127.0.0.1:4180 --out=artifacts/line-board-filter-cascade --viewports=2k,fhd,wxga,hd
 */

import { arg, baseUrl, ensureDir, launch, login, outDir, selectViewports, writeReport } from './lib.mjs'

const BASE = baseUrl()
const OUT = ensureDir(outDir('line-board-filter-cascade'))
const SETTLE_MS = Number(arg('settle', '2500'))
const BOARD_BUDGET_MS = Number(arg('board-budget', '360000'))
const BASE_VALUE = arg('base-value', '惠州')
const ACCOUNT_SET = arg('account-set', '制造一部【二期2&3楼】')
const MAJOR_LINE = arg('major-line', '制造一部')
const WORKSHOP = arg('workshop', '三期二楼组装车间')
const BOGUS_LINE = arg('bogus-line', 'ZZZZ99')

const BOARDS = (arg('boards', '') || '线体看板-通用,线体看板-HMI')
  .split(',')
  .map((value) => value.trim())
  .filter(Boolean)

/** 组织链上必须逐级禁用的字段；顺序 = 必须选择的顺序。 */
const CHAIN = [
  { key: 'department', label: '账套', parent: '基地', value: ACCOUNT_SET },
  { key: 'majorLine', label: '制造部', parent: '账套', value: MAJOR_LINE },
  { key: 'workshop', label: '车间', parent: '制造部', value: WORKSHOP },
  { key: 'line', label: '线体', parent: '车间', value: null },
]
const CHAIN_IDS = new Set(CHAIN.map((spec) => `filter-field-${spec.key}`))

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
 * Portal 记忆「上次确认的筛选预设」并会在打开面板时恢复它（`test:filter-preset` 有专门契约）。
 * 空态断言必须先得到**干净态**，否则第二档起面板里已带着上一档的取值。
 *
 * 注意两个坑（本轮都踩到过）：
 * 1. 「清空」在面板本来就为空时是**合法的禁用态**；
 * 2. 选项还在加载时它也是禁用态（`:disabled="!canClearFilters || filterOptionsLoading"`），
 *    开完面板 2 秒就去点会点不动 → 必须等它变可点。
 * 所以这里轮询到「组织链字段全为空」为止（要么本来就空，要么点成功清空）。
 */
async function ensureEmptyChainState(page, { timeoutMs = 30000 } = {}) {
  const probe = async () => {
    const chainIds = ['department', 'majorLine', 'workshop', 'line']
    // ⚠️ 不能用 `'value' in node`：候选型字段渲染成 `div.combobox-input-display`，没有 value 属性，
    // 会把「有值」误读成空串、静默放宽前置条件。
    const fields = await page.evaluate(readFilterPanelFields)
    const chainValues = chainIds.map((key) => ({
      key,
      value: fields.find((field) => field.id === `filter-field-${key}`)?.value ?? '',
    }))
    const chrome = await page.evaluate(() => {
      const buttons = [...document.querySelectorAll('.filter-panel .panel-footer button')]
      const clear = buttons.find((button) => (button.textContent ?? '').replace(/\s+/g, '').includes('清空'))
      return {
        clearFound: Boolean(clear),
        clearEnabled: Boolean(clear) && !clear.disabled,
        optionsLoading: Boolean(document.querySelector('.filter-panel .combobox-loading')),
      }
    })
    return {
      chainValues,
      chainEmpty: chainValues.every((item) => item.value === ''),
      ...chrome,
    }
  }

  const deadline = Date.now() + timeoutMs
  let last = await probe()
  let attempts = 0
  while (Date.now() < deadline) {
    if (last.chainEmpty) return { ok: true, mode: attempts === 0 ? 'already-empty' : 'cleared', attempts, ...last }
    if (last.clearEnabled && !last.optionsLoading) {
      const clicked = await page.evaluate(() => {
        const buttons = [...document.querySelectorAll('.filter-panel .panel-footer button')]
        const target = buttons.find((button) => (button.textContent ?? '').replace(/\s+/g, '').includes('清空'))
        if (!target || target.disabled) return false
        target.click()
        return true
      }).catch(() => false)
      attempts += 1
      if (clicked) await page.waitForTimeout(2000)
    }
    await page.waitForTimeout(1000)
    last = await probe()
  }
  return { ok: false, mode: 'timeout', attempts, ...last }
}

/**
 * 浏览器侧执行：按 `.scope-row` 读单个字段的 id / kind / value / placeholder / disabled。
 *
 * 展示层契约（`src/components/common/Combobox.vue` 的 `useScrollDisplay` 分支）：
 * 不可输入字段渲染成 `div#FIELD_ID.combobox-input.combobox-input-display`，
 * 空值时容器带 `is-placeholder`、`span.combobox-input-display-text` 文本 = placeholder；
 * 非空时 span 文本 = 当前值（`title` 放的也是当前值，**不能**当 placeholder 读）。
 * 该 div 没有 `value`/`placeholder` 属性，故所有读取都必须走这里，不能再 `querySelector('input')`。
 *
 * 函数体由 Playwright 序列化进页面执行，**不能引用模块作用域**。
 */
function readFilterPanelFields() {
  const readRow = (row) => {
    const combo = row.querySelector('.combobox')
    const display = row.querySelector('.combobox-input-display')
    const multi = row.querySelector('.multi-combobox')
    const select = row.querySelector('select.scope-input')
    const input = row.querySelector('input')
    const labelText = row.querySelector('.scope-label')?.textContent?.replace(/\s+/g, ' ').trim() ?? ''
    const displayText = display?.querySelector('.combobox-input-display-text')?.textContent ?? ''
    const displayIsPlaceholder = display?.classList.contains('is-placeholder') ?? false
    const emptyOption = select ? [...select.options].find((option) => option.value === '') : null
    const kind = display
      ? 'display'
      : multi
        ? 'multi'
        : select
          ? 'select'
          : input?.type === 'checkbox'
            ? 'checkbox'
            : 'input'
    return {
      id: select?.id || input?.id || display?.id || '',
      label: labelText.replace('*', '').trim(),
      required: labelText.includes('*'),
      kind,
      disabled:
        (combo?.classList.contains('is-disabled') ?? false)
        || (multi?.classList.contains('is-disabled') ?? false)
        || (display?.classList.contains('is-disabled') ?? false)
        || !!select?.disabled
        || !!input?.disabled,
      value: (
        kind === 'display'
          ? displayIsPlaceholder ? '' : displayText
          : select?.value ?? input?.value ?? ''
      ).trim(),
      placeholder: (
        kind === 'display'
          ? displayIsPlaceholder ? displayText : ''
          : select
            ? emptyOption?.textContent ?? ''
            : kind === 'multi'
              ? row.querySelector('.multi-combobox__value')?.textContent ?? ''
              : input?.placeholder ?? ''
      ).trim(),
    }
  }
  return [...document.querySelectorAll('.filter-panel .scope-row')].map(readRow)
}

/** 读全部字段的 禁用态 / 值 / placeholder / 候选（候选通过打开下拉读取，随后收起）。 */
async function readFields(page, { withOptions = [] } = {}) {
  const state = await page.evaluate(readFilterPanelFields)
  const options = {}
  for (const id of withOptions) {
    const field = state.find((item) => item.id === id)
    if (!field || field.disabled) {
      options[id] = { count: 0, options: [], disabled: true }
      continue
    }
    const row = page.locator('.filter-panel .scope-row').filter({ has: page.locator(`#${id}`) }).first()
    if ((await row.count()) === 0) continue
    await row.locator('.combobox-input, .combobox-caret, .multi-combobox__control').first().click({ timeout: 6000 }).catch(() => {})
    await page.waitForTimeout(2200)
    const opts = (await row.locator('.combobox-option').allTextContents().catch(() => []))
      .map((value) => value.trim())
      .filter(Boolean)
    options[id] = { count: opts.length, options: opts.slice(0, 8), disabled: false }
    // 收起下拉（点面板标题，避免 Escape 被当作「关闭面板」）
    await page.locator('.filter-panel .panel-heading').first().click({ timeout: 4000 }).catch(() => {})
    await page.waitForTimeout(250)
  }
  return { state, options }
}

async function selectOption(page, fieldId, text) {
  const row = page.locator('.filter-panel .scope-row').filter({ has: page.locator(`#${fieldId}`) }).first()
  await row.locator('.combobox-input, .combobox-caret, .multi-combobox__control').first().click({ timeout: 6000 }).catch(() => {})
  await page.waitForTimeout(1200)
  const opts = (await row.locator('.combobox-option').allTextContents().catch(() => [])).map((value) => value.trim())
  const pick = text ? opts.find((value) => value === text) ?? opts.find((value) => value.includes(text)) : opts[0]
  if (!pick) return null
  await row.locator('.combobox-option').filter({ hasText: pick }).first().click({ timeout: 6000 }).catch(() => {})
  await page.waitForTimeout(2000)
  return pick
}

/** 键入关键字，返回候选与「无匹配选项」文案（含 emptyHint）。 */
async function typeKeyword(page, fieldId, keyword) {
  const row = page.locator('.filter-panel .scope-row').filter({ has: page.locator(`#${fieldId}`) }).first()
  const input = row.locator('input').first()
  await input.click({ timeout: 6000 }).catch(() => {})
  await page.waitForTimeout(250)
  await input.fill('').catch(() => {})
  await page.waitForTimeout(600)
  await input.type(keyword, { delay: 130 }).catch(() => {})
  await page.waitForTimeout(2200)
  return page.evaluate((id) => {
    const row = document.querySelector(`#${id}`)?.closest('.scope-row')
    const opts = [...(row?.querySelectorAll('.combobox-option') ?? [])].map((node) => node.textContent.trim()).filter(Boolean)
    const empty = row?.querySelector('.combobox-empty')
    return {
      options: opts,
      emptyTitle: empty?.querySelector('.combobox-empty-title')?.textContent?.trim() ?? '',
      emptyHint: empty?.querySelector('.combobox-empty-hint')?.textContent?.trim() ?? '',
    }
  }, fieldId)
}

const viewports = selectViewports()
const { browser, context, state } = await launch()
const account = process.env.ACC_USER ?? 'admin'
const password = process.env.ACC_PASS
if (!password) throw new Error('ACC_PASS 未设置（口令只从环境变量读取）')

const report = { generatedAt: new Date().toISOString(), base: BASE, boards: [], results: [] }

async function runBoardViewport(board, viewport) {
  // 每次跑用新页面：长跑（2k + 多档 + ECharts 渲染）会累积内存，复用同一页会中途崩掉浏览器。
  const page = await context.newPage()
  const runErrors = { console: [], api: [] }
  page.on('console', (message) => {
    if (message.type() === 'error') runErrors.console.push(message.text().slice(0, 300))
  })
  page.on('response', (response) => {
    if (response.url().includes('/api/') && response.status() >= 400) {
      runErrors.api.push({ status: response.status(), url: response.url().slice(0, 200) })
    }
  })

  try {
    console.log(`\n########## ${board} / ${viewport.name} ##########`)
    await page.setViewportSize({ width: viewport.width, height: viewport.height })
    const opened = await openBoard(page, board)
    check(`[${board}/${viewport.name}] 侧栏可打开该看板`, opened)
    if (!opened) return
    await page.waitForSelector('.filter-panel .scope-row', { timeout: 30000 })
    await page.waitForTimeout(SETTLE_MS)

    // ── C0 复位 → C1/C2/C3 空态 ──
    const emptyState = await ensureEmptyChainState(page)
    check(
      `[${board}/${viewport.name}] C0 已得到空态（本来就空，或清空成功）`,
      emptyState.ok === true,
      JSON.stringify(emptyState),
    )
    const allIds = (await readFields(page)).state.map((field) => field.id)
    const initial = await readFields(page, { withOptions: allIds })
    const snapshots = [{ stage: '清空后', ...initial }]

    for (const spec of CHAIN) {
      const field = initial.state.find((item) => item.id === `filter-field-${spec.key}`)
      check(
        `[${board}/${viewport.name}] C1 空态：${spec.label} 应禁用（父级 ${spec.parent} 未选）`,
        field?.disabled === true,
        JSON.stringify({ disabled: field?.disabled, value: field?.value, placeholder: field?.placeholder }),
      )
      check(
        `[${board}/${viewport.name}] C3 空态：${spec.label} placeholder 提示「请先选择${spec.parent}」`,
        (field?.placeholder ?? '').includes(`请先选择${spec.parent}`),
        JSON.stringify(field?.placeholder),
      )
    }
    const chainEnabledEmpty = initial.state.filter(
      (field) => CHAIN_IDS.has(field.id) && !field.disabled && (initial.options[field.id]?.count ?? 0) === 0,
    )
    check(
      `[${board}/${viewport.name}] C2 空态：组织链字段不存在「可用但零候选」`,
      chainEnabledEmpty.length === 0,
      JSON.stringify(chainEnabledEmpty.map((field) => field.label)),
    )

    // ── 逐级选择：每级都要求「本级可用且候选非空」+「后续级仍禁用」 ──
    const chosen = { 'filter-field-base': await selectOption(page, 'filter-field-base', BASE_VALUE) }
    check(`[${board}/${viewport.name}] 基地可选「${BASE_VALUE}」`, chosen['filter-field-base'] === BASE_VALUE)
    await page.waitForTimeout(1500)

    for (let index = 0; index < CHAIN.length; index += 1) {
      const spec = CHAIN[index]
      const fieldId = `filter-field-${spec.key}`
      const read = await readFields(page, {
        withOptions: [fieldId, ...CHAIN.slice(index + 1).map((item) => `filter-field-${item.key}`)],
      })
      const field = read.state.find((item) => item.id === fieldId)
      check(
        `[${board}/${viewport.name}] 到「${spec.parent}」后：${spec.label} 应可用`,
        field?.disabled === false,
        JSON.stringify({ disabled: field?.disabled, placeholder: field?.placeholder }),
      )
      check(
        `[${board}/${viewport.name}] C2 ${spec.label} 可用时候选非空`,
        (read.options[fieldId]?.count ?? 0) > 0,
        `count=${read.options[fieldId]?.count} sample=${JSON.stringify(read.options[fieldId]?.options)}`,
      )
      for (const later of CHAIN.slice(index + 1)) {
        const laterField = read.state.find((item) => item.id === `filter-field-${later.key}`)
        check(
          `[${board}/${viewport.name}] 到「${spec.parent}」后：${later.label} 仍应禁用（父级 ${later.parent} 未选）`,
          laterField?.disabled === true,
          JSON.stringify({ disabled: laterField?.disabled, placeholder: laterField?.placeholder }),
        )
      }

      const picked = await selectOption(page, fieldId, spec.key === 'line' ? null : spec.value)
      chosen[fieldId] = picked
      check(`[${board}/${viewport.name}] ${spec.label} 可选中`, Boolean(picked), `picked=${JSON.stringify(picked)}`)

      if (spec.key === 'line') {
        // ── C5：搜索无匹配时给出上游核对提示 ──
        const bogus = await typeKeyword(page, fieldId, BOGUS_LINE)
        check(
          `[${board}/${viewport.name}] C5 线体搜索无匹配时给出上游核对提示`,
          bogus.emptyTitle.includes('无匹配选项') && bogus.emptyHint.includes('基地') && bogus.emptyHint.includes('车间'),
          JSON.stringify(bogus),
        )
        await selectOption(page, fieldId, picked)
      }
      await page.waitForTimeout(1200)
    }

    // ── C4 工段 → 确认 → 出图 ──
    const sectionId = 'filter-field-processSection'
    const sectionRead = await readFields(page, { withOptions: [sectionId] })
    check(
      `[${board}/${viewport.name}] C4 工段候选非空`,
      (sectionRead.options[sectionId]?.count ?? 0) > 0,
      `count=${sectionRead.options[sectionId]?.count} sample=${JSON.stringify(sectionRead.options[sectionId]?.options)}`,
    )
    const section = await selectOption(page, sectionId, null)
    check(`[${board}/${viewport.name}] C4 工段可选中`, Boolean(section), String(section))
    await page.waitForTimeout(1500)

    const confirmDisabled = await page.locator('.filter-panel .panel-footer .btn-primary').first().isDisabled().catch(() => null)
    check(`[${board}/${viewport.name}] C4 确认按钮可用`, confirmDisabled === false, `disabled=${confirmDisabled}`)
    if (confirmDisabled === false) {
      await page.locator('.filter-panel .panel-footer .btn-primary').first().click({ timeout: 8000 }).catch(() => {})
    }

    const startedAt = Date.now()
    let render = null
    while (Date.now() - startedAt < BOARD_BUDGET_MS) {
      await page.waitForTimeout(5000)
      render = await page.evaluate(() => {
        const root = document.querySelector('.portal-dashboard-container')
        const error = root?.querySelector('.dashboard-error')
        const text = root?.textContent?.replace(/\s+/g, ' ') ?? ''
        const warming = [...(root?.querySelectorAll('div,section') ?? [])].some(
          (node) => (node.textContent ?? '').includes('数据正在初始化') || (node.textContent ?? '').includes('正在准备中'),
        )
        return {
          hasBoard: Boolean(root?.querySelector('.tech-dashboard, .smt-production-page')),
          canvases: root?.querySelectorAll('canvas').length ?? 0,
          errorText: error?.textContent?.replace(/\s+/g, ' ').trim().slice(0, 200) ?? '',
          warming,
          routeNotFound: text.includes('ROUTE_NOT_FOUND') || text.includes('加载失败'),
        }
      })
      if (render.errorText || render.routeNotFound || (render.hasBoard && render.canvases > 0 && !render.warming)) break
    }
    const waitedMs = Date.now() - startedAt
    check(
      `[${board}/${viewport.name}] C4 看板渲染出图（等 ${Math.round(waitedMs / 1000)}s）`,
      render.hasBoard && render.canvases > 0 && !render.warming,
      JSON.stringify(render),
    )
    check(`[${board}/${viewport.name}] C4 无 .dashboard-error`, !render.errorText, render.errorText)
    check(`[${board}/${viewport.name}] C4 正文无 ROUTE_NOT_FOUND / 加载失败`, !render.routeNotFound)

    const screenshot = `${OUT}/${board.replace(/[^\w\u4e00-\u9fa5]/g, '')}-${viewport.name}.png`
    await page.screenshot({ path: screenshot }).catch(() => {})
    report.boards.push({
      board,
      viewport: viewport.name,
      chosen,
      stages: snapshots.map((stage) => ({ stage: stage.stage, fields: stage.state })),
      render,
      waitedMs,
      screenshot,
      runErrors,
    })
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    check(`[${board}/${viewport.name}] 运行未抛异常`, false, message.slice(0, 200))
    report.boards.push({ board, viewport: viewport.name, error: message.slice(0, 400) })
  } finally {
    await page.close().catch(() => {})
  }
}

try {
  const { loginStatus } = await login(page0(), BASE, account, password)
  check('登录成功', loginStatus === 200, `HTTP ${loginStatus}`)
  for (const board of BOARDS) {
    for (const viewport of viewports) await runBoardViewport(board, viewport)
  }
} finally {
  report.results = results
  report.consoleErrors = state.consoleErrors.slice(0, 8)
  report.apiErrors = state.apiErrors.slice(0, 8)
  writeReport(OUT, 'report.json', report)
  const failed = results.filter((item) => !item.ok)
  console.log(`\n断言 ${results.length - failed.length}/${results.length} 通过；失败 ${failed.length}`)
  for (const item of failed) console.log(`  失败: ${item.name} :: ${item.detail}`)
  console.log(`报告与截图：${OUT}`)
  await browser.close().catch(() => {})
  if (failed.length > 0) process.exitCode = 1
}

/** launch() 自带的那个页面只用于登录；每个 board×viewport 另开新页。 */
function page0() {
  return context.pages()[0]
}
