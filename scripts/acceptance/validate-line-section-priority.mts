/**
 * 契约测试：线体看板「选线体自动带出工段」的**权威映射优先 + 表外不猜**规则。
 *
 * 背景：KBN-01 `/v1/kbn01/routes` 对**每条线体**都下发全部 8 种 kanbanType，
 * 因此逐线候选恒为 6 个工段，无法从路由反查「该线体的真实工段」。
 * 权威来源有两级（`resolveLineProcessSection`）：
 *   ① 客户 Excel 表 `DASHBOARD_PROFILE_RULES`（16 条，客户已确认）；
 *   ② `src/config/kbn01LineProcessSections.ts`（由 `MES_DB.TBLSS.PROCESSSECTION` 生成）。
 * 两级都查不到 → 不自动带出（返回 ''），由操作员显式选择（不新增猜测口径）。
 *
 * 运行：node --import ./scripts/register-vite-alias.mjs --experimental-strip-types \
 *        scripts/acceptance/validate-line-section-priority.mts
 */

import assert from 'node:assert/strict'
import {
  DASHBOARD_PROFILE_RULES,
  hasDashboardProcessProfile,
  resolveAuthoritativeLineProcessSection,
  resolveDashboardContext,
} from '../../src/config/smtLayoutProfiles.ts'
import {
  KBN01_LINE_PROCESS_SECTION_ENTRIES,
  KBN01_WORKSHOP_LINE_PROCESS_SECTION_ENTRIES,
  resolveKbn01LineProcessSection,
} from '../../src/config/kbn01LineProcessSections.ts'
import {
  buildSmtRouteCascadeIndex,
  pickAutoProcessSection,
  querySmtCascadeOptions,
  resolveLineProcessSection,
  SMT_PORTAL_PROCESS_SECTIONS,
} from '../../src/api/smtRouteCascadeIndex.ts'
import {
  SMT_REPAIR_LINE_CODES,
  isRepairLineCode,
  resolveProcessSectionForLine,
} from '../../src/config/smtProduction.ts'

let passed = 0
function check(name: string, fn: () => void): void {
  try {
    fn()
    passed += 1
    console.log(`ok - ${name}`)
  } catch (error) {
    console.error(`not ok - ${name}`)
    console.error(error)
    process.exitCode = 1
  }
}

/** 真实后端里「每条线体带全部 8 种 kanbanType」→ 逐线候选 6 个制程段（工艺顺序）。 */
const SIX_SECTIONS = SMT_PORTAL_PROCESS_SECTIONS.filter((section) => section !== '维修')
assert.equal(SIX_SECTIONS.length, 6, '逐线候选应为 6 个制程段')

const FRONTEND_SECTIONS = new Set(SMT_PORTAL_PROCESS_SECTIONS)

check('客户 Excel 权威表 19 行且线体编码不重复（天然单射）', () => {
  assert.equal(DASHBOARD_PROFILE_RULES.length, 19)
  const lines = DASHBOARD_PROFILE_RULES.map((rule) => rule.line)
  assert.equal(new Set(lines).size, lines.length)
})

check('生成表规模与取值域：工段键必须是线体看板已知工段', () => {
  // 生成自真实 MES 数据，规模只做下限断言（数据增删不应让测试变红）。
  assert.ok(KBN01_LINE_PROCESS_SECTION_ENTRIES.length > 500, '唯一工段线体应 > 500 条')
  for (const [line, section] of KBN01_LINE_PROCESS_SECTION_ENTRIES) {
    assert.ok(line && section, `生成表不得有空值：${line}/${section}`)
    assert.ok(FRONTEND_SECTIONS.has(section), `未知工段键：${line} → ${section}`)
  }
  for (const [line, workshop, section] of KBN01_WORKSHOP_LINE_PROCESS_SECTION_ENTRIES) {
    assert.ok(line && workshop && FRONTEND_SECTIONS.has(section), `冲突行非法：${line}/${workshop}/${section}`)
  }
  // 唯一工段索引里不得再出现冲突行（否则解析优先级会互相打脸）。
  const singleLines = new Set(KBN01_LINE_PROCESS_SECTION_ENTRIES.map(([line]) => line))
  for (const [line] of KBN01_WORKSHOP_LINE_PROCESS_SECTION_ENTRIES) {
    assert.ok(!singleLines.has(line), `同一线体不能既唯一又冲突：${line}`)
  }
})

