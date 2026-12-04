/**
 * SMT 贴片生产达成看板 — 共享布局 Profile 层
 *
 * ============================================================================
 *  本文件是所有 7 个 SMT 系看板的「共享布局配置」
 *  提供纯函数：统一风格 / 区域变体推导 / 路由映射 / 标题映射
 *
 *  7 个看板:
 *    SmtPatchDashboard      /smt-patch       贴片生产达成看板
 *    BoardTestDashboard      /board-test       板测生产达成看板
 *    PreAssemblyDashboard    /pre-assembly     预组段线体看板
 *    AssemblyDashboard       /assembly         组装线体看板
 *    AssemblyRepairDashboard /assembly-repair  组装线体看板(维修)
 *    FinalTestDashboard      /final-test       二检生产达成看板
 *    PackagingDashboard      /packaging        包装线体看板
 * ============================================================================
 */

// ────────────────────────────────────────────────────────────────────────────
//  类型定义
// ────────────────────────────────────────────────────────────────────────────

/** 当前生产现场统一使用的看板视觉风格 */
export type DashboardStyle = 'LINE_STYLE'

/** Excel 中维护的客户分类；标准线体看板通过客户 + 制程段确定展示 Profile。 */
export type DashboardCustomer = '示例客户' | 'OV' | '汽车电子' | '三星'

export const DASHBOARD_CUSTOMERS: readonly DashboardCustomer[] = ['示例客户', 'OV', '汽车电子', '三星']

/** 标准线体看板的统一制程段；HMI-线体看板仍沿用自己的示例客户制程范围。 */
export const STANDARD_LINE_BOARD_PROCESS_SECTIONS = ['SMT', 'TEST', '预组段', '组装', '包装', '二测'] as const

/** A6 区域变体 — 人力明细 or WIP 统计 */
export type A6Variant = 'STAFF' | 'WIP'

/** A9 区域变体 — 固定展示双良率与两组 TOP3 */
export type A9Variant = 'DUAL_TOP3' | 'REPAIR'

/** A10 区域变体 — 设备矩阵或温湿度 */
export type A10Variant = 'FULL' | 'ESD_ONLY' | 'TEMP_HUMID'

/** 看板布局 Profile — 驱动看板风格 + 区域条件渲染 */
export interface DashboardProfile {
  style: DashboardStyle
  a6: A6Variant
  a9: A9Variant
  a10: A10Variant
}

export interface DashboardProfileRule {
  customer: DashboardCustomer
  processSection: string
  line: string
  profile: DashboardProfile
}

/** 制程段级布局规则；线体由授权路由或接口动态提供，不在前端预置线体编码。 */
export interface DashboardProcessProfileRule {
  customer: DashboardCustomer
  processSection: string
  profile: DashboardProfile
}

/** 由客户 + 制程段 + 线体解析出的完整看板上下文。 */
export type DashboardContext = DashboardProfileRule

/**
 * Excel Sheet1 mapping: M/P/Q columns map to A6/A9/A10.
 * Replace this list with backend region config after API integration.
 */
