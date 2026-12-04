#!/usr/bin/env node
/**
 * 安卓智能电视「筛选面板不弹系统软键盘」四档浏览器验收（Playwright）。
 *
 * 现场问题：安卓智能电视 Chrome 只要筛选框是**可聚焦的文本控件**（<input>），点击/聚焦就会
 * 拉起系统软键盘，遥控器无法输入、键盘遮住看板。
 *
 * 口径：**所有筛选项默认都不产生文本输入焦点**。只有真的需要打字的字段（number / date / searchable，
 * 即 `filterPanelBehavior.needsOnDemandKeyboard`）行内多一个键盘 icon（`button.scope-keyboard-trigger`），
 * 点了才切出真实输入框并 `focus()`，此时才主动唤起系统键盘。字段形态因此只有三种：
 *   display  = 候选型展示层（`div.combobox-input-display[role=combobox]`，或 number/date 的
 *              `.scope-input--display`，或多选空闲态的 `button.multi-combobox__control`），无键盘 icon；
 *   keyboard = 默认同样是展示层（空闲态无可编辑 input），但行内有键盘 icon，点它切出可编辑输入框并聚焦；
 *   native   = 原生 select / checkbox，本来就不弹软键盘。
 *
 * 本脚本做**结构性验收**：断言每块看板筛选面板里每个字段渲染出的控件形态与基线
 * `scripts/fixtures/filter-keyboard-expectation.json` 一致；并用「可编辑控件计数」证明面板空闲态
 * **零键盘面**。真正的软键盘由真机确认。
 *
 * 断言（每块看板 × 四档视口 2k/fhd/wxga/hd）：
 *   A1 每个 `.scope-row` 由控件 id 反查字段 key，与基线逐字段比对形态；缺 / 多 / 形态不符都 FAIL。
 *   A2 未经任何交互时，`.filter-panel` 里「会拉起软键盘的可编辑控件」数必须 === 0。
 *   A3 `display` 字段点击后必须出现下拉，Escape 可关闭。
 *   A4 同一字段形态在四档视口下完全一致。
 *   A5 `keyboard` 字段点键盘 icon 后行内出现可编辑 input 且获得焦点；Escape + 重开面板后归零。
 *
 * 运行方式（口令只从环境变量读取，绝不落盘）：
 *   ACC_USER=admin ACC_PASS=<口令> node scripts/acceptance/filter-no-soft-keyboard.mjs \
 *     --base=<站点地址> --out=artifacts/filter-no-soft-keyboard
 *
 * 只跑部分看板 / 视口（默认四档全跑、默认用 selectSpecs() 全量看板）：
 *   ACC_USER=admin ACC_PASS=<口令> node scripts/acceptance/filter-no-soft-keyboard.mjs \
 *     --base=<站点地址> --out=artifacts/filter-no-soft-keyboard \
 *     --boards=smt-paste-head-usage,central-control --viewports=2k,hd
 *
 * 退出码：有任何 FAIL → 1；没有任何看板完成 A1（全 SKIP）→ 2；否则 0。
 * 面板打不开（后端没起 / 未登录 / 入口隐藏 / 数据未就绪）一律记 SKIP 并写进报告，绝不静默通过。
 */

import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import {
  BOARD_SPECS,
  VIEWPORTS,
  arg,
  baseUrl,
  ensureDir,
  isolateFilterPreset,
  launch,
  login,
  outDir,
  selectSpecs,
  writeReport,
} from './lib.mjs'

const BASE = baseUrl()
const OUT = ensureDir(outDir('filter-no-soft-keyboard'))
const SETTLE_MS = Number(arg('settle', '2500'))
/** 每个 display 字段点击后等下拉出现的超时。 */
const DROPDOWN_TIMEOUT_MS = Number(arg('dropdown-timeout', '8000'))
/** 每块看板至少抽查的启用 display 字段数。 */
const DISPLAY_SAMPLE = 2
/** 每块看板至少抽查的启用 keyboard 字段数。 */
const KEYBOARD_SAMPLE = 2
/** A5 「重新打开面板后确认归零」的等待：够 DOM 重挂即可，不必等数据。 */
const REOPEN_SETTLE_MS = Number(arg('reopen-settle', '600'))

