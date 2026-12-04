/**
 * KBN-01 / KBN-05 / KBN-18 线体看板 Mock 数据。
 *
 * 线体看板家族（通用线体 05、HMI 线体 18、贴片/各制程段直连 01）都走
 * `/v1/kbn01/routes` + `/v1/kbn01/snapshots/{routeId}`，再由
 * `adaptKbn01SnapshotToSmtProduction` 转成 A1–A10 区域视图模型。
 *
 * 因此这里只需要产出**后端契约形状**的 Kbn01RouteOption / Kbn01LineDashboardSnapshot，
 * 不需要重新实现任何映射逻辑 —— 映射代码全仓库只有一份，Mock 不能另写一套。
 */
import {
  DASHBOARD_PROFILE_RULES,
  resolveDashboardContext,
  type DashboardCustomer,
} from '@/config/smtLayoutProfiles'
import { resolveDataProfile, resolveEsdMatrix, lineBaselines, lineDisplayParams } from '@/config/smtDataBase'
import { SMT_PROCESS_BACKEND_ROUTE_MAP } from '@/config/smtProduction'
import { CONTROL_CENTER_LINE_BOARD_ENTRIES } from './controlCenter'
import type {
  Kbn01LineDashboardSnapshot,
  Kbn01RouteOption,
  Kbn01WorkOrderPerson,
  Kbn01ProcessMetric,
  Kbn01PositionHeadcount,
} from '@/types/kbn01'

type OrgMapping = {
  factoryCode: 'hz' | 'nc'
  bigsscode: string
  sourceSystemCode: string
  majorLine: string
  segcode: string
  segDesc: string
}

/** 客户 → 组织维度（基地/账套/大线/车间）。代号与真实后端保持一致。 */
const CUSTOMER_ORG: Record<DashboardCustomer, OrgMapping> = {
  示例客户: {
    factoryCode: 'hz',
    bigsscode: 'LCT_MESSMT',
    sourceSystemCode: 'MES_ORACLE_HZ_SMT',
    majorLine: '制造三部',
    segcode: 'SMT2',
    segDesc: 'SMT二车间',
  },
  OV: {
    factoryCode: 'hz',
    bigsscode: 'LCT_MES01',
    sourceSystemCode: 'MES_ORACLE_HZ_MD1',
    majorLine: '制造一部',
    segcode: 'SMT1',
    segDesc: 'SMT一车间',
  },
  汽车电子: {
    factoryCode: 'hz',
    bigsscode: 'LCT_MESAE',
    sourceSystemCode: 'MES_ORACLE_HZ_MESAE',
    majorLine: '汽车电子',
    segcode: 'SMT3',
    segDesc: 'SMT三车间',
  },
  三星: {
    factoryCode: 'nc',
    bigsscode: 'LCT_MESNCSMT',
    sourceSystemCode: 'MES_ORACLE_NC_SMT',
    majorLine: '制造一部',
    segcode: 'SMT1',
    segDesc: 'SMT一车间',
  },
}

function routeIdFor(line: string, kanbanType: string, org: OrgMapping): string {
  return `KBN01_${org.bigsscode}_${kanbanType}_${line}`
}

/** 截图中的包装点检场景，仅加入 Mock 目录，不向生产布局配置预置线体。 */
export const KBN01_PACKAGING_INSPECTION_MOCK = {
  customer: '三星',
  processSection: '包装',
  line: 'NB3P06',
  referenceLine: 'NB3P04',
  productModel: 'M149',
  inspectionCounts: { equipmentCount: 30, inspectedCount: 30, reviewedCount: 30, completedCount: 30 },
} as const

/** KBN-01 路由目录：每个「客户 + 制程段 + 线体」组合一条路由。 */
const mockLineEntries = [...DASHBOARD_PROFILE_RULES]
const packagingInspectionContext = resolveDashboardContext(KBN01_PACKAGING_INSPECTION_MOCK)
if (packagingInspectionContext) mockLineEntries.push(packagingInspectionContext)
for (const entry of CONTROL_CENTER_LINE_BOARD_ENTRIES) {
  if (mockLineEntries.some((rule) => rule.line === entry.line && rule.processSection === entry.processSection)) continue
  const context = resolveDashboardContext(entry)
  if (context) mockLineEntries.push({ ...context, customer: entry.customer })
}
export const KBN01_MOCK_ROUTES: Kbn01RouteOption[] = mockLineEntries.map((rule) => {
  const org = CUSTOMER_ORG[rule.customer]
  const backend = SMT_PROCESS_BACKEND_ROUTE_MAP[rule.processSection]
  const kanbanType = String(backend?.kanbanType ?? 'SMT')
  return {
    routeId: routeIdFor(rule.line, kanbanType, org),
    factoryCode: org.factoryCode,
    bigsscode: org.bigsscode,
    paramAlias: org.majorLine,
    segcode: org.segcode,
    segDesc: org.segDesc,
    sscode: rule.line,
    kanbanType,
    // 工段下拉及选线体后的自动回填均读取 MES 工段编码和名称。
    processSectionCode: backend?.processCode ?? '',
    processSectionName: backend?.processName ?? rule.processSection,
    esdApplicable: rule.profile.a10 !== 'TEMP_HUMID',
    sourceSystemCode: org.sourceSystemCode,
  } satisfies Kbn01RouteOption
})

