import { ipcMain } from 'electron'
import * as docstore from '../storage/docstore'

/** 注册文件夹管理 IPC handlers */
export function registerFoldersIpc(): void {
  ipcMain.handle('folders:list', () => docstore.listFolders())

  ipcMain.handle('folders:create', (_e, name: string) => docstore.createFolder(name))

  ipcMain.handle('folders:rename', (_e, args: { id: string; name: string }) => {
    return docstore.renameFolder(args.id, args.name)
  })

  ipcMain.handle('folders:remove', (_e, args: { id: string; moveDocsToRoot?: boolean }) => {
    return docstore.removeFolder(args.id, { moveDocsToRoot: Boolean(args.moveDocsToRoot) })
  })
}
