import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'

const names = ['diagnose-kbn09-workshop-filter.mts', 'probe-kbn09-ams-sscode-in-mes.mts', 'probe-kbn09-discovery-raw.mts', 'probe-kbn09-workshop-scoped.mts', 'probe-kbn15-live-rates.mts', 'validate-kbn02-live-integration.mts', 'validate-kbn07-live-integration.mts', 'validate-kbn09-live-integration.mts', 'validate-kbn12-live-integration.mts']
for (const name of names) {
  const source = readFileSync(new URL(name, import.meta.url), 'utf8')
  assert.doesNotMatch(source, /process\.env\.\w*(?:PASSWORD|SECRET)\s*\|\|\s*['"][^'"]+/)
  assert.doesNotMatch(source, /console\.(?:log|warn|error)\(/)
  const missing = source.match(/requireDiagnosticSecret\('(\w+)'\)/)![1]!
  const childEnv = { ...process.env }
  delete childEnv[missing]
  const result = spawnSync(process.execPath, ['--import', new URL('register-vite-alias.mjs', import.meta.url).href, '--experimental-strip-types', '--input-type=module', '-e', `globalThis.fetch=()=>{throw new Error('NETWORK_MUST_NOT_RUN')}; await import(${JSON.stringify(new URL(name, import.meta.url).href)})`], { encoding: 'utf8', env: childEnv })
  assert.equal(result.status, 1, name)
  assert.equal(result.stdout, '', name)
  assert.equal(result.stderr.trim(), `Missing required environment variable: ${missing}`, name)
}
const helper = new URL('safe-diagnostics.mts', import.meta.url).href
const result = spawnSync(process.execPath, ['--import', new URL('register-vite-alias.mjs', import.meta.url).href, '--experimental-strip-types', '--input-type=module', '-e', `const m=await import(${JSON.stringify(helper)}); m.installDiagnosticFailureHandler('development'); m.safeDiagnostic('development', ['DO_NOT_PRINT', {token:'DO_NOT_PRINT'}, [1,2], 200]); throw new Error('DO_NOT_PRINT')`], { encoding: 'utf8' })
assert.equal(result.status, 1)
assert.equal((result.stdout + result.stderr).includes('DO_NOT_PRINT'), false)
assert.match(result.stdout, /\[2,200\]/)
process.stdout.write('Nine live scripts fail before network without credentials; sensitive output suppressed\n')