/**
 * 侧栏显示名覆盖：
 * BOARD_SPECS 里 smt-paste-head-usage 的 portalName 写成了「贴片头-吸嘴看板」，但该入口
 * 在 Portal 侧栏实际显示配置名「SMT贴片头使用看板」，而 paste_head_usage 的侧栏名才是
 * 「贴片头-吸嘴看板」。不覆盖会点错看板（两者同名前缀）。
 */
const SIDEBAR_NAME_OVERRIDES = {
  smt_paste_head_usage: 'SMT贴片头使用看板',
}

const BASELINE_PATH = fileURLToPath(new URL('../fixtures/filter-keyboard-expectation.json', import.meta.url))

const results = []
const report = {
  generatedAt: new Date().toISOString(),
  base: BASE,
  baseline: BASELINE_PATH,
  viewports: [],
  boards: [],
  results,
  uncoveredPortalCodes: [],
  state: null,
}

function record(status, name, detail = '') {
  results.push({ status, name, detail })
  const tag = status === 'pass' ? 'ok  ' : status === 'skip' ? 'SKIP' : 'FAIL'
  console.log(`${tag} - ${name}${detail ? ` :: ${detail}` : ''}`)
}

function check(name, ok, detail = '') {
  record(ok ? 'pass' : 'fail', name, detail)
}

function note(name, reason = '') {
  record('skip', name, reason)
}

/**
 * 在 .filter-panel 内一次性采集：字段行形态 + 可编辑控件计数。纯 DOM，无外部引用。
 *
 * kind 判据（空闲态与点击后通用，靠 DOM 结构区分）：
 *   input    = 行内出现可编辑 input（包括 `.multi-combobox__input`）；空闲态应为 0 个；
 *   display  = 候选型展示层：`div.combobox-input-display[role=combobox]`，或 number/date 的
 *              `.scope-input--display`，或多选空闲态的 `button.multi-combobox__control`，且无键盘 icon；
 *   keyboard = 同样具展示层/多选控件，但行内有 `button.scope-keyboard-trigger`；
 *   native   = 原生 `select.scope-input` / `input[type=checkbox]`。
 */