/**
 * 「维修」工段的线体编码清单（与 `SMT_REPAIR_LINE_CODES` 保持一致）。
 *
 * 2026-10-08：原来的 `['22F03']` 已随客户裁定移除（22F03 是组装工段）→ 置空；
 * mock 里「是不是维修线」现在只由 `processSection === '维修'` 决定（真正的维修车间线体是 `TS` / `TS01`）。
 */
const REPAIR_LINES = new Set<string>([])

/** Reuse a configured baseline for extra line codes shown by the central mock charts. */
export function resolveKbn01MockDataProfile(filters: Parameters<typeof resolveDataProfile>[0]): ReturnType<typeof resolveDataProfile> {
  const packaging = KBN01_PACKAGING_INSPECTION_MOCK
  if (filters.line === packaging.line && filters.processSection === packaging.processSection) {
    const baseline = resolveDataProfile({ ...filters, customer: packaging.customer, line: packaging.referenceLine })
    return {
      ...baseline,
      line: packaging.line,
      lineLabel: `${packaging.line}线`,
      productModel: packaging.productModel,
      lineBaseline: { ...baseline.lineBaseline, label: `${packaging.line}线` },
    }
  }
  if (lineBaselines[filters.line] && lineDisplayParams[filters.line]) return resolveDataProfile(filters)
  const entry = CONTROL_CENTER_LINE_BOARD_ENTRIES.find((item) => item.line === filters.line && item.processSection === filters.processSection)
  const customer = filters.customer || entry?.customer
  const reference = entry && DASHBOARD_PROFILE_RULES.find((rule) => rule.customer === customer && rule.processSection === filters.processSection)
  if (!reference) return resolveDataProfile(filters)
  const baseline = resolveDataProfile({ ...filters, customer, line: reference.line })
  return { ...baseline, line: filters.line, lineLabel: `${filters.line}线`, lineBaseline: { ...baseline.lineBaseline, label: `${filters.line}线` } }
}

function hashText(value: string): number {
  return [...value].reduce((hash, char) => (hash * 31 + char.charCodeAt(0)) >>> 0, 17)
}

function peopleFor(line: string, cityCode: string): Kbn01WorkOrderPerson[] {
  const batch = String((hashText(line) % 90) + 10)
  const roles = ['组长', 'ME', 'IPQC', 'PE']
  const people: Kbn01WorkOrderPerson[] = []
  for (const shift of ['DAY', 'NIGHT']) {
    roles.forEach((role, index) => {
      people.push({
        role,
        userCode: `${cityCode}${String(index + (shift === 'DAY' ? 1 : 101)).padStart(3, '0')}`,
        displayName: `演示${role}${shift === 'DAY' ? '早' : '晚'}${batch}`,
        telephone: '',
      })
    })
  }
  return people
}

/** a6 STAFF 变体的岗位人力明细。 */
function positionHeadcounts(line: string): Kbn01PositionHeadcount[] {
  const seed = hashText(line)
  const positions = ['前摄组装', '扣同轴线', '理同轴线', '组电池', '组装外观检查', '扣通用BTB岗位', '装电池盖', '主板功能测试', '螺丝锁付', '包装检查']
  return positions.map((positionName, index) => {
    const standardHeadcount = 1 + ((seed + index) % 5)
    const shortage = (seed + index) % 4 === 0 ? 1 : 0
    return {
      positionName,
      actualAttendance: Math.max(0, standardHeadcount - shortage),
      standardHeadcount,
    }
  })
}

