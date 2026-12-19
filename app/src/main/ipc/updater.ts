import { ipcMain } from 'electron'
import { checkForUpdates, downloadUpdate, getUpdateState, openReleasePage } from '../services/updater'

/** 注册自动更新（GitHub Releases）IPC handlers */
export function registerUpdaterIpc(): void {
  ipcMain.handle('updater:getState', () => getUpdateState())
  ipcMain.handle('updater:check', () => checkForUpdates(true))
  ipcMain.handle('updater:download', () => downloadUpdate())
  ipcMain.handle('updater:openRelease', () => openReleasePage())
}
