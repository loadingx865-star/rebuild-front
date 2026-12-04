import { adaptKbn01SnapshotToSmtProduction, createSmtQueryKey, normalizeSmtProductionQuery, resolveSmtProductionHeaderUpdatedAt } from '../src/api/smtProduction.ts'
import { resolveGeneralCumulativeHourTarget, resolveHmiCumulativeHourTarget } from '../src/utils/smtShift.ts'
import type { Kbn01LineDashboardSnapshot, Kbn01RouteOption } from '../src/types/kbn01.ts'
import type { SmtProductionQuery } from '../src/types/smtProduction.ts'

function assert(condition: unknown, message: string) {
  if (!condition) throw new Error(message)
}

const snapshot: Kbn01LineDashboardSnapshot = {
  generatedAt: '2026-08-24T09:30:00+08:00',
  components: {
    workOrderSnapshot: {
      moCode: 'MO-1',
      bizDate: '2026-08-24',
      projectCode: 'A971',
      itemName: 'LONG-ITEM-NAME',
      todayTarget: 3600,
      correctedDayOutputQty: 1200,
      lineTotalInputQty: 1300,
      standardOutputPerHour: 360,
      shiftCode: 'S3_A',
      dayFpyPct: 98.5,
      dayPyPct: 98.1,
      dayFpyTarget: 97.6,
      dayPyTarget: 96,
      moDetails: [
        {
          moCode: 'MO-1',
          workOrderPlanQty: 5000,
          sourceMoInputQty: 1300,
          totalOutputQty: 1200,
          sourceMoActualQty: 1180,
        },
        {
          moCode: 'MO-2',
          workOrderPlanQty: 2000,
          sourceMoInputQty: 400,
          totalOutputQty: 350,
          sourceMoActualQty: 340,
        },
      ],
      people: [],
    },
    processMetrics: {
      rows: [
        {
          opcode: 'GATEKEEPER',
          opDescription: '镭雕',
          correctedStageQty: 1209,
          sourceStageQty: 1209,
          delayQty: 10,
          capacityInputQty: 1209,
          capacityOutputQty: 1200,
          fpyTarget: 99,
          dayFpyPct: 98.5,
          pyTarget: 99.5,
          dayPyPct: 98.1,
        },
      ],
      yieldRows: [
        {
          opcode: 'GATEKEEPER',
          capacityInputQty: 1209,
          capacityOutputQty: 1200,
          fpyTarget: 99,
          dayFpyPct: 98.5,
          pyTarget: 99.5,
          dayPyPct: 98.1,
        },
      ],
    },
    hourlyTrend: {
      rows: [
        {
          hourSlot: '8.00.00',
          timeBeginHhmmss: 80000,
          shiftDay: 20260824,
          hourTarget: 600,
          targetRatio: 0.5,
          generalHourMinutes: 60,
          cumulativeTotalTarget: 360,
          inputQty: 100,
          correctedOutputQty: 90,
        },
        {
          hourSlot: '9.00.00',
          timeBeginHhmmss: 90000,
          shiftDay: 20260824,
          hourTarget: 800,
          targetRatio: 1,
          generalHourMinutes: 30,
          cumulativeTotalTarget: 720,
          inputQty: 110,
          correctedOutputQty: 100,
        },
      ],
    },
    defectRanking: { rows: [] },
    esdStatus: { available: false, availabilityReason: 'NOT_APPLICABLE' },
  },
}

const response = adaptKbn01SnapshotToSmtProduction(
  {
    customer: 'OV',
    processSection: '包装',
    line: '33PL5',
    mode: '正常',
    date: '2026-08-20',
    routeId: 'kbn01-hz-mes3hzb~PK~33PL5~BZKanBan',
  },
  {
    routeId: 'kbn01-hz-mes3hzb~PK~33PL5~BZKanBan',
    factoryCode: 'HZ',
    bigsscode: 'LCT_MES3HZB',
    paramAlias: '33PL5',
    segcode: 'PK',
    sscode: '33PL5',
    kanbanType: 'BZ',
    esdApplicable: false,
  },
  snapshot,
)