/** a6 WIP 变体 / a8 良率用的工序行。 */
function processRows(processSection: string, baseline: ReturnType<typeof resolveDataProfile>, seed: number): Kbn01ProcessMetric[] {
  const stations = processSection === '包装' || processSection === '二测'
    ? ['PCB_INPUTA', 'SPI_A', 'AOI1_A', 'AOI2_A', 'PCB_INPUTB', 'SPI_B', 'AOI1_B', 'AOI2_B']
    : ['印刷', '贴片1', '贴片2', '回流', 'AOI1_A', 'AOI1_B', 'SPI_A', 'SPI_B']
  // 保留原有八站并增加八个模拟工站，用于查看工序良率表横向滚动。
  return [...stations, '测试工站1', '测试工站2', '测试工站3', '测试工站4', '测试工站5', '测试工站6', '测试工站7', '测试工站8'].map((opcode, index) => {
    const input = Math.round(baseline.hourlyStd * (0.9 + ((seed + index) % 12) / 100))
    return {
      opcode,
      opDescription: opcode,
      stageCode: opcode,
      wipQty: (seed + index * 3) % 21,
      delayQty: (seed + index * 7) % 26,
      targetInputQty: baseline.hourlyStd,
      sourceStageQty: input,
      correctedStageQty: input,
      capacityInputQty: baseline.hourlyStd,
      capacityOutputQty: Math.round(baseline.hourlyStd * (0.88 + index * 0.02)),
      fpyTarget: Number((baseline.yieldBase - 0.3).toFixed(2)),
      dayFpyPct: Number((baseline.yieldBase - 0.4 + (index % 4) * 0.18).toFixed(2)),
      pyTarget: Number((baseline.finalYieldBase - 0.2).toFixed(2)),
      dayPyPct: Number((baseline.finalYieldBase - 0.3 + (index % 3) * 0.16).toFixed(2)),
    }
  })
}

/** 由真实 C# 布局推导的小时产出（横轴用点分隔的 hourSlot，与后端一致）。 */
function hourlyRows(baseline: ReturnType<typeof resolveDataProfile>, seed: number) {
  const hours = Array.from({ length: 24 }, (_, index) => (8 + index) % 24)
  return hours.map((hour, index) => ({
    hourSlot: `${String(hour).padStart(2, '0')}.00.00`,
    shiftDay: index + 1,
    timeBeginHhmmss: hour * 10000,
    hourTarget: baseline.hourlyStd,
    cumulativeTotalTarget: baseline.hourlyStd * (index + 1),
    inputQty: baseline.hourlyStd + 18 + ((seed + index * 5) % 24),
    correctedOutputQty: Math.max(20, Math.round(baseline.hourlyStd * (0.86 + ((seed + index * 7) % 16) / 100))),
  }))
}

/** ESD 矩阵：把 `esdMatrixMocks` 的列式矩阵转成后端 `machinePoints` 行式契约。 */
function esdPoints(line: string) {
  const matrix = resolveEsdMatrix(line)
  const machines = matrix.machines
  const rows = matrix.rows as unknown as Array<Array<{ station?: string; status?: string; anomalyCount?: number }>>
  const points = machines.flatMap((machineId, columnIndex) =>
    rows.map((row, rowIndex) => ({
      machineId,
      machineLabel: machineId,
      channelName: `CH${columnIndex + 1}`,
      pointName: row[columnIndex]?.station ?? '/',
      pointStatus: row[columnIndex]?.status ?? 'empty',
      rowIndex,
    })),
  )
  const channelAlarms = machines.flatMap((machineId, columnIndex) => {
    const total = rows.reduce((sum, row) => sum + (row[columnIndex]?.anomalyCount ?? 0), 0)
    return total > 0 ? [{ machineId, channelName: `CH${columnIndex + 1}`, ngCount: total }] : []
  })
  return { points, channelAlarms }
}

/**
 * 生成某个「制程段 + 线体」的 KBN-01 快照。
 *
 * 数值全部来自 `resolveDataProfile`（既有确定性 mock 表），保证与
 * 「同一制程段 + 同一线体」的历史口径一致，不引入第二套基线。
 */
