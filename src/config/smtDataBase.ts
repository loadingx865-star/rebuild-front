/**
 * SMT 系看板 — 共享数据基础层
 *
 * ============================================================================
 *  所有 7 个 SMT 系看板共享的确定性 mock 数据维度表
 *  页面通过 api/smtProduction.ts + store/smtProduction.ts 消费统一快照
 *  本文件只作为 mock adapter，禁止在页面中直接调用
 * ============================================================================
 */

import { resolveDashboardContext } from '@/config/smtLayoutProfiles'

// ────────────────────────────────────────────────────────────────────────────
//  类型定义
// ────────────────────────────────────────────────────────────────────────────

/** 客户画像 */
export interface SmtCustomerProfile {
  label: string
  yieldBase: number
  outputBase: number
  speedBase: number
  downtimeBase: number
  defectMult: number
  machineLoad: number
  staffName: string
  workOrderPrefix: string
  productModel: string
  cityCode: string
}

/** 线体基线 */
export interface SmtLineBaseline {
  label: string
  yieldBase: number
  outputBase: number
  speedBase: number
  downtimeBase: number
  defectMultiplier: number
  machineLoad: number
  defectWeights: number[]
  tempBase: number
  humBase: number
}

/** 线体展示参数 */
export interface SmtLineDisplayParams {
  attendance: number
  attendanceStandard: number
  dailyTarget: number
  hourlyStandardOutput: number
}

/** 制程段画像 */
export interface SmtProcessProfile {
  label: string
  focusDefects: string[]
  fpyOffset: number
  finalOffset: number
  speedOffset: number
  outputOffset: number
  downtimeOffset: number
  loadOffset: number
}

// ────────────────────────────────────────────────────────────────────────────
//  ESD 矩阵数据类型定义 (区域 10 ESD 实时监测栏)
// ────────────────────────────────────────────────────────────────────────────

/** ESD 矩阵单元格状态 */
export type EsdCellStatus = 'normal' | 'alarm' | 'warning' | 'inactive' | 'empty'

/** ESD 矩阵单个单元格 */
export interface EsdMatrixCell {
  /** 工站名称 */
  station: string
  /** 状态（决定指示灯颜色） */
  status: EsdCellStatus
  /** 异常次数 */
  anomalyCount: number
}

/** ESD 矩阵数据 — 机台为列、工站为行 */
export interface EsdMatrixData {
  /** 列头机台 ID，如 ['M4', 'M1', 'M2', ...] */
  machines: string[]
  /** 行数据，每行长度 = machines.length */
  rows: EsdMatrixCell[][]
}

/** 看板数据 Profile — 所有看板共享的统一接口 */
export interface DashboardDataProfile {
  // 筛选维度回显
  customer: string
  customerLabel: string
  processSection: string
  processLabel: string
  line: string
  lineLabel: string
  mode: string
  date: string

  // 展示参数
  attendance: number
  attendanceStd: number
  attendanceShortage: number
  attendanceRatio: number
  dailyTarget: number
  hourlyStd: number

  // 数据画像
  yieldBase: number
  finalYieldBase: number
  outputBase: number
  speedBase: number
  downtimeBase: number
  defectMult: number
  machineLoad: number

  // 标识信息
  staffName: string
  workOrderPrefix: string
  productModel: string
  cityCode: string
  workOrderNo1: string
  workOrderNo2: string
  workOrderNo3: string

  // 关注重点
  focusDefects: string[]
  focusArea: string
  focusKeyPoint: string

  // 线体基线
  lineBaseline: SmtLineBaseline
}

// ────────────────────────────────────────────────────────────────────────────
//  客户画像表
// ────────────────────────────────────────────────────────────────────────────

