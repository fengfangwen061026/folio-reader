import { app, BrowserWindow, net, Notification, powerMonitor, shell } from 'electron'
import { createWriteStream, existsSync, mkdirSync, readFileSync, renameSync, rmSync } from 'node:fs'
import { basename, join } from 'node:path'
import type {
  UpdateAssetInfo,
  UpdateBuildInfo,
  UpdateReleaseInfo,
  UpdateStateSnapshot
} from '@shared/ipc'

const APP_NAME = '双语阅读器'
const POLL_INTERVAL_MS = 30 * 60 * 1000
const INITIAL_DELAY_MS = 5 * 1000
const WAKE_MIN_INTERVAL_MS = 10 * 60 * 1000
const CHECK_TIMEOUT_MS = 15 * 1000
const DOWNLOAD_TIMEOUT_MS = 5 * 60 * 1000
const GITHUB_API_BASE = 'https://api.github.com'
const fetchTimers = new WeakMap<Response, ReturnType<typeof setTimeout>>()

interface BuildInfoFile {
  version?: string
  releaseTag?: string
  commitSha?: string
  builtAtUtc?: string
  githubRepo?: string
}

interface PackageMetaFile {
  version?: string
  repository?: string | { url?: string }
}

export interface GitHubAssetLike {
  name?: unknown
  browser_download_url?: unknown
  size?: unknown
}

interface ParsedSemver {
  major: number
  minor: number
  patch: number
  prerelease: string[]
}

let started = false
let initialTimer: ReturnType<typeof setTimeout> | null = null
let pollTimer: ReturnType<typeof setInterval> | null = null
let wakeTimer: ReturnType<typeof setTimeout> | null = null
let wakeHandler: (() => void) | null = null
let notifiedTag = ''

const state: UpdateStateSnapshot = {
  status: 'idle',
  build: loadBuildInfo(),
  release: null,
  stage: '',
  progress: null,
  downloadedPath: '',
  message: '',
  checkedAt: null
}

/** 解析 GitHub 仓库标识（支持 owner/repo、HTTPS URL 或 SSH URL） */
export function parseGitHubRepo(raw: string): string | null {
  const input = raw.trim()
  if (!input || input.includes('..')) return null

  const direct = input.match(/^([A-Za-z0-9._-]+)\/([A-Za-z0-9._-]+?)(?:\.git)?\/?$/)
  if (direct) {
    const [, owner, repo] = direct
    if (owner === '.' || repo === '.') return null
    return `${owner}/${repo}`
  }

  const ssh = input.match(/^git@github\.com:([A-Za-z0-9._-]+)\/([A-Za-z0-9._-]+?)(?:\.git)?\/?$/i)
  if (ssh) {
    const [, owner, repo] = ssh
    return `${owner}/${repo}`
  }

  const normalized = input.replace(/^git\+/i, '')
  try {
    const parsed = new URL(normalized)
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null
    if (parsed.hostname.toLowerCase() !== 'github.com') return null
    const parts = parsed.pathname.split('/').filter(Boolean)
    if (parts.length < 2) return null
    const owner = parts[0]
    const repo = parts[1].replace(/\.git$/i, '')
    if (!/^[A-Za-z0-9._-]+$/.test(owner) || !/^[A-Za-z0-9._-]+$/.test(repo)) return null
    return `${owner}/${repo}`
  } catch {
    return null
  }
}

/** 校验链接是否属于可信的 GitHub HTTPS 域名 */
export function isSafeGitHubUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl)
    if (parsed.protocol !== 'https:') return false
    if (parsed.username || parsed.password) return false
    const host = parsed.hostname.toLowerCase()
    return host === 'github.com' || host === 'api.github.com' || host.endsWith('.githubusercontent.com')
  } catch {
    return false
  }
}

function parseSemver(raw: string): ParsedSemver | null {
  const cleaned = raw.trim().replace(/^[vV]/, '').split('+', 1)[0]
  const match = cleaned.match(/^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/)
  if (!match) return null
  const major = Number(match[1])
  const minor = Number(match[2])
  const patch = Number(match[3])
  if (!Number.isSafeInteger(major) || !Number.isSafeInteger(minor) || !Number.isSafeInteger(patch)) {
    return null
  }
  const prerelease = match[4] ? match[4].split('.').filter(Boolean) : []
  return { major, minor, patch, prerelease }
}

