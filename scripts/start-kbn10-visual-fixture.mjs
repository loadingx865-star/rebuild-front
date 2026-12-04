import { createServer } from 'node:http'

const port = Number(process.env.KBN10_VISUAL_FIXTURE_PORT ?? 8081)

const pasteHeadUsage = {
  components: {
    pasteHeadUsage: {
      departmentCode: '制造一部',
      departmentName: '南昌SMT',
      normalUsingQty: 43,
      warningMaintainQty: 17,
      toMaintainQty: 59,
      summaries: [
        { modelCode: 'H24S', totalCount: 10, onlineCount: 8, offlineCount: 2, warningCount: 1, overdueCount: 0 },
        { modelCode: 'H08-SUPER-LONG', totalCount: 12, onlineCount: 10, offlineCount: 2, warningCount: 2, overdueCount: 1 },
        { modelCode: 'CP-2030', totalCount: 8, onlineCount: 6, offlineCount: 2, warningCount: 0, overdueCount: 0 },
      ],
      stationStatuses: [
        { sscode: '24S04', modules: [{ moduleCode: '1', status: 0 }, { moduleCode: '2', status: 1 }, { moduleCode: '3', status: 2 }] },
        { sscode: '24S05', modules: [{ moduleCode: '1', status: 0 }, { moduleCode: '2', status: 1 }] },
      ],
      details: Array.from({ length: 18 }, (_, index) => ({
        sscode: `24S${String(index % 9 + 1).padStart(2, '0')}`,
        moduleCode: `${index % 4 + 1}`,
        modelCode: index % 2 === 0 ? 'H08-SUPER-LONG' : 'CP-2030',
        pasteCode: `PH-${String(index + 1).padStart(5, '0')}`,
        maintainDate: '2026-08-15',
        maintainer: index % 2 === 0 ? '王小明' : '李工',
        nextMaintainDate: '2026-09-15',
        remainingDays: index % 5 === 0 ? -1 : 30 - index,
        online: true,
        status: index % 5 === 0 ? 2 : index % 3 === 0 ? 1 : 0,
      })),
      sourceUpdatedAt: '2026-09-04T08:00:00Z',
    },
  },
}

const suctionNozzleUsage = {
  components: {
    suctionNozzleUsage: {
      departmentCode: '制造六部',
      departmentName: '惠州SMT-二期四楼',
      normalUsingQty: 40,
      warningMaintainQty: 175,
      toMaintainQty: 4,
      specSummaries: [
        { suctionSpecs: '0.4-WRMmm', onlineTotal: 215, normalUsingQty: 40, warningQty: 175, overdueQty: 0 },
        { suctionSpecs: '1.8-10mm', onlineTotal: 47, normalUsingQty: 47, warningQty: 0, overdueQty: 0 },
        { suctionSpecs: '2.0-SUPER-LONG-SPEC', onlineTotal: 52, normalUsingQty: 41, warningQty: 8, overdueQty: 3 },
      ],
      stationStatuses: [
        { sscode: '24S02', modules: [{ moduleCode: '2-01', status: 0 }, { moduleCode: '2-02', status: 1 }, { moduleCode: '2-03', status: 2 }] },
        { sscode: '24S03', modules: [{ moduleCode: '3-01', status: 0 }, { moduleCode: '3-02', status: 1 }] },
      ],
      details: Array.from({ length: 18 }, (_, index) => ({
        sscode: `24S${String(index % 9 + 1).padStart(2, '0')}`,
        moduleCode: `${index % 4 + 1}-0${index % 3 + 1}`,
        suctionSpecs: index % 2 === 0 ? '2.0-SUPER-LONG-SPEC' : '0.4-WRMmm',
        uptime: '2026-08-28 14:30',
        nextUptime: '2026-09-04 02:30',
        remainingHours: index % 5 === 0 ? -2 : 38 - index,
        status: index % 5 === 0 ? 2 : index % 3 === 0 ? 1 : 0,
      })),
      sourceUpdatedAt: '2026-09-04T08:00:00Z',
    },
  },
}