export const customerProfiles: Record<string, SmtCustomerProfile> = {
  示例客户: {
    label: '示例客户',
    yieldBase: 98.5,
    outputBase: 3800,
    speedBase: 7.6,
    downtimeBase: 10,
    defectMult: 1.0,
    machineLoad: 3,
    staffName: '王立',
    workOrderPrefix: 'WO-XMI',
    productModel: '示例客户定制模组',
    cityCode: 'XMI',
  },
  OV: {
    label: 'OV',
    yieldBase: 97.8,
    outputBase: 3600,
    speedBase: 7.8,
    downtimeBase: 14,
    defectMult: 1.1,
    machineLoad: 4,
    staffName: '陈曦',
    workOrderPrefix: 'WO-OV',
    productModel: 'OV 通用主板',
    cityCode: 'OV',
  },
  汽车电子: {
    label: '汽车电子',
    yieldBase: 99.2,
    outputBase: 3200,
    speedBase: 8.2,
    downtimeBase: 8,
    defectMult: 0.8,
    machineLoad: 2,
    staffName: '林峰',
    workOrderPrefix: 'WO-AE',
    productModel: '车载控制单元',
    cityCode: 'AE',
  },
  三星: {
    label: '三星',
    yieldBase: 98.0,
    outputBase: 3500,
    speedBase: 7.9,
    downtimeBase: 16,
    defectMult: 1.05,
    machineLoad: 5,
    staffName: '张敏',
    workOrderPrefix: 'WO-SEC',
    productModel: '三星 SMT 模组',
    cityCode: 'SEC',
  },
}

// ────────────────────────────────────────────────────────────────────────────
//  线体基线表
// ────────────────────────────────────────────────────────────────────────────

export const lineBaselines: Record<string, SmtLineBaseline> = {
  // 示例客户线体
  '24S04': {
    label: '示例客户-24S04线', yieldBase: 98.5, outputBase: 3800, speedBase: 7.6,
    downtimeBase: 10, defectMultiplier: 1.0, machineLoad: 3,
    defectWeights: [1.0, 0.9, 0.8, 0.7, 0.5], tempBase: 24.8, humBase: 47,
  },
  '24F03': {
    label: '示例客户-24F03线', yieldBase: 98.3, outputBase: 3700, speedBase: 7.7,
    downtimeBase: 11, defectMultiplier: 1.0, machineLoad: 3,
    defectWeights: [1.0, 0.9, 0.8, 0.7, 0.5], tempBase: 24.9, humBase: 47,
  },
  '22G19': {
    label: '示例客户-22G19线', yieldBase: 98.4, outputBase: 3750, speedBase: 7.6,
    downtimeBase: 10, defectMultiplier: 1.0, machineLoad: 3,
    defectWeights: [1.0, 0.9, 0.8, 0.7, 0.5], tempBase: 24.7, humBase: 46,
  },
  '23F06': {
    label: '示例客户-23F06线', yieldBase: 98.6, outputBase: 3850, speedBase: 7.5,
    downtimeBase: 9, defectMultiplier: 1.0, machineLoad: 3,
    defectWeights: [1.0, 0.9, 0.8, 0.7, 0.5], tempBase: 24.8, humBase: 47,
  },
  '22F03': {
    label: '示例客户-22F03线', yieldBase: 97.5, outputBase: 2800, speedBase: 9.0,
    downtimeBase: 18, defectMultiplier: 1.3, machineLoad: 4,
    defectWeights: [0.6, 0.7, 0.8, 1.0, 0.9], tempBase: 25.0, humBase: 48,
  },
  '23C06': {
    label: '示例客户-23C06线', yieldBase: 98.2, outputBase: 3650, speedBase: 7.8,
    downtimeBase: 12, defectMultiplier: 1.0, machineLoad: 3,
    defectWeights: [1.0, 0.9, 0.8, 0.7, 0.5], tempBase: 24.6, humBase: 46,
  },
  '22P03': {
    label: '示例客户-22P03线', yieldBase: 98.8, outputBase: 3900, speedBase: 7.4,
    downtimeBase: 8, defectMultiplier: 0.9, machineLoad: 2,
    defectWeights: [0.9, 0.8, 0.7, 0.6, 0.4], tempBase: 24.5, humBase: 45,
  },
  // OV 线体
  '34S06': {
    label: 'OV-34S06线', yieldBase: 97.8, outputBase: 3600, speedBase: 7.8,
    downtimeBase: 14, defectMultiplier: 1.1, machineLoad: 4,
    defectWeights: [1.1, 1.0, 0.9, 0.8, 0.6], tempBase: 25.0, humBase: 48,
  },
  '34T03': {
    label: 'OV-34T03线', yieldBase: 97.6, outputBase: 3500, speedBase: 7.9,
    downtimeBase: 15, defectMultiplier: 1.1, machineLoad: 4,
    defectWeights: [1.1, 1.0, 0.9, 0.8, 0.6], tempBase: 25.1, humBase: 48,
  },
  '33GL4': {
    label: 'OV-33GL4线', yieldBase: 97.5, outputBase: 3400, speedBase: 8.0,
    downtimeBase: 16, defectMultiplier: 1.2, machineLoad: 5,
    defectWeights: [1.2, 1.1, 1.0, 0.9, 0.7], tempBase: 25.2, humBase: 49,
  },
  '33FL7': {
    label: 'OV-33FL7线', yieldBase: 97.7, outputBase: 3550, speedBase: 7.9,
    downtimeBase: 15, defectMultiplier: 1.1, machineLoad: 4,
    defectWeights: [1.1, 1.0, 0.9, 0.8, 0.6], tempBase: 25.0, humBase: 48,
  },
  '33PL5': {
    label: 'OV-33PL5线', yieldBase: 98.0, outputBase: 3700, speedBase: 7.7,
    downtimeBase: 12, defectMultiplier: 1.0, machineLoad: 3,
    defectWeights: [1.0, 0.9, 0.8, 0.7, 0.5], tempBase: 24.8, humBase: 47,
  },
  // 汽车电子线体
  '34S11': {
    label: '汽车电子-34S11线', yieldBase: 99.2, outputBase: 3200, speedBase: 8.2,
    downtimeBase: 8, defectMultiplier: 0.8, machineLoad: 2,
    defectWeights: [0.8, 0.7, 0.6, 0.5, 0.3], tempBase: 24.5, humBase: 45,
  },
  '33F02': {
    label: '汽车电子-33F02线', yieldBase: 99.0, outputBase: 3100, speedBase: 8.3,
    downtimeBase: 9, defectMultiplier: 0.8, machineLoad: 2,
    defectWeights: [0.8, 0.7, 0.6, 0.5, 0.3], tempBase: 24.4, humBase: 44,
  },
  // 三星线体
  N4SMT10: {
    label: '三星-N4SMT10线', yieldBase: 98.0, outputBase: 3500, speedBase: 7.9,
    downtimeBase: 16, defectMultiplier: 1.05, machineLoad: 5,
    defectWeights: [1.2, 1.1, 1.0, 0.9, 0.7], tempBase: 25.3, humBase: 50,
  },
  N4TE03: {
    label: '三星-N4TE03线', yieldBase: 97.8, outputBase: 3400, speedBase: 8.0,
    downtimeBase: 17, defectMultiplier: 1.05, machineLoad: 5,
    defectWeights: [1.2, 1.1, 1.0, 0.9, 0.7], tempBase: 25.4, humBase: 50,
  },
  NB3L07: {
    label: '三星-NB3L07线', yieldBase: 97.9, outputBase: 3450, speedBase: 8.0,
    downtimeBase: 18, defectMultiplier: 1.1, machineLoad: 5,
    defectWeights: [1.2, 1.1, 1.0, 0.9, 0.7], tempBase: 25.5, humBase: 51,
  },
  NB3F07: {
    label: '三星-NB3F07线', yieldBase: 98.1, outputBase: 3550, speedBase: 7.8,
    downtimeBase: 16, defectMultiplier: 1.05, machineLoad: 5,
    defectWeights: [1.2, 1.1, 1.0, 0.9, 0.7], tempBase: 25.3, humBase: 50,
  },
  NB3P04: {
    label: '三星-NB3P04线', yieldBase: 98.3, outputBase: 3600, speedBase: 7.7,
    downtimeBase: 14, defectMultiplier: 1.0, machineLoad: 4,
    defectWeights: [1.1, 1.0, 0.9, 0.8, 0.6], tempBase: 25.1, humBase: 49,
  },
}