assert(response.regions.a1.totalInput === 210, '通用表头投入应使用当班小时汇总')
assert(response.regions.a1.actualOutput === 190, '通用表头产出应使用当班小时汇总')
assert(response.regions.a1.totalDifference === -3410, '通用总差异应为当班小时产出减日目标')
assert(response.regions.a1.currentTarget === 360, '通用当前目标应按标准 UPH、时段比例和源端 HourMinutes 折算')
assert(response.regions.a1.currentDifference === -170, '通用当前差异应使用同一当班小时产出')
assert(response.regions.a1.currentAchievementRate === 190 / 210, '通用达成率分母应为当班小时投入')
assert(response.regions.a2.date === '2026-08-24', '通用应显示真实当班业务日期，不能用旧 URL 日期标记当前数据')
assert(response.regions.a2.model === 'A971', '机型兜底：无 customerProjectName / productConfig 时应回落 projectCode')
assert(response.regions.a3.rows.length === 2, '工单明细应来自 moDetails')
const boardFilteredEmptySnapshot = {
  ...snapshot,
  components: {
    ...snapshot.components!,
    workOrderSnapshot: {
      ...snapshot.components!.workOrderSnapshot,
      moDetails: [],
    },
  },
} as Kbn01LineDashboardSnapshot
const boardFilteredEmptyResponse = adaptKbn01SnapshotToSmtProduction(
  {
    customer: 'OV',
    processSection: '包装',
    line: '33PL5',
    mode: '正常',
    date: '2026-08-20',
    routeId: 'kbn01-hz-mes3hzb~PK~33PL5~BZKanBan',
  },
  {
    routeId: 'kbn01-hz-mes3hzb~PK~33PL5~BZKanBan',
    factoryCode: 'HZ',
    bigsscode: 'LCT_MES3HZB',
    paramAlias: '33PL5',
    segcode: 'PK',
    sscode: '33PL5',
    kanbanType: 'BZ',
    esdApplicable: false,
  },
  boardFilteredEmptySnapshot,
)
assert(
  boardFilteredEmptyResponse.regions.a3.rows.length === 0,
  '主板/小板过滤后无工单时不得回退为当前工单单行',
)
const noCurrentMoSnapshot = {
  ...snapshot,
  components: {
    ...snapshot.components!,
    workOrderSnapshot: {
      ...snapshot.components!.workOrderSnapshot,
      moCode: '',
      moDetails: snapshot.components!.workOrderSnapshot.moDetails,
    },
  },
} as Kbn01LineDashboardSnapshot
const noCurrentMoResponse = adaptKbn01SnapshotToSmtProduction(
  {
    customer: 'OV',
    processSection: '包装',
    line: '33PL5',
    mode: '正常',
    date: '2026-08-20',
    routeId: 'kbn01-hz-mes3hzb~PK~33PL5~BZKanBan',
  },
  {
    routeId: 'kbn01-hz-mes3hzb~PK~33PL5~BZKanBan',
    factoryCode: 'HZ',
    bigsscode: 'LCT_MES3HZB',
    paramAlias: '33PL5',
    segcode: 'PK',
    sscode: '33PL5',
    kanbanType: 'BZ',
    esdApplicable: false,
  },
  noCurrentMoSnapshot,
)
assert(noCurrentMoResponse.regions.a3.rows.length === 0,
  '当前班次无工单时工单表应为空，对齐 C# mocodeOK=no 不加载列表')
assert(response.regions.a6.variant === 'WIP' && response.regions.a6.rows[0]?.station === 'GATEKEEPER', 'WIP 站位应显示 OPCODE')
assert(response.regions.a6.rows[0]?.input === 1209, 'WIP 投入应使用 correctedStageQty')
assert(response.regions.a8.rows[0]?.station === 'GATEKEEPER', '良率表应使用 yieldRows 的 OPCODE')
assert(response.regions.a7.points.every((point) => point.shift === 'DAY'), '白班时段应映射 DAY 班次')
assert(response.regions.a7.points[0]?.target === 180, '通用小时目标应为标准 UPH × TARGETRATIO，不能借用 HMI 排产目标')
assert(response.regions.a7.totals.input === 210, '累计投入应为小时投入之和')
assert(response.regions.a7.totals.output === 190, '累计产出应为小时产出之和')
assert(
  response.regions.a7.totals.output !== null
    && response.regions.a7.totals.input !== null
    && Math.floor((response.regions.a7.totals.output / response.regions.a7.totals.input) * 10_000) / 100 === 90.47,
  '累计达成率应为累计产出除以累计投入',
)
assert(response.regions.a8.rows[0]?.fpy === 98.5, 'FPY 应优先 dayFpyPct')
assert(
  response.regions.a9.variant === 'DUAL_TOP3'
    && response.regions.a9.firstPassYieldTarget === 97.6
    && response.regions.a9.finalYieldTarget === 96,
  'A9 圆环目标应来自 workOrderSnapshot.dayFpyTarget/dayPyTarget',
)

assert(
  resolveSmtProductionHeaderUpdatedAt({
    ...response,
    snapshotGeneratedAt: '2026-08-24T11:05:00+08:00',
    sourceUpdatedAt: '2026-08-24T10:58:00+08:00',
  }) === '2026-08-24T11:05:00+08:00',
  '页眉加载时间应优先较新的 snapshotGeneratedAt',
)

