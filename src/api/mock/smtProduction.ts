import { resolveDataProfile, resolveEsdMatrix } from '@/config/smtDataBase'
import { KBN01_PACKAGING_INSPECTION_MOCK, resolveKbn01MockDataProfile } from './data/kbn01'
import { resolveDashboardContext, resolveLineBoardDisplayProfile } from '@/config/smtLayoutProfiles'
import {
  SMT_PRODUCTION_DASHBOARD_CODE,
  SMT_STATION_CHART_DATASETS,
  createSmtSubscriptionKey,
} from '@/config/smtProduction'
import {
  SMT_PRODUCTION_SCHEMA_VERSION,
  type SmtProductionQuery,
  type SmtProductionRegions,
  type SmtProductionResponse,
} from '@/types/smtProduction'

function hashText(value: string): number {
  return [...value].reduce((hash, char) => (hash * 31 + char.charCodeAt(0)) >>> 0, 17)
}

function createTop3(focusDefects: string[], seed: number) {
  const counts = [12 + (seed % 4), 8 + (seed % 3), 5 + (seed % 2)]
  const ratios = [0.38, 0.35, 0.32]
  return counts.map((count, index) => ({
    name: focusDefects[index] ?? `异常${index + 1}`,
    count,
    ratio: Number((ratios[index] + ((seed + index) % 2) * 0.01).toFixed(2)),
  }))
}