// ────────────────────────────────────────────────────────────────────────────
//  线体展示参数表
// ────────────────────────────────────────────────────────────────────────────

export const lineDisplayParams: Record<string, SmtLineDisplayParams> = {
  // 示例客户
  '24S04': { attendance: 20, attendanceStandard: 20, dailyTarget: 4000, hourlyStandardOutput: 400 },
  '24F03': { attendance: 19, attendanceStandard: 20, dailyTarget: 3900, hourlyStandardOutput: 390 },
  '22G19': { attendance: 18, attendanceStandard: 18, dailyTarget: 3800, hourlyStandardOutput: 380 },
  '23F06': { attendance: 21, attendanceStandard: 22, dailyTarget: 4100, hourlyStandardOutput: 410 },
  '22F03': { attendance: 12, attendanceStandard: 15, dailyTarget: 2800, hourlyStandardOutput: 280 },
  '23C06': { attendance: 17, attendanceStandard: 18, dailyTarget: 3700, hourlyStandardOutput: 370 },
  '22P03': { attendance: 22, attendanceStandard: 22, dailyTarget: 4200, hourlyStandardOutput: 420 },
  // OV
  '34S06': { attendance: 18, attendanceStandard: 20, dailyTarget: 3600, hourlyStandardOutput: 360 },
  '34T03': { attendance: 17, attendanceStandard: 18, dailyTarget: 3500, hourlyStandardOutput: 350 },
  '33GL4': { attendance: 16, attendanceStandard: 18, dailyTarget: 3400, hourlyStandardOutput: 340 },
  '33FL7': { attendance: 19, attendanceStandard: 20, dailyTarget: 3700, hourlyStandardOutput: 370 },
  '33PL5': { attendance: 20, attendanceStandard: 20, dailyTarget: 3800, hourlyStandardOutput: 380 },
  // 汽车电子
  '34S11': { attendance: 22, attendanceStandard: 22, dailyTarget: 3200, hourlyStandardOutput: 320 },
  '33F02': { attendance: 20, attendanceStandard: 20, dailyTarget: 3100, hourlyStandardOutput: 310 },
  // 三星
  N4SMT10: { attendance: 25, attendanceStandard: 24, dailyTarget: 3500, hourlyStandardOutput: 350 },
  N4TE03: { attendance: 23, attendanceStandard: 24, dailyTarget: 3400, hourlyStandardOutput: 340 },
  NB3L07: { attendance: 22, attendanceStandard: 24, dailyTarget: 3300, hourlyStandardOutput: 330 },
  NB3F07: { attendance: 24, attendanceStandard: 24, dailyTarget: 3500, hourlyStandardOutput: 350 },
  NB3P04: { attendance: 23, attendanceStandard: 22, dailyTarget: 3600, hourlyStandardOutput: 360 },
}

