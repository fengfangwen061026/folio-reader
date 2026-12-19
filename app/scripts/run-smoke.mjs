import { execFileSync } from 'node:child_process'
import { mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const appDir = resolve(import.meta.dirname, '..')
const smokeDir = join(appDir, 'tests', 'smoke')
const esbuildBin = join(appDir, 'node_modules', '.bin', process.platform === 'win32' ? 'esbuild.cmd' : 'esbuild')
const electronStub = join(appDir, 'tests', 'helpers', 'electron-stub.mjs')
const suffix = '.smoke.ts'

const suites = readdirSync(smokeDir)
  .filter((file) => file.endsWith(suffix))
  .sort()
  .map((file) => ({
    name: file.slice(0, -suffix.length),
    entry: join(smokeDir, file),
    outName: `${file.slice(0, -'.ts'.length)}.mjs`
  }))

const suiteByName = new Map(suites.map((s) => [s.name, s]))
const requested = process.argv.slice(2)
const unknown = requested.filter((name) => !suiteByName.has(name))

if (unknown.length > 0) {
  console.error(`未知冒烟测试：${unknown.join(', ')}。可选：${suites.map((s) => s.name).join(', ')}`)
  process.exit(1)
}

const targets = requested.length > 0
  ? [...new Set(requested)].map((name) => suiteByName.get(name))
  : suites

if (targets.length === 0) {
  console.error(`未在 ${smokeDir} 找到任何 *${suffix} 文件`)
  process.exit(1)
}

const bundleOutDir = mkdtempSync(join(tmpdir(), 'bilingual-reader-smoke-'))
try {
  execFileSync(
    esbuildBin,
    [
      ...targets.map((s) => s.entry),
      '--bundle',
      '--platform=node',
      '--format=esm',
      '--tsconfig=tsconfig.node.json',
      `--alias:electron=${electronStub}`,
      `--outdir=${bundleOutDir}`,
      '--out-extension:.js=.mjs'
    ],
    { cwd: appDir, stdio: 'inherit' }
  )

  for (const suite of targets) {
    console.log(`\n=== [smoke:${suite.name}] ===`)
    execFileSync(process.execPath, [join(bundleOutDir, suite.outName)], {
      cwd: appDir,
      stdio: 'inherit'
    })
  }
} finally {
  rmSync(bundleOutDir, { recursive: true, force: true })
}

console.log(`\n✓ 全部 ${targets.length} 组冒烟测试通过：${targets.map((s) => s.name).join(', ')}`)