function createRegions(
  query: SmtProductionQuery,
  baseline: ReturnType<typeof resolveDataProfile>,
  esdMatrix: ReturnType<typeof resolveEsdMatrix>,
  profile: NonNullable<ReturnType<typeof resolveDashboardContext>>['profile'],
): SmtProductionRegions {
  const seed = hashText(`${query.processSection}:${query.line}:${query.date}`)
  const staffSeed = hashText(`${query.processSection}:${query.line}`)
  const staffBatch = String((staffSeed % 90) + 10)
  const actualOutput = baseline.outputBase
  const achievementRate = Number(((actualOutput / baseline.dailyTarget) * 100).toFixed(2))
  const top3 = createTop3(baseline.focusDefects, seed)
  const finalTop3 = top3.map((item, index) => ({
    ...item,
    count: Math.max(1, Math.round(item.count * (0.55 - index * 0.06))),
    ratio: Number((item.ratio * (0.55 - index * 0.06)).toFixed(2)),
  }))
  const businessHours = Array.from({ length: 24 }, (_, index) => (8 + index) % 24)
  const hourlyPoints = businessHours.map((hour, index) => {
    const output = Math.max(0, Math.round(baseline.hourlyStd * (0.86 + ((seed + index * 7) % 18) / 100)))
    return {
      hour: `${String(hour).padStart(2, '0')}:00`,
      businessHour: index,
      shift: hour >= 8 && hour < 20 ? ('DAY' as const) : ('NIGHT' as const),
      target: baseline.hourlyStd,
      input: output + 28 + ((seed + index * 5) % 22),
      output,
    }
  })
  const a6: SmtProductionRegions['a6'] =
    profile.a6 === 'WIP'
      ? {
          variant: 'WIP',
          rows: [
            { station: 'PCB_INPUTA', input: 572, wip: 0 },
            { station: 'SPI_A', input: 577, wip: 0 },
            { station: 'AOI1_A', input: 583, wip: 0 },
            { station: 'AOI2_A', input: 580, wip: 3 },
            { station: 'PCB_INPUTB', input: 562, wip: 18 },
            { station: 'SPI_B', input: 557, wip: 5 },
            { station: 'AOI1_B', input: 541, wip: 16 },
            { station: 'AOI2_B', input: 521, wip: 20 },
            { station: '贴片机03', input: 508, wip: 12 },
            { station: '贴片机04', input: 496, wip: 8 },
            { station: '回流焊02', input: 482, wip: 6 },
            { station: 'AOI3_A', input: 468, wip: 14 },
          ],
        }
      : {
          variant: 'STAFF',
          rows: [
            { positionName: 'CCD组电池盒', actualAttendance: 2, standardHeadcount: 2 },
            { positionName: '前摄组装', actualAttendance: 1, standardHeadcount: 1 },
            { positionName: '扣同轴线', actualAttendance: 3, standardHeadcount: 3 },
            { positionName: '扣通用BTB岗位', actualAttendance: 5, standardHeadcount: 5 },
            { positionName: '理同轴线', actualAttendance: 3, standardHeadcount: 3 },
            { positionName: '组电池', actualAttendance: 1, standardHeadcount: 1 },
            { positionName: '组装外观检查', actualAttendance: 2, standardHeadcount: 2 },
            { positionName: '主板功能测试', actualAttendance: 2, standardHeadcount: 3 },
            { positionName: '螺丝锁付', actualAttendance: 3, standardHeadcount: 3 },
            { positionName: '包装检查', actualAttendance: 1, standardHeadcount: 2 },
          ],
        }

  const a9: SmtProductionRegions['a9'] =
    profile.a9 === 'REPAIR'
      ? {
          variant: 'REPAIR',
          rows: [
            {
              repairer: '汇总',
              repairParameterCount: 58,
              inputCount: 20,
              outputCount: 8,
              repairRate: 0,
              monthRepairCount: 93,
              monthReworkCount: 1,
              monthReworkRate: 1.08,
            },
            {
              repairer: '26231042-陆杰锋',
              repairParameterCount: 58,
              inputCount: 20,
              outputCount: 8,
              repairRate: 0,
              monthRepairCount: 93,
              monthReworkCount: 1,
              monthReworkRate: 1.08,
            },
            {
              repairer: '21304333-吴永昌',
              repairParameterCount: 0,
              inputCount: 0,
              outputCount: 0,
              repairRate: 0,
              monthRepairCount: 0,
              monthReworkCount: 0,
              monthReworkRate: 0,
            },
          ],
        }
      : {
          variant: 'DUAL_TOP3',
          firstPassYield: baseline.yieldBase,
          finalYield: baseline.finalYieldBase,
          firstPassYieldTarget: baseline.yieldBase,
          finalYieldTarget: baseline.finalYieldBase,
          firstTop3: top3,
          finalTop3,
        }

  const temperature = baseline.lineBaseline.tempBase
  const humidity = baseline.lineBaseline.humBase
  const a10: SmtProductionRegions['a10'] =
    profile.a10 === 'ESD_ONLY'
      ? { variant: 'ESD_ONLY', esdMatrix }
      : profile.a10 === 'TEMP_HUMID'
        ? { variant: 'TEMP_HUMID', temperature, humidity }
        : { variant: 'FULL', esdMatrix, temperature, humidity }

  return {
    a1: {
      dailyTarget: baseline.dailyTarget,
      hourlyStandardOutput: baseline.hourlyStd,
      totalInput: baseline.dailyTarget + 92,
      actualOutput,
      totalDifference: 92,
      currentTarget: baseline.hourlyStd * 4,
      currentOutput: baseline.hourlyStd * 4 + 364,
      currentDifference: 364,
      currentAchievementRate: 36.4,
      achievementRate,
    },
    a2: {
      line: baseline.line,
      lineLabel: baseline.lineLabel,
      model: query.model || baseline.productModel,
      date: baseline.date,
      mode: baseline.mode,
    },
    a3: {
      rows: (query.lineBoardVariant !== 'HMI' || query.processSection === '组装'
        ? [
            baseline.workOrderNo1,
            baseline.workOrderNo2,
            baseline.workOrderNo3,
            `${baseline.workOrderNo1.replace(/-01$/, '')}-04`,
            `${baseline.workOrderNo1.replace(/-01$/, '')}-05`,
            `${baseline.workOrderNo1.replace(/-01$/, '')}-06`,
            `${baseline.workOrderNo1.replace(/-01$/, '')}-07`,
          ]
        : [baseline.workOrderNo1, baseline.workOrderNo2, baseline.workOrderNo3]
      ).map((workOrderNo, index) => {
        const planned = Math.round(baseline.dailyTarget / (index < 3 ? 3 : 4))
        const output = Math.max(0, Math.round(planned * (0.78 + (index % 4) * 0.06)))
        return {
          workOrderNo,
          product: query.model || baseline.productModel,
          status: (['生产中', '待切换', '已完工'] as const)[index % 3] ?? '已完工',
          planned,
          input: Math.min(planned, output + 35 + (index % 4) * 8),
          output,
          completed: output,
        }
      }),
    },
    a4: {
      rows: [
        {
          position: '组长',
          name: `示例人员A${staffBatch}`,
          phone: '1**********',
          photoUrl: '/assets/staff/leader.png',
          employeeId: `${baseline.cityCode}001`,
          shift: 'DAY',
        },
        {
          position: 'ME',
          name: `示例人员B${staffBatch}`,
          phone: '1**********',
          photoUrl: '/assets/staff/me.png',
          employeeId: `${baseline.cityCode}018`,
          shift: 'DAY',
        },
        {
          position: 'IPQC',
          name: `示例人员C${staffBatch}`,
          phone: '1**********',
          photoUrl: '/assets/staff/ipqc.png',
          employeeId: `${baseline.cityCode}026`,
          shift: 'DAY',
        },
        {
          position: 'PE',
          name: `示例人员D${staffBatch}`,
          phone: '1**********',
          photoUrl: '/assets/staff/pe.png',
          employeeId: `${baseline.cityCode}033`,
          shift: 'DAY',
        },
        {
          position: '组长',
          name: `示例人员E${staffBatch}`,
          phone: '1**********',
          photoUrl: '/assets/staff/leader.png',
          employeeId: `${baseline.cityCode}101`,
          shift: 'NIGHT',
        },
        {
          position: 'ME',
          name: `示例人员F${staffBatch}`,
          phone: '1**********',
          photoUrl: '/assets/staff/me.png',
          employeeId: `${baseline.cityCode}118`,
          shift: 'NIGHT',
        },
        {
          position: 'IPQC',
          name: `示例人员G${staffBatch}`,
          phone: '1**********',
          photoUrl: '/assets/staff/ipqc.png',
          employeeId: `${baseline.cityCode}126`,
          shift: 'NIGHT',
        },
        {
          position: 'PE',
          name: `示例人员H${staffBatch}`,
          phone: '1**********',
          photoUrl: '/assets/staff/pe.png',
          employeeId: `${baseline.cityCode}133`,
          shift: 'NIGHT',
        },
      ],
    },
    a5: {
      standard: baseline.attendanceStd,
      attendance: baseline.attendance,
      shortage: baseline.attendanceShortage,
      ratio: baseline.attendanceRatio,
    },
    a6,
    a7: {
      points: hourlyPoints,
      totals: hourlyPoints.reduce(
        (totals, point) => ({
          input: totals.input + point.input,
          output: totals.output + point.output,
          target: totals.target + point.target,
        }),
        { input: 0, output: 0, target: 0 },
      ),
    },
    a8: {
      // 增加八个模拟工站，方便测试图表和良率表的横向滚动。
      rows: [
        ...SMT_STATION_CHART_DATASETS[profile.a6],
        { station: '测试工站1', capacityRatio: 0.93, fpyOffset: -0.18, finalYieldOffset: -0.12 },
        { station: '测试工站2', capacityRatio: 0.95, fpyOffset: -0.3, finalYieldOffset: -0.2 },
        { station: '测试工站3', capacityRatio: 0.97, fpyOffset: -0.42, finalYieldOffset: -0.28 },
        { station: '测试工站4', capacityRatio: 0.99, fpyOffset: -0.54, finalYieldOffset: -0.36 },
        { station: '测试工站5', capacityRatio: 0.91, fpyOffset: -0.26, finalYieldOffset: -0.18 },
        { station: '测试工站6', capacityRatio: 0.96, fpyOffset: -0.38, finalYieldOffset: -0.24 },
        { station: '测试工站7', capacityRatio: 0.98, fpyOffset: -0.46, finalYieldOffset: -0.32 },
        { station: '测试工站8', capacityRatio: 1.01, fpyOffset: -0.14, finalYieldOffset: -0.08 },
      ].map((definition) => ({
        station: definition.station,
        capacityTarget: baseline.hourlyStd,
        capacityActual: Math.round(baseline.hourlyStd * definition.capacityRatio),
        fpyTarget: Number((baseline.yieldBase - 0.2).toFixed(2)),
        fpy: Number((baseline.yieldBase + definition.fpyOffset).toFixed(2)),
        pyTarget: Number((baseline.finalYieldBase - 0.1).toFixed(2)),
        finalYield: Number((baseline.finalYieldBase + definition.finalYieldOffset).toFixed(2)),
      })),
    },
    a9,
    a10,
  }
}

