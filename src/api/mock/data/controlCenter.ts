/**
 * KBN-03 中控看板（CONTROL_CENTER_GENERAL）Mock 数据。
 *
 * 中控看板-HMI（`packaging_production`，示例客户定制）与 通用-中控看板（`central_control`，
 * 制造通用）共用同一个后端 `dashboardCode = CONTROL_CENTER_GENERAL`，仅靠 route 的
 * `paramGroupCode` 区分：
 *   - `zkkbsscode`          → 示例客户定制看板（过滤无 projectTag 的线体）
 *   - `zkkbsscode_longcheer` → 制造通用看板（不过滤）
 *
 * 这里只产出**后端契约形状**的数据（`components.controlCenter.lines[]` +
 * `components.controlCenter.projectUphSummary[]`），映射仍走生产代码里唯一的
 * `fetchCentralControlSnapshot` / `mapCentralControlLine`，不另写一套口径。
 *
 * ⚠️ 账套代号不能照搬 `CENTRAL_CONTROL_LEGACY_ACCOUNT_SETS` 里的 `*_STANDBY`：
 * `accountSetCatalog` 有意把 `_STANDBY` 判为「客户表外」，会让账套下拉为空。
 * 因此这里用不带后缀的表内代号（`MES_ORACLE_HZ_SMT` / `MES_ORACLE_HZ_MD1`）。
 */

export type ControlCenterMockLine = {
  sscode: string
  hourTarget: number
  /** 当前投入；未开工线体为 0（R45-4 过滤依据）。 */
  inputCounts?: number
  outputCounts: number
  projectCode?: string
  projectTag?: string
  uph?: number
  /** 明细表中的质量/维修在制指标。 */
  py?: number
  fpy?: number
  defectCount?: number
  sevenDayDefectWip?: number
  /** 制程段名称（中控快照行可选字段，供双击跳线体看板解析目标制程段）。 */
  processSectionName?: string
  /** 是否开线（KPI「总开线数」按 hasData=true 计数）。 */
  hasData?: boolean
}

export type ControlCenterMockProject = {
  projectCode: string
  sscodeQty: number
  uph: number
}

type ControlCenterOrg = {
  factoryCode: 'hz' | 'nc'
  bigsscode: string
  oracleSourceSystemCode: string
  paramGroupCode: string
  paramCode: string
  segcode: string
  processName: string
  routeId: string
  displayName: string
}

/** 示例客户定制（中控看板-HMI / packaging_production）。 */
const demoCustomer_ORG: ControlCenterOrg = {
  factoryCode: 'hz',
  bigsscode: 'LCT_MESSMT',
  oracleSourceSystemCode: 'MES_ORACLE_HZ_SMT',
  paramGroupCode: 'zkkbsscode',
  paramCode: 'SMT2(贴片)',
  segcode: 'SMT2',
  processName: '贴片',
  routeId: 'kbn03-hz-smt-demoCustomer~SMT2',
  displayName: '惠州-制造-制造三部【二期】',
}

/** 制造通用（通用-中控看板 / central_control）。 */
const GENERAL_ORG: ControlCenterOrg = {
  factoryCode: 'hz',
  bigsscode: 'LCT_MES01',
  oracleSourceSystemCode: 'MES_ORACLE_HZ_MD1',
  paramGroupCode: 'zkkbsscode_longcheer',
  paramCode: 'FA6(组装)',
  segcode: '12345',
  processName: '组装',
  routeId: 'kbn03-hz-md1-longcheer',
  displayName: '惠州-制造-制造一部【二期4楼】',
}

/**
 * 示例客户定制参数组（`zkkbsscode`）全量线体清单，顺序以车间发现接口 `ssCodes` 为准。
 *
 * 12 条线体：8 条有生产数据（快照 lines[] 里存在、带 projectTag），4 条未生产
 * （只在参数组里出现，快照里没有）。「线体数」列合计 12，与 projectUphSummary 对齐。
 */
const demoCustomer_PARAM_GROUP_SS_CODES = [
  '24S01', '24S02', '24S03', '24S04', '24S05', '24S06',
  '24S07', '24S09', '24S10', '24S11', '24S12', '24S13',
]

/**
 * 示例客户定制快照 `lines[]`：只含「有 projectTag 的线体」（后端 `zkkbsscode` 过滤行为）。
 * 数值量级与看板非 API 模式的既有默认口径一致（贴片线体单班 3600~22500 PCS）。
 */
