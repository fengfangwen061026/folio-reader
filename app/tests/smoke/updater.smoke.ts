// 冒烟测试：GitHub Releases 更新检查、版本号比对、安装包匹配与下载安全校验
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  checkForUpdates,
  compareSemver,
  downloadUpdate,
  isNewerVersion,
  isSafeGitHubUrl,
  parseGitHubRelease,
  parseGitHubRepo,
  sanitizeError,
  sanitizeFileName,
  selectReleaseAsset
} from '../../src/main/services/updater.ts'

const assert = (cond: boolean, msg: string): void => {
  if (!cond) {
    console.error('FAIL:', msg)
    process.exit(1)
  }
  console.log('PASS:', msg)
}

// 1. GitHub 仓库标识解析
assert(parseGitHubRepo('alice/bilingual-reader') === 'alice/bilingual-reader', 'parses owner/repo slug')
assert(
  parseGitHubRepo('https://github.com/alice/bilingual-reader.git') === 'alice/bilingual-reader',
  'parses HTTPS GitHub repo URL'
)
assert(
  parseGitHubRepo('git+https://github.com/alice/bilingual-reader/releases') === 'alice/bilingual-reader',
  'parses git+https URL with extra path'
)
assert(
  parseGitHubRepo('git@github.com:alice/bilingual-reader.git') === 'alice/bilingual-reader',
  'parses SSH GitHub URL'
)
assert(parseGitHubRepo('https://example.com/alice/bilingual-reader') === null, 'rejects non-GitHub host')
assert(parseGitHubRepo('../evil/repo') === null, 'rejects path traversal repo')
assert(parseGitHubRepo('') === null, 'rejects empty repo')

// 2. GitHub HTTPS 链接安全校验
assert(
  isSafeGitHubUrl('https://github.com/alice/bilingual-reader/releases/tag/v0.2.0'),
  'allows github.com HTTPS release URL'
)
assert(
  isSafeGitHubUrl('https://objects.githubusercontent.com/github-production-release-asset/123'),
  'allows githubusercontent.com HTTPS asset redirect URL'
)
assert(
  !isSafeGitHubUrl('http://github.com/alice/bilingual-reader/releases/tag/v0.2.0'),
  'rejects non-HTTPS URL'
)
assert(!isSafeGitHubUrl('https://evil.example.com/app.dmg'), 'rejects third-party host')
assert(
  !isSafeGitHubUrl('https://user:pass@github.com/alice/bilingual-reader'),
  'rejects URL with embedded credentials'
)

// 3. SemVer 版本号比对
assert(compareSemver('v0.10.0', '0.2.0') > 0, 'compares multi-digit minor version numerically')
assert(compareSemver('1.0.0', '0.9.9') > 0, 'compares major version bump')
assert(compareSemver('v0.2.0', '0.2.0') === 0, 'ignores leading v prefix')
assert(compareSemver('0.2.0', '0.2.0-beta.1') > 0, 'stable release beats prerelease')
assert(compareSemver('0.2.0-beta.10', '0.2.0-beta.2') > 0, 'compares numeric prerelease identifiers')
assert(isNewerVersion('v0.1.0', '0.0.1'), 'detects newer version')
assert(!isNewerVersion('v0.0.1', '0.0.1'), 'same version is not newer')
assert(!isNewerVersion('v0.0.1', '0.1.0'), 'older version is not newer')
assert(!isNewerVersion('not-a-semver', '0.1.0'), 'invalid remote version returns false')