assert(
  resolveSmtProductionHeaderUpdatedAt({
    ...response,
    snapshotGeneratedAt: '2026-08-24T11:00:00+08:00',
    sourceUpdatedAt: '2026-08-24T11:05:00+08:00',
    sourceUpdatedAtEstimated: false,
  }) === '2026-08-24T11:05:00+08:00',
  '源更新时间更新时应展示 sourceUpdatedAt',
)

// General and HMI must remain distinct even with the same customer and authorized route.
const centralRoute: Kbn01RouteOption = {
  routeId: 'kbn01-hz-mes3hzb~PK~33PL5~BZKanBan',
  factoryCode: 'HZ',
  bigsscode: 'LCT_MES3HZB',
  paramAlias: '33PL5',
  segcode: 'PK',
  sscode: '33PL5',
  kanbanType: 'BZ',
  esdApplicable: false,
}
const centralQuery: SmtProductionQuery = {
  customer: '示例客户',
  processSection: '包装',
  line: '33PL5',
  mode: '正常',
  date: '2026-08-24',
  routeId: 'kbn01-hz-mes3hzb~PK~33PL5~BZKanBan',
}
const modelSnapshot = (patch: Record<string, unknown>): Kbn01LineDashboardSnapshot => ({
  ...snapshot,
  components: {
    ...snapshot.components,
    workOrderSnapshot: {
      ...snapshot.components?.workOrderSnapshot,
      ...patch,
    },
  },
}) as Kbn01LineDashboardSnapshot

const preferredGeneralModel = adaptKbn01SnapshotToSmtProduction(
  centralQuery,
  centralRoute,
  modelSnapshot({
    generalModelName: 'General,FullAlias',
    customerProjectName: 'Judy-AL60C',
    productConfig: 'M498,',
    projectCode: 'M498',
    itemName: 'DHI_M498_D01_主板',
  }),
)
assert(
  preferredGeneralModel.regions.a2.model === 'Judy-AL60C',
  '通用优先客户维护机型',
)

const fallbackToProductConfig = adaptKbn01SnapshotToSmtProduction(
  centralQuery,
  centralRoute,
  modelSnapshot({ customerProjectName: '', productConfig: 'M498,', projectCode: 'M498' }),
)
assert(
  fallbackToProductConfig.regions.a2.model === 'M498',
  '旧 API 兼容：未提供 generalModelName 时用产品别名，仍不借用 CUSTOMERMODEL',
)

const fallbackGeneralModel = adaptKbn01SnapshotToSmtProduction(
  centralQuery, centralRoute,
  modelSnapshot({ customerProjectName: ' ', generalModelName: 'General,FullAlias', projectCode: 'M498' }),
)
assert(fallbackGeneralModel.regions.a2.model === 'General,FullAlias', '未维护客户机型时保留完整通用机型')

const emptyGeneralModel = adaptKbn01SnapshotToSmtProduction(
  centralQuery, centralRoute,
  modelSnapshot({ customerProjectName: '', generalModelName: '', projectCode: 'M498' }),
)
assert(emptyGeneralModel.regions.a2.model === 'M498', '客户和通用维护均为空时使用后端已解析项目码')

const noResolvedModel = adaptKbn01SnapshotToSmtProduction(
  centralQuery, centralRoute,
  modelSnapshot({ customerProjectName: '', generalModelName: '', projectCode: '',
    productConfig: 'OLD_ALIAS,', longcheerModel: 'DHI_M498_D01_主板' }),
)
assert(noResolvedModel.regions.a2.model === '', '无可信项目码时保持空，不借旧别名或原始MAT_PROJECT复合串造机型')

const explicitEmptyAlias = adaptKbn01SnapshotToSmtProduction(
  centralQuery, centralRoute,
  modelSnapshot({ customerProjectName: ' ', generalModelName: ' ', productConfig: 'OLD_ALIAS,', projectCode: 'M498' }),
)
assert(explicitEmptyAlias.regions.a2.model === 'M498', '显式空新字段不重新启用旧API产品别名')

const hmiQuery = { ...centralQuery, lineBoardVariant: 'HMI' } as SmtProductionQuery