export const DASHBOARD_PROFILE_RULES: DashboardProfileRule[] = [
  {
    customer: '示例客户',
    processSection: 'SMT',
    line: '24S04',
    profile: { style: 'LINE_STYLE', a6: 'STAFF', a9: 'DUAL_TOP3', a10: 'FULL' },
  },
  {
    customer: '示例客户',
    processSection: 'TEST',
    line: '24F03',
    profile: { style: 'LINE_STYLE', a6: 'STAFF', a9: 'DUAL_TOP3', a10: 'FULL' },
  },
  {
    customer: '示例客户',
    processSection: '预组段',
    line: '22G19',
    profile: { style: 'LINE_STYLE', a6: 'STAFF', a9: 'DUAL_TOP3', a10: 'FULL' },
  },
  {
    customer: '示例客户',
    processSection: '组装',
    line: '23F06',
    profile: { style: 'LINE_STYLE', a6: 'STAFF', a9: 'DUAL_TOP3', a10: 'ESD_ONLY' },
  },
  /*
   * 2026-10-08（用户报障）：这条原为 `{processSection: '维修', line: '22F03', profile: {..., a9: 'REPAIR', a10: 'ESD_ONLY'}}`。
   * 客户明确 **22F03 是组装工段**（路由目录 `kbn01-hz-md3~FA2~22F03~KanBanDetail` = FA2「二期二楼组装车间」/ kanbanType ZZ；
   * 客户 MES 生成的 `kbn01LineProcessSections.ts` 也是「组装」）→ 移回「组装」行。
   * ⚠️ `profile` **必须**同步改成「组装」的 `{..., a9: 'DUAL_TOP3', ...}`：
   *   `DASHBOARD_PROFILE_INDEX` 建索引时要求同一「客户 + 制程段」只有一个 profile（否则模块初始化直接抛错）。
   * 「维修」本身的布局能力没有删——它改由 `DASHBOARD_PROCESS_PROFILE_RULES` 的制程段级规则提供（见下方 示例客户/维修）。
   */
  {
    customer: '示例客户',
    processSection: '组装',
    line: '22F03',
    profile: { style: 'LINE_STYLE', a6: 'STAFF', a9: 'DUAL_TOP3', a10: 'ESD_ONLY' },
  },
  {
    customer: '示例客户',
    processSection: '二测',
    line: '23C06',
    profile: { style: 'LINE_STYLE', a6: 'STAFF', a9: 'DUAL_TOP3', a10: 'TEMP_HUMID' },
  },
  {
    customer: '示例客户',
    processSection: '包装',
    line: '22P03',
    profile: { style: 'LINE_STYLE', a6: 'STAFF', a9: 'DUAL_TOP3', a10: 'TEMP_HUMID' },
  },
  {
    customer: 'OV',
    processSection: 'SMT',
    line: '34S06',
    profile: { style: 'LINE_STYLE', a6: 'STAFF', a9: 'DUAL_TOP3', a10: 'FULL' },
  },
  {
    customer: 'OV',
    processSection: 'TEST',
    line: '34T03',
    profile: { style: 'LINE_STYLE', a6: 'STAFF', a9: 'DUAL_TOP3', a10: 'FULL' },
  },
  {
    customer: 'OV',
    processSection: '预组段',
    line: '33GL4',
    profile: { style: 'LINE_STYLE', a6: 'WIP', a9: 'DUAL_TOP3', a10: 'FULL' },
  },
  {
    customer: 'OV',
    processSection: '组装',
    line: '33FL7',
    profile: { style: 'LINE_STYLE', a6: 'WIP', a9: 'DUAL_TOP3', a10: 'FULL' },
  },
  {
    customer: 'OV',
    processSection: '包装',
    line: '33PL5',
    profile: { style: 'LINE_STYLE', a6: 'WIP', a9: 'DUAL_TOP3', a10: 'TEMP_HUMID' },
  },
  {
    customer: '汽车电子',
    processSection: 'SMT',
    line: '34S11',
    profile: { style: 'LINE_STYLE', a6: 'STAFF', a9: 'DUAL_TOP3', a10: 'FULL' },
  },
  {
    customer: '汽车电子',
    processSection: '组装',
    line: '33F02',
    profile: { style: 'LINE_STYLE', a6: 'STAFF', a9: 'DUAL_TOP3', a10: 'FULL' },
  },
  {
    customer: '三星',
    processSection: 'SMT',
    line: 'N4SMT10',
    profile: { style: 'LINE_STYLE', a6: 'WIP', a9: 'DUAL_TOP3', a10: 'FULL' },
  },
  {
    customer: '三星',
    processSection: 'TEST',
    line: 'N4TE03',
    profile: { style: 'LINE_STYLE', a6: 'WIP', a9: 'DUAL_TOP3', a10: 'FULL' },
  },
  {
    customer: '三星',
    processSection: '预组段',
    line: 'NB3L07',
    profile: { style: 'LINE_STYLE', a6: 'WIP', a9: 'DUAL_TOP3', a10: 'FULL' },
  },
  {
    customer: '三星',
    processSection: '组装',
    line: 'NB3F07',
    profile: { style: 'LINE_STYLE', a6: 'WIP', a9: 'DUAL_TOP3', a10: 'FULL' },
  },
  {
    customer: '三星',
    processSection: '包装',
    line: 'NB3P04',
    profile: { style: 'LINE_STYLE', a6: 'WIP', a9: 'DUAL_TOP3', a10: 'TEMP_HUMID' },
  },
]