const stencilStatus = {
  components: {
    stencilStatus: {
      header: {
        factoryCode: 'LCT_MESSMT',
        sscode: '23S16',
        department: '惠州SMT',
        floor: '二楼',
        moCode: 'MO-20260904-001',
        longcheerModel: 'LCT-TEST-MODEL',
      },
      details: Array.from({ length: 12 }, (_, index) => ({
        apid: `STENCIL-${String(index + 1).padStart(5, '0')}-LONG-ID`,
        area: index % 4 === 0 ? '线外' : `23S${String(16 + index % 3).padStart(2, '0')}`,
        status: ['Using', 'NeedCheck', 'NeedClean', '在库', '出库', 'Scrap'][index % 6],
        resumeDate: `2026-09-${String(index % 9 + 1).padStart(2, '0')}`,
        resumeTime: `${String(8 + index % 10).padStart(2, '0')}:30`,
        lineSscode: `23S${String(16 + index % 3).padStart(2, '0')}`,
        model: index % 2 === 0 ? 'LCT-TEST-MODEL-SUPER-LONG' : 'LCT-TEST-MODEL',
        workOrderCode: `MO-20260904-${String(index + 1).padStart(4, '0')}`,
        usedTimes: 8000 + index * 137,
        maxUsageTimes: 10000,
        version: `V${index % 3 + 1}.0`,
        plateTable: index % 2 === 0 ? '上钢网板' : '下钢网板',
        tensionA: 35 + index / 10,
        tensionB: 36 + index / 10,
        tensionC: 37 + index / 10,
        tensionD: 38 + index / 10,
        tensionE: 39 + index / 10,
        tensionF: 40 + index / 10,
        cornerTensionDiff: 1.5 + index / 100,
        tensionDiffE: 1.1 + index / 100,
        tensionDiffF: 1.2 + index / 100,
        maintainer: index % 2 === 0 ? '王小明' : '李工程师',
      })),
      sourceUpdatedAt: '2026-09-04T08:00:00Z',
    },
  },
}

const stencilRoutes = [
  {
    routeId: 'KBN12_LCT_MESSMT',
    factoryCode: 'LCT_MESSMT',
    sscode: 'ALL_LINES',
    accountSet: '惠州SMT',
  },
]

const equipmentLineCodes = Array.from({ length: 22 }, (_, index) => `23S${String(index + 1).padStart(2, '0')}`)
const equipmentProcessNames = [
  '全自动拆插板机',
  '专用缓存机',
  '回流焊炉',
  '高速贴片机',
  '自动光学检测设备',
  'PCB清洁机',
  '激光雕刻机',
]
const equipmentStatusValues = ['pending', 'inspectionOk', 'inspectionNg', 'auditOk', 'auditNg']
const equipmentMaintenance = {
  components: {
    dayWeekStatus: {
      lines: equipmentLineCodes.map((sscode, lineIndex) => ({
        sscode,
        processes: Array.from({ length: lineIndex % 5 === 0 ? 28 : 18 }, (_, processIndex) => ({
          processIndex: `${sscode}-${processIndex + 1}`,
          processName: equipmentProcessNames[processIndex % equipmentProcessNames.length],
          status: equipmentStatusValues[(lineIndex + processIndex) % equipmentStatusValues.length],
        })),
      })),
    },
    mqyStatus: {
      lines: equipmentLineCodes.map((sscode, lineIndex) => ({
        sscode,
        month: { status: equipmentStatusValues[lineIndex % equipmentStatusValues.length], lastDay: '2026-08-01', planDay: '2026-09-01' },
        quarter: { status: 'auditOk', lastDay: '2026-06-01', planDay: '2026-09-01' },
        year: { status: 'auditOk', lastDay: '2026-01-01', planDay: '2027-01-01' },
      })),
    },
    maintainAchievementRate: { yearRate: '96.5%', quarterRate: '92.8%', monthRate: '88.4%' },
  },
  sourceUpdatedAt: '2026-09-04T08:00:00Z',
}

const equipmentMaintenanceRoutes = ['day', 'week', 'mqy'].map((suffix) => ({
  routeId: `KBN09_HZ_6-${suffix}`,
  factoryCode: 'HZ',
  bigsscode: '6',
  departmentName: '制造六部/惠州SMT',
  kanbanType: suffix,
}))

