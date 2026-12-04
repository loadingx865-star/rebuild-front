/** Live probes report counts/status only; never serialize payloads, credentials or errors. */
export function safeDiagnostic(label: string, values: unknown[]): void {
  const counts = values.flatMap((value) => {
    if (typeof value === 'number' && Number.isFinite(value)) return [value]
    if (Array.isArray(value)) return [value.length]
    return []
  })
  process.stdout.write(JSON.stringify({ check: label, counts }) + '\n')
}

export function installDiagnosticFailureHandler(label: string): void {
  const fail = () => {
    process.stderr.write(JSON.stringify({ check: label, status: 'FAILED', detail: 'Details suppressed; inspect controlled environment locally.' }) + '\n')
    process.exitCode = 1
  }
  process.on('uncaughtException', fail)
  process.on('unhandledRejection', fail)
}

export function requireDiagnosticSecret(name: string): string {
  const value = process.env[name]
  if (!value?.trim()) {
    process.stderr.write(`Missing required environment variable: ${name}\n`)
    process.exit(1)
  }
  return value
}
