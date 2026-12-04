/**
 * 看板筛选选项 - 模拟数据 (Mock Data)
 *
 * 集中管理所有看板的模拟筛选选项
 * 数据与看板内 queryFields[].options 完全一致, 作为唯一数据源 (Single Source of Truth)
 *
 * 使用场景:
 *  - 客户演示模式 (USE_MOCK_DATA = true)
 *  - 后端接口未就绪时
 *  - 离线/前端独立调试
 *
 * 后续替换为真实接口:
 *  1. 在 src/api/filterOptions.ts 中将 USE_MOCK_DATA 改为 false
 *  2. 在 fetchFilterOptions 中实现真实接口调用
 *  3. 本文件可保留作为降级方案 (网络异常时使用)
 */

import type { DashboardFilterOptions } from '@/types/filterOptions'
import {
  getDashboardLines,
  getDashboardProcessSections,
  resolveDashboardContext,
} from '@/config/smtLayoutProfiles'
import { lineDisplayParams } from '@/config/smtDataBase'

/**
 * 模拟数据集合: 看板编码 → 筛选选项
 * 字段名 (key) 与 Portal 中 dashboardCodeToFields 的 key 一一对应
 */
export const MOCK_FILTER_OPTIONS: Record<string, DashboardFilterOptions> = {
  /**
   * 贴片生产达成看板 - 12 维筛选条件
   * 标准线体看板使用客户 + 制程段决定区域展示 Profile；线体负责数据范围。
   */
  smt_production_achievement: {
    customer: ['OV', '汽车电子', '三星'],
    base: ['惠州', '南昌'],
    department: ['制造一部', '制造二部', '制造三部', '制造四部'],
    workshop: ['SMT一车间', 'SMT二车间', 'SMT三车间', 'SMT四车间'],
    majorLine: ['制造一部', '制造二部', '制造三部', '制造四部'],
    processSection: ['SMT', 'TEST', '预组段', '组装', '维修', '二测', '包装'],
    line: [
      '24S04', '24F03', '22G19', '23F06', '22F03', '23C06', '22P03',
      '34S06', '34T03', '33GL4', '33FL7', '33PL5',
      '34S11', '33F02',
      'N4SMT10', 'N4TE03', 'NB3L07', 'NB3F07', 'NB3P04', 'NB3P06',
    ],
    model: ['示例客户客户定制', '通用看板', '制造二部', '南昌一部', '南昌六部'],
  },

  /**
   * 主板维修看板
   */
  motherboard_repair: {
    base: ['惠州', '南昌'],
    department: ['惠州-制造-制造三部【二期】', '南昌-制造-制造一部'],
    accountSet: ['惠州-制造-制造三部【二期】', '南昌-制造-制造一部'],
    workshop: ['TS'],
    customerType: ['所有客户', '示例客户客户', '示例客户WIP'],
    project: ['项目A', '项目B'],
  },

  /**
   * 中控看板-HMI：组织层级筛选走 KBN-03 示例客户定制路由，生产指标由 snapshot 提供。
   */
  packaging_production: {
    base: ['惠州'],
    accountSet: ['惠州-制造-制造三部【二期】'],
    department: ['惠州-制造-制造三部【二期】'],
    workshop: ['SMT2(贴片)'],
  },

  /**
   * 工单查询看板
   */
  work_order_query: {
    base: ['惠州', '南昌'],
    department: ['制造一部', '制造三部', '制造五部'],
    workshop: ['组装一车间', '组装二车间'],
    processSection: ['组装', '模组'],
    line: ['24S04', '24F03', '34S06'],
    project: ['项目A', '项目B', '通用项目'],
    workOrder: ['12STL2612647050622', '12STL2612647060622', '12STL2612647070722'],
    leader: ['段复兴', '王绍华', '何永墙'],
    partNumber: ['6810M13384', '6830M04218', '5070M04564'],
    // 客户字段已从面板隐藏；保留底层默认值供旧 Mock/查询逻辑兼容。
    customer: ['通用'],
  },

  /**
   * 中央控制看板
   */
  central_control: {
    base: ['惠州'],
    accountSet: ['惠州-制造-制造一部【二期4楼】'],
    workshop: ['FA6(组装)'],
    // 客户不再显示在通用中控看板筛选面板，底层固定保留通用模式。
    customer: ['通用'],
  },

  /**
   * Feeder 保养看板
   */
  feeder_maintenance: {
    base: ['惠州', '南昌'],
    department: ['惠州-制造-制造三部【二期】'],
    workshop: ['SMT一车间', 'SMT二车间', '组装车间'],
    line: ['24S04', '24F03', '34S06'],
  },

  /**
   * 贴片维修工单看板
   */
  smt_repair_workorder: {
    base: ['惠州'],
    department: ['惠州-制造-制造三部【二期】'],
    accountSet: ['惠州-制造-制造三部【二期】'],
    workshop: ['TS'],
    project: ['M152', 'M153', 'X15 Pro'],
    customer: ['客户A', '客户B', '内部项目'],
    model: ['M152', 'M153', 'X15 Pro'],
  },

  /**
   * 生产工序在制品看板
   */
  production_process_wip: {
    base: ['惠州基地', '南昌基地'],
    department: ['制造一部', '制造二部', '制造三部'],
    workshop: ['SMT一车间', '组装车间', '测试车间'],
    processSection: ['SMT', '板测', '组装', '包装'],
    line: ['24S04', '24F03', '34S06'],
  },

  /**
  * 贴片物料扣料看板
  */
  smt_material_deduction: {
    base: ['惠州', '南昌'],
    department: [
      '惠州-制造-制造一部【二期4楼】',
      '惠州-制造-制造一部【二期2&3楼】',
      '惠州-制造-制造五部',
      '惠州-制造-制造三部【二期】',
      '惠州-制造-制造三部【三期】',
      '南昌-制造-制造三部',
      '南昌-制造-制造五部',
      '南昌-制造-制造二部',
      '南昌-制造-制造一部',
    ],
    lineCode: ['23S03', '23S04', '24S01'],
    track: ['A轨', 'B轨'],
  },

  /**
   * 钢网状态看板
   */
  stencil_status: {
    base: ['惠州', '南昌'],
    accountSet: [
      '惠州-制造-制造一部【二期4楼】',
      '惠州-制造-制造一部【二期2&3楼】',
      '惠州-制造-制造五部',
      '惠州-制造-制造三部【二期】',
      '惠州-制造-制造三部【三期】',
      '南昌-制造-制造三部',
      '南昌-制造-制造五部',
      '南昌-制造-制造二部',
      '南昌-制造-制造一部',
    ],
    workshop: ['三部SMT贴片车间', 'SMT一车间'],
    line: ['23S16', '23S17'],
    status: [
      '待钢网检测',
      '待清洗',
      '使用中',
      '出库',
      '在库',
      '报废',
    ],
  },

  /**
   * 板卡测试状态看板
   */
  board_test_status: {
    base: ['惠州', '南昌'],
    department: ['制造一部', '制造二部', '制造三部'],
    majorLine: ['大线A', '大线B'],
    workshop: ['板测一车间', '板测二车间'],
    mode: ['简化版', '明细版'],
    line: ['测试线01', '测试线02', '测试线03'],
    positionResource: ['岗位资源A', '岗位资源B'],
    process: ['ICT', 'FCT', '功能测试'],
  },

  /**
   * 关键人员出勤看板
   */
  key_personnel_attendance: {
    base: ['惠州', '南昌'],
    accountSet: [
      '南昌-制造-制造一部',
      '南昌-制造-制造二部',
      '南昌-制造-制造三部',
      '南昌-制造-制造五部',
      '南昌-制造-制造六部',
    ],
    department: ['制造一部', '制造三部', '制造四部', '包装部', '制造六部'],
    workshop: ['组装一车间', '包装车间'],
    processSection: ['组装', '包装', '贴片'],
  },

  /**
  * 组装工单看板
  */
  assembly_work_order: {
    base: ['惠州'],
    department: ['惠州惠州五部', '制造一部', '制造二部'],
    workshop: ['组装一车间', '组装二车间'],
    processSection: ['SMT', '预组', '组装', '包装'],
    line: ['组装线01', '组装线02', '组装线03'],
    project: ['项目A', '项目B', '通用项目'],
    materialNo: ['料号A', '料号B', '料号C'],
    workOrder: ['WO20260723001', 'WO20260723002'],
  },

  /**
  * 贴片头使用看板
  */
  paste_head_usage: {
    base: ['惠州', '南昌'],
    department: ['惠州-制造-制造三部【二期】'],
    workshop: ['SMT一车间'],
    dashboardType: ['贴片头看板', '吸嘴看板'],
  },

  /**
   * SMT贴片头使用看板（与 SMT 吸嘴使用看板保持相同筛选项）
   */
  smt_paste_head_usage: {
    base: ['惠州', '南昌'],
    department: ['惠州-制造-制造三部【二期】'],
    workshop: ['SMT一车间'],
    dashboardType: ['贴片头看板', '吸嘴看板'],
  },

  /**
   * HMI-线体看板：客户固定为示例客户，制程段决定布局，线体只选择具体数据。
   */
  line_body: {
    base: ['惠州', '南昌'],
    department: ['制造一部', '制造二部', '制造三部', '制造四部'],
    workshop: ['SMT一车间', 'SMT二车间', 'SMT三车间', 'SMT四车间'],
    processSection: ['SMT', 'TEST', '预组段', '组装', '维修', '二测', '包装'],
    line: ['24S04', '24F03', '22G19', '23F06', '22F03', '23C06', '22P03'],
    model: ['示例客户客户定制'],
  },
  hmi_line_dashboard: {
    base: ['惠州', '南昌'],
    department: ['制造一部', '制造二部', '制造三部', '制造四部'],
    workshop: ['SMT一车间', 'SMT二车间', 'SMT三车间', 'SMT四车间'],
    processSection: ['SMT', 'TEST', '预组段', '组装', '维修', '二测', '包装'],
    line: ['24S04', '24F03', '22G19', '23F06', '22F03', '23C06', '22P03'],
    model: ['示例客户客户定制'],
  },

  /**
   * 设备保养看板
   */
  equipment_maintenance: {
    base: ['惠州', '南昌'],
    factory: ['惠州厂部', '南昌厂部'],
    department: ['制造一部', '制造二部', '制造三部'],
    workshop: ['制造一部', '制造二部', '制造五部'],
    processSection: ['贴片', '板测', '组装', '包装'],
  },

  /**
   * 人员资质看板
   */
  personnel_qualification: {
    base: ['惠州', '南昌'],
    department: ['惠州-制造-制造三部【二期】'],
    workshop: ['惠州-制造-制造三部【二期】'],
    process: ['SMT', '板测', '组装', '包装'],
    processSection: ['SMT', '板测', '组装', '包装'],
    line: ['24S04', '24F03', '34S06'],
    taktMinutes: ['5', '10'],
    qualification: ['SMT操作证', '回流焊证', 'AOI操作证', '维修证', '检验员证'],
    status: ['有效', '即将过期', '已过期'],
  },

  /**
   * 零缺陷看板
   */
  zero_defect: {
    base: ['惠州', '南昌'],
    department: ['惠州-制造-制造三部【二期】'],
    // 零缺陷族的 workshop 字段标签是“制造部”，不是生产车间。
    workshop: ['惠州-制造-制造三部【二期】'],
    line: ['24S04'],
    taktMinutes: ['5', '10'],
  },
}