function snapshotPanel() {
  const panel = document.querySelector('.filter-panel')
  if (!panel) return null
  const NON_EDITABLE_TYPES = new Set(['checkbox', 'radio', 'submit', 'button', 'reset'])
  const isEditableElement = (element) => {
    if (element.getAttribute('contenteditable') === 'true') return true
    if (element.tagName !== 'INPUT') return false
    const type = String(element.getAttribute('type') || 'text').toLowerCase()
    if (element.disabled || element.readOnly) return false
    if (NON_EDITABLE_TYPES.has(type)) return false
    return true
  }
  const editableIn = (root) =>
    [...root.querySelectorAll('input, [contenteditable="true"]')].filter(isEditableElement)
  const keyOf = (row) => {
    const idEl = row.querySelector('[id^="filter-field-"]')
    return idEl ? idEl.id.slice('filter-field-'.length) : ''
  }
  const tagOf = (element) => {
    const tag = element.tagName.toLowerCase()
    const type = element.getAttribute('type')
    return type ? `${tag}[${type}]` : tag
  }
  const kindOfRow = (row) => {
    const displayEl = row.querySelector('div.combobox-input-display[role="combobox"]')
    const scopeDisplayEl = row.querySelector('.scope-input--display')
    const multiInputEl = row.querySelector('.multi-combobox__input')
    const multiControlEl = row.querySelector('.multi-combobox__control')
    const keyboardTriggerEl = row.querySelector('button.scope-keyboard-trigger')
    const selectEl = row.querySelector('select.scope-input')
    const checkboxEl = row.querySelector('input[type="checkbox"]')
    if (multiInputEl) return 'input'
    if (displayEl || scopeDisplayEl) return keyboardTriggerEl ? 'keyboard' : 'display'
    if (multiControlEl) return keyboardTriggerEl ? 'keyboard' : 'native'
    if (selectEl || checkboxEl) return 'native'
    if (keyboardTriggerEl) return 'keyboard'
    if (editableIn(row).length > 0) return 'input'
    return 'unknown'
  }
  const rows = [...panel.querySelectorAll('.scope-row')].map((row) => {
    const key = keyOf(row)
    const labelText = (row.querySelector('.scope-label')?.textContent ?? '')
      .replace(/\s+/g, ' ')
      .replace('*', '')
      .trim()
    return {
      key,
      label: labelText,
      kind: kindOfRow(row),
      disabled: row.classList.contains('is-disabled'),
      hasDisplay:
        Boolean(row.querySelector('div.combobox-input-display[role="combobox"]'))
        || Boolean(row.querySelector('.scope-input--display')),
      hasKeyboardTrigger: Boolean(row.querySelector('button.scope-keyboard-trigger')),
      hasEditableInput: editableIn(row).length > 0,
    }
  })
  const editableElements = editableIn(panel)
  const offenders = editableElements.map((element) => {
    const row = element.closest('.scope-row')
    const key = row ? keyOf(row) : ''
    return {
      id: element.id || key || '(no-id)',
      key,
      kind: row ? kindOfRow(row) : 'unknown',
      tag: tagOf(element),
    }
  })
  return {
    rows,
    editableCount: editableElements.length,
    editableInputs: editableElements.filter((element) => element.tagName === 'INPUT').length,
    contentEditable: editableElements.filter((element) => element.tagName !== 'INPUT').length,
    offenders,
  }
}

/**
 * 打开 Portal 并点侧栏看板。
 * `names` 是**按优先级排列**的候选显示名：先展开所有分类，再按顺序找完全同名的链接。
 * 必须按优先级逐个精确匹配，不能用「名字在 names 里」——`smt_paste_head_usage` 与
 * `paste_head_usage` 的候选名会重叠，宽松匹配会点错看板。
 * 返回命中的侧栏名（未命中返回 null）。
 */
async function openBoard(page, names) {
  await page.goto(`${BASE}/portal`, { waitUntil: 'domcontentloaded' })
  await page.waitForSelector('.category-btn', { timeout: 30000 })
  const categories = await page.$$eval('.category-btn', (nodes) =>
    nodes.map((node) => node.querySelector('.category-name')?.textContent?.trim() ?? ''),
  )
  for (const category of categories) {
    await page.evaluate((target) => {
      const button = [...document.querySelectorAll('.category-btn')].find(
        (node) => node.querySelector('.category-name')?.textContent?.trim() === target,
      )
      if (button && !button.classList.contains('active')) button.click()
    }, category)
    await page.waitForTimeout(150)
  }
  await page.waitForTimeout(200)
  return page.evaluate((wanted) => {
    const links = [...document.querySelectorAll('.dashboard-list .dashboard-link')]
    for (const name of wanted) {
      const link = links.find(
        (node) => (node.querySelector('.dashboard-name')?.textContent ?? '').trim() === name,
      )
      if (link) {
        link.click()
        return name
      }
    }
    return null
  }, names)
}