// The following samples deliberately exercise long identifiers, dense tables and
// warning states. They are local, desensitized data only; no production endpoint
// or account is used by this fixture.
const feederMaintenanceWarning = {
  components: {
    feederMaintenanceWarning: {
      viewSetId: 'KBN11_LCT_MESSMT_SEG-SMT-04',
      feederStatus: Array.from({ length: 12 }, (_, index) => ({
        sscode: `24S${String(index + 1).padStart(2, '0')}`,
        normalQty: 40 + index,
        alertQty: index % 3 === 0 ? 8 : 2,
        overtimeQty: index % 5 === 0 ? 3 : 0,
      })),
      feederSpec: Array.from({ length: 10 }, (_, index) => ({
        feederSpecCode: index % 2 === 0 ? `KLJ-MC${String(index + 1).padStart(2, '0')}-SUPER-LONG-SPECIFICATION` : `FUJI-NXT-${index + 1}`,
        totalQty: 80 + index * 5,
        offlineQty: index % 4,
        onlineQty: 76 + index * 5,
        alertQty: index % 3 === 0 ? 6 : 1,
        overtimeQty: index % 5 === 0 ? 2 : 0,
      })),
      feederAlart: Array.from({ length: 14 }, (_, index) => ({
        feederCode: `FEEDER-${String(index + 1).padStart(5, '0')}-LONG-ASSET-CODE`,
        sscode: `24S${String(index % 8 + 1).padStart(2, '0')}`,
        machineStationCode: `STATION-${String(index % 18 + 1).padStart(2, '0')}-LONG`,
        maintainDate: `2026-08-${String(index % 28 + 1).padStart(2, '0')} 08:30:00`,
        maintainUser: index % 2 ? '李工-设备维护组' : '王小明-设备维护组',
        remainingTimes: 60 - index * 3,
        remainingDays: 7 - index,
      })),
      feederOverTime: Array.from({ length: 9 }, (_, index) => ({
        feederCode: `OVERDUE-FEEDER-${String(index + 1).padStart(4, '0')}-LONG-CODE`,
        sscode: `24S${String(index % 6 + 10).padStart(2, '0')}`,
        machineStationCode: `OVERDUE-STATION-${String(index + 1).padStart(2, '0')}`,
        maintainDate: `2026-07-${String(index % 28 + 1).padStart(2, '0')} 17:45:00`,
        maintainUser: '赵工程师-预防保养',
        remainingTimes: -1 - index,
        remainingDays: -index - 1,
      })),
      sourceUpdatedAt: '2026-09-04T08:00:00Z',
    },
  },
}

const feederMaintenanceWarningRoutes = [{
  routeId: 'KBN11_LCT_MESSMT_SEG-SMT-04',
  factoryCode: 'LCT_MESSMT',
  displayName: '惠州SMT',
  segName: 'SMT四楼超长名称车间',
  segCode: 'SEG-SMT-04',
  sscode: '24S01',
  sscodes: ['24S01', '24S02', '24S03', '24S04'],
}]

const smtMaterialDeduction = {
  components: {
    materialDeduction: {
      manufacturingDept: '惠州-制造-SMT库',
      track: 'A轨',
      moCode: 'MO-20260904-VERY-LONG-WORK-ORDER-0001',
      reviewStationRange: 'S01-S32（含超长设备站位名称，用于横向滚动视觉验证）',
      warningMessages: [
        'S01-S32 扣料预警：请在下一卷物料切换前完成复核，避免长文本被截断。',
        '存在多条预警记录，本地 fixture 专用于表格和告警区域的布局验证。',
      ],
      items: Array.from({ length: 16 }, (_, index) => ({
        sscode: `24S${String(index % 6 + 1).padStart(2, '0')}`,
        machinestationcode: `MACHINE-STATION-${String(index + 1).padStart(2, '0')}-SUPER-LONG`,
        reelno: `REEL-${String(index + 1).padStart(8, '0')}-LONG-MATERIAL-LOT`,
        reelnoLeftCount: 1000 - index * 57,
        nextReelnoCount: 1600 + index * 25,
        timeRemaining: 180 - index * 13,
        nextreelno: `NEXT-REEL-${String(index + 1).padStart(8, '0')}-CONTINUATION`,
        rowColor: index % 5 === 0 ? 'red' : index % 3 === 0 ? 'yellow' : index % 4 === 0 ? 'limegreen' : '',
      })),
      sourceUpdatedAt: '2026-09-04T08:00:00Z',
    },
  },
}

const smtMaterialDeductionRoutes = [{
  routeId: 'KBN04_LCT_MESSMT_24S01-1',
  factoryCode: 'HZ',
  bigsscode: 'LCT_MESSMT',
  sscode: '24S01',
  track: 'A轨',
  paramAlias: 'TRACK_1_WARN2',
}]

