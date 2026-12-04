import { spawnSync } from 'node:child_process'
import { copyFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import {
  VIEWPORTS,
  captureScreenshot,
  closeSession,
  configuredRoutes,
  ensureArtifactDirectory,
  openRoute,
  setupSession,
} from './dashboardVisualHarness.mjs'

const outputDirectory = ensureArtifactDirectory()
const saved = []

const uiAudit = spawnSync(process.execPath, ['scripts/validate-dashboard-ui.mjs'], {
  cwd: process.cwd(),
  encoding: 'utf8',
  env: process.env,
})
if (uiAudit.status !== 0) {
  process.stderr.write(uiAudit.stdout ?? '')
  process.stderr.write(uiAudit.stderr ?? '')
  process.exit(uiAudit.status ?? 1)
}

try {
  setupSession()
  for (const route of configuredRoutes()) {
    for (const viewport of VIEWPORTS) {
      const page = openRoute(route, viewport)
      if (!page.root) throw new Error(`${route.id}/${viewport.name}: .tech-dashboard was not rendered (${page.url})`)
      const source = captureScreenshot()
      if (!existsSync(source)) throw new Error(`${route.id}/${viewport.name}: screenshot file was not created`)
      const destination = join(outputDirectory, `${route.id}-${viewport.name}.png`)
      copyFileSync(source, destination)
      saved.push(destination)
    }
  }
} finally {
  closeSession()
}

for (const path of saved) console.log(path)
