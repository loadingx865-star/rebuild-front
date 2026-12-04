/** Shared CSV contract for Portal multi-selects and direct dashboard URLs. */
export function parseBoardTestStationSelection(value: unknown): string[] {
  const values = Array.isArray(value) ? value : [value]
  return [...new Set(values.flatMap((item) => typeof item === 'string' ? item.split(',') : [])
    .map((item) => item.trim()).filter(Boolean))]
}

/** Keep compatible selections when the other half of the resource/process pair changes. */
export function retainBoardTestStationSelection(value: unknown, options: string[]): string {
  const allowed = new Set(options.map((item) => item.trim().toLowerCase()))
  return parseBoardTestStationSelection(value).filter((item) => allowed.has(item.toLowerCase())).join(',')
}
