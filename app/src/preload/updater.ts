import { ipcRenderer } from 'electron'
import type { UpdateStateSnapshot } from '@shared/updater'

/** 自动更新（GitHub Releases）preload 通道 */
export const updaterApi = {
  updaterGetState: (): Promise<UpdateStateSnapshot> => ipcRenderer.invoke('updater:getState'),
  updaterCheck: (): Promise<UpdateStateSnapshot> => ipcRenderer.invoke('updater:check'),
  updaterDownload: (): Promise<UpdateStateSnapshot> => ipcRenderer.invoke('updater:download'),
  updaterOpenRelease: (): Promise<boolean> => ipcRenderer.invoke('updater:openRelease'),
  onUpdaterState: (cb: (state: UpdateStateSnapshot) => void): (() => void) => {
    const handler = (_event: unknown, payload: UpdateStateSnapshot): void => cb(payload)
    ipcRenderer.on('updater:state', handler)
    return () => ipcRenderer.off('updater:state', handler)
  }
}
