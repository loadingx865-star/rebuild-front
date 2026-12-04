/** Display contract only; ranking, status and row order are supplied by the backend. */
export type DefectRankingType = 'FIRST_PASS' | 'FINAL_PASS'

export type DefectDetailRow = {
  rankNo: number
  sn: string | null
  moCode: string | null
  sscode: string | null
  failureDescription: string | null
  status: string | null
}