// ────────────────────────────────────────────────────────────────────────────
//  制程段画像表
// ────────────────────────────────────────────────────────────────────────────

export const processProfiles: Record<string, SmtProcessProfile> = {
  SMT: {
    label: 'SMT贴片段',
    focusDefects: ['锡桥', '偏移', '少锡'],
    fpyOffset: 0, finalOffset: 0, speedOffset: 0,
    outputOffset: 0, downtimeOffset: 0, loadOffset: 0,
  },
  TEST: {
    label: '板测测试段',
    focusDefects: ['误测', '漏测', '接触不良'],
    fpyOffset: -0.3, finalOffset: -0.2, speedOffset: 0.2,
    outputOffset: -100, downtimeOffset: 2, loadOffset: 1,
  },
  预组段: {
    label: '预组装段',
    focusDefects: ['错件', '缺件', '反向'],
    fpyOffset: -0.5, finalOffset: -0.3, speedOffset: 0.3,
    outputOffset: -200, downtimeOffset: 3, loadOffset: 1,
  },
  组装: {
    label: '组装段',
    focusDefects: ['螺丝不良', '排线不良', '外观不良'],
    fpyOffset: -0.4, finalOffset: -0.3, speedOffset: 0.4,
    outputOffset: -150, downtimeOffset: 2, loadOffset: 1,
  },
  维修: {
    label: '组装维修段',
    focusDefects: ['虚焊', '立碑', '锡珠', '锡桥'],
    fpyOffset: -1.5, finalOffset: -1.0, speedOffset: 1.0,
    outputOffset: -500, downtimeOffset: 8, loadOffset: 2,
  },
  二测: {
    label: '二次测试段',
    focusDefects: ['功能异常', '信号弱'],
    fpyOffset: -0.2, finalOffset: -0.1, speedOffset: 0.1,
    outputOffset: -80, downtimeOffset: 1, loadOffset: 0,
  },
  包装: {
    label: '包装段',
    focusDefects: ['标签错误', '包装破损', '附件遗漏'],
    fpyOffset: -0.1, finalOffset: -0.1, speedOffset: -0.2,
    outputOffset: 100, downtimeOffset: -2, loadOffset: -1,
  },
}

// ────────────────────────────────────────────────────────────────────────────
//  通用 resolve 函数 (所有看板共享)
// ────────────────────────────────────────────────────────────────────────────

/**
 * 根据筛选条件解析完整数据画像
 *
 * 当前实现: 纯前端 mock 计算 (确定性, 无副作用)
 * 后期替换:
 *   ```typescript
 *   export async function resolveDataProfile(filters): Promise<DashboardDataProfile> {
 *     const response = await request({ url: '/v1/smt/data-profile', params: filters })
 *     return response.data
 *   }
 *   ```
 */