/** 比较两个 SemVer 版本号：a > b 返回 1，a < b 返回 -1，相等返回 0 */
export function compareSemver(a: string, b: string): number {
  const pa = parseSemver(a)
  const pb = parseSemver(b)
  if (!pa || !pb) return 0

  if (pa.major !== pb.major) return pa.major > pb.major ? 1 : -1
  if (pa.minor !== pb.minor) return pa.minor > pb.minor ? 1 : -1
  if (pa.patch !== pb.patch) return pa.patch > pb.patch ? 1 : -1

  if (pa.prerelease.length === 0 && pb.prerelease.length === 0) return 0
  if (pa.prerelease.length === 0) return 1
  if (pb.prerelease.length === 0) return -1

  const len = Math.max(pa.prerelease.length, pb.prerelease.length)
  for (let i = 0; i < len; i++) {
    const ia = pa.prerelease[i]
    const ib = pb.prerelease[i]
    if (ia === undefined) return -1
    if (ib === undefined) return 1
    if (ia === ib) continue

    const aNum = /^\d+$/.test(ia)
    const bNum = /^\d+$/.test(ib)
    if (aNum && bNum) {
      const na = Number(ia)
      const nb = Number(ib)
      if (na !== nb) return na > nb ? 1 : -1
    } else if (aNum !== bNum) {
      return aNum ? -1 : 1
    } else {
      return ia > ib ? 1 : -1
    }
  }
  return 0
}

/** 判断远端版本是否严格高于当前版本 */
export function isNewerVersion(remoteVersion: string, currentVersion: string): boolean {
  if (!parseSemver(remoteVersion) || !parseSemver(currentVersion)) return false
  return compareSemver(remoteVersion, currentVersion) > 0
}

function hasToken(lowerName: string, tokens: string[]): boolean {
  return tokens.some((token) => {
    const escaped = token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    return new RegExp(`(^|[^a-z0-9])${escaped}([^a-z0-9]|$)`).test(lowerName)
  })
}

/** 按当前平台与 CPU 架构从 GitHub Release 附件中挑选最佳安装包 */
export function selectReleaseAsset(
  assets: GitHubAssetLike[],
  platform: string = process.platform,
  arch: string = process.arch
): UpdateAssetInfo | null {
  const extPrefs =
    platform === 'darwin'
      ? ['.dmg', '.zip', '.pkg']
      : platform === 'win32'
        ? ['.exe', '.msi']
        : platform === 'linux'
          ? ['.appimage', '.deb', '.rpm']
          : []

  if (extPrefs.length === 0) return null

  const normalizedArch = arch === 'x86_64' || arch === 'amd64' ? 'x64' : arch === 'aarch64' ? 'arm64' : arch
  const targetArchTokens = normalizedArch === 'arm64' ? ['arm64', 'aarch64'] : ['x64', 'x86_64', 'amd64']
  const otherArchTokens =
    normalizedArch === 'arm64' ? ['x64', 'x86_64', 'amd64', 'ia32', 'x86'] : ['arm64', 'aarch64', 'ia32']

  const otherPlatformTokens =
    platform === 'darwin'
      ? ['win', 'win32', 'windows', 'linux']
      : platform === 'win32'
        ? ['mac', 'macos', 'darwin', 'osx', 'linux']
        : ['mac', 'macos', 'darwin', 'osx', 'win', 'win32', 'windows']

  const selfPlatformTokens =
    platform === 'darwin'
      ? ['mac', 'macos', 'darwin', 'osx']
      : platform === 'win32'
        ? ['win', 'win32', 'windows']
        : ['linux']

  let best: { asset: UpdateAssetInfo; score: number } | null = null

  for (const raw of assets) {
    if (!raw || typeof raw !== 'object') continue
    const name = typeof raw.name === 'string' ? raw.name.trim() : ''
    const downloadUrl = typeof raw.browser_download_url === 'string' ? raw.browser_download_url.trim() : ''
    const size = typeof raw.size === 'number' && Number.isFinite(raw.size) && raw.size >= 0 ? raw.size : 0
    if (!name || !downloadUrl || !isSafeGitHubUrl(downloadUrl)) continue

    const lower = name.toLowerCase()
    const extIdx = extPrefs.findIndex((ext) => lower.endsWith(ext))
    if (extIdx === -1) continue

    if (hasToken(lower, otherPlatformTokens)) continue
    if (hasToken(lower, otherArchTokens) && !hasToken(lower, targetArchTokens)) continue

    let score = (extPrefs.length - extIdx) * 100
    if (hasToken(lower, selfPlatformTokens)) score += 30
    if (hasToken(lower, targetArchTokens)) {
      score += 40
    } else if (hasToken(lower, ['universal'])) {
      score += 20
    } else if (platform === 'darwin') {
      // macOS 包必须明确标注架构或 universal，避免错配芯片
      continue
    } else if (normalizedArch === 'x64') {
      score += 5
    } else {
      continue
    }

    if (!best || score > best.score) {
      best = { asset: { name, downloadUrl, size }, score }
    }
  }

  return best?.asset ?? null
}