export function buildMockSmtProductionResponse(
  query: SmtProductionQuery,
  source: SmtProductionResponse['meta']['source'] = 'mock',
  warnings: string[] = [],
): SmtProductionResponse {
  const context = resolveDashboardContext(query)
  if (!context) {
    throw new Error(`[SMT API] 非法制程段 + 线体组合: ${query.processSection} / ${query.line}`)
  }
  const displayProfile = resolveLineBoardDisplayProfile(
    context.profile,
    query.processSection,
    query.a6Variant,
    query.showEsd,
    query.repairStyle,
    query.showEnvironment,
  )

  const baseline = resolveKbn01MockDataProfile(query)
  const esdMatrix = resolveEsdMatrix(query.line)
  const serverTime = new Date().toISOString()
  const inspectionSeed = hashText(`${query.processSection}:${query.line}`)
  const equipmentCount = 24 + (inspectionSeed % 12)
  const inspectedCount = equipmentCount - 2
  const reviewedCount = inspectedCount - 2
  const inspectionCounts = query.line === KBN01_PACKAGING_INSPECTION_MOCK.line
    && query.processSection === KBN01_PACKAGING_INSPECTION_MOCK.processSection
    ? { ...KBN01_PACKAGING_INSPECTION_MOCK.inspectionCounts }
    : { equipmentCount, inspectedCount, reviewedCount, completedCount: reviewedCount - 1 }
  return {
    schemaVersion: SMT_PRODUCTION_SCHEMA_VERSION,
    requestId: `mock-${hashText(`${query.processSection}:${query.line}:${query.date}:${query.mode}`)}`,
    snapshotVersion: Date.now(),
    serverTime,
    context: {
      dashboardCode: SMT_PRODUCTION_DASHBOARD_CODE,
      processSection: context.processSection,
      line: context.line,
      customer: context.customer,
      profile: displayProfile,
      subscriptionKey: createSmtSubscriptionKey(context.customer, context.processSection, context.line),
    },
    query: { ...query },
    baseline,
    regions: createRegions(query, baseline, esdMatrix, displayProfile),
    ...(query.lineBoardVariant !== 'HMI' && query.showDeploymentPoint !== false
      ? {
          inspection: {
            state: 'ready' as const,
            counts: inspectionCounts,
            kbn01RouteId: query.routeId ?? '',
            factoryCode: query.base ?? '',
            sourceSystemCode: query.department ?? '',
            line: query.line,
            selection: {
              base: query.base,
              department: query.department,
              majorLine: query.majorLine,
              workshop: query.workshop,
              processSection: query.processSection,
            },
            window: 'SOURCE_CURRENT_DAY' as const,
            generatedAt: serverTime,
            sourceUpdatedAt: serverTime,
          },
        }
      : {}),
    meta: {
      source,
      refreshAt: serverTime,
      stale: false,
      degraded: source === 'api-fallback',
      warnings,
    },
  }
}