export function resolveDataProfile(filters: {
  /** 客户由标准线体看板查询条件传入，旧入口仍可通过制程段 + 线体兼容推导。 */
  customer?: string
  processSection: string
  line: string
  mode: string
  date: string
}): DashboardDataProfile {
  const { customer: requestedCustomer, processSection, line, mode, date } = filters
  const context = resolveDashboardContext({ customer: requestedCustomer, processSection, line })
  if (!context) {
    throw new Error(`[SMT Data] 未配置制程段 + 线体组合: ${processSection} / ${line}`)
  }
  const customer = context.customer

  const cp = customerProfiles[customer]
  const lb = lineBaselines[line]
  const dp = lineDisplayParams[line]
  const pp = processProfiles[processSection]
  if (!cp || !lb || !dp || !pp) {
    throw new Error(`[SMT Data] 组合基础数据不完整: ${processSection} / ${line}`)
  }

  // 日期波动 (确定性 seed)
  const dateSum = date.split('-').reduce((s, p) => s + Number(p), 0)
  const dateSeed = (dateSum % 7) - 3
  const dateAdj = {
    yieldAdj: dateSeed * 0.06,
    outputAdj: dateSeed * 28,
    speedAdj: dateSeed * 0.04,
    downtimeAdj: dateSeed * 1.4,
    loadAdj: Math.abs(dateSeed) > 1 ? 1 : 0,
  }

  // 出勤
  const attendance = dp.attendance
  const attendanceStd = dp.attendanceStandard
  const attendanceRatio = attendanceStd > 0 ? Number((attendance / attendanceStd).toFixed(2)) : 1
  const attendanceShortage = Math.max(0, attendanceStd - attendance)
  const attendancePenalty = attendanceRatio < 0.95 ? Number(((1 - attendanceRatio) * 0.4).toFixed(2)) : 0

  // 目标
  const dailyTarget = dp.dailyTarget
  const hourlyStd = dp.hourlyStandardOutput

  // 数据画像计算
  const yieldBase = Number((cp.yieldBase + pp.fpyOffset + dateAdj.yieldAdj - attendancePenalty * 2).toFixed(2))
  const finalYieldBase = Number((cp.yieldBase + 0.9 + pp.finalOffset + dateAdj.yieldAdj - attendancePenalty).toFixed(2))
  const outputBase = Math.max(200, Math.round(cp.outputBase + pp.outputOffset + dateAdj.outputAdj - attendancePenalty * 200))
  const speedBase = Number((cp.speedBase + pp.speedOffset + dateAdj.speedAdj + attendancePenalty * 0.3).toFixed(2))
  const downtimeBase = Math.max(2, Math.round(cp.downtimeBase + pp.downtimeOffset + dateAdj.downtimeAdj + attendancePenalty * 4))
  const defectMult = Number((cp.defectMult + (attendanceRatio < 0.9 ? 0.2 : 0)).toFixed(2))
  const machineLoad = Math.max(1, cp.machineLoad + pp.loadOffset + dateAdj.loadAdj)

  // 工单号
  const dateTag = date.replace(/-/g, '').slice(2)
  const workOrderNo1 = `${cp.workOrderPrefix}-${processSection.slice(0, 3)}-${dateTag}-01`
  const workOrderNo2 = `${cp.workOrderPrefix}-${processSection.slice(0, 3)}-${dateTag}-02`
  const workOrderNo3 = `${cp.workOrderPrefix}-${processSection.slice(0, 3)}-${dateTag}-03`

  return {
    customer,
    customerLabel: cp.label,
    processSection,
    processLabel: pp.label,
    line,
    lineLabel: lb.label,
    mode,
    date,

    attendance,
    attendanceStd,
    attendanceShortage,
    attendanceRatio,
    dailyTarget,
    hourlyStd,

    yieldBase,
    finalYieldBase,
    outputBase,
    speedBase,
    downtimeBase,
    defectMult,
    machineLoad,

    staffName: cp.staffName,
    workOrderPrefix: cp.workOrderPrefix,
    productModel: cp.productModel,
    cityCode: cp.cityCode,
    workOrderNo1,
    workOrderNo2,
    workOrderNo3,

    focusDefects: pp.focusDefects,
    focusArea: pp.label,
    focusKeyPoint: '印刷参数 + 钢网清洁',

    lineBaseline: lb,
  }
}