// 圆环目标：0 是有效目标，通用与 HMI 都不能在接口适配时丢成 null（HMI 于 2026-11-03 按用户
// 「环形图数值为 0 就显示 0%，不要显示成 -」的要求与通用拉齐）；缺失/非法值仍不补零。
for (const [value, expectedGeneral, expectedHmi] of [
  [0, 0, 0],
  [97.6, 97.6, 97.6],
  [undefined, null, null],
  [null, null, null],
  [Number.NaN, null, null],
  [Number.POSITIVE_INFINITY, null, null],
  [-1, null, null],
] as const) {
  const targetSnapshot = modelSnapshot({ dayFpyTarget: value, dayPyTarget: value })
  for (const [query, expected] of [[centralQuery, expectedGeneral], [hmiQuery, expectedHmi]] as const) {
    const a9 = adaptKbn01SnapshotToSmtProduction(query, centralRoute, targetSnapshot).regions.a9
    assert(a9.variant === 'DUAL_TOP3', '目标值回归应保留双环形图')
    if (a9.variant === 'DUAL_TOP3') {
      assert(a9.firstPassYieldTarget === expected && a9.finalYieldTarget === expected,
        `${query.lineBoardVariant ?? 'GENERAL'} 环形图目标 ${String(value)} 应保留为 ${String(expected)}`)
    }
  }
}

const independentDailyTarget = modelSnapshot({ generalTodayTarget: 4321 })
const generalDailyTarget = adaptKbn01SnapshotToSmtProduction(centralQuery, centralRoute, independentDailyTarget)
assert(generalDailyTarget.regions.a1.totalDifference === 190 - 4321, '通用日差异必须使用独立班计划总量')
assert(generalDailyTarget.baseline.dailyTarget === 4321, '通用目标卡与差异必须使用相同独立日总量')
const hmiDailyTarget = adaptKbn01SnapshotToSmtProduction(hmiQuery, centralRoute, independentDailyTarget)
assert(hmiDailyTarget.baseline.dailyTarget === 3600 && hmiDailyTarget.regions.a1.totalDifference === -2400,
  '独立通用目标不能改动 HMI 日目标及差异')
const zeroDailyTarget = adaptKbn01SnapshotToSmtProduction(centralQuery, centralRoute,
  modelSnapshot({ generalTodayTarget: 0 }))
assert(zeroDailyTarget.baseline.dailyTarget === 0 && zeroDailyTarget.regions.a1.totalDifference === 190,
  '合法零计划必须保留，不能回落到旧目标')
const missingDailyTarget = adaptKbn01SnapshotToSmtProduction(centralQuery, centralRoute,
  modelSnapshot({ generalTodayTarget: null }))
assert(missingDailyTarget.baseline.dailyTarget === 3600, '旧响应或未声明计划保留原目标兼容值')
const hmi = adaptKbn01SnapshotToSmtProduction(hmiQuery, centralRoute, modelSnapshot({
  generalModelName: 'General,FullAlias', customerProjectName: 'Judy-AL60C', productConfig: 'M498,',
}))
assert(hmi.regions.a2.model === 'Judy-AL60C', 'HMI 仍保留已确认的客户机型优先规则')
assert(hmi.regions.a1.totalDifference === -2400 && hmi.regions.a1.totalInput === 1300, 'HMI 原表头数据映射保持')
assert(hmi.regions.a7.points[0]?.target === 600 && hmi.regions.a1.currentTarget === 1000, 'HMI 仍使用原排产目标及折算')
assert(hmi.regions.a1.currentAchievementRate === 190 / 1000, 'HMI 达成率仍用当前累计目标作分母')
assert(createSmtQueryKey(normalizeSmtProductionQuery(centralQuery)) !== createSmtQueryKey(normalizeSmtProductionQuery(hmiQuery)), '同客户同路由的通用与 HMI 转换结果不能共享缓存键')

// C# XMKBDal.getAttendanceCount: HMI 实际出勤 = 普通岗位(SHENFEN=1) + 关键岗位(SHENFEN=3)。
const attendanceSnapshot = {
  ...snapshot,
  components: {
    ...snapshot.components,
    workOrderSnapshot: {
      ...snapshot.components?.workOrderSnapshot,
      standardPeople: 23,
      attendancePeople: 16,
    },
    positionHeadcounts: {
      rows: [
        { positionName: 'CCD组电池盖', actualAttendance: 2, standardHeadcount: 2 },
        { positionName: '前摄组装', actualAttendance: 1, standardHeadcount: 1 },
        { positionName: '理同轴线', actualAttendance: 1, standardHeadcount: 1 },
        { positionName: '组电池', actualAttendance: 1, standardHeadcount: 1 },
        { positionName: '组装外观检查', actualAttendance: 2, standardHeadcount: 2 },
      ],
    },
  },
} as Kbn01LineDashboardSnapshot
const hmiAttendance = adaptKbn01SnapshotToSmtProduction(hmiQuery, centralRoute, attendanceSnapshot)
assert(hmiAttendance.regions.a5.attendance === 23, 'HMI 出勤应为普通岗位 16 + 关键岗位 7 = 23')
assert(hmiAttendance.regions.a5.shortage === 0 && hmiAttendance.regions.a5.ratio === 1,
  'HMI 缺勤/出勤率应按普通+关键岗位合计的 23 计算')