/** 解析 GitHub Releases API `/releases/latest` 响应 */
export function parseGitHubRelease(
  payload: unknown,
  platform: string = process.platform,
  arch: string = process.arch
): UpdateReleaseInfo | null {
  if (!payload || typeof payload !== 'object') return null
  const data = payload as Record<string, unknown>
  if (data.draft === true || data.prerelease === true) return null

  const tagName = typeof data.tag_name === 'string' ? data.tag_name.trim() : ''
  const htmlUrl = typeof data.html_url === 'string' ? data.html_url.trim() : ''
  if (!tagName || !htmlUrl || !isSafeGitHubUrl(htmlUrl)) return null

  const parsedVersion = parseSemver(tagName)
  if (!parsedVersion) return null
  const version = tagName.replace(/^[vV]/, '').split('+', 1)[0]

  const name = (typeof data.name === 'string' && data.name.trim()) || tagName
  const publishedAt = typeof data.published_at === 'string' ? data.published_at.trim() : ''
  const rawBody = typeof data.body === 'string' ? data.body.trim() : ''
  const notes = rawBody.length > 1200 ? `${rawBody.slice(0, 1200)}…` : rawBody
  const assets = Array.isArray(data.assets) ? (data.assets as GitHubAssetLike[]) : []
  const asset = selectReleaseAsset(assets, platform, arch)

  return {
    version,
    tagName,
    name,
    publishedAt,
    htmlUrl,
    notes,
    asset
  }
}

export function sanitizeError(text: string): string {
  const trimmed = text.trim()
  if (!trimmed) return '未知错误'
  const singleLine = trimmed
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(-3)
    .join(' | ')
  return singleLine.length > 260 ? `${singleLine.slice(0, 260)}…` : singleLine
}

export function sanitizeFileName(rawName: string): string {
  const base = basename(rawName.trim()).replace(/[^A-Za-z0-9._-]/g, '_')
  return base && base !== '.' && base !== '..' ? base : 'bilingual-reader-update'
}

function readJsonFile<T>(filePath: string): T | null {
  try {
    if (existsSync(filePath)) {
      return JSON.parse(readFileSync(filePath, 'utf-8')) as T
    }
  } catch {
    // 忽略缺失或损坏的元数据文件，回退默认值
  }
  return null
}

function safeAppPath(): string {
  try {
    return typeof app?.getAppPath === 'function' ? app.getAppPath() : ''
  } catch {
    return ''
  }
}

function safeAppVersion(): string {
  try {
    return typeof app?.getVersion === 'function' ? app.getVersion() : '0.0.1'
  } catch {
    return '0.0.1'
  }
}

function readBuildInfoFile(): BuildInfoFile | null {
  const candidates: string[] = []
  if (typeof process.resourcesPath === 'string' && process.resourcesPath) {
    candidates.push(join(process.resourcesPath, 'build-info.json'))
  }
  const appPath = safeAppPath()
  if (appPath) {
    candidates.push(join(appPath, 'resources', 'build-info.json'))
  }
  for (const file of candidates) {
    const parsed = readJsonFile<BuildInfoFile>(file)
    if (parsed) return parsed
  }
  return null
}

function readPackageMeta(): PackageMetaFile | null {
  const appPath = safeAppPath()
  const candidates = [
    ...(appPath ? [join(appPath, 'package.json')] : []),
    join(process.cwd(), 'package.json')
  ]
  for (const file of candidates) {
    const parsed = readJsonFile<PackageMetaFile>(file)
    if (parsed) return parsed
  }
  return null
}

function extractRepoFromPackage(pkg: PackageMetaFile | null): string {
  if (!pkg?.repository) return ''
  const raw = typeof pkg.repository === 'string' ? pkg.repository : (pkg.repository.url ?? '')
  return parseGitHubRepo(raw) ?? ''
}

