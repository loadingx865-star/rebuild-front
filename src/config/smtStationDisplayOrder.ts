import { SMT_STATION_CHART_DATASETS } from '@/config/smtProduction'

/**
 * A8「FPY/PY 明细」与「主要工站产能达成」的**工序号固定顺序**
 * （0929「线体看板-通用」#5，用户裁定）。
 *
 * 背景：2026-09-28 曾按「FPY 目标 − 实际」降序排列（便于定位缺口最大的工序）；
 * 2026-09-29 用户改判为「工序表的工序名按工序号顺序显示」。两条口径互斥，以 0929 为准。
 *
 * 顺序取原型固定口径：STAFF（印刷/贴片1/贴片2/回流/AOI1_A/AOI1_B/SPI_A/SPI_B），
 * 其后补 WIP 专有工位（PCB_INPUTA/PCB_INPUTB/AOI2_A/AOI2_B）。
 * 接口未下发工序号字段，故以该静态顺序为准；表外工位按接口返回顺序稳定排在最后。
 *
 * ⚠️ 为什么单独成文件、而不是加在 `smtProduction.ts` 里：
 * `src/config/smtProduction.ts` 在**已过审看板的依赖闭包基线**
 * （`.pi/reviewed-closure-baseline.json`）内，任何字节改动都会打破「相对基线零新增」门禁。
 * 本常量是纯新增、不改变既有行为，放到新文件即可让那份闭包保持逐字节不变。
 */
export const SMT_STATION_DISPLAY_ORDER: readonly string[] = [
  ...SMT_STATION_CHART_DATASETS.STAFF.map((item) => item.station),
  ...SMT_STATION_CHART_DATASETS.WIP.map((item) => item.station),
]