assert(hmiAttendance.baseline.attendance === 23 && hmiAttendance.baseline.attendanceShortage === 0,
  'HMI baseline 出勤与缺勤必须使用同一合计口径')
const generalAttendance = adaptKbn01SnapshotToSmtProduction(centralQuery, centralRoute, attendanceSnapshot)
assert(generalAttendance.regions.a5.attendance === 16 && generalAttendance.regions.a5.shortage === -7,
  '通用看板出勤仍保持 DalKanBan.GetAttendancePlan 的 SHENFEN=1 口径')

// HMI 对应 C# XMKB 页面，当班目标/出勤/标准人数均取快照计算值；
// 老链接遗留在 URL 上的展示参数不得覆盖它们。
const legacyHmiOverrides = {
  ...hmiQuery, attendance: 25, attendanceStandard: 24, dailyTarget: 3500, hourlyStandardOutput: 350,
} as SmtProductionQuery
const hmiWithLegacyOverrides = adaptKbn01SnapshotToSmtProduction(hmiQuery, centralRoute, attendanceSnapshot)
const hmiIgnoringOverrides = adaptKbn01SnapshotToSmtProduction(legacyHmiOverrides, centralRoute, attendanceSnapshot)
assert(hmiIgnoringOverrides.regions.a1.dailyTarget === 3600,
  'HMI 当班目标必须使用快照目标，不能被 URL 的旧默认值覆盖')
assert(hmiIgnoringOverrides.regions.a5.standard === 23 && hmiIgnoringOverrides.regions.a5.attendance === 23,
  'HMI 标准/实际出勤必须使用快照与岗位合计，不能被 URL 的旧默认值覆盖')
assert(hmiIgnoringOverrides.regions.a1.hourlyStandardOutput === 360,
  'HMI 每小时标准产出必须使用快照值')
assert(hmiIgnoringOverrides.regions.a1.dailyTarget === hmiWithLegacyOverrides.regions.a1.dailyTarget
  && hmiIgnoringOverrides.regions.a5.standard === hmiWithLegacyOverrides.regions.a5.standard,
  'HMI 带旧链接参数与不带参数的数据必须一致')
const generalWithOverrides = adaptKbn01SnapshotToSmtProduction(
  { ...centralQuery, attendance: 25, attendanceStandard: 24, dailyTarget: 3500, hourlyStandardOutput: 350 } as SmtProductionQuery,
  centralRoute, attendanceSnapshot)
assert(generalWithOverrides.regions.a1.dailyTarget === 3500 && generalWithOverrides.regions.a5.standard === 24,
  '通用线体看板仍保留手动展示参数覆盖')

// HMI 的标准人数优先来自时钟项目；旧快照无此字段时保留现有回退，0 是有效值。
for (const standardPeople of [30, 0]) {
  const withProjectStandard = {
    ...attendanceSnapshot,
    components: {
      ...attendanceSnapshot.components,
      positionHeadcounts: { ...attendanceSnapshot.components!.positionHeadcounts, standardPeople },
    },
  }
  const mappedHmi = adaptKbn01SnapshotToSmtProduction(hmiQuery, centralRoute, withProjectStandard)
  const mappedGeneral = adaptKbn01SnapshotToSmtProduction(centralQuery, centralRoute, withProjectStandard)
  assert(mappedHmi.regions.a5.standard === standardPeople && mappedHmi.baseline.attendanceStd === standardPeople,
    'HMI 卡片和基线共用 positionHeadcounts.standardPeople，包括显式零值')
  assert(mappedHmi.regions.a5.shortage === 23 - standardPeople,
    'HMI 差异随标准人数一并更新')
  assert(mappedGeneral.regions.a5.standard === 23, '通用仍取 workOrderSnapshot.standardPeople')
}
for (const useYieldRows of [true, false]) {
  const rows = [{ opcode: 'LATE', opSequence: 20 }, { opcode: 'EARLY', opSequence: 10 }]
  const sequencedSnapshot = { ...snapshot, components: { ...snapshot.components,
    processMetrics: { rows, yieldRows: useYieldRows ? rows : [] } } }
  const mapped = adaptKbn01SnapshotToSmtProduction(centralQuery, centralRoute, sequencedSnapshot)
  assert(mapped.regions.a8.rows[0]?.opSequence === 20 && mapped.regions.a8.rows[1]?.opSequence === 10,
    '主工序及良率工序映射均保留接口序号，由展示层排序')
}