/**
 * 模拟异步获取筛选选项
 *
 * 模拟 100-200ms 网络延迟, 与真实接口行为一致
 * 后续真实接口对接时, 只需在 src/api/filterOptions.ts 中替换为真实调用
 *
 * @param dashboardCode 看板编码
 * @returns 该看板的所有筛选选项
 */
export async function fetchMockFilterOptions(dashboardCode: string): Promise<DashboardFilterOptions> {
  // 模拟网络延迟
  await new Promise((resolve) => setTimeout(resolve, 100 + Math.random() * 100))

  const options = MOCK_FILTER_OPTIONS[dashboardCode]
  if (!options) {
    // 看板编码无对应选项时, 返回空对象而非抛出异常, 便于前端容错
    if (import.meta.env.DEV) {
      console.warn(`[Mock] 看板 ${dashboardCode} 无筛选选项配置`)
    }
    return {}
  }

  // 返回深拷贝, 避免外部修改 mock 源数据
  return JSON.parse(JSON.stringify(options))
}

// ────────────────────────────────────────────────────────────────────────────
//  SMT 贴片生产达成看板 — 两级级联筛选 Mock 数据
//
//  级联关系:
//    processSection → lines
//    processSection + line → 内部客户上下文、机型和看板 Profile
//
//  后期替换为 API:
//    GET /v1/dashboard/smt/options/process-sections
//    GET /v1/dashboard/smt/options/lines?processSection={processSection}
//    GET /v1/dashboard/smt/options/models?processSection={processSection}&line={line}
// ────────────────────────────────────────────────────────────────────────────

