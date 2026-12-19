#!/usr/bin/env node
// 生成 app/resources/build-info.json，并在需要时同步 app/package.json 版本号
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const scriptDir = dirname(fileURLToPath(import.meta.url))
const appDir = resolve(scriptDir, '..')
const pkgPath = join(appDir, 'package.json')
const outPath = join(appDir, 'resources', 'build-info.json')

function parseGitHubRepo(raw) {
  const input = String(raw || '').trim()
  if (!input || input.includes('..')) return ''
  const direct = input.match(/^([A-Za-z0-9._-]+)\/([A-Za-z0-9._-]+?)(?:\.git)?\/?$/)
  if (direct) return `${direct[1]}/${direct[2]}`
  const ssh = input.match(/^git@github\.com:([A-Za-z0-9._-]+)\/([A-Za-z0-9._-]+?)(?:\.git)?\/?$/i)
  if (ssh) return `${ssh[1]}/${ssh[2]}`
  try {
    const u = new URL(input.replace(/^git\+/i, ''))
    if (u.hostname.toLowerCase() !== 'github.com') return ''
    const parts = u.pathname.split('/').filter(Boolean)
    if (parts.length < 2) return ''
    return `${parts[0]}/${parts[1].replace(/\.git$/i, '')}`
  } catch {
    return ''
  }
}

function readCommitSha() {
  const envSha = (process.env.READER_COMMIT_SHA || process.env.GITHUB_SHA || '').trim()
  if (envSha) return envSha
  try {
    return execFileSync('git', ['rev-parse', 'HEAD'], {
      cwd: appDir,
      encoding: 'utf-8',
      stdio: ['ignore', 'pipe', 'ignore']
    }).trim()
  } catch {
    return ''
  }
}

const args = process.argv.slice(2)
let syncVersion = ''
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--sync-version' && args[i + 1]) {
    syncVersion = args[i + 1].trim().replace(/^[vV]/, '')
    i++
  }
}

const pkg = JSON.parse(readFileSync(pkgPath, 'utf-8'))
if (syncVersion) {
  if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(syncVersion)) {
    console.error(`Invalid semver version: ${syncVersion}`)
    process.exit(1)
  }
  if (pkg.version !== syncVersion) {
    pkg.version = syncVersion
    writeFileSync(pkgPath, `${JSON.stringify(pkg, null, 2)}\n`, 'utf-8')
  }
}

const version = String(process.env.READER_APP_VERSION || pkg.version || '0.0.1')
  .trim()
  .replace(/^[vV]/, '')
const refName = (process.env.GITHUB_REF_NAME || '').trim()
const releaseTag = (
  process.env.READER_RELEASE_TAG ||
  (refName.startsWith('v') ? refName : '') ||
  `v${version}`
).trim()
const commitSha = readCommitSha()
const pkgRepoRaw = typeof pkg.repository === 'string' ? pkg.repository : (pkg.repository?.url || '')
const githubRepo =
  parseGitHubRepo(process.env.READER_GITHUB_REPO) ||
  parseGitHubRepo(process.env.GITHUB_REPOSITORY) ||
  parseGitHubRepo(pkgRepoRaw)

const info = {
  version,
  releaseTag,
  commitSha,
  builtAtUtc: new Date().toISOString().replace(/\.\d{3}Z$/, 'Z'),
  githubRepo
}

mkdirSync(dirname(outPath), { recursive: true })
writeFileSync(outPath, `${JSON.stringify(info, null, 2)}\n`, 'utf-8')
console.log(`Wrote ${outPath} (version=${info.version}, tag=${info.releaseTag}, repo=${info.githubRepo || 'unset'})`)