// C# GetProOutByHourTarget: 当前小时按 `(int)已过分钟/10` 向下取整，不能向上取整。
const hmiTargetRows = [
  { timeBeginHhmmss: 80000, hourTarget: 600 },
  { timeBeginHhmmss: 90000, hourTarget: 800 },
]
assert(resolveHmiCumulativeHourTarget(hmiTargetRows, new Date(2026, 7, 24, 9, 29, 0), 3600) === 866,
  'HMI 累计目标在 09:29 应为 600 + int(800*2/6) = 866，而非向上取整的 1000')
assert(resolveHmiCumulativeHourTarget(hmiTargetRows, new Date(2026, 7, 24, 9, 30, 0), 3600) === 1000,
  'HMI 累计目标在整十分钟 09:30 应为 1000')
assert(resolveHmiCumulativeHourTarget(hmiTargetRows, new Date(2026, 7, 24, 9, 30, 0), 0) === 0,
  'HMI 日目标为 0 时累计目标必须按 C# 封顶为 0')

const smt = adaptKbn01SnapshotToSmtProduction(
  { ...centralQuery, processSection: 'SMT', line: '23S10' },
  { ...centralRoute, sscode: '23S10', kanbanType: 'SMT' },
  snapshot,
)
assert(smt.regions.a7.points[0]?.target === 600 && smt.regions.a1.actualOutput === 1200,
  'D5 的 ZZ/BZ/EC/TH 小时块不能擅自套到另有口径的 SMT')

const zeroOutput = {
  ...snapshot,
  components: { ...snapshot.components, hourlyTrend: {
    rows: snapshot.components!.hourlyTrend!.rows!.map((row) => ({ ...row, inputQty: 0, correctedOutputQty: 0 })),
  } },
} as Kbn01LineDashboardSnapshot
const zeroGeneral = adaptKbn01SnapshotToSmtProduction(centralQuery, centralRoute, zeroOutput)
assert(zeroGeneral.regions.a1.currentOutput === 0 && zeroGeneral.regions.a1.actualOutput === 0, '当班零产出不能回退到工单非零产出')
assert(zeroGeneral.regions.a1.currentAchievementRate === 0, 'C# 通用在投入为零时显示零达成率')

const delayedSnapshot = { ...snapshot, generatedAt: '2026-08-24T10:00:01+08:00' }
assert(adaptKbn01SnapshotToSmtProduction(centralQuery, centralRoute, delayedSnapshot).regions.a1.currentTarget === 360, '源端 HourMinutes 必须优先于较晚的快照生成时间')
assert(resolveGeneralCumulativeHourTarget([{ timeBeginHhmmss: 90000, timeEndHhmmss: 100000, hourTarget: 360 }], '2026-08-24T09:30:59+08:00') === 180, '旧 API 折算也应先截断为 C# 整数分钟')
assert(resolveGeneralCumulativeHourTarget([{ timeBeginHhmmss: 90000, timeEndHhmmss: 100000, hourTarget: 360 }], '2026-08-24T10:01:00+08:00') === 0, '未命中源时段时 HourMinutes 默认零')
const missingRatio = {
  ...snapshot,
  components: { ...snapshot.components, hourlyTrend: { rows: [{ ...snapshot.components!.hourlyTrend!.rows![0], targetRatio: undefined }] } },
} as Kbn01LineDashboardSnapshot
assert(adaptKbn01SnapshotToSmtProduction(centralQuery, centralRoute, missingRatio).regions.a1.currentTarget === null, '比例缺失不能用 HMI 目标静默补值')
assert(adaptKbn01SnapshotToSmtProduction(centralQuery, centralRoute, missingRatio).regions.a7.totals.target === null, '缺失目标比例不能显示部分目标合计')

const fractionalRatio = {
  ...snapshot,
  components: { ...snapshot.components, hourlyTrend: { rows: [{ ...snapshot.components!.hourlyTrend!.rows![0], targetRatio: 0.125 }] } },
} as Kbn01LineDashboardSnapshot
assert(adaptKbn01SnapshotToSmtProduction(centralQuery, centralRoute, fractionalRatio).regions.a7.points[0]?.target === 47,
  'C# toDecimal 先把 0.125 四舍五入为 0.13，再计算 360×0.13 的整小时目标')

const sourceOrderSnapshot = {
  ...snapshot,
  components: { ...snapshot.components, hourlyTrend: {
    rows: snapshot.components!.hourlyTrend!.rows!.map((row, index) => ({ ...row, generalHourOrder: 1 - index })),
  } },
} as Kbn01LineDashboardSnapshot
const sourceOrderedGeneral = adaptKbn01SnapshotToSmtProduction(centralQuery, centralRoute, sourceOrderSnapshot)
const clockOrderedHmi = adaptKbn01SnapshotToSmtProduction(hmiQuery, centralRoute, sourceOrderSnapshot)
assert(sourceOrderedGeneral.regions.a7.points[0]?.hour === '9.00.00', '通用小时块必须按源 TBLTP.TPSEQ 的捕获顺序排序')
assert(sourceOrderedGeneral.regions.a7.points[0]?.input === 110, '时段排序必须保留该时段的投入/产出配对')
assert(clockOrderedHmi.regions.a7.points[0]?.hour === '8.00.00', 'HMI 原时段顺序保持')
assert(sourceOrderSnapshot.components!.hourlyTrend!.rows![0]?.hourSlot === '8.00.00', '通用排序不能修改 HMI 共用的原快照')