/**
 * 标准线体看板的制程段级改造：仅 WIP 布局的包装、二测生效。
 * 示例客户原本不加入此表（继续沿用其线体级 / 制程段级规则）；**2026-10-08 例外**：
 * 示例客户 / 维修 必须在这里声明 —— 它原来挂在被撤销的「22F03 是维修线」那行上。
 */
export const DASHBOARD_PROCESS_PROFILE_RULES: readonly DashboardProcessProfileRule[] = [
  /*
   * 示例客户 / 维修：**不预置线体编码**，只声明这个制程段的区域布局。
   *
   * 为什么必须有这条（2026-10-08）：原来「示例客户 + 维修」的 profile 是靠 `DASHBOARD_PROFILE_RULES` 里
   * 那行 `示例客户/维修/22F03` 顺带提供的；修掉「22F03 = 维修」后，若不在这里补一条，
   * 真正的维修车间线（`segcode='TS'`，实测线体 `TS` / `TS01`）会在 `resolveDashboardProfile` 抛
   * 「未配置客户 + 制程段组合」，以及 `repairStyle=true` / `?processSection=维修` 的入口全部报错。
   * profile 与原来那行**逐字一致**：A9 维修明细表、A10 只看 ESD 矩阵、A6 岗位人力。
   */
  {
    customer: '示例客户',
    processSection: '维修',
    profile: { style: 'LINE_STYLE', a6: 'STAFF', a9: 'REPAIR', a10: 'ESD_ONLY' },
  },
  {
    customer: 'OV',
    processSection: '二测',
    profile: { style: 'LINE_STYLE', a6: 'WIP', a9: 'DUAL_TOP3', a10: 'TEMP_HUMID' },
  },
  {
    customer: 'OV',
    processSection: '包装',
    profile: { style: 'LINE_STYLE', a6: 'WIP', a9: 'DUAL_TOP3', a10: 'TEMP_HUMID' },
  },
  {
    customer: '汽车电子',
    processSection: '二测',
    profile: { style: 'LINE_STYLE', a6: 'WIP', a9: 'DUAL_TOP3', a10: 'TEMP_HUMID' },
  },
  {
    customer: '汽车电子',
    processSection: '包装',
    profile: { style: 'LINE_STYLE', a6: 'WIP', a9: 'DUAL_TOP3', a10: 'TEMP_HUMID' },
  },
  {
    customer: '三星',
    processSection: '二测',
    profile: { style: 'LINE_STYLE', a6: 'WIP', a9: 'DUAL_TOP3', a10: 'TEMP_HUMID' },
  },
  {
    customer: '三星',
    processSection: '包装',
    profile: { style: 'LINE_STYLE', a6: 'WIP', a9: 'DUAL_TOP3', a10: 'TEMP_HUMID' },
  },
]

function createDashboardContextKey(customer: DashboardCustomer, processSection: string, line: string): string {
  return `${customer}\u0000${processSection}\u0000${line}`
}

function createDashboardProfileKey(customer: DashboardCustomer, processSection: string): string {
  return `${customer}\u0000${processSection}`
}

function isDashboardCustomer(value: string | undefined): value is DashboardCustomer {
  return Boolean(value && DASHBOARD_CUSTOMERS.includes(value as DashboardCustomer))
}

/**
 * 客户 + 制程段 + 线体是当前 Excel 已确认的线体查询组合键；
 * 客户 + 制程段级规则可覆盖区域 6/9/10 的展示 Profile，线体由外部路由动态提供。
 * 初始化时即校验重复项，避免配置冲突被后续 find() 静默覆盖。
 */