// 4. 多平台与架构安装包匹配
const sampleAssets = [
  {
    name: 'bilingual-reader-0.2.0-mac-arm64.dmg.blockmap',
    browser_download_url: 'https://github.com/alice/bilingual-reader/releases/download/v0.2.0/bilingual-reader-0.2.0-mac-arm64.dmg.blockmap',
    size: 1024
  },
  {
    name: 'bilingual-reader-0.2.0-mac-arm64.dmg',
    browser_download_url: 'https://github.com/alice/bilingual-reader/releases/download/v0.2.0/bilingual-reader-0.2.0-mac-arm64.dmg',
    size: 98_000_000
  },
  {
    name: 'bilingual-reader-0.2.0-mac-x64.dmg',
    browser_download_url: 'https://github.com/alice/bilingual-reader/releases/download/v0.2.0/bilingual-reader-0.2.0-mac-x64.dmg',
    size: 102_000_000
  },
  {
    name: 'bilingual-reader-0.2.0-win-x64.exe',
    browser_download_url: 'https://github.com/alice/bilingual-reader/releases/download/v0.2.0/bilingual-reader-0.2.0-win-x64.exe',
    size: 85_000_000
  },
  {
    name: 'bilingual-reader-0.2.0-linux-x64.AppImage',
    browser_download_url: 'https://github.com/alice/bilingual-reader/releases/download/v0.2.0/bilingual-reader-0.2.0-linux-x64.AppImage',
    size: 95_000_000
  },
  {
    name: 'SHA256SUMS.txt',
    browser_download_url: 'https://github.com/alice/bilingual-reader/releases/download/v0.2.0/SHA256SUMS.txt',
    size: 512
  }
]

assert(
  selectReleaseAsset(sampleAssets, 'darwin', 'arm64')?.name === 'bilingual-reader-0.2.0-mac-arm64.dmg',
  'selects macOS arm64 dmg and ignores blockmap'
)
assert(
  selectReleaseAsset(sampleAssets, 'darwin', 'x64')?.name === 'bilingual-reader-0.2.0-mac-x64.dmg',
  'selects macOS x64 dmg'
)
assert(
  selectReleaseAsset(sampleAssets, 'win32', 'x64')?.name === 'bilingual-reader-0.2.0-win-x64.exe',
  'selects Windows x64 installer'
)
assert(
  selectReleaseAsset(sampleAssets, 'linux', 'x64')?.name === 'bilingual-reader-0.2.0-linux-x64.AppImage',
  'selects Linux x64 AppImage'
)
assert(
  selectReleaseAsset(
    [
      {
        name: 'bilingual-reader-0.2.0-linux-x86_64.AppImage',
        browser_download_url:
          'https://github.com/alice/bilingual-reader/releases/download/v0.2.0/bilingual-reader-0.2.0-linux-x86_64.AppImage',
        size: 95_000_000
      }
    ],
    'linux',
    'x64'
  )?.name === 'bilingual-reader-0.2.0-linux-x86_64.AppImage',
  'selects Linux x86_64 AppImage produced by electron-builder'
)
assert(
  selectReleaseAsset(sampleAssets, 'linux', 'arm64') === null,
  'does not mismatch x64 AppImage onto linux arm64'
)
assert(
  selectReleaseAsset(
    [
      {
        name: 'bilingual-reader-0.2.0-mac-arm64.dmg',
        browser_download_url: 'https://evil.example.com/fake.dmg',
        size: 100
      }
    ],
    'darwin',
    'arm64'
  ) === null,
  'ignores assets hosted outside GitHub'
)

// 5. GitHub Release JSON 解析
const parsed = parseGitHubRelease(
  {
    tag_name: 'v0.2.0',
    name: '双语阅读器 v0.2.0',
    html_url: 'https://github.com/alice/bilingual-reader/releases/tag/v0.2.0',
    published_at: '2026-12-19T00:00:00Z',
    body: '更新日志内容',
    draft: false,
    prerelease: false,
    assets: sampleAssets
  },
  'darwin',
  'arm64'
)
assert(parsed !== null && parsed.version === '0.2.0' && parsed.tagName === 'v0.2.0', 'parses release payload')
assert(parsed?.asset?.name === 'bilingual-reader-0.2.0-mac-arm64.dmg', 'attaches matched asset to release')
assert(
  parseGitHubRelease({
    tag_name: 'v0.2.0',
    html_url: 'https://github.com/alice/bilingual-reader/releases/tag/v0.2.0',
    draft: true
  }) === null,
  'skips draft release'
)
assert(
  parseGitHubRelease({
    tag_name: 'v0.2.0-beta.1',
    html_url: 'https://github.com/alice/bilingual-reader/releases/tag/v0.2.0-beta.1',
    prerelease: true
  }) === null,
  'skips prerelease payload'
)