function loadBuildInfo(): UpdateBuildInfo {
  const file = readBuildInfoFile()
  const pkg = readPackageMeta()

  const envRepo = parseGitHubRepo(process.env.READER_GITHUB_REPO ?? '') ?? ''
  const fileRepo = parseGitHubRepo(file?.githubRepo ?? '') ?? ''
  const pkgRepo = extractRepoFromPackage(pkg)
  const githubRepo = envRepo || fileRepo || pkgRepo

  const version = (file?.version || pkg?.version || safeAppVersion()).trim().replace(/^[vV]/, '') || '0.0.1'
  const commitSha = (process.env.READER_COMMIT_SHA || file?.commitSha || '').trim()
  const shortSha = commitSha ? commitSha.slice(0, 7) : 'dev'
  const releaseTag = (file?.releaseTag || `v${version}`).trim()
  const builtAtUtc = (file?.builtAtUtc || '').trim()

  return {
    version,
    releaseTag,
    commitSha,
    shortSha,
    builtAtUtc,
    githubRepo,
    platform: process.platform,
    arch: process.arch
  }
}

function snapshot(): UpdateStateSnapshot {
  return {
    ...state,
    build: { ...state.build },
    release: state.release
      ? {
          ...state.release,
          asset: state.release.asset ? { ...state.release.asset } : null
        }
      : null
  }
}

function updateDockBadge(): void {
  if (process.platform !== 'darwin' || !app?.dock?.setBadge) return
  app.dock.setBadge(state.status === 'available' ? '1' : '')
}

function broadcastState(): void {
  updateDockBadge()
  const payload = snapshot()
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) {
      win.webContents.send('updater:state', payload)
    }
  }
}

function setState(patch: Partial<UpdateStateSnapshot>): void {
  Object.assign(state, patch)
  broadcastState()
}

function maybeNotifyAvailable(release: UpdateReleaseInfo): void {
  if (notifiedTag === release.tagName) return
  notifiedTag = release.tagName
  try {
    if (typeof Notification?.isSupported === 'function' && Notification.isSupported()) {
      const note = new Notification({
        title: `${APP_NAME} 有新版本 ${release.tagName}`,
        body: release.asset
          ? `检测到适配本机的安装包（${release.asset.name}），点击顶栏「发现新版」即可下载。`
          : '发现新版本，点击顶栏「发现新版」前往 GitHub Release 查看下载。'
      })
      note.show()
    }
  } catch {
    // 系统通知仅作尽力提示
  }
}

async function httpFetch(url: string, init: RequestInit, timeoutMs: number): Promise<Response> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  const fetchFn = typeof net?.fetch === 'function' ? net.fetch.bind(net) : globalThis.fetch
  try {
    const response = await fetchFn(url, {
      ...init,
      redirect: 'follow',
      signal: controller.signal
    })
    fetchTimers.set(response, timer)
    return response
  } catch (err) {
    clearTimeout(timer)
    throw err
  }
}

function clearFetchTimeout(response: Response): void {
  const timer = fetchTimers.get(response)
  if (timer) {
    clearTimeout(timer)
    fetchTimers.delete(response)
  }
}

export function getUpdateState(): UpdateStateSnapshot {
  return snapshot()
}

export function startUpdater(): void {
  if (started) return
  started = true
  state.build = loadBuildInfo()

  initialTimer = setTimeout(() => {
    void checkForUpdates(false)
  }, INITIAL_DELAY_MS)

  pollTimer = setInterval(() => {
    void checkForUpdates(false)
  }, POLL_INTERVAL_MS)

  if (powerMonitor?.on) {
    wakeHandler = () => {
      if (state.checkedAt && Date.now() - state.checkedAt < WAKE_MIN_INTERVAL_MS) return
      if (wakeTimer) clearTimeout(wakeTimer)
      wakeTimer = setTimeout(() => {
        void checkForUpdates(false)
      }, INITIAL_DELAY_MS)
    }
    powerMonitor.on('resume', wakeHandler)
  }
}

export function stopUpdater(): void {
  started = false
  if (initialTimer) {
    clearTimeout(initialTimer)
    initialTimer = null
  }
  if (pollTimer) {
    clearInterval(pollTimer)
    pollTimer = null
  }
  if (wakeTimer) {
    clearTimeout(wakeTimer)
    wakeTimer = null
  }
  if (wakeHandler && powerMonitor?.removeListener) {
    powerMonitor.removeListener('resume', wakeHandler)
    wakeHandler = null
  }
}