const zeroDefectBuckets = Array.from({ length: 18 }, (_, index) => ({
  startTime: 800 + index * 10,
  displayColumn: `${String(8 + Math.floor(index / 6)).padStart(2, '0')}:${String((index % 6) * 10).padStart(2, '0')}`,
}))
const zeroDefectCells = (seed) => zeroDefectBuckets.map((bucket, index) => ({
  displayColumn: bucket.displayColumn,
  passNum: Math.max(0, seed + (index % 5) - 2),
  goodQty: Math.max(0, seed + (index % 5) - 2),
  maintainTime: index === 7 ? 1 : 0,
}))
const zeroDefect = {
  components: {
    summary: {
      overview: {
        mocode: 'MO-20260904-ZERO-DEFECT-LONG-WORK-ORDER',
        sscode: '24S01',
        itemCode: 'ITEM-VERY-LONG-MODEL-CODE-2026-09',
        itemName: '本地脱敏零缺陷产品名称（长文本布局验证）',
        totalInput: 1280,
        totalOutput: 1216,
        mustInput: 1320,
        inputGap: -40,
        outputGap: -104,
        standCycleTime: 42,
        cycleTimeSnCount: 2,
        workHours: 10,
        lineUph: 160,
        repairTimelyRate: 96.8,
      },
      hourlyChart: Array.from({ length: 12 }, (_, index) => ({
        bucket: `${String(8 + index).padStart(2, '0')}:00`,
        inputQty: 100 + index * 3,
        outputQty: 96 + index * 3,
      })),
      ttMetrics: {
        thresholds: { upph: 160, min: 24, max: 29, large: 35, maxcount: 2 },
        summary: { avge: '96.8%', sumFty: '99.3%', ngqty: 8, sumok: 1216, lxok: 15, dtmax: '1.2%', cqy: '99.3%', sumdt: 6 },
        timeBuckets: zeroDefectBuckets,
        moList: [{ mocode: 'MO-20260904-ZERO-DEFECT-LONG-WORK-ORDER', achievementRatePercent: '96.8%' }],
        ttProcesses: Array.from({ length: 8 }, (_, index) => ({
          opcode: `TT-${String(index + 1).padStart(2, '0')}-超长工序名称`,
          cells: zeroDefectCells(26 + index),
        })),
        dtProcesses: Array.from({ length: 6 }, (_, index) => ({
          opcode: `DT-${String(index + 1).padStart(2, '0')}-超长工序名称`,
          monitorDevice: `设备-${String(index + 1).padStart(2, '0')}-LONG-MONITORING-NAME`,
          lossQty: index + 1,
          dtPercent: `${(index + 1) / 10}%`,
          cells: zeroDefectCells(index % 2),
        })),
        fpyProcesses: Array.from({ length: 6 }, (_, index) => ({
          opcode: `FPY-${String(index + 1).padStart(2, '0')}-超长工序名称`,
          defectQty: index,
          ftyPercent: `${99.9 - index / 10}%`,
          cells: zeroDefectCells(index % 3),
        })),
      },
      sourceUpdatedAt: '2026-09-04T08:00:00Z',
    },
  },
}

const zeroDefectRoutes = [{
  routeId: 'KBN06_LCT_MESSMT_24S01_DAY',
  factoryCode: 'LCT_MESSMT',
  department: '惠州SMT',
  workshop: '制造六部',
  process: 'SMT四楼',
  sscode: '24S01',
  shiftCode: 'DAY',
}]