// 6. 文件名清洗与错误截断
assert(sanitizeFileName('../../evil/app.dmg') === 'app.dmg', 'strips path traversal from filename')
assert(sanitizeError('   ') === '未知错误', 'blank error falls back cleanly')
assert(sanitizeError('l1\nl2\nl3\nl4\nl5') === 'l3 | l4 | l5', 'keeps last 3 lines joined')
assert(sanitizeError('x'.repeat(400)).endsWith('…'), 'truncates overly long errors')

// 7. 端到端检查更新与安装包流式下载（mock fetch，不发真实网络请求）
const tempDir = mkdtempSync(join(tmpdir(), 'reader-updater-smoke-'))
const prevFetch = globalThis.fetch
const prevRepoEnv = process.env.READER_GITHUB_REPO
const prevUserDataEnv = process.env.READER_TEST_USER_DATA

try {
  process.env.READER_GITHUB_REPO = 'alice/bilingual-reader'
  process.env.READER_TEST_USER_DATA = tempDir

  const payloadBytes = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x01, 0x02, 0x03, 0x04])
  const currentAssetName =
    process.platform === 'darwin'
      ? `bilingual-reader-9.9.9-mac-${process.arch}.dmg`
      : process.platform === 'win32'
        ? `bilingual-reader-9.9.9-win-${process.arch}.exe`
        : `bilingual-reader-9.9.9-linux-${process.arch}.AppImage`
  const downloadUrl = `https://github.com/alice/bilingual-reader/releases/download/v9.9.9/${currentAssetName}`

  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
    if (url === 'https://api.github.com/repos/alice/bilingual-reader/releases/latest') {
      return new Response(
        JSON.stringify({
          tag_name: 'v9.9.9',
          name: '双语阅读器 v9.9.9',
          html_url: 'https://github.com/alice/bilingual-reader/releases/tag/v9.9.9',
          published_at: '2026-12-19T00:00:00Z',
          body: 'Test release',
          draft: false,
          prerelease: false,
          assets: [
            {
              name: currentAssetName,
              browser_download_url: downloadUrl,
              size: payloadBytes.byteLength
            }
          ]
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      )
    }
    if (url === downloadUrl) {
      return new Response(payloadBytes, {
        status: 200,
        headers: { 'content-length': String(payloadBytes.byteLength) }
      })
    }
    return new Response('not found', { status: 404 })
  }) as typeof fetch

  const checked = await checkForUpdates(true)
  assert(checked.status === 'available', `checkForUpdates detects v9.9.9 (got ${checked.status})`)
  assert(checked.release?.asset?.name === currentAssetName, 'checkForUpdates matches current platform asset')

  const downloaded = await downloadUpdate()
  assert(downloaded.status === 'downloaded', `downloadUpdate finishes cleanly (got ${downloaded.status})`)
  assert(existsSync(downloaded.downloadedPath), 'downloaded installer file exists on disk')
  assert(!existsSync(`${downloaded.downloadedPath}.part`), 'temporary .part file is cleaned up after rename')
  const saved = readFileSync(downloaded.downloadedPath)
  assert(saved.equals(Buffer.from(payloadBytes)), 'downloaded file content matches stream bytes')
} finally {
  globalThis.fetch = prevFetch
  if (prevRepoEnv === undefined) delete process.env.READER_GITHUB_REPO
  else process.env.READER_GITHUB_REPO = prevRepoEnv
  if (prevUserDataEnv === undefined) delete process.env.READER_TEST_USER_DATA
  else process.env.READER_TEST_USER_DATA = prevUserDataEnv
  rmSync(tempDir, { recursive: true, force: true })
}

console.log('\nALL UPDATER SMOKE TESTS PASSED')