const DASHBOARD_CONTEXT_INDEX = new Map<string, DashboardProfileRule>()
const DASHBOARD_LEGACY_CONTEXT_INDEX = new Map<string, DashboardProfileRule | null>()
const DASHBOARD_PROFILE_INDEX = new Map<string, DashboardProfile>()
const DASHBOARD_PROCESS_PROFILE_INDEX = new Map<string, DashboardProfile>()
for (const rule of DASHBOARD_PROFILE_RULES) {
  const key = createDashboardContextKey(rule.customer, rule.processSection, rule.line)
  const existing = DASHBOARD_CONTEXT_INDEX.get(key)
  if (existing) {
    throw new Error(
      `[SMT Profile] 客户 + 制程段 + 线体配置重复: ${rule.customer} / ${rule.processSection} / ${rule.line}`,
    )
  }
  DASHBOARD_CONTEXT_INDEX.set(key, rule)

  const legacyKey = `${rule.processSection}\u0000${rule.line}`
  if (DASHBOARD_LEGACY_CONTEXT_INDEX.has(legacyKey)) {
    DASHBOARD_LEGACY_CONTEXT_INDEX.set(legacyKey, null)
  } else {
    DASHBOARD_LEGACY_CONTEXT_INDEX.set(legacyKey, rule)
  }

  const profileKey = createDashboardProfileKey(rule.customer, rule.processSection)
  const existingProfile = DASHBOARD_PROFILE_INDEX.get(profileKey)
  if (existingProfile && JSON.stringify(existingProfile) !== JSON.stringify(rule.profile)) {
    throw new Error(`[SMT Profile] 客户 + 制程段存在多个区域展示规则: ${rule.customer} / ${rule.processSection}`)
  }
  DASHBOARD_PROFILE_INDEX.set(profileKey, rule.profile)
}

/**
 * 线体 → 制程段 的**权威索引**（来自客户 Excel 的 `DASHBOARD_PROFILE_RULES`）。
 *
 * 为什么需要它：KBN-01 真实 routes 里**每条线体都带全部 8 种 kanbanType**（实测 31080 条 / 1557 条线体），
 * 按 kanbanType 反查只能得到「该线体上工艺最靠前的那一段」，会与客户自己的 Excel 表冲突
 * （例如 22P03 表内=包装、23C06=二测，反查却全部得到「贴片」）。
 * 这里把 Excel 已确认的 19 行做成单射索引，使「选线体自动带出工段」先与权威表对齐；
 * **表外线体返回 null，调用方维持原行为**（不新增猜测口径）。
 */
const DASHBOARD_LINE_PROCESS_SECTION_INDEX = new Map<string, string>()
for (const rule of DASHBOARD_PROFILE_RULES) {
  const lineKey = String(rule.line ?? '').trim().toUpperCase()
  if (!lineKey) continue
  const existing = DASHBOARD_LINE_PROCESS_SECTION_INDEX.get(lineKey)
  if (existing && existing !== rule.processSection) {
    throw new Error(`[SMT Profile] 同一线体对应多个制程段: ${rule.line} / ${existing} vs ${rule.processSection}`)
  }
  DASHBOARD_LINE_PROCESS_SECTION_INDEX.set(lineKey, rule.processSection)
}

/**
 * 查线体在客户 Excel 权威表里的制程段；表外线体返回 null（调用方自行兜底）。
 */
export function resolveAuthoritativeLineProcessSection(line: string): string | null {
  const key = String(line ?? '').trim().toUpperCase()
  if (!key) return null
  return DASHBOARD_LINE_PROCESS_SECTION_INDEX.get(key) ?? null
}
for (const rule of DASHBOARD_PROCESS_PROFILE_RULES) {
  const key = createDashboardProfileKey(rule.customer, rule.processSection)
  const existingProfile = DASHBOARD_PROCESS_PROFILE_INDEX.get(key)
  if (existingProfile && JSON.stringify(existingProfile) !== JSON.stringify(rule.profile)) {
    throw new Error(`[SMT Profile] 制程段级区域展示规则重复: ${rule.customer} / ${rule.processSection}`)
  }
  DASHBOARD_PROCESS_PROFILE_INDEX.set(key, rule.profile)
}

/** 返回全部有效客户；调用方可按看板入口过滤客户范围。 */
export function getDashboardCustomers(): DashboardCustomer[] {
  return [...DASHBOARD_CUSTOMERS]
}