export function buildKbn01MockSnapshot(processSection: string, line: string, date: string): Kbn01LineDashboardSnapshot {
  const customer = mockLineEntries.find((entry) => entry.processSection === processSection && entry.line === line)?.customer
  const context = resolveDashboardContext({ customer, processSection, line })
  if (!context) throw new Error(`[mock] 未配置制程段 + 线体组合: ${processSection} / ${line}`)
  const baseline = resolveKbn01MockDataProfile({ customer: context.customer, processSection, line, mode: 'day', date })
  const seed = hashText(`${processSection}:${line}:${date}`)
  const now = new Date().toISOString()
  const isRepair = REPAIR_LINES.has(line)
  const trim = processSection === '维修'

  const workOrderNo = `${baseline.workOrderPrefix}-${baseline.processSection.slice(0, 3)}-${date.replace(/-/g, '').slice(2)}-01`
  const { points, channelAlarms } = esdPoints(line)

  return {
    snapshotVersion: Date.now(),
    generatedAt: now,
    sourceUpdatedAt: now,
    sourceUpdatedAtEstimated: false,
    consistency: 'CONSISTENT',
    rowCount: 1,
    components: {
      workOrderSnapshot: {
        bizDate: date,
        sscode: line,
        shiftCode: 'DAY',
        moCode: workOrderNo,
        itemCode: `ITEM-${line}`,
        itemName: context.customer === '三星' ? '三星 SMT 模组' : `${context.customer}主板`,
        projectCode: `${context.customer}-PROJ`,
        productConfig: baseline.productModel,
        customerProjectName: baseline.productModel,
        longcheerModel: baseline.productModel,
        workOrderPlanQty: baseline.dailyTarget * 3,
        sourceMoInputQty: baseline.dailyTarget + 92,
        sourceMoActualQty: baseline.outputBase,
        orderInputQty: baseline.dailyTarget + 92,
        lineTotalInputQty: baseline.dailyTarget + 92,
        sourceDayOutputQty: baseline.outputBase,
        correctedDayOutputQty: baseline.outputBase,
        totalOutputQty: baseline.outputBase,
        closeRatePct: Number(((baseline.outputBase / (baseline.dailyTarget * 3)) * 100).toFixed(2)),
        sourceTargetValue: baseline.dailyTarget,
        standardOutputPerHour: baseline.hourlyStd,
        standardPeople: baseline.attendanceStd,
        attendancePeople: baseline.attendance,
        todayTarget: baseline.dailyTarget,
        dayFpyPct: baseline.yieldBase,
        dayPyPct: baseline.finalYieldBase,
        dayFpyTarget: Number((baseline.yieldBase - 0.3).toFixed(2)),
        dayPyTarget: Number((baseline.finalYieldBase - 0.2).toFixed(2)),
        moDetails: [0, 1, 2].map((index) => ({
          moCode: `${workOrderNo.replace(/-01$/, '')}-0${index + 1}`,
          workOrderPlanQty: Math.round(baseline.dailyTarget / 3),
          sourceMoInputQty: Math.round(baseline.dailyTarget / 3) + 30 + index * 8,
          totalOutputQty: Math.max(0, Math.round((baseline.dailyTarget / 3) * (0.86 + index * 0.05))),
          sourceMoActualQty: Math.max(0, Math.round((baseline.dailyTarget / 3) * (0.86 + index * 0.05))),
        })),
        people: peopleFor(line, baseline.cityCode),
      },
      processMetrics: {
        rows: [
          ...processRows(processSection, baseline, seed),
          ...['贴片机03', '贴片机04', '回流焊02', 'AOI3_A'].map((opcode, index) => ({
            opcode,
            opDescription: opcode,
            correctedStageQty: Math.round(baseline.hourlyStd * (0.85 - index * 0.02)),
            delayQty: 6 + index * 3,
          })),
        ],
        yieldRows: processRows(processSection, baseline, seed),
      },
      hourlyTrend: {
        rows: hourlyRows(baseline, seed),
      },
      defectRanking: {
        rows: ['FPY', 'PY'].flatMap((rankingType) =>
          Array.from({ length: 3 }, (_, index) => {
            const failureQty = Math.max(1, Math.round(
              (30 - index * 8 + (seed % 5)) * (rankingType === 'PY' ? 0.4 : 1),
            ))
            return {
              rankingType,
              rankNo: index + 1,
              failureDescription: baseline.focusDefects[index] ?? `异常${index + 1}`,
              failureQty,
              failureRatePct: Number((failureQty / (baseline.dailyTarget + 92) * 100).toFixed(2)),
              denominatorInputQty: baseline.dailyTarget + 92,
            }
          }),
        ),
      },
      ...(isRepair || trim
        ? {
            repairControl: {
              rows: [
                {
                  repairer: '汇总',
                  repairParameterCount: 58,
                  inputCount: 20,
                  outputCount: 8,
                  repairRatePct: 0,
                  monthRepairCount: 93,
                  monthReworkCount: 1,
                  monthReworkRatePct: 1.08,
                },
                {
                  repairer: '演示维修员-陆杰锋',
                  repairParameterCount: 58,
                  inputCount: 20,
                  outputCount: 8,
                  repairRatePct: 0,
                  monthRepairCount: 93,
                  monthReworkCount: 1,
                  monthReworkRatePct: 1.08,
                },
                {
                  repairer: '演示维修员-吴永昌',
                  repairParameterCount: 0,
                  inputCount: 0,
                  outputCount: 0,
                  repairRatePct: 0,
                  monthRepairCount: 0,
                  monthReworkCount: 0,
                  monthReworkRatePct: 0,
                },
              ],
            },
          }
        : {}),
      esdStatus: {
        available: true,
        lineId: null,
        machinePoints: points,
        channelAlarms,
      },
      environment: {
        available: true,
        temperature: baseline.lineBaseline.tempBase,
        humidity: baseline.lineBaseline.humBase,
      },
      positionHeadcounts: {
        rows: positionHeadcounts(line),
        rowCount: positionHeadcounts(line).length,
      },
    },
  }
}

export function findKbn01MockRoute(routeId: string): Kbn01RouteOption | undefined {
  return KBN01_MOCK_ROUTES.find((route) => route.routeId === routeId)
}