export async function checkForUpdates(userInitiated = false): Promise<UpdateStateSnapshot> {
  if (state.status === 'checking' || state.status === 'downloading') {
    return snapshot()
  }

  state.build = loadBuildInfo()
  const githubRepo = state.build.githubRepo
  if (!githubRepo) {
    if (userInitiated) {
      setState({
        status: 'failed',
        stage: '',
        progress: null,
        message: '未配置 GitHub 仓库（通过 GitHub Actions 打包会自动注入，开发期可设 READER_GITHUB_REPO=owner/repo）',
        checkedAt: Date.now()
      })
    }
    return snapshot()
  }

  const prevStatus = state.status
  const prevRelease = state.release
  const prevDownloadedPath = state.downloadedPath

  if (userInitiated || (prevStatus !== 'available' && prevStatus !== 'downloaded')) {
    setState({ status: 'checking', stage: '正在检查 GitHub Release…', progress: null, message: '' })
  }

  try {
    const apiUrl = `${GITHUB_API_BASE}/repos/${githubRepo}/releases/latest`
    const res = await httpFetch(
      apiUrl,
      {
        headers: {
          Accept: 'application/vnd.github+json',
          'User-Agent': `bilingual-reader/${state.build.version}`,
          'X-GitHub-Api-Version': '2022-11-28'
        }
      },
      CHECK_TIMEOUT_MS
    )

    const now = Date.now()
    if (res.status === 404) {
      clearFetchTimeout(res)
      setState({
        status: 'up-to-date',
        release: null,
        stage: '',
        progress: null,
        downloadedPath: '',
        message: 'GitHub 仓库暂未发布正式版本',
        checkedAt: now
      })
      return snapshot()
    }

    if (res.status === 403 && res.headers.get('x-ratelimit-remaining') === '0') {
      clearFetchTimeout(res)
      throw new Error('GitHub API 请求频率受限，请稍后再试')
    }

    if (!res.ok) {
      clearFetchTimeout(res)
      throw new Error(`GitHub API 返回 HTTP ${res.status}`)
    }

    let payload: unknown
    try {
      payload = await res.json()
    } finally {
      clearFetchTimeout(res)
    }
    const release = parseGitHubRelease(payload, state.build.platform, state.build.arch)
    if (!release) {
      setState({
        status: 'up-to-date',
        release: null,
        stage: '',
        progress: null,
        downloadedPath: '',
        message: '暂未发现可用的正式发行版本',
        checkedAt: now
      })
      return snapshot()
    }

    if (!isNewerVersion(release.version, state.build.version)) {
      setState({
        status: 'up-to-date',
        release,
        stage: '',
        progress: null,
        downloadedPath: '',
        message: `已是最新版本（v${state.build.version}）`,
        checkedAt: now
      })
      return snapshot()
    }

    const keepDownloaded =
      prevStatus === 'downloaded' &&
      prevRelease?.tagName === release.tagName &&
      Boolean(prevDownloadedPath) &&
      existsSync(prevDownloadedPath)

    if (keepDownloaded) {
      setState({
        status: 'downloaded',
        release,
        stage: '下载完成',
        progress: 100,
        downloadedPath: prevDownloadedPath,
        message: `已下载 ${release.tagName} 安装包，点击即可定位安装`,
        checkedAt: now
      })
      return snapshot()
    }

    setState({
      status: 'available',
      release,
      stage: '',
      progress: null,
      downloadedPath: '',
      message: `发现新版本 ${release.tagName}`,
      checkedAt: now
    })
    maybeNotifyAvailable(release)
    return snapshot()
  } catch (err) {
    const detail = sanitizeError(err instanceof Error ? err.message : String(err))
    if (userInitiated) {
      setState({
        status: 'failed',
        stage: '',
        progress: null,
        message: `检查更新失败：${detail}`,
        checkedAt: Date.now()
      })
    } else if (prevStatus === 'available' && prevRelease) {
      setState({ status: 'available', release: prevRelease, stage: '' })
    } else if (prevStatus === 'downloaded' && prevRelease && prevDownloadedPath) {
      setState({
        status: 'downloaded',
        release: prevRelease,
        stage: '下载完成',
        progress: 100,
        downloadedPath: prevDownloadedPath
      })
    } else {
      setState({ status: 'idle', stage: '', progress: null, message: '' })
    }
    return snapshot()
  }
}