/** 返回指定客户下全部有效制程段，保持配置首次出现顺序。 */
export function getDashboardProcessSections(customer?: string): string[] {
  return [
    ...new Set([
      ...DASHBOARD_PROFILE_RULES.filter((rule) => !customer || rule.customer === customer).map(
        (rule) => rule.processSection,
      ),
      ...DASHBOARD_PROCESS_PROFILE_RULES.filter((rule) => !customer || rule.customer === customer).map(
        (rule) => rule.processSection,
      ),
    ]),
  ]
}

/** 判断客户 + 制程段是否使用制程段级布局 Profile。 */
export function hasDashboardProcessProfile(customer: string, processSection: string): boolean {
  return DASHBOARD_PROCESS_PROFILE_INDEX.has(createDashboardProfileKey(customer as DashboardCustomer, processSection))
}

/** 返回指定客户 + 制程段下全部有效量产线体。 */
export function getDashboardLines(processSection: string, customer?: string): string[] {
  const scopedRules = DASHBOARD_PROFILE_RULES.filter(
    (rule) => rule.processSection === processSection && (!customer || rule.customer === customer),
  ).map((rule) => rule.line)

  // Mock 模式没有后端授权路由可供枚举；制程段级 Profile 复用该客户已有线体池，
  // 让布局可以在演示入口中切换，而不把具体线体编码写进布局规则。
  if (customer && hasDashboardProcessProfile(customer, processSection)) {
    return [...new Set(DASHBOARD_PROFILE_RULES.filter((rule) => rule.customer === customer).map((rule) => rule.line))]
  }

  return scopedRules
}

/**
 * 通过客户 + 制程段 + 线体解析完整上下文。
 * 未传客户时仅兼容当前不存在同线体跨客户冲突的旧入口；一旦组合不唯一则返回 null。
 */
export function resolveDashboardContext(filters: {
  customer?: string
  processSection: string
  line: string
}): DashboardContext | null {
  if (filters.customer) {
    if (!isDashboardCustomer(filters.customer)) return null
    const processProfile = DASHBOARD_PROCESS_PROFILE_INDEX.get(
      createDashboardProfileKey(filters.customer, filters.processSection),
    )
    if (processProfile) {
      return {
        customer: filters.customer,
        processSection: filters.processSection,
        line: filters.line,
        profile: processProfile,
      }
    }

    const rule = DASHBOARD_CONTEXT_INDEX.get(
      createDashboardContextKey(filters.customer, filters.processSection, filters.line),
    )
    if (!rule) {
      // HMI 固定为示例客户，区域布局由制程段决定；后续新增同制程段线体时复用该 Profile。
      const processRule = DASHBOARD_PROFILE_RULES.find(
        (candidate) => candidate.customer === '示例客户' && candidate.processSection === filters.processSection,
      )
      if (!processRule) return null
      return {
        ...processRule,
        line: filters.line,
        profile:
          DASHBOARD_PROFILE_INDEX.get(createDashboardProfileKey('示例客户', filters.processSection)) ?? processRule.profile,
      }
    }

    return {
      ...rule,
      profile:
        DASHBOARD_PROFILE_INDEX.get(createDashboardProfileKey(filters.customer, filters.processSection)) ??
        rule.profile,
    }
  }

  return DASHBOARD_LEGACY_CONTEXT_INDEX.get(`${filters.processSection}\u0000${filters.line}`) ?? null
}

/** 通过客户 + 制程段解析区域 6/9/10 Profile；线体仅用于线体级规则的兼容校验。 */
export function resolveDashboardProfile(filters: {
  customer?: string
  processSection: string
  line?: string
}): DashboardProfile {
  if (filters.customer && isDashboardCustomer(filters.customer)) {
    const processProfile = DASHBOARD_PROCESS_PROFILE_INDEX.get(
      createDashboardProfileKey(filters.customer, filters.processSection),
    )
    if (processProfile) return processProfile

    const profile = DASHBOARD_PROFILE_INDEX.get(createDashboardProfileKey(filters.customer, filters.processSection))
    if (profile) return profile
  }

  if (filters.line) {
    const context = resolveDashboardContext({
      customer: filters.customer,
      processSection: filters.processSection,
      line: filters.line,
    })
    if (context) return context.profile
  }

  throw new Error(
    `[SMT Profile] 未配置客户 + 制程段组合: ${filters.customer || '未知客户'} / ${filters.processSection}`,
  )
}