const smtMainboardRepair = {
  components: {
    mainboardRepair: {
      headerContext: { segcode: 'SMT-REPAIR-04-LONG-WORKSHOP' },
      attendance: { attendanceQty: 18 },
      perCapita: { repairQtyPerPerson: 37.5, repairQtyWill: 675 },
      projectOptions: { selectedProjectCode: 'PROJECT-LONG-2026-09', options: ['PROJECT-LONG-2026-09', 'PROJECT-B-VERY-LONG-NAME'] },
      dailyTrend: {
        labels: Array.from({ length: 14 }, (_, index) => `09-${String(index + 1).padStart(2, '0')}`),
        inQty: Array.from({ length: 14 }, (_, index) => 80 + index * 2),
        outQty: Array.from({ length: 14 }, (_, index) => 75 + index * 2),
        repairingQty: Array.from({ length: 14 }, (_, index) => 5 + index % 4),
        legendLabels: ['进板数量', '出板数量', '维修中', '维修率'],
        axis: { countMax: 120, pctMax: 100 },
      },
      trend24h: {
        labels: Array.from({ length: 24 }, (_, index) => `${String(index).padStart(2, '0')}:00`),
        inQty: Array.from({ length: 24 }, (_, index) => 10 + index % 8),
        timelyRepairQty: Array.from({ length: 24 }, (_, index) => 8 + index % 8),
        timelyRatePct: Array.from({ length: 24 }, (_, index) => 80 + index % 15),
        legendLabels: ['入板', '及时维修', '及时维修率'],
        axis: { countMax: 24, pctMax: 100 },
      },
      trend8h: {
        labels: Array.from({ length: 8 }, (_, index) => `${String(8 + index).padStart(2, '0')}:00`),
        inQty: Array.from({ length: 8 }, (_, index) => 18 + index),
        timelyRepairQty: Array.from({ length: 8 }, (_, index) => 17 + index),
        timelyRatePct: Array.from({ length: 8 }, (_, index) => 94 + index % 4),
        legendLabels: ['入板', '及时维修', '8H及时维修率'],
        axis: { countMax: 32, pctMax: 100 },
      },
      kpi: {
        showInputQtyToday: true,
        rows: Array.from({ length: 15 }, (_, index) => ({
          userName: `E${String(index + 1001)}-维修工程师${index + 1}（超长姓名）`,
          inputQty: 48 + index,
          outputQty: 45 + index,
          wip: index % 7,
          rerepairQty: 40 + index,
          rerepairRate: 93.2 + index / 10,
          kpi: 96 - index / 3,
          inputQtyToday: 12 + index,
        })),
      },
      wip: {
        rows: Array.from({ length: 12 }, (_, index) => ({
          projectCode: `PROJECT-${String(index + 1).padStart(2, '0')}-VERY-LONG-NAME`,
          totalWip: 60 + index * 3,
          wip0T12: 20 + index,
          wip12T24: 14 + index,
          wip24T72: 10 + index,
          wip72T168: 8 + index,
          wip168T: 4 + index,
        })),
      },
      sourceUpdatedAt: '2026-09-04T08:00:00Z',
    },
  },
}

const smtMainboardRepairRoutes = [{
  routeId: 'KBN16_LCT_MESSMT_SMT-REPAIR-04_NORMAL',
  factoryCode: 'LCT_MESSMT',
  segcode: 'SMT-REPAIR-04-LONG-WORKSHOP',
  segName: 'SMT四楼主板维修超长名称车间',
  customType: 'normal',
}]

const smtRepairWorkOrder = {
  components: {
    smtRepairWorkOrder: {
      headerContext: { segcode: 'SMT-REPAIR-04-LONG-WORKSHOP' },
      moQty: { smtRepairMoQty: 36 },
      dailyTrend: {
        labels: Array.from({ length: 14 }, (_, index) => `09-${String(index + 1).padStart(2, '0')}`),
        moQty: Array.from({ length: 14 }, (_, index) => 30 + index),
        overTimeMoQty: Array.from({ length: 14 }, (_, index) => index % 4),
        repairCloseMoQty: Array.from({ length: 14 }, (_, index) => 26 + index),
        closeRatePct: Array.from({ length: 14 }, (_, index) => 86 + index % 10),
        axis: { countMin: 0, countMax: 50, countInterval: 10, pctMin: 0, pctMax: 100, pctInterval: 20 },
      },
      moAge: {
        rows: Array.from({ length: 14 }, (_, index) => ({
          projectCode: `PROJECT-${String(index + 1).padStart(2, '0')}-VERY-LONG-CUSTOMER-PROJECT`,
          projectCodeRaw: `P${String(index + 1).padStart(3, '0')}`,
          customProjectCode: `CUSTOMER-${index % 3 + 1}-LONG-NAME`,
          moCode: `MO-REPAIR-20260904-${String(index + 1).padStart(5, '0')}-LONG`,
          totalWip: 30 + index,
          wip0T12: 10 + index,
          wip12T24: 7 + index,
          wip24T72: 5 + index,
          wip72T168: 4 + index,
          wip168T: 2 + index,
        })),
      },
      snByMo: Object.fromEntries(Array.from({ length: 5 }, (_, index) => {
        const moCode = `MO-REPAIR-20260904-${String(index + 1).padStart(5, '0')}-LONG`
        return [moCode, Array.from({ length: 6 }, (_, rowIndex) => ({
          sn: `SN-${index + 1}-${String(rowIndex + 1).padStart(8, '0')}-VERY-LONG-SERIAL`,
          inDate: '2026-09-04',
          userName: rowIndex % 2 ? '李工-维修接收组' : '王工-维修接收组',
          inTime: `0${8 + rowIndex}:3${rowIndex}`,
        }))]
      })),
      projectOptions: { options: ['P001', 'P002', 'P003', 'PROJECT-LONG-2026-09'] },
      sourceUpdatedAt: '2026-09-04T08:00:00Z',
    },
  },
}

