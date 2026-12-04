import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'

const files = execFileSync('git', ['ls-files', '-z', '--', 'src', 'scripts', 'public', 'index.html', 'package.json'], { encoding: 'utf8' }).split('\0').filter(Boolean)
const decoder = new TextDecoder('utf-8', { fatal: true })
const failures = []
for (const file of files) {
  if (!/\.(?:ts|mts|js|mjs|cjs|vue|css|scss|json|html|svg|md|txt|ps1)$/.test(file)) continue
  // 工作区里已删除（但索引里仍记录）的文件没有内容可校验：跳过，否则「删文件」会被误判成编码错误。
  if (!existsSync(file)) continue
  try {
    const text = decoder.decode(readFileSync(file))
    if (text.includes('\uFFFD') || text.includes('\0')) failures.push(file)
  } catch { failures.push(file) }
}
if (failures.length) {
  process.stderr.write(`Invalid UTF-8 or replacement/NUL characters in ${failures.length} file(s):\n${failures.join('\n')}\n`)
  process.exitCode = 1
} else process.stdout.write('Tracked frontend text encoding check passed\n')