check('生成表命中：11F01 → 组装（旧实现恒为空，用户上报的「带不出工段」）', () => {
  assert.equal(resolveKbn01LineProcessSection('11f01'), '组装')
  assert.equal(pickAutoProcessSection(SIX_SECTIONS, '11F01'), '组装')
})

check('生成表命中：真实产线 24S04 → SMT、23F05 → 组装、22P03 → 包装', () => {
  assert.equal(resolveKbn01LineProcessSection('24S04'), 'SMT')
  assert.equal(resolveKbn01LineProcessSection('23F05'), '组装')
  assert.equal(resolveKbn01LineProcessSection('22P03'), '包装')
})

check('真实冲突线体：同码跨账套/车间时用车间消歧', () => {
  // 13T01：三部「三期二楼组装车间」= TEST（板测）；五部「1号楼三楼车间」= 预组段。
  assert.equal(resolveKbn01LineProcessSection('13T01', '三期二楼组装车间'), 'TEST')
  assert.equal(resolveKbn01LineProcessSection('13T01', '1号楼三楼车间'), '预组段')
  // 12T01：三部「三期二楼组装车间」= 二测；五部「1号楼二楼车间」= 预组段。
  assert.equal(resolveKbn01LineProcessSection('12T01', '三期二楼组装车间'), '二测')
  // 不传车间（或车间对不上）时不猜 → null。
  assert.equal(resolveKbn01LineProcessSection('13T01'), null)
  assert.equal(resolveKbn01LineProcessSection('13T01', '不存在的车间'), null)
  // 「(segcode)」后缀与大小写都要能归一命中。
  assert.equal(resolveKbn01LineProcessSection('13t01', '三期二楼组装车间 (FA3)'), 'TEST')
})

check('2026-10-08 客户裁定：22F03 → 组装（撤回旧的 Excel 例外行「维修」）', () => {
  // 生成表（MES `TBLSS.PROCESSSECTION` = 3）与路由目录（`kbn01-hz-md3~FA2~22F03~KanBanDetail`：
  // FA2「二期二楼组装车间」、kanbanType ZZ）**都是组装**；两级权威表现在一致，不再互相打脸。
  assert.equal(resolveAuthoritativeLineProcessSection('22F03'), '组装')
  assert.equal(resolveKbn01LineProcessSection('22F03'), '组装')
  assert.equal(resolveLineProcessSection('22F03'), '组装')
  assert.equal(pickAutoProcessSection([...SIX_SECTIONS, '维修'], '22F03'), '组装')
  // 仍然不许凭空造「维修」。
  assert.notEqual(pickAutoProcessSection(SIX_SECTIONS, '22F03'), '维修')
})

check('维修工段仍可达：真实维修车间线体 TS / TS01 → 维修（不再依赖 22F03 例外）', () => {
  // `SMT_REPAIR_LINE_CODES` 已置空 → 维修只由维修车间 `segcode='TS'` 决定；
  // 生成表里 TS/TS01 的工段就是「维修」（车间名含「维修」）。
  assert.equal(resolveKbn01LineProcessSection('TS'), '维修')
  assert.equal(resolveKbn01LineProcessSection('TS01'), '维修')
  assert.equal(resolveLineProcessSection('TS'), '维修')
})

check('22F03 不再被判为维修线（清空维修线清单，只认维修车间）', () => {
  assert.equal(SMT_REPAIR_LINE_CODES.length, 0)
  assert.equal(isRepairLineCode('22F03'), false)
  // 工段覆盖只看维修车间：组装车间 + ZZ → 组装；维修车间 + ZZ → 维修。
  assert.equal(resolveProcessSectionForLine('22F03', '组装', 'FA2'), '组装')
  assert.equal(resolveProcessSectionForLine('22F03', '组装', 'TS'), '维修')
  // 只覆盖「组装」：其它制程段不受车间影响（否则包装/贴片路由会被错标）。
  assert.equal(resolveProcessSectionForLine('22F03', 'SMT', 'TS'), 'SMT')
})