const personnelAndCapacitySnapshot = {
  ...snapshot,
  components: {
    ...snapshot.components,
    workOrderSnapshot: {
      ...snapshot.components!.workOrderSnapshot,
      generalPeople: [
        { role: '组长', userCode: 'CLOCKED_LEADER' },
        { role: 'ME', userCode: '' },
        { role: 'IPQC', userCode: 'CLOCKED_QUALITY' },
        { role: 'PE', userCode: '' },
      ],
      people: [
        { role: 'ME', userCode: '' },
        { role: 'ME', userCode: 'ENGINEER' },
        { role: 'TEAMLEADER', userCode: 'LEADER' },
        { role: 'IPQC', userCode: 'QUALITY' },
        { role: 'PE', userCode: 'PROCESS' },
        { role: 'OPERATOR', userCode: 'OTHER' },
      ],
    },
    processMetrics: {
      rows: [],
      yieldRows: [
        { opcode: 'Z_OP', capacityInputQty: 17, capacityOutputQty: 11 },
        { opcode: 'A_OP', capacityInputQty: 3, capacityOutputQty: 2 },
      ],
      capacityRows: [
        { opcode: 'A_OP', capacityInputQty: 3, capacityOutputQty: 2 },
        { opcode: 'Z_OP', capacityInputQty: 17, capacityOutputQty: 11 },
      ],
    },
  },
} as Kbn01LineDashboardSnapshot
const unmodifiedSnapshot = JSON.stringify(personnelAndCapacitySnapshot)
const generalCards = adaptKbn01SnapshotToSmtProduction(centralQuery, centralRoute, personnelAndCapacitySnapshot)
const hmiCards = adaptKbn01SnapshotToSmtProduction(hmiQuery, centralRoute, personnelAndCapacitySnapshot)
assert(generalCards.regions.a4.rows.map((row) => row.position).join() === '组长,ME,IPQC,PE',
  '通用保留四个固定角色，旧快照重复ME和非卡片岗位不能增加卡片')
assert(generalCards.regions.a4.rows.map((row) => row.employeeId).join() === 'CLOCKED_LEADER,,CLOCKED_QUALITY,',
  '通用只显示 generalPeople 当班打卡身份，未打卡不借 HMI 登记兜底')
assert(hmiCards.regions.a4.rows.length === 6 && hmiCards.regions.a4.rows[5]?.position === 'OPERATOR',
  '通用角色归一不能改变HMI已有人员映射')
assert(hmiCards.regions.a4.rows[1]?.employeeId === 'ENGINEER',
  'HMI仍使用 people 原有身份，不误用通用打卡四槽')
const withoutGeneralPeople = {
  ...personnelAndCapacitySnapshot,
  components: {
    ...personnelAndCapacitySnapshot.components,
    workOrderSnapshot: { ...personnelAndCapacitySnapshot.components!.workOrderSnapshot, generalPeople: undefined },
  },
} as Kbn01LineDashboardSnapshot
const legacyGeneralCards = adaptKbn01SnapshotToSmtProduction(centralQuery, centralRoute, withoutGeneralPeople)
assert(legacyGeneralCards.regions.a4.rows.length === 4
  && legacyGeneralCards.regions.a4.rows.every((row) => !row.employeeId && !row.name && !row.phone),
  '旧快照缺 generalPeople 时保留空四槽，绝不回退 people')
assert(generalCards.regions.a8.capacityRows?.map((row) => `${row.station}:${row.capacityTarget}:${row.capacityActual}`).join()
  === 'A_OP:3:2,Z_OP:17:11', '主要产能按源C#序列保持工站、投入、产出配对')
assert(generalCards.regions.a8.rows.map((row) => row.station).join() === 'Z_OP,A_OP',
  '独立capacityRows不能重排良率表原始序列')
assert(hmiCards.regions.a8.capacityRows?.map((row) => row.station).join() === 'A_OP,Z_OP',
  'HMI保留C# list3产能顺序，供工序序号缺失时回退')
assert(JSON.stringify(personnelAndCapacitySnapshot) === unmodifiedSnapshot, '通用映射不能改写共用的原快照')