/** SMT 级联筛选数据源 — 保留 19 条显式线体组合，并支持制程段级布局覆盖 */
export const SMT_CASCADE_DATA = {
  /** 基地选项 (静态列表) */
  bases: ['惠州制造', '南昌制造', '嘉兴制造'],

  /** 制造部选项 (静态列表) */
  departments: ['制造一部', '制造二部', '制造三部', '制造四部'],

  /** 车间选项 (静态列表) */
  workshops: ['SMT车间', '组装车间', '测试车间', '包装车间'],

  /** 机型选项 (按客户分组) */
  modelsByCustomer: {
    示例客户: ['M152', 'M153', 'X15 Pro'],
    OV: ['Find X6', 'Reno10', 'A98'],
    汽车电子: ['ECU-001', 'BCM-200'],
    三星: ['Galaxy S24', 'Galaxy A54', 'Galaxy M34', 'M149'],
  } as Record<string, string[]>,

}

/** 模拟异步获取指定客户下全部有效制程段 */
export async function fetchMockSmtProcessSections(customer?: string): Promise<string[]> {
  await new Promise((r) => setTimeout(r, 50 + Math.random() * 50))
  return getDashboardProcessSections(customer)
}

/** 模拟异步获取指定客户 + 制程段下的有效量产线体 */
export async function fetchMockSmtLines(processSection: string, customer?: string): Promise<string[]> {
  await new Promise((r) => setTimeout(r, 50 + Math.random() * 50))
  return getDashboardLines(processSection, customer)
}