const smtRepairWorkOrderRoutes = [{
  routeId: 'KBN17_LCT_MESSMT_SMT-REPAIR-04-LONG-WORKSHOP',
  factoryCode: 'LCT_MESSMT',
  segcode: 'SMT-REPAIR-04-LONG-WORKSHOP',
  segName: 'SMT四楼维修工单超长名称车间',
}]

const server = createServer((request, response) => {
  const url = new URL(request.url ?? '/', `http://${request.headers.host ?? '127.0.0.1'}`)
  const dashboardCode = decodeURIComponent(url.pathname.split('/')[4] ?? '')
  const isRoutes = request.method === 'GET' && /\/api\/v1\/dashboards\/[^/]+\/routes$/.test(url.pathname)
  if (isRoutes && dashboardCode === 'STENCIL_STATUS') {
    response.writeHead(200, { 'content-type': 'application/json; charset=utf-8' })
    response.end(JSON.stringify(stencilRoutes))
    return
  }
  if (isRoutes && dashboardCode === 'EQUIPMENT_MAINTENANCE') {
    response.writeHead(200, { 'content-type': 'application/json; charset=utf-8' })
    response.end(JSON.stringify(equipmentMaintenanceRoutes))
    return
  }
  const routePayloads = {
    FEEDER_MAINTENANCE_WARNING: feederMaintenanceWarningRoutes,
    SMT_MATERIAL_DEDUCTION: smtMaterialDeductionRoutes,
    ZERO_DEFECT: zeroDefectRoutes,
    SMT_MAINBOARD_REPAIR: smtMainboardRepairRoutes,
    SMT_REPAIR_WORK_ORDER: smtRepairWorkOrderRoutes,
  }
  if (isRoutes && routePayloads[dashboardCode]) {
    response.writeHead(200, { 'content-type': 'application/json; charset=utf-8' })
    response.end(JSON.stringify(routePayloads[dashboardCode]))
    return
  }

  if (request.method === 'GET' && url.pathname === '/api/v1/dashboards/SMT_MAINBOARD_REPAIR/factories/LCT_MESSMT/workshops') {
    response.writeHead(200, { 'content-type': 'application/json; charset=utf-8' })
    response.end(JSON.stringify([{ segcode: 'SMT-REPAIR-04-LONG-WORKSHOP', segDesc: 'SMT四楼主板维修超长名称车间' }]))
    return
  }

  const isSnapshot = request.method === 'GET' && /\/api\/v1\/dashboards\/[^/]+\/routes\/[^/]+\/snapshot$/.test(url.pathname)
  if (!isSnapshot) {
    response.writeHead(404, { 'content-type': 'application/json' })
    response.end(JSON.stringify({ code: 404, message: 'fixture endpoint not found' }))
    return
  }

  const payload = dashboardCode === 'SMT_PASTE_HEAD_USAGE'
    ? pasteHeadUsage
    : dashboardCode === 'SMT_SUCTION_NOZZLE_USAGE'
      ? suctionNozzleUsage
      : dashboardCode === 'STENCIL_STATUS'
        ? stencilStatus
        : dashboardCode === 'EQUIPMENT_MAINTENANCE'
          ? equipmentMaintenance
          : dashboardCode === 'FEEDER_MAINTENANCE_WARNING'
            ? feederMaintenanceWarning
            : dashboardCode === 'SMT_MATERIAL_DEDUCTION'
              ? smtMaterialDeduction
              : dashboardCode === 'ZERO_DEFECT'
                ? zeroDefect
                : dashboardCode === 'SMT_MAINBOARD_REPAIR'
                  ? smtMainboardRepair
                  : dashboardCode === 'SMT_REPAIR_WORK_ORDER'
                    ? smtRepairWorkOrder
                    : null
  if (!payload) {
    response.writeHead(404, { 'content-type': 'application/json' })
    response.end(JSON.stringify({ code: 404, message: `fixture has no payload for ${dashboardCode}` }))
    return
  }

  response.writeHead(200, {
    'content-type': 'application/json; charset=utf-8',
    etag: '"kbn10-visual-fixture-v1"',
  })
  response.end(JSON.stringify(payload))
})

server.listen(port, '127.0.0.1', () => {
  console.log(`KBN-10 visual fixture listening on http://127.0.0.1:${port}`)
})
