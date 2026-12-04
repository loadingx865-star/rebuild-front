import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { once } from 'node:events'

const passthrough = { ...process.env }

if (passthrough.DASHBOARD_VISUAL_REQUIRE_NONEMPTY !== 'true') {
  throw new Error('DASHBOARD_VISUAL_REQUIRE_NONEMPTY=true is required so an empty state cannot pass visual acceptance')
}
if (!passthrough.DASHBOARD_VISUAL_AUTH_SNAPSHOT) {
  throw new Error('DASHBOARD_VISUAL_AUTH_SNAPSHOT is required for authenticated dashboard visual acceptance')
}

function runCapture(env) {
  const child = spawn(process.execPath, ['scripts/validate-dashboard-screenshots.mjs'], { cwd: process.cwd(), env, stdio: 'inherit' })
  return once(child, 'exit').then(([code]) => Number(code ?? 1))
}

async function waitForPreview(url, child) {
  const deadline = Date.now() + 15000
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`vite preview exited early with ${child.exitCode}`)
    try {
      const response = await fetch(url)
      if (response.ok) return
    } catch {
      // The listener is still starting.
    }
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  throw new Error(`vite preview did not listen at ${url}`)
}

if (passthrough.DASHBOARD_BASE_URL) {
  process.exitCode = await runCapture(passthrough)
} else {
  if (!existsSync('dist/index.html')) throw new Error('dist/index.html is missing; run pnpm build before pnpm test:dashboard-visual')
  const port = Number(passthrough.DASHBOARD_VISUAL_PORT ?? 4176)
  const baseUrl = `http://127.0.0.1:${port}`
  const preview = spawn('pnpm', ['preview', '--host', '127.0.0.1', '--port', String(port), '--strictPort'], {
    cwd: process.cwd(),
    env: passthrough,
    stdio: 'inherit',
  })
  try {
    await waitForPreview(baseUrl, preview)
    process.exitCode = await runCapture({ ...passthrough, DASHBOARD_BASE_URL: baseUrl })
  } finally {
    if (preview.exitCode === null) preview.kill('SIGTERM')
  }
}