check('示例客户 + 维修 的区域布局仍在（制程段级规则），且 22F03 默认走组装布局', () => {
  // 修掉「22F03 = 维修」后，若不在 `DASHBOARD_PROCESS_PROFILE_RULES` 补「示例客户/维修」，
  // 真维修车间会发生「未配置客户 + 制程段组合」→ 这里把它锁成契约。
  const repairByTs = resolveDashboardContext({ customer: '示例客户', processSection: '维修', line: 'TS' })
  assert.equal(repairByTs?.profile.a9, 'REPAIR')
  assert.equal(repairByTs?.profile.a10, 'ESD_ONLY')
  // `?processSection=维修&line=22F03` / `repairStyle=true` 这类显式入口仍要能渲染（r80 / smt-yield-table 依赖）。
  assert.equal(resolveDashboardContext({ customer: '示例客户', processSection: '维修', line: '22F03' })?.profile.a9, 'REPAIR')
  // 默认口径：22F03 自动带出的是组装 → 双良率 TOP3。
  const assembly = resolveDashboardContext({ customer: '示例客户', processSection: '组装', line: '22F03' })
  assert.equal(assembly?.profile.a9, 'DUAL_TOP3')
  assert.equal(assembly?.profile.a10, 'ESD_ONLY')
  // 客户/制程段组合不得因本次改动丢失（纯文本断言，防止误删规则）。
  assert.equal(hasDashboardProcessProfile('示例客户', '维修'), true)
})

check('客户 Excel 权威表命中：22P03/23C06/34T03 等', () => {
  assert.equal(pickAutoProcessSection(SIX_SECTIONS, '22P03'), '包装')
  assert.equal(pickAutoProcessSection(SIX_SECTIONS, '23C06'), '二测')
  assert.equal(pickAutoProcessSection(SIX_SECTIONS, '34T03'), 'TEST')
  assert.equal(pickAutoProcessSection(SIX_SECTIONS, '33FL7'), '组装')
})

check('两级权威都查不到 → 不自动带出（不猜）', () => {
  // 虚构一个两级表都没有的线体编码。
  assert.equal(resolveKbn01LineProcessSection('ZZ_FAKE_9X9'), null)
  assert.equal(resolveLineProcessSection('ZZ_FAKE_9X9'), null)
  assert.equal(pickAutoProcessSection(SIX_SECTIONS, 'ZZ_FAKE_9X9'), '')
  // 不传 line 时同样不猜。
  assert.equal(pickAutoProcessSection(SIX_SECTIONS), '')
})

check('候选为空 / 未命中时安全回落，不抛错', () => {
  assert.equal(pickAutoProcessSection([], '22P03'), '')
  assert.equal(pickAutoProcessSection([], '11F01'), '')
  assert.equal(pickAutoProcessSection(['包装', '二测'], 'ZZ_FAKE_9X9'), '')
  assert.equal(resolveAuthoritativeLineProcessSection(''), null)
  assert.equal(resolveAuthoritativeLineProcessSection('   '), null)
  assert.equal(resolveKbn01LineProcessSection(''), null)
})

check('工段默认按权威映射回填，但候选允许切换其它工段', () => {
  // 账套展示名由 `sourceSystemCode` 归一（真实 payload 形状），少了它 departmentKeys 只有 legacy 值。
  const base = {
    factoryCode: 'HZ',
    bigsscode: 'dep3',
    sourceSystemCode: 'MES_ORACLE_HZ_MD3',
    paramAlias: '制造一部',
    segcode: 'FA3',
    segDesc: '二期三楼组装车间',
  }
  const index = buildSmtRouteCascadeIndex([
    { ...base, routeId: 'r1', sscode: '23F06', kanbanType: 'ZZ' },
    { ...base, routeId: 'r2', sscode: '23F06', kanbanType: 'SMT' },
    { ...base, routeId: 'r3', sscode: '23F06', kanbanType: 'BZ' },
    { ...base, routeId: 'r4', sscode: '23F99', kanbanType: 'SMT' },
  ] as never)
  const filters = {
    base: '惠州',
    department: '惠州-制造-制造一部【二期2&3楼】',
    majorLine: '制造一部',
    workshop: '二期三楼组装车间',
  }
  // 23F06 在客户权威表内（组装）→ 默认值由权威映射决定，候选仍开放。
  assert.deepEqual(
    querySmtCascadeOptions(index, { ...filters, line: '23F06' }, SMT_PORTAL_PROCESS_SECTIONS).processSections,
    ['包装', '组装', 'SMT'],
  )
  // 23F99 两级都查不到 → 同样保留车间授权候选全集，不猜默认值。
  assert.deepEqual(
    querySmtCascadeOptions(index, { ...filters, line: '23F99' }, SMT_PORTAL_PROCESS_SECTIONS).processSections,
    ['包装', '组装', 'SMT'],
  )
})

console.log(`\n${passed} 项通过`)
