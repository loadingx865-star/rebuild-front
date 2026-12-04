import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath, pathToFileURL } from 'node:url'

const srcRoot = path.resolve(fileURLToPath(new URL('../src', import.meta.url)))
const projectRequire = createRequire(new URL('../package.json', import.meta.url))

function existingFile(base) {
  const candidates = [
    base,
    `${base}.ts`,
    `${base}.js`,
    `${base}.mts`,
    `${base}.mjs`,
    path.join(base, 'index.ts'),
    path.join(base, 'index.js'),
  ]
  for (const candidate of candidates) {
    try {
      if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) return candidate
    } catch {
      // ignore unreadable candidates
    }
  }
  return null
}

export async function resolve(specifier, context, nextResolve) {
  if (specifier.startsWith('@/')) {
    const resolved = existingFile(path.join(srcRoot, specifier.slice(2)))
    if (!resolved) {
      throw new Error(`Cannot resolve ${specifier}`)
    }
    return { shortCircuit: true, url: pathToFileURL(resolved).href }
  }

  if (specifier.startsWith('.') && context.parentURL && !path.extname(specifier)) {
    const parentPath = fileURLToPath(context.parentURL)
    if (parentPath.startsWith(srcRoot)) {
      const resolved = existingFile(path.resolve(path.dirname(parentPath), specifier))
      if (resolved) {
        return { shortCircuit: true, url: pathToFileURL(resolved).href }
      }
    }
  }

  try {
    return await nextResolve(specifier, context)
  } catch (error) {
    // pnpm keeps Vue's compiler dependencies under Vue's own node_modules.
    // Prefer an explicit project dependency, then use the compiler matching installed Vue.
    if (error?.code === 'ERR_MODULE_NOT_FOUND'
      && (specifier === '@vue/compiler-dom' || specifier === '@vue/compiler-sfc')) {
      const vueRequire = createRequire(projectRequire.resolve('vue'))
      return { shortCircuit: true, url: pathToFileURL(vueRequire.resolve(specifier)).href }
    }
    throw error
  }
}

function decodeSource(source) {
  if (source == null) return ''
  if (typeof source === 'string') return source
  if (Buffer.isBuffer(source)) return source.toString('utf8')
  if (source instanceof Uint8Array) return new TextDecoder().decode(source)
  if (ArrayBuffer.isView(source)) return new TextDecoder().decode(source)
  return String(source)
}

export async function load(url, context, nextLoad) {
  const result = await nextLoad(url, context)
  const format = result.format
  if ((format !== 'module' && format !== 'module-typescript') || result.source == null) return result
  const source = decodeSource(result.source)
  if (!source.includes('import.meta.env')) return result
  return {
    format,
    shortCircuit: true,
    source: `if (!Object.getOwnPropertyDescriptor(import.meta, 'env')) {
  Object.defineProperty(import.meta, 'env', {
    value: globalThis.__VITE_IMPORT_META_ENV__ ?? { DEV: false, PROD: true, BASE_URL: '/', VITE_API_BASE_URL: '/api' },
    configurable: true,
  });
}
${source}`,
  }
}