/** A3：对 display 字段抽查「点击出现下拉 + Escape 可关」。 */
async function assertDisplayInteractivity(page, tag, displayKeys) {
  if (displayKeys.length === 0) {
    note(`[${tag}] A3 display 下拉可交互性`, '该看板基线里没有 display 字段')
    return
  }
  let tested = 0
  /*
   * `sampled` 是抽样预算，`tested` 才是「真的点了并断言过」的计数。
   * 必须分开：级联禁用的字段走 `continue` 不计入 `sampled`，预算就不会被「考察过的字段」占用，
   * 循环会一路点到远超设计意图的字段。
   */
  let sampled = 0
  for (const key of displayKeys) {
    if (sampled >= DISPLAY_SAMPLE) break
    const row = page
      .locator('.filter-panel .scope-row')
      .filter({ has: page.locator(`#filter-field-${key}`) })
      .first()
    if ((await row.count()) === 0) continue
    const disabled = await row.evaluate((el) => el.classList.contains('is-disabled')).catch(() => true)
    if (disabled) {
      note(`[${tag}] A3 display ${key} 下拉可交互`, '字段初始禁用（需先选父级），禁用态本就不应弹下拉，跳过交互抽查')
      sampled += 1
      continue
    }
    const display = page.locator(`#filter-field-${key}`)
    let ok = false
    let detail = ''
    try {
      await display.click({ timeout: DROPDOWN_TIMEOUT_MS })
      const dropdown = row.locator('.combobox-dropdown')
      await dropdown.waitFor({ state: 'visible', timeout: DROPDOWN_TIMEOUT_MS })
      const loading = dropdown.locator('.combobox-loading')
      if ((await loading.count()) > 0) {
        await loading.first().waitFor({ state: 'detached', timeout: DROPDOWN_TIMEOUT_MS }).catch(() => {})
      }
      ok = await dropdown.isVisible()
      await display.press('Escape')
      await dropdown.waitFor({ state: 'hidden', timeout: DROPDOWN_TIMEOUT_MS }).catch(() => {})
    } catch (error) {
      detail = String(error?.message ?? error).// 报错不能截得太短：Playwright 的 actionability 失败原因在消息尾部，
      // 截掉就只剩「Timeout」，无法定位。
      slice(0, 900)
      ok = false
    }
    check(`[${tag}] A3 display ${key} 点击出现下拉且 Esc 可关闭`, ok, detail)
    sampled += 1
    tested += 1
  }
  if (tested < DISPLAY_SAMPLE) {
    note(`[${tag}] A3 display 抽查`, `只测到 ${tested} 个启用中的 display 字段（目标 ${DISPLAY_SAMPLE} 个）`)
  }
}

/** 重新打开当前看板的筛选面板（A5 用来确认输入态被丢弃、可编辑 input 归零）。 */
async function reopenBoardPanel(page, names) {
  const opened = await openBoard(page, names)
  if (!opened) return false
  await page.waitForSelector('.filter-panel .scope-row', { timeout: 30000 })
  await page.waitForTimeout(REOPEN_SETTLE_MS)
  return true
}

/**
 * A5：对 `kind === keyboard` 字段抽查「点键盘 icon → 行内出现可编辑 input 且获得焦点；
 * Escape + 重开面板后可编辑 input 归零」。字段被级联禁用时 icon 必须同步 disabled，跳过交互抽查。
 */