/** 通过制程段 + 线体兼容解析客户；新的标准入口应直接传入客户。 */
export function resolveDashboardCustomer(processSection: string, line: string): DashboardCustomer | null {
  return resolveDashboardContext({ processSection, line })?.customer ?? null
}

// ────────────────────────────────────────────────────────────────────────────
//  制程段 → 路由 / 标题 / 看板编码 映射
// ────────────────────────────────────────────────────────────────────────────

/** 制程段 → 前端路由路径 */
export const PROCESS_SECTION_ROUTE_MAP: Record<string, string> = {
  SMT: '/smt-patch',
  TEST: '/board-test',
  预组段: '/pre-assembly',
  组装: '/assembly',
  维修: '/assembly-repair',
  // 兼容历史链接/旧预设：旧组合键仍能解析到同一页（**不会再作为下拉候选**，
  // 候选只来自 `SMT_PROCESS_BACKEND_ROUTE_MAP` 的键）。
  '组装-维修': '/assembly-repair',
  二测: '/final-test',
  包装: '/packaging',
}

/**
 * 制程段 → 看板标题（**通用-线体看板**口径）
 *
 * 菜单栏名称固定为「线体看板-通用」（在 Portal.vue）；看板内标题按筛选的制程段
 * 切换前两个字，统一为「XX生产达成看板」。
 *
 * ⚠️ **SMT 不保留前缀**（0926 用户裁定，推翻 2026-09-24 的「保留 SMT 前缀」）：
 * 需求原文「看板中的标题为『XX生产达成看板』，根据筛选的制程段，切换前面两个字进行
 * 显示，比如选择贴片，看板名叫『贴片生产达成看板』」，并且 09-24 复核明确「未满足要求」。
 * 因此这里与 HMI 侧（LineBodyDashboard.vue 的 HMI_SECTION_TITLE_OVERRIDES）同口径，
 * 两个线体入口在 SMT 制程段的标题完全一致，不再分叉。
 */
export const PROCESS_SECTION_TITLE_MAP: Record<string, string> = {
  SMT: '贴片生产达成看板',
  TEST: '板测生产达成看板',
  预组段: '预组段生产达成看板',
  组装: '组装生产达成看板',
  维修: '组装生产达成看板(维修)',
  // 旧组合键别名（仅用于解析历史链接，不作候选）
  '组装-维修': '组装生产达成看板(维修)',
  二测: '二测生产达成看板',
  包装: '包装生产达成看板',
}

/** 制程段 → 看板组件编码 (dashboardComponents.ts 注册 key) */
export const PROCESS_SECTION_CODE_MAP: Record<string, string> = {
  SMT: 'smt-patch',
  TEST: 'board-test',
  预组段: 'pre-assembly',
  组装: 'assembly',
  维修: 'assembly-repair',
  // 旧组合键别名（仅用于解析历史链接，不作候选）
  '组装-维修': 'assembly-repair',
  二测: 'final-test',
  包装: 'packaging',
}

// ────────────────────────────────────────────────────────────────────────────
//  纯函数 (无副作用, 便于单元测试)
// ────────────────────────────────────────────────────────────────────────────

/**
 * 所有生产达成组合统一使用当前生产看板视觉风格。
 */
export function resolveDashboardStyle(_customer: string): DashboardStyle {
  return 'LINE_STYLE'
}

/**
 * 线体看板门户的两套母版：OV-SMT / OV-包装。
 * 门户只切换区域 6，区域 9 固定为双良率 TOP3，区域 10 按制程段使用两套母版。
 */