const demoCustomer_LINES: ControlCenterMockLine[] = [
  { sscode: '24S02', hourTarget: 3600, outputCounts: 3676, projectCode: 'SOMALIAX', projectTag: 'XM', uph: 2500 },
  { sscode: '24S03', hourTarget: 8200, outputCounts: 7336, projectCode: 'P10', projectTag: 'XM', uph: 1500 },
  { sscode: '24S04', hourTarget: 9800, outputCounts: 9512, projectCode: 'SOMALIAAL', projectTag: 'XM', uph: 2500 },
  { sscode: '24S05', hourTarget: 4500, outputCounts: 4584, projectCode: 'SOMALIAA', projectTag: 'XM', uph: 900 },
  { sscode: '24S06', hourTarget: 8000, outputCounts: 8080, projectCode: 'SOMALIAX', projectTag: 'XM', uph: 2500 },
  { sscode: '24S07', hourTarget: 4700, outputCounts: 4292, projectCode: 'O17', projectTag: 'XM', uph: 480 },
  { sscode: '24S09', hourTarget: 8200, outputCounts: 8227, projectCode: 'P10', projectTag: 'XM', uph: 1500 },
  { sscode: '24S13', hourTarget: 22500, outputCounts: 22806, projectCode: 'SOMALIAAL', projectTag: 'XM', uph: 2500 },
]

/** 示例客户定制项目参数（projectUphSummary）：线体数含未生产线体。 */
const demoCustomer_PROJECTS: ControlCenterMockProject[] = [
  { projectCode: 'SOMALIAX', sscodeQty: 2, uph: 2500 },
  { projectCode: 'P85', sscodeQty: 1, uph: 400 },
  { projectCode: 'P10', sscodeQty: 2, uph: 1500 },
  { projectCode: 'A041', sscodeQty: 1, uph: 0 },
  { projectCode: 'SOMALIAAL', sscodeQty: 3, uph: 2500 },
  { projectCode: 'SOMALIAA', sscodeQty: 2, uph: 900 },
  { projectCode: 'O17', sscodeQty: 1, uph: 480 },
]

/**
 * 制造通用（`zkkbsscode_longcheer`）组装/包装车间线体：不过滤 projectTag，快照返回全部线体。
 * 组装线体单班目标量级（数千 PCS）与贴片不同，用真实口径区分开。
 *
 * 14 条线体：12 条已开工（有投入/产出）+ 2 条未开工（投入/产出都为 0，R45-4 会隐藏）。
 */
const GENERAL_PARAM_GROUP_SS_CODES = [
  '22F01', '22F02', '22F03', '22F05', '22F06', '22F07', '23F01', '23F02', '23F03', '23F04',
  '23F05', '23F06', '24F01', '24F02',
]

/** Keep the line-board route fixture consistent with every central-chart category. */
export const CONTROL_CENTER_LINE_BOARD_ENTRIES = [
  ...GENERAL_PARAM_GROUP_SS_CODES.map((line) => ({ line, processSection: '组装', customer: 'OV' as const })),
  ...demoCustomer_PARAM_GROUP_SS_CODES.map((line) => ({ line, processSection: 'SMT', customer: '示例客户' as const })),
]