async function assertOnDemandKeyboard(page, tag, keyboardKeys, names) {
  if (keyboardKeys.length === 0) {
    note(`[${tag}] A5 按需唤起键盘`, '该看板基线里没有 keyboard 字段')
    return
  }
  let tested = 0
  for (const key of keyboardKeys) {
    if (tested >= KEYBOARD_SAMPLE) break
    const row = page
      .locator('.filter-panel .scope-row')
      .filter({ has: page.locator(`#filter-field-${key}`) })
      .first()
    if ((await row.count()) === 0) continue
    const disabled = await row.evaluate((el) => el.classList.contains('is-disabled')).catch(() => true)
    const trigger = row.locator('button.scope-keyboard-trigger')
    if ((await trigger.count()) === 0) {
      check(
        `[${tag}] A5 keyboard ${key} 键盘 icon 存在`,
        false,
        '基线为 keyboard 但行内没有 button.scope-keyboard-trigger',
      )
      tested += 1
      continue
    }
    if (disabled) {
      const triggerDisabled = await trigger.isDisabled().catch(() => false)
      check(
        `[${tag}] A5 keyboard ${key} 禁用态 icon 同步 disabled`,
        triggerDisabled,
        `行 is-disabled=true，icon disabled=${triggerDisabled}`,
      )
      note(`[${tag}] A5 keyboard ${key} 按需唤起`, '字段初始禁用（需先选父级），跳过交互抽查')
      tested += 1
      continue
    }
    let ok = false
    let detail = ''
    try {
      await trigger.click({ timeout: DROPDOWN_TIMEOUT_MS })
      const input = row.locator('input:not([type="checkbox"]), [contenteditable="true"]').first()
      await input.waitFor({ state: 'visible', timeout: DROPDOWN_TIMEOUT_MS })
      const focused = await input.evaluate((el) => el === document.activeElement)
      const editable = await row.evaluate((el) => {
        const NON_EDITABLE_TYPES = new Set(['checkbox', 'radio', 'submit', 'button', 'reset'])
        return [...el.querySelectorAll('input, [contenteditable="true"]')].some((node) => {
          if (node.getAttribute('contenteditable') === 'true') return true
          if (node.tagName !== 'INPUT') return false
          const type = String(node.getAttribute('type') || 'text').toLowerCase()
          if (node.disabled || node.readOnly) return false
          if (NON_EDITABLE_TYPES.has(type)) return false
          return true
        })
      })
      ok = Boolean(editable) && Boolean(focused)
      detail = `出现可编辑 input=${editable}，document.activeElement 命中=${focused}`
    } catch (error) {
      detail = String(error?.message ?? error).// 报错不能截得太短：Playwright 的 actionability 失败原因在消息尾部，
      // 截掉就只剩「Timeout」，无法定位。
      slice(0, 900)
      ok = false
    }
    check(`[${tag}] A5 keyboard ${key} 点 icon 出现可编辑 input 且获得焦点`, ok, detail)
    tested += 1

    // Escape 后重开面板：验证输入态不会残留在面板里。
    await page.keyboard.press('Escape').catch(() => {})
    const reopened = await reopenBoardPanel(page, names)
    if (!reopened) {
      note(`[${tag}] A5 keyboard ${key} 重开面板归零`, '重新打开看板失败，无法确认归零')
      continue
    }
    const after = await page.evaluate(snapshotPanel).catch(() => null)
    check(
      `[${tag}] A5 keyboard ${key} 重开面板后可编辑 input 数归零`,
      Boolean(after) && after.editableCount === 0,
      `重开后可编辑=${after ? after.editableCount : 'n/a'}，越界字段=${JSON.stringify(after?.offenders ?? [])}`,
    )
  }
  if (tested < KEYBOARD_SAMPLE) {
    note(`[${tag}] A5 keyboard 抽查`, `只测到 ${tested} 个启用中的 keyboard 字段（目标 ${KEYBOARD_SAMPLE} 个）`)
  }
}

/** 视口选择：默认四档全跑（selectViewports() 默认只有 2k，故自带默认值）。 */
const requestedViewportNames = (arg('viewports') || '2k,fhd,wxga,hd')
  .split(',')
  .map((value) => value.trim())
  .filter(Boolean)

const account = process.env.ACC_USER ?? 'admin'
const password = process.env.ACC_PASS

let boardAssertions = 0
let browser = null
let page = null
let state = null