/** 模拟异步获取基地列表 */
export async function fetchMockSmtBases(): Promise<string[]> {
  await new Promise((r) => setTimeout(r, 30 + Math.random() * 30))
  return [...SMT_CASCADE_DATA.bases]
}

/** 模拟异步获取制造部列表 */
export async function fetchMockSmtDepartments(): Promise<string[]> {
  await new Promise((r) => setTimeout(r, 30 + Math.random() * 30))
  return [...SMT_CASCADE_DATA.departments]
}

/** 模拟异步获取车间列表 */
export async function fetchMockSmtWorkshops(): Promise<string[]> {
  await new Promise((r) => setTimeout(r, 30 + Math.random() * 30))
  return [...SMT_CASCADE_DATA.workshops]
}

/** 模拟异步获取客户 + 制程段 + 线体下的机型列表 */
export async function fetchMockSmtModels(
  processSection: string,
  line: string,
  customer?: string,
): Promise<string[]> {
  await new Promise((r) => setTimeout(r, 30 + Math.random() * 30))
  const context = resolveDashboardContext({ customer, processSection, line })
  return context ? SMT_CASCADE_DATA.modelsByCustomer[context.customer] ?? [] : []
}

/** 模拟异步获取某线体的展示参数预设值 (v3 §4.2/4.3) */
export async function fetchMockSmtLineDisplayParams(line: string): Promise<{
  attendance: number
  attendanceStandard: number
  dailyTarget: number
  hourlyStandardOutput: number
} | null> {
  await new Promise((r) => setTimeout(r, 20 + Math.random() * 20))
  return lineDisplayParams[line] ?? null
}
