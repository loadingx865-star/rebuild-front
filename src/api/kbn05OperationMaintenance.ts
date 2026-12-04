import { request } from './http'
import { requestFilterOptionList } from './filterOptionRequest'

const DASHBOARD_ENDPOINT = '/v1/dashboards/PRODUCTION_PROCESS_WIP'
const ENDPOINT = `${DASHBOARD_ENDPOINT}/operation-maintenance`

/**
 * KBN-05 工序维护行（GET / PUT / PATCH 服务端返回）。
 *
 * `sortNo` 保留序号，`sortno` 为独立工序顺序号；旧请求省略时保留已有值或按序号兼容。
 * `maintainer` / `maintainedAt` 由服务端写入；`customerName`、`processSection` 与 `opCode` 允许为空字符串。
 */
export interface Kbn05OperationMaintenanceRow {
  /** Metadata primary key is a string to preserve BIGINT precision. */
  id?: string
  sortNo: number
  sortno: number
  baseCode: string
  accountSet: string
  departmentName: string
  customerName: string
  processSection: string
  opUnifiedName: string
  opCode: string
  maintainer: string
  maintainedAt: string
}

/**
 * PUT / PATCH 提交的用户字段。
 *
 * `sortNo` 为可选的 1–2147483647 正整数，省略时兼容旧七字段自动编号；
 * `maintainer` / `maintainedAt` 由服务端生成，`customerName` / `opCode` 可为空字符串。
 */
export interface Kbn05OperationMaintenanceInput {
  sortNo?: number
  sortno?: number
  baseCode: string
  accountSet: string
  departmentName: string
  customerName: string
  processSection: string
  opUnifiedName: string
  opCode: string
}

export type Kbn05OperationMaintenanceResponse = {
  operations: Kbn05OperationMaintenanceRow[]
  warmupQueued: number
}

export async function fetchKbn05OperationMaintenance(): Promise<Kbn05OperationMaintenanceRow[]> {
  const response = await request<Kbn05OperationMaintenanceResponse>({ url: ENDPOINT, method: 'GET' })
  if (!response.success || !response.data) {
    throw new Error(response.message || '读取工序维护记录失败')
  }
  return response.data.operations
}

/**
 * 整表替换工序维护记录（后端清旧版本 + 插新版本）。
 *
 * 提交必须包含**全部**需要保留的行；漏掉的范围会被删除。
 */
export async function replaceKbn05OperationMaintenance(
  operations: Kbn05OperationMaintenanceInput[],
): Promise<Kbn05OperationMaintenanceResponse> {
  const response = await request<Kbn05OperationMaintenanceResponse>({
    url: ENDPOINT,
    method: 'PUT',
    data: { operations },
  })
  if (!response.success || !response.data) {
    throw new Error(response.message || '保存工序维护记录失败')
  }
  return response.data
}

/** 同范围同工序更新、新工序新增；文件外记录由服务端保留。 */
export async function mergeKbn05OperationMaintenance(
  operations: Kbn05OperationMaintenanceInput[],
): Promise<Kbn05OperationMaintenanceResponse> {
  const response = await request<Kbn05OperationMaintenanceResponse>({
    url: ENDPOINT,
    method: 'PATCH',
    data: { operations },
  })
  if (!response.success || !response.data) {
    throw new Error(response.message || '增量保存工序维护记录失败')
  }
  return response.data
}

function requireMaintenanceIds(rows: Kbn05OperationMaintenanceRow[]): void {
  const ids = rows.map((row) => row.id)
  if (rows.length === 0 || rows.length > 500
    || ids.some((id) => !id || !/^[1-9]\d{0,18}$/.test(id)) || new Set(ids).size !== ids.length) {
    throw new Error('记录 ID 无效或重复，请重新读取后操作。')
  }
}

/** Change only the displayed ID; the server rejects a stale expected record with 409. */
export async function updateKbn05OperationMaintenance(
  expected: Kbn05OperationMaintenanceRow, operation: Kbn05OperationMaintenanceInput,
): Promise<Kbn05OperationMaintenanceResponse> {
  requireMaintenanceIds([expected])
  const response = await request<Kbn05OperationMaintenanceResponse>({
    url: `${ENDPOINT}/${expected.id}`, method: 'PUT', data: { expected, operation },
  })
  if (!response.success || !response.data) throw new Error(response.code === 409
    ? '记录已被修改或删除，请重新读取后重试。' : response.message || '修改工序维护记录失败')
  return response.data
}

/** Explicit selections only; no replacement of unselected rows. */
export async function deleteKbn05OperationMaintenance(
  expected: Kbn05OperationMaintenanceRow[],
): Promise<Kbn05OperationMaintenanceResponse> {
  requireMaintenanceIds(expected)
  const response = await request<Kbn05OperationMaintenanceResponse>({
    url: ENDPOINT, method: 'DELETE', data: { expected },
  })
  if (!response.success || !response.data) throw new Error(response.code === 409
    ? '记录已被修改或删除，请重新读取后重试。' : response.message || '删除工序维护记录失败')
  return response.data
}

/** 填报表单级联：基地候选。 */
export interface Kbn05OperationMaintenanceBaseOption {
  baseCode: string
  displayName: string
}

/**
 * 填报表单级联：制造部候选。
 *
 * 后端 `/departments` 一次同时给出两列——
 * **账套显示名 = `displayName`，路由键 = `factoryCode`**（如 `LCT_MESSMT` / `惠州SMT`）。
 */
export interface Kbn05OperationMaintenanceDepartmentOption {
  factoryCode: string
  displayName: string
  baseCode: string
  routeId?: string
}

/** 填报表单级联：制造部级制程段候选（无需先选车间）。 */
export interface Kbn05OperationMaintenanceProcessSectionOption {
  processSection: string
}

export async function fetchKbn05OperationMaintenanceBases(): Promise<Kbn05OperationMaintenanceBaseOption[]> {
  return requestFilterOptionList<Kbn05OperationMaintenanceBaseOption>({
    url: `${DASHBOARD_ENDPOINT}/bases`,
    method: 'GET',
  }, '读取基地候选失败')
}

export async function fetchKbn05OperationMaintenanceDepartments(
  baseCode: string,
): Promise<Kbn05OperationMaintenanceDepartmentOption[]> {
  return requestFilterOptionList<Kbn05OperationMaintenanceDepartmentOption>({
    url: `${DASHBOARD_ENDPOINT}/departments?base=${encodeURIComponent(baseCode)}`,
    method: 'GET',
  }, '读取制造部候选失败')
}

export async function fetchKbn05OperationMaintenanceProcessSections(
  factoryCode: string,
): Promise<Kbn05OperationMaintenanceProcessSectionOption[]> {
  return requestFilterOptionList<Kbn05OperationMaintenanceProcessSectionOption>({
    url: `${DASHBOARD_ENDPOINT}/departments/${encodeURIComponent(factoryCode)}/process-sections`,
    method: 'GET',
  }, '读取制程段候选失败')
}