export async function downloadUpdate(): Promise<UpdateStateSnapshot> {
  if (state.status === 'downloading') return snapshot()

  if (state.status === 'downloaded' && state.downloadedPath && existsSync(state.downloadedPath)) {
    shell.showItemInFolder(state.downloadedPath)
    return snapshot()
  }

  let release = state.status === 'available' ? state.release : null
  if (!release) {
    const checked = await checkForUpdates(true)
    if (checked.status !== 'available' || !checked.release) {
      return checked
    }
    release = checked.release
  }

  if (!release.asset) {
    await openReleasePage()
    setState({
      status: 'available',
      release,
      stage: '',
      progress: null,
      message: '未找到当前平台直链安装包，已为你打开 GitHub Release 页面'
    })
    return snapshot()
  }

  const asset = release.asset
  const downloadsDir = app.getPath('downloads')
  mkdirSync(downloadsDir, { recursive: true })
  const finalPath = join(downloadsDir, sanitizeFileName(asset.name))
  const partPath = `${finalPath}.part`

  setState({
    status: 'downloading',
    release,
    stage: '正在下载安装包…',
    progress: 0,
    downloadedPath: '',
    message: ''
  })

  let response: Response | null = null
  try {
    const res = await httpFetch(
      asset.downloadUrl,
      {
        headers: {
          'User-Agent': `bilingual-reader/${state.build.version}`
        }
      },
      DOWNLOAD_TIMEOUT_MS
    )

    response = res
    if (!res.ok || !res.body) {
      clearFetchTimeout(res)
      throw new Error(`下载失败（HTTP ${res.status}）`)
    }
    if (res.url && !isSafeGitHubUrl(res.url)) {
      clearFetchTimeout(res)
      throw new Error('下载重定向至非 GitHub 可信域名，已中止')
    }

    const headerLen = Number(res.headers.get('content-length') ?? 0)
    const totalBytes = Number.isFinite(headerLen) && headerLen > 0 ? headerLen : asset.size
    let receivedBytes = 0
    let lastPct = -1
    let lastPushAt = 0

    const fileStream = createWriteStream(partPath)
    const closed = new Promise<void>((resolve) => fileStream.once('close', resolve))
    let streamError: Error | null = null
    let rejectDrain: ((error: Error) => void) | null = null
    const reader = res.body.getReader()
    fileStream.on('error', (err: Error) => {
      streamError = err
      rejectDrain?.(err)
      rejectDrain = null
      void reader.cancel(err)
    })

    try {
      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        if (!value || value.byteLength === 0) continue
        if (streamError) throw streamError

        if (!fileStream.write(value)) {
          await new Promise<void>((resolve, reject) => {
            const onDrain = () => {
              fileStream.removeListener('drain', onDrain)
              rejectDrain = null
              resolve()
            }
            rejectDrain = (err) => {
              fileStream.removeListener('drain', onDrain)
              reject(err)
            }
            fileStream.once('drain', onDrain)
          })
        }

        receivedBytes += value.byteLength
        const now = Date.now()
        const pct = totalBytes > 0 ? Math.min(99, Math.floor((receivedBytes / totalBytes) * 100)) : null
        if (pct !== null && (pct - lastPct >= 2 || now - lastPushAt >= 200)) {
          lastPct = pct
          lastPushAt = now
          setState({
            status: 'downloading',
            stage: `下载中 ${pct}%`,
            progress: pct
          })
        }
      }

      if (streamError) throw streamError
      fileStream.end()
      await closed
      if (streamError) throw streamError
      clearFetchTimeout(res)
    } catch (streamErr) {
      fileStream.destroy()
      await closed
      throw streamErr
    }

    renameSync(partPath, finalPath)
    setState({
      status: 'downloaded',
      release,
      stage: '下载完成',
      progress: 100,
      downloadedPath: finalPath,
      message: `安装包已保存至下载目录（${basename(finalPath)}），打开安装即可完成升级`
    })
    shell.showItemInFolder(finalPath)
    return snapshot()
  } catch (err) {
    if (response) clearFetchTimeout(response)
    rmSync(partPath, { force: true })
    setState({
      status: 'failed',
      release,
      stage: '',
      progress: null,
      downloadedPath: '',
      message: `下载安装包失败：${sanitizeError(err instanceof Error ? err.message : String(err))}`
    })
    return snapshot()
  }
}

export async function openReleasePage(): Promise<boolean> {
  const url =
    state.release?.htmlUrl ||
    (state.build.githubRepo ? `https://github.com/${state.build.githubRepo}/releases` : '')
  if (!url || !isSafeGitHubUrl(url)) return false
  await shell.openExternal(url)
  return true
}