const GENERAL_LINES: ControlCenterMockLine[] = [
  { sscode: '22F01', hourTarget: 2200, inputCounts: 2420, outputCounts: 2310, projectCode: 'REDMI-N13', projectTag: 'LC', uph: 260, py: 98.6, fpy: 97.8, defectCount: 8, sevenDayDefectWip: 14, processSectionName: '组装' },
  { sscode: '22F02', hourTarget: 2400, inputCounts: 2280, outputCounts: 2168, projectCode: 'REDMI-N13', projectTag: 'LC', uph: 260, py: 99.1, fpy: 98.4, defectCount: 5, sevenDayDefectWip: 9, processSectionName: '组装' },
  { sscode: '22F03', hourTarget: 1800, inputCounts: 1900, outputCounts: 1800, projectCode: 'POCO-X6', projectTag: 'LC', uph: 180, py: 97.5, fpy: 96.9, defectCount: 16, sevenDayDefectWip: 27, processSectionName: '组装' },
  { sscode: '22F05', hourTarget: 2600, inputCounts: 2580, outputCounts: 2474, projectCode: 'REDMI-N13', projectTag: 'LC', uph: 260, py: 98.8, fpy: 98.1, defectCount: 7, sevenDayDefectWip: 11, processSectionName: '组装' },
  { sscode: '22F06', hourTarget: 1500, inputCounts: 1610, outputCounts: 1521, projectCode: 'POCO-X6', projectTag: 'LC', uph: 180, py: 96.8, fpy: 95.7, defectCount: 21, sevenDayDefectWip: 33, processSectionName: '组装' },
  { sscode: '22F07', hourTarget: 0, inputCounts: 0, outputCounts: 0, projectCode: 'REDMI-N13', projectTag: 'LC', uph: 260, py: 0, fpy: 0, defectCount: 0, sevenDayDefectWip: 0, processSectionName: '组装' },
  { sscode: '23F01', hourTarget: 3200, inputCounts: 3120, outputCounts: 2984, projectCode: 'MI-14C', projectTag: 'LC', uph: 320, py: 99.4, fpy: 98.9, defectCount: 4, sevenDayDefectWip: 6, processSectionName: '组装' },
  { sscode: '23F02', hourTarget: 3200, inputCounts: 3300, outputCounts: 3200, projectCode: 'MI-14C', projectTag: 'LC', uph: 320, py: 99.7, fpy: 99.2, defectCount: 3, sevenDayDefectWip: 5, processSectionName: '组装' },
  { sscode: '23F03', hourTarget: 3600, inputCounts: 3700, outputCounts: 3625, projectCode: 'MI-14C', projectTag: 'LC', uph: 320, py: 99.5, fpy: 99, defectCount: 6, sevenDayDefectWip: 8, processSectionName: '组装' },
  { sscode: '23F04', hourTarget: 0, inputCounts: 0, outputCounts: 0, projectCode: 'MI-14C', projectTag: 'LC', uph: 320, py: 0, fpy: 0, defectCount: 0, sevenDayDefectWip: 0, processSectionName: '组装' },
  { sscode: '23F05', hourTarget: 2800, inputCounts: 2950, outputCounts: 2764, projectCode: 'MI-14C', projectTag: 'LC', uph: 320, py: 98.9, fpy: 98.2, defectCount: 9, sevenDayDefectWip: 17, processSectionName: '组装' },
  { sscode: '23F06', hourTarget: 2100, inputCounts: 2040, outputCounts: 1988, projectCode: 'POCO-X6', projectTag: 'LC', uph: 180, py: 97.9, fpy: 97.1, defectCount: 13, sevenDayDefectWip: 22, processSectionName: '组装' },
  { sscode: '24F01', hourTarget: 2500, inputCounts: 2680, outputCounts: 2542, projectCode: 'REDMI-N13', projectTag: 'LC', uph: 260, py: 98.3, fpy: 97.6, defectCount: 11, sevenDayDefectWip: 19, processSectionName: '组装' },
  { sscode: '24F02', hourTarget: 2300, inputCounts: 2250, outputCounts: 2186, projectCode: 'MI-14C', projectTag: 'LC', uph: 320, py: 99.2, fpy: 98.7, defectCount: 5, sevenDayDefectWip: 7, processSectionName: '组装' },
]

const GENERAL_PROJECTS: ControlCenterMockProject[] = [
  { projectCode: 'REDMI-N13', sscodeQty: 6, uph: 260 },
  { projectCode: 'POCO-X6', sscodeQty: 3, uph: 180 },
  { projectCode: 'MI-14C', sscodeQty: 5, uph: 320 },
]

export type ControlCenterMockMode = 'demoCustomer' | 'general'

export const CONTROL_CENTER_ORGS: Record<ControlCenterMockMode, ControlCenterOrg> = {
  demoCustomer: demoCustomer_ORG,
  general: GENERAL_ORG,
}

/** `/v1/dashboards/CONTROL_CENTER_GENERAL/routes` 路由目录。 */
export const CONTROL_CENTER_MOCK_ROUTES: Array<Record<string, unknown>> = [
  {
    routeId: demoCustomer_ORG.routeId,
    factoryCode: demoCustomer_ORG.factoryCode,
    bigsscode: demoCustomer_ORG.bigsscode,
    paramGroupCode: demoCustomer_ORG.paramGroupCode,
    oracleSourceSystemCode: demoCustomer_ORG.oracleSourceSystemCode,
    paramCode: demoCustomer_ORG.paramCode,
    segcode: demoCustomer_ORG.segcode,
    processName: demoCustomer_ORG.processName,
  },
  {
    routeId: GENERAL_ORG.routeId,
    factoryCode: GENERAL_ORG.factoryCode,
    bigsscode: GENERAL_ORG.bigsscode,
    paramGroupCode: GENERAL_ORG.paramGroupCode,
    oracleSourceSystemCode: GENERAL_ORG.oracleSourceSystemCode,
    paramCode: GENERAL_ORG.paramCode,
    segcode: GENERAL_ORG.segcode,
    processName: GENERAL_ORG.processName,
  },
]