try {
  const baseline = JSON.parse(readFileSync(BASELINE_PATH, 'utf8'))
  const expectationByCode = baseline.dashboards ?? {}

  const viewports = []
  for (const name of requestedViewportNames) {
    const size = VIEWPORTS[name]
    if (!size) {
      note(`[config] 视口 ${name}`, '未知视口名（可用：2k/fhd/wxga/hd），已忽略')
      continue
    }
    viewports.push({ name, ...size })
  }
  report.viewports = viewports.map((item) => item.name)
  if (viewports.length === 0) throw new Error('没有任何有效视口，无法验收')

  const specs = selectSpecs()
  if (specs.length === 0) {
    throw new Error(`--boards=${arg('boards', '')} 没有命中任何 BOARD_SPECS 看板`)
  }

  // 基线与 BOARD_SPECS 的覆盖差集（基线里有、任何 BOARD_SPEC 都覆盖不到的 portalCode）。
  const coveredPortalCodes = new Set(BOARD_SPECS.map((spec) => spec.portalCode))
  const uncovered = Object.keys(expectationByCode).filter((code) => !coveredPortalCodes.has(code))
  report.uncoveredPortalCodes = uncovered

  if (!password) throw new Error('ACC_PASS 未设置（口令只从环境变量读取）')

  const launched = await launch()
  browser = launched.browser
  page = launched.page
  state = launched.state
  await isolateFilterPreset(page)

  const { loginStatus } = await login(page, BASE, account, password)
  check('[全局] UI 登录成功', loginStatus === 200, `HTTP ${loginStatus}`)

  for (const code of uncovered) {
    note(
      `[coverage] 基线 portalCode=${code}`,
      'BOARD_SPECS 里没有对应看板（Portal 侧栏不可达），本轮未验收；需直连 URL 或补进 BOARD_SPECS',
    )
  }

  for (const spec of specs) {
    const expectation = expectationByCode[spec.portalCode]
    if (!expectation) {
      note(
        `[${spec.id}] 基线字段表`,
        `基线文件里没有 portalCode=${spec.portalCode} 的字段表，跳过该看板`,
      )
      continue
    }
    const expectedFields = expectation.fields ?? {}
    const displayKeys = Object.entries(expectedFields)
      .filter(([, kind]) => kind === 'display')
      .map(([key]) => key)
    const keyboardKeys = Object.entries(expectedFields)
      .filter(([, kind]) => kind === 'keyboard')
      .map(([key]) => key)
    const names = [...new Set([SIDEBAR_NAME_OVERRIDES[spec.portalCode], spec.portalName].filter(Boolean))]
    const samples = []

    for (const viewport of viewports) {
      const tag = `${spec.id}/${viewport.name}`
      await page.setViewportSize({ width: viewport.width, height: viewport.height }).catch(() => {})
      let opened = false
      try {
        opened = await openBoard(page, names)
      } catch (error) {
        note(`[${tag}] 侧栏打开看板`, `打开 Portal/侧栏出错：${String(error?.message ?? error).slice(0, 160)}`)
        continue
      }
      if (!opened) {
        note(`[${tag}] 侧栏打开看板`, `侧栏未找到 [${names.join(' | ')}]（后端未起 / 未登录 / 入口隐藏 / 权限不足）`)
        continue
      }

      let snapshot = null
      try {
        await page.waitForSelector('.filter-panel .scope-row', { timeout: 30000 })
        await page.waitForTimeout(SETTLE_MS)
        snapshot = await page.evaluate(snapshotPanel)
      } catch (error) {
        note(`[${tag}] 筛选面板就绪`, `面板/字段未渲染：${String(error?.message ?? error).slice(0, 180)}`)
        continue
      }
      if (!snapshot) {
        note(`[${tag}] 筛选面板就绪`, '.filter-panel 不存在，按 SKIP 处理')
        continue
      }

      const actualByKey = new Map(snapshot.rows.filter((row) => row.key).map((row) => [row.key, row]))
      const missing = Object.keys(expectedFields).filter((key) => !actualByKey.has(key))
      const extra = [...actualByKey.keys()].filter((key) => !(key in expectedFields))
      const mismatched = []
      for (const [key, expectedKind] of Object.entries(expectedFields)) {
        const row = actualByKey.get(key)
        if (!row) continue
        const problems = []
        if (row.kind !== expectedKind) problems.push(`期望 ${expectedKind}，实际 ${row.kind}`)
        if (row.hasEditableInput) problems.push('行内含可编辑 input')
        // display 字段若冒出键盘 icon 就是 icon 泛滥；keyboard 字段缺 icon 则口径没落地。
        if (expectedKind === 'display' && row.hasKeyboardTrigger) {
          problems.push('display 字段不应有 button.scope-keyboard-trigger')
        }
        if (expectedKind === 'keyboard' && !row.hasKeyboardTrigger) {
          problems.push('keyboard 字段缺少 button.scope-keyboard-trigger')
        }
        if (problems.length > 0) mismatched.push(`${key}: ${problems.join('；')}`)
      }
      boardAssertions += 1
      check(
        `[${tag}] A1 字段形态与基线逐字段一致`,
        missing.length === 0 && extra.length === 0 && mismatched.length === 0,
        JSON.stringify({ missing, extra, mismatched }),
      )

      check(
        `[${tag}] A2 空闲态可编辑控件数 = 0（面板不产生文本输入焦点）`,
        snapshot.editableCount === 0,
        `实际可编辑=${snapshot.editableCount}（input ${snapshot.editableInputs} + contenteditable ${snapshot.contentEditable}）越界字段=${JSON.stringify(snapshot.offenders)}`,
      )

      await assertDisplayInteractivity(page, tag, displayKeys)
      await assertOnDemandKeyboard(page, tag, keyboardKeys, names)

      await page
        .locator('.filter-panel')
        .screenshot({ path: `${OUT}/${spec.id}-${viewport.name}.png` })
        .catch(() => {})

      samples.push({
        viewport: viewport.name,
        rows: Object.fromEntries(actualByKey),
        editableCount: snapshot.editableCount,
      })
    }

    // A4：四档形态一致性（只比较真正采到样本的视口）。
    if (samples.length >= 2) {
      const allKeys = new Set(samples.flatMap((sample) => Object.keys(sample.rows)))
      const inconsistent = []
      for (const key of allKeys) {
        const kinds = new Set(samples.map((sample) => sample.rows[key]?.kind ?? 'missing'))
        if (kinds.size > 1) inconsistent.push(`${key}: ${[...kinds].join(' / ')}`)
      }
      check(`[${spec.id}] A4 字段形态四档一致`, inconsistent.length === 0, JSON.stringify(inconsistent))
    } else {
      note(`[${spec.id}] A4 字段形态四档一致`, `有效视口样本 ${samples.length} < 2，无法比较`)
    }

    report.boards.push({
      id: spec.id,
      portalCode: spec.portalCode,
      portalName: spec.portalName,
      sidebarNames: names,
      expectedKinds: expectedFields,
      keyboardFields: keyboardKeys,
      samples: samples.map((sample) => ({
        viewport: sample.viewport,
        editableCount: sample.editableCount,
        kinds: Object.fromEntries(Object.entries(sample.rows).map(([key, row]) => [key, row.kind])),
      })),
    })
  }

  report.state = {
    consoleErrors: state.consoleErrors,
    pageErrors: state.pageErrors,
    apiErrors: state.apiErrors,
    dialogs: state.dialogs,
  }
} catch (error) {
  note('[fatal] 验收中断', String(error?.message ?? error).slice(0, 300))
  if (state) {
    report.state = {
      consoleErrors: state.consoleErrors,
      pageErrors: state.pageErrors,
      apiErrors: state.apiErrors,
      dialogs: state.dialogs,
    }
  }
} finally {
  const failed = results.filter((result) => result.status === 'fail')
  const passed = results.filter((result) => result.status === 'pass')
  const skipped = results.filter((result) => result.status === 'skip')
  report.summary = {
    total: results.length,
    pass: passed.length,
    fail: failed.length,
    skip: skipped.length,
    boardAssertions,
    failures: failed,
    skips: skipped,
  }
  const file = writeReport(OUT, 'report.json', report)
  console.log(
    `\n${passed.length} 通过 / ${failed.length} 失败 / ${skipped.length} 跳过；`
      + `完成 A1 的看板×视口样本 ${boardAssertions} 个；报告：${file}`,
  )
  if (browser) await browser.close().catch(() => {})

  if (failed.length > 0) process.exit(1)
  if (boardAssertions === 0) {
    console.error('没有任何看板完成 A1 断言（全部 SKIP）：后端/登录/入口不可用，见报告 skips。')
    process.exit(2)
  }
  process.exit(0)
}
