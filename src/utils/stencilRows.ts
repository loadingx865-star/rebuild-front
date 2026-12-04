/** Compare the actual detail values; timestamps and row counts can stay the
 * same when a backend correction changes a status or measurement. */
export function sameStencilRows<T extends object>(previous: readonly T[], next: readonly T[]): boolean {
  if (previous === next) return true
  if (previous.length !== next.length) return false
  return previous.every((row, index) => {
    const other = next[index]
    const keys = Object.keys(row) as Array<keyof T>
    return keys.length === Object.keys(other).length
      && keys.every((key) => Object.is(row[key], other[key]))
  })
}
