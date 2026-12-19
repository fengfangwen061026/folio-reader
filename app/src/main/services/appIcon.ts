import { app, nativeImage, type NativeImage } from 'electron'
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)
const LSREGISTER_BIN =
  '/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister'
const ICON_HASH_FILE_NAME = 'app-icon-hash.txt'
const DOCK_ICON_CACHE_NAME = 'com.apple.dock.iconcache'

/**
 * 加载应用图标：优先从打包态 app.asar / 开发态源码读取 PNG Buffer，
 * 避免 macOS AppKit 直接解析 asar 虚拟路径失败；必要时回退到 bundle 内 icon.icns。
 */
export function loadAppIconImage(baseDir: string): NativeImage | undefined {
  const pngPath = join(baseDir, '../../resources/icon.png')
  if (existsSync(pngPath)) {
    try {
      const buf = readFileSync(pngPath)
      const img = nativeImage.createFromBuffer(buf)
      if (!img.isEmpty()) return img
    } catch {
      // 读取或解码失败时继续尝试回退路径
    }
  }

  if (typeof process.resourcesPath === 'string' && process.resourcesPath) {
    const icnsPath = join(process.resourcesPath, 'icon.icns')
    if (existsSync(icnsPath)) {
      try {
        const img = nativeImage.createFromPath(icnsPath)
        if (!img.isEmpty()) return img
      } catch {
        // 图标加载失败时静默忽略
      }
    }
  }

  return undefined
}

/**
 * macOS 启动时显式设置运行态 Dock 图标（开发态与打包态均生效），
 * 确保即使系统图标缓存尚未刷新，运行中的 Dock 图标也立即显示最新版本。
 */
export function applyMacDockIcon(baseDir: string): void {
  if (process.platform !== 'darwin' || !app?.dock?.setIcon) return
  const img = loadAppIconImage(baseDir)
  if (!img) return
  try {
    app.dock.setIcon(img)
  } catch {
    // 运行态 Dock 图标设置仅作 best-effort
  }
}

/**
 * 打包态 macOS 启动时兜底检查并一次性刷新过期的系统 Dock 图标缓存。
 * 全部操作为 best-effort，绝不阻塞主流程。
 */
export async function refreshStaleMacIconCacheOnce(baseDir: string): Promise<void> {
  if (process.platform !== 'darwin' || !app.isPackaged) return

  try {
    const bundlePath = join(process.resourcesPath, '..', '..')
    const iconFilePath = join(process.resourcesPath, 'icon.icns')
    if (!existsSync(iconFilePath)) return

    const currentIconHash = createHash('sha256').update(readFileSync(iconFilePath)).digest('hex')
    const hashFile = join(app.getPath('userData'), ICON_HASH_FILE_NAME)
    const recordedIconHash = existsSync(hashFile) ? readFileSync(hashFile, 'utf-8').trim() : ''
    if (currentIconHash === recordedIconHash) return

    const { stdout } = await execFileAsync('/usr/bin/getconf', ['DARWIN_USER_CACHE_DIR'], { timeout: 3000 })
    const cacheDir = stdout.trim()
    if (cacheDir && existsSync(cacheDir)) {
      for (const entry of readdirSync(cacheDir)) {
        if (entry === DOCK_ICON_CACHE_NAME || entry.startsWith(`${DOCK_ICON_CACHE_NAME}-`)) {
          try {
            rmSync(join(cacheDir, entry), { force: true })
          } catch {
            // 忽略单个缓存文件清理失败
          }
        }
      }
    }

    await execFileAsync(LSREGISTER_BIN, ['-f', bundlePath], { timeout: 10_000 }).catch(() => undefined)
    await execFileAsync('/usr/bin/killall', ['Dock'], { timeout: 5000 }).catch(() => undefined)
    await new Promise<void>((resolve) => setTimeout(resolve, 600))
    applyMacDockIcon(baseDir)
    writeFileSync(hashFile, `${currentIconHash}\n`, 'utf-8')
  } catch {
    // 图标缓存兜底刷新仅作 best-effort，不阻塞启动
  }
}