// ────────────────────────────────────────────────────────────────────────────
//  ESD 矩阵数据 Mock 表 (区域 10 ESD 实时监测栏)
//  后期替换为:
//    export async function resolveEsdMatrix(line: string): Promise<EsdMatrixData> {
//      const res = await request({ url: '/v1/smt/esd-matrix', params: { line } })
//      return res.data
//    }
// ────────────────────────────────────────────────────────────────────────────

/** 通用机台列头（所有线体共享） */
const DEFAULT_MACHINES = ['M4', 'M1', 'M2', 'M6', 'M7', 'M3', 'M5', 'M8', 'M9']

/** 线体 ESD 矩阵 Mock 数据 */
export const esdMatrixMocks: Record<string, EsdMatrixData> = {
  // 示例客户线体
  '24S04': {
    machines: DEFAULT_MACHINES,
    rows: [
      [
        { station: '扣屏BT', status: 'normal', anomalyCount: 0 },
        { station: 'TF拉拔', status: 'normal', anomalyCount: 2 },
        { station: '装前膜胶', status: 'normal', anomalyCount: 1 },
        { station: '中框外观', status: 'normal', anomalyCount: 1 },
        { station: '扣合中框-2', status: 'normal', anomalyCount: 0 },
        { station: '扣同轴线', status: 'normal', anomalyCount: 0 },
        { station: '装电池', status: 'normal', anomalyCount: 3 },
        { station: 'AECK测试', status: 'normal', anomalyCount: 7 },
        { station: 'CCD扣合电池', status: 'normal', anomalyCount: 0 },
      ],
      [
        { station: '物料区', status: 'normal', anomalyCount: 0 },
        { station: '装马达', status: 'normal', anomalyCount: 7 },
        { station: '主板绑定', status: 'normal', anomalyCount: 28 },
        { station: '扣合指纹BTB-2', status: 'normal', anomalyCount: 0 },
        { station: '装整机保护套', status: 'normal', anomalyCount: 0 },
        { station: '理同轴线', status: 'normal', anomalyCount: 0 },
        { station: '装FBO X', status: 'warning', anomalyCount: 6 },
        { station: '开机', status: 'normal', anomalyCount: 6 },
        { station: 'CCD扣合电池', status: 'normal', anomalyCount: 0 },
      ],
      [
        { station: '装主摄', status: 'normal', anomalyCount: 0 },
        { station: '小板外观检查', status: 'normal', anomalyCount: 10 },
        { station: '装前膜', status: 'normal', anomalyCount: 5 },
        { station: '扣合指纹BTB-1', status: 'normal', anomalyCount: 0 },
        { station: '扣合中框-1', status: 'normal', anomalyCount: 16 },
        { station: '撕前壳屏LCD排线', status: 'normal', anomalyCount: 15 },
        { station: '电池BTB扣合', status: 'warning', anomalyCount: 7 },
        { station: '/', status: 'empty', anomalyCount: 0 },
        { station: '/', status: 'empty', anomalyCount: 0 },
      ],
      [
        { station: '6线维修', status: 'normal', anomalyCount: 0 },
        { station: '小板装配', status: 'normal', anomalyCount: 16 },
        { station: '小板外观检查', status: 'normal', anomalyCount: 7 },
        { station: '/', status: 'empty', anomalyCount: 28 },
        { station: '/', status: 'empty', anomalyCount: 0 },
        { station: '6线电池盖维修', status: 'normal', anomalyCount: 0 },
        { station: '6线维修', status: 'normal', anomalyCount: 0 },
        { station: '/', status: 'empty', anomalyCount: 0 },
        { station: '/', status: 'empty', anomalyCount: 0 },
      ],
    ],
  },
  // 其他线体 fallback 到 24S04
}

/**
 * 根据线体解析 ESD 矩阵数据
 *
 * 当前实现: 从 Mock 表读取 (fallback 到 24S04)
 * 后期替换:
 *   ```typescript
 *   export async function resolveEsdMatrix(line: string): Promise<EsdMatrixData> {
 *     const res = await request({ url: '/v1/smt/esd-matrix', params: { line } })
 *     return res.data
 *   }
 *   ```
 */
export function resolveEsdMatrix(line: string): EsdMatrixData {
  return esdMatrixMocks[line] || esdMatrixMocks['24S04'] || { machines: DEFAULT_MACHINES, rows: [] }
}
