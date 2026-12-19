import { app, BrowserWindow, shell } from 'electron'
import { join } from 'node:path'
import { registerIpc } from './ipc'
import { applyMacDockIcon, loadAppIconImage, refreshStaleMacIconCacheOnce } from './services/appIcon'
import { startUpdater, stopUpdater } from './services/updater'

function createWindow(): void {
  const icon = process.platform !== 'darwin' ? loadAppIconImage(__dirname) : undefined
  const win = new BrowserWindow({
    width: 1480,
    height: 920,
    minWidth: 1120,
    minHeight: 720,
    titleBarStyle: 'hiddenInset', // macOS：隐藏标题栏、保留红绿灯
    trafficLightPosition: { x: 18, y: 19 },
    backgroundColor: '#f3f0e9',
    show: false,
    ...(icon ? { icon } : {}),
    webPreferences: {
      // electron-vite emits the preload bundle as index.js in production.
      // Loading the wrong .mjs extension leaves window.electronAPI undefined
      // and makes every renderer button appear unresponsive in packaged apps.
      preload: join(__dirname, '../preload/index.js'),
      sandbox: false
    }
  })

  win.on('ready-to-show', () => win.show())
  win.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url)
    return { action: 'deny' }
  })

  if (process.env['ELECTRON_RENDERER_URL']) {
    win.loadURL(process.env['ELECTRON_RENDERER_URL'])
  } else {
    win.loadFile(join(__dirname, '../renderer/index.html'))
  }
}

app.whenReady().then(() => {
  if (process.platform === 'darwin') {
    applyMacDockIcon(__dirname)
    void refreshStaleMacIconCacheOnce(__dirname)
  }
  registerIpc()
  createWindow()
  startUpdater()
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('before-quit', () => {
  stopUpdater()
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