const progressiveSnapshot: Kbn01LineDashboardSnapshot = {
  ...snapshot,
  components: {
    ...snapshot.components!,
    esdStatus: { available: false, availabilityReason: 'NOT_YET_COLLECTED', machinePoints: [], channelAlarms: [] },
    environment: { available: false, availabilityReason: 'NOT_YET_COLLECTED' },
  },
}
const progressiveGeneral = adaptKbn01SnapshotToSmtProduction(centralQuery, centralRoute, progressiveSnapshot)
assert(progressiveGeneral.meta.warnings.join('|') === 'ESD 数据待补齐|温湿度数据待补齐',
  '两种未采集状态必须映射为待补齐提示，不能漏掉温湿度或显示原始状态码')
assert(progressiveGeneral.meta.degraded === false, '已有真实主数据的中间版不能变成接口失败的占位结果')
assert(JSON.stringify(progressiveGeneral.regions.a1) === JSON.stringify(
  adaptKbn01SnapshotToSmtProduction(centralQuery, centralRoute, snapshot).regions.a1),
  '未采集ESD和环境不能改变已捕获主数据及目标口径')
const completedSnapshot: Kbn01LineDashboardSnapshot = {
  ...progressiveSnapshot,
  components: {
    ...progressiveSnapshot.components!,
    esdStatus: { available: false, availabilityReason: 'NOT_APPLICABLE' },
    environment: { available: true, availabilityReason: 'AVAILABLE', temperature: 25, humidity: 50 },
  },
}
const completedGeneral = adaptKbn01SnapshotToSmtProduction(centralQuery, centralRoute, completedSnapshot)
assert(completedGeneral.meta.warnings.length === 0, '完整新版本必须移除旧中间版的待补齐提示')
assert(JSON.stringify(progressiveSnapshot.components!.environment)
  === '{"available":false,"availabilityReason":"NOT_YET_COLLECTED"}', '映射不能将未采集数据写成零或完整状态')

const defectSnapshot: Kbn01LineDashboardSnapshot = {
  ...snapshot,
  components: {
    ...snapshot.components!,
    defectRanking: { rows: [
      { rankingType: 'FIRST_PASS', rankNo: 1, failureDescription: 'First', failureQty: 3,
        denominatorInputQty: 1459, failureRatePct: 0.21,
        generalDenominatorInputQty: 3, generalFailureRatePct: 100 },
      { rankingType: 'FINAL_PASS', rankNo: 1, failureDescription: 'Final', failureQty: 1,
        denominatorInputQty: 1459, failureRatePct: 0.07,
        generalDenominatorInputQty: 3, generalFailureRatePct: 33.33 },
    ] },
  },
}
const generalDefects = adaptKbn01SnapshotToSmtProduction(centralQuery, centralRoute, defectSnapshot).regions.a9
const hmiDefects = adaptKbn01SnapshotToSmtProduction(
  { ...centralQuery, lineBoardVariant: 'HMI' }, centralRoute, defectSnapshot,
).regions.a9
assert(generalDefects.variant === 'DUAL_TOP3'
  && generalDefects.firstTop3[0]?.ratio === 100 && generalDefects.finalTop3[0]?.ratio === 33.33,
  'General TOP3 must use the two corrected station denominators')
assert(hmiDefects.variant === 'DUAL_TOP3'
  && hmiDefects.firstTop3[0]?.ratio === 100 && hmiDefects.finalTop3[0]?.ratio === 33.33,
  'HMI TOP3 must use the C# firstOPCodeFPYInput/firstOPCodePYInput station denominators')
defectSnapshot.components!.defectRanking.rows = [
  { rankingType: 'FINAL_PASS', failureQty: 1, failureRatePct: 100, generalFailureRatePct: 0 },
]
const finalOnly = adaptKbn01SnapshotToSmtProduction(centralQuery, centralRoute, defectSnapshot).regions.a9
assert(finalOnly.variant === 'DUAL_TOP3' && finalOnly.firstTop3.length === 0 && finalOnly.finalTop3[0]?.ratio === 0,
  'An empty first-pass group must stay empty and a zero denominator must preserve zero percent')
defectSnapshot.components!.defectRanking.rows = [
  { rankingType: 'FPY', failureQty: 2, failureRatePct: 4 },
]
const firstOnly = adaptKbn01SnapshotToSmtProduction(centralQuery, centralRoute, defectSnapshot).regions.a9
assert(firstOnly.variant === 'DUAL_TOP3' && firstOnly.firstTop3[0]?.ratio === 4 && firstOnly.finalTop3.length === 0,
  'FPY must not match the PY group; older responses retain their existing ratio')

console.log('ok - development checks: general/HMI metrics, TOP3 denominator and group isolation, dates, roles, cache scope and progressive replacement')