export function resolveLineBoardDisplayProfile(
  profile: DashboardProfile,
  processSection: string,
  a6Variant?: A6Variant,
  showEsd?: boolean,
  repairStyle?: boolean,
  showEnvironment?: boolean,
): DashboardProfile {
  // #13（0926 用户裁定「按当前线体执行」）：勾选「维修专属样式」时，
  // **不改数据来源**（快照仍取当前线体），只把展示 Profile 换成维修版：
  //   A6 → STAFF（岗位人力），A9 → REPAIR（维修明细表），A10 → ESD_ONLY（只看 ESD 矩阵）。
  // 优先级高于 a6Variant/showEsd —— 用户显式勾选应当覆盖自动推导。
  if (repairStyle) {
    return { ...profile, a6: 'STAFF', a9: 'REPAIR', a10: 'ESD_ONLY' }
  }
  const isEnvironmentOnlyProcess = ['包装', '二测'].includes(processSection)
  // 未提供开关时沿用原 Profile 的数据能力，避免旧链接因只带一个新参数而改变布局。
  // 包装/二测历史上只有温湿度区域，即使 ESD 参数缺省也不能凭空切出 ESD 矩阵。
  const profileHasEsd = profile.a10 === 'FULL' || profile.a10 === 'ESD_ONLY'
  const profileHasEnvironment = profile.a10 === 'FULL' || profile.a10 === 'TEMP_HUMID'
  const wantsEsd = showEsd ?? profileHasEsd
  const wantsEnvironment = showEnvironment ?? profileHasEnvironment
  const a10 = isEnvironmentOnlyProcess && showEsd === undefined
    ? 'TEMP_HUMID'
    : wantsEsd && wantsEnvironment
      ? 'FULL'
      : wantsEsd
        ? 'ESD_ONLY'
        : wantsEnvironment
          ? 'TEMP_HUMID'
          : 'FULL'
  return {
    ...profile,
    ...(a6Variant ? { a6: a6Variant } : {}),
    a10,
  }
}

/**
 * 制程段 → 路由路径
 */
export function resolveDashboardRoute(processSection: string): string {
  return PROCESS_SECTION_ROUTE_MAP[processSection] ?? '/smt-patch'
}

/**
 * 制程段 → 看板标题
 */
export function resolveDashboardTitle(processSection: string): string {
  return PROCESS_SECTION_TITLE_MAP[processSection] ?? '贴片生产达成看板'
}

/**
 * 制程段 → 看板组件编码
 */
export function resolveDashboardCode(processSection: string): string {
  return PROCESS_SECTION_CODE_MAP[processSection] ?? 'smt-patch'
}

/**
 * A6 区域变体推导
 *
 * 规则: WIP 布局仅对 OV/汽车电子/三星的包装、二测按制程段生效；
 *       既有 OV 预组段/组装、三星其他组合继续保持原 Profile；示例客户不变。
 *       其余 → STAFF
 */
export function resolveA6Variant(customer: string, processSection: string): A6Variant {
  if (customer === '三星') return 'WIP'
  if (customer === 'OV' && ['预组段', '组装', '包装'].includes(processSection)) return 'WIP'
  if (['OV', '汽车电子'].includes(customer) && ['二测', '包装'].includes(processSection)) return 'WIP'
  return 'STAFF'
}

/**
 * A9 区域固定使用双良率 + 两组 TOP3；**维修**（独立工段，与组装共用 ZZ）走维修明细表。
 *
 * 2026-10-08：原判据是 `processSection ∈ {维修, 组装-维修} && line === '22F03'`（因为当时只有那一条维修线）。
 * 客户已明确 22F03 是组装工段、维修只由维修车间 `segcode='TS'` 决定 → 去掉 `line` 限制，
 * 与 `DASHBOARD_PROCESS_PROFILE_RULES` 里「示例客户 + 维修 → REPAIR」的制程段级口径保持一致。
 * （本函数当前无生产调用点，看板的 A9 取自 `response.context.profile.a9`；保留导出供契约测试使用。）
 */
export function resolveA9Variant(customer: string, processSection: string, line: string): A9Variant {
  void line
  if (customer === '示例客户' && ['维修', '组装-维修'].includes(processSection)) return 'REPAIR'
  return 'DUAL_TOP3'
}

/**
 * A10 仅按制程段区分设备矩阵和温湿度两种确认样式。
 */
export function resolveA10Variant(customer: string, processSection: string, line: string): A10Variant {
  void line
  if (customer === '示例客户' && ['组装', '维修', '组装-维修'].includes(processSection)) return 'ESD_ONLY'
  return ['二测', '包装'].includes(processSection) ? 'TEMP_HUMID' : 'FULL'
}