/** `/v1/dashboards/CONTROL_CENTER_GENERAL/factories`（仅通用-中控模式调用）。 */
export const CONTROL_CENTER_MOCK_FACTORIES = [
  { bigsscode: GENERAL_ORG.bigsscode, routeId: GENERAL_ORG.routeId, displayName: GENERAL_ORG.displayName },
  { bigsscode: demoCustomer_ORG.bigsscode, routeId: demoCustomer_ORG.routeId, displayName: demoCustomer_ORG.displayName },
]

/** `/factories/{bigsscode}/workshops?paramGroupCode=` 车间发现（含 ssCodes 全量线体清单）。 */
export function buildControlCenterMockWorkshops(
  bigsscode: string,
  paramGroupCode: string,
): Array<{ segcode: string; paramCode: string; processName: string; ssCodes: string }> {
  const mode: ControlCenterMockMode =
    bigsscode.toUpperCase() === demoCustomer_ORG.bigsscode.toUpperCase() ? 'demoCustomer' : 'general'
  const org = CONTROL_CENTER_ORGS[mode]
  const ssCodes =
    mode === 'demoCustomer' ? demoCustomer_PARAM_GROUP_SS_CODES : GENERAL_PARAM_GROUP_SS_CODES
  void paramGroupCode
  return [
    {
      segcode: org.segcode,
      paramCode: org.paramCode,
      processName: org.processName,
      ssCodes: ssCodes.join(','),
    },
  ]
}

function mockSourceUpdatedAt(): string {
  const now = new Date()
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}T${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}+08:00`
}

/**
 * 构造某个 paramGroupCode 的 CONTROL_CENTER_GENERAL 快照。
 *
 * 形状与真实后端一致：`components.controlCenter.lines[]` + `projectUphSummary[]`，
 * 由 `fetchCentralControlSnapshot` 解释（映射/排序/阈值都在生产代码里）。
 */
export function buildControlCenterMockSnapshot(routeId: string): Record<string, unknown> {
  const mode: ControlCenterMockMode = routeId.includes('demoCustomer') ? 'demoCustomer' : 'general'
  const lines = mode === 'demoCustomer' ? demoCustomer_LINES : GENERAL_LINES
  const projects = mode === 'demoCustomer' ? demoCustomer_PROJECTS : GENERAL_PROJECTS

  const totalTarget = lines.reduce((sum, line) => sum + line.hourTarget, 0)
  const totalOutput = lines.reduce((sum, line) => sum + line.outputCounts, 0)
  const totalInput = lines.reduce((sum, line) => sum + (line.inputCounts ?? line.outputCounts), 0)
  const openLineCount = lines.filter(
    (line) => (line.inputCounts ?? 0) > 0 || line.outputCounts > 0,
  ).length

  return {
    shiftLabel: `${mockSourceUpdatedAt().slice(0, 10)} 白班 ${new Date().toTimeString().slice(0, 8)}`,
    sourceUpdatedAt: mockSourceUpdatedAt(),
    sourceUpdatedAtEstimated: false,
    components: {
      controlCenter: {
        lines: lines.map((line) => {
          const hasData = (line.hasData ?? ((line.inputCounts ?? 0) > 0 || line.outputCounts > 0))
          return {
            sscode: line.sscode,
            hourTarget: line.hourTarget,
            ...(line.inputCounts !== undefined ? { inputCounts: line.inputCounts } : {}),
            outputCounts: line.outputCounts,
            projectCode: line.projectCode,
            projectTag: line.projectTag,
            uph: line.uph,
            ...(line.processSectionName ? { processSectionName: line.processSectionName } : {}),
            ...(line.py !== undefined ? { py: line.py } : {}),
            ...(line.fpy !== undefined ? { fpy: line.fpy } : {}),
            ...(line.defectCount !== undefined ? { defectCount: line.defectCount } : {}),
            ...(line.sevenDayDefectWip !== undefined ? { sevenDayDefectWip: line.sevenDayDefectWip } : {}),
            hasData,
          }
        }),
        projectUphSummary: projects.map((project) => ({
          projectCode: project.projectCode,
          sscodeQty: project.sscodeQty,
          uph: project.uph,
        })),
        kpis: {
          planTarget: totalTarget,
          totalOutput,
          totalInput,
          openLineCount,
          achievementRate: totalTarget > 0 ? Number((totalOutput / totalTarget).toFixed(4)) : 0,
        },
      },
    },
  }
}

export function findControlCenterMockRoute(routeId: string): Record<string, unknown> | undefined {
  return CONTROL_CENTER_MOCK_ROUTES.find((route) => route.routeId === routeId)
}
