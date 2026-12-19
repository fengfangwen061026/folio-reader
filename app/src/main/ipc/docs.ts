import { BrowserWindow, dialog, ipcMain } from 'electron'
import { readFileSync } from 'node:fs'
import { basename } from 'node:path'
import type { DocsMoveBatchInput } from '@shared/ipc'
import type { DocMeta } from '@shared/types'
import { cleanupDocAssistantData } from '../services/assistant'
import { continueTranslation, importFile, rebuildPdfLayout, retranslatePara } from '../services/importer'
import * as docstore from '../storage/docstore'

/** 注册文档导入、翻译、进度与文件选择 IPC handlers */
export function registerDocsIpc(): void {
  ipcMain.handle('dialog:pickFiles', async () => {
    const win = BrowserWindow.getFocusedWindow()
    const result = await dialog.showOpenDialog(win ?? BrowserWindow.getAllWindows()[0], {
      title: '选择要导入的英文文档',
      properties: ['openFile', 'multiSelections'],
      filters: [
        { name: '文档', extensions: ['md', 'markdown', 'txt', 'pdf', 'epub'] },
        { name: '全部文件', extensions: ['*'] }
      ]
    })
    return result.canceled ? [] : result.filePaths
  })

  ipcMain.handle('docs:list', () => docstore.listDocs())
  ipcMain.handle('docs:get', (_e, id: string) => docstore.getDoc(id))

  ipcMain.handle('docs:import', async (_e, args: { paths: string[]; folderId?: string }) => {
    const folderId = docstore.resolveFolderId(args.folderId)
    const metas: DocMeta[] = []
    const failures: string[] = []
    for (const path of args.paths) {
      try {
        metas.push(await importFile(path, folderId))
      } catch (err) {
        console.error('[import] 失败:', path, err)
        failures.push(`${basename(path)}：${err instanceof Error ? err.message : String(err)}`)
      }
    }
    if (failures.length > 0) {
      const prefix = metas.length > 0 ? '部分文件导入失败：' : '导入失败：'
      throw new Error(prefix + failures.join('；'))
    }
    return metas
  })

  /** 读取文档对应的原始 PDF 字节（原位渲染用）；文件被移动/删除时返回 null，渲染端回退双栏 */
  ipcMain.handle('docs:pdfData', (_e, id: string) => {
    const doc = docstore.getDoc(id)
    if (!doc || doc.sourceFormat !== 'pdf') return null
    try {
      const buf = readFileSync(doc.sourcePath)
      return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength)
    } catch {
      return null
    }
  })

  ipcMain.handle('docs:continue', async (_e, id: string) => {
    await continueTranslation(id)
    return docstore.getDoc(id)
  })

  ipcMain.handle('docs:rebuildLayout', async (_e, id: string) => rebuildPdfLayout(id))

  ipcMain.handle('docs:retranslatePara', async (_e, args: { id: string; paraIdx: number }) => {
    return retranslatePara(args.id, args.paraIdx)
  })

  ipcMain.handle('docs:saveProgress', (_e, args: { id: string; pct: number; lastParaIdx: number }) => {
    docstore.saveProgress(args.id, args.pct, args.lastParaIdx)
  })

  ipcMain.handle('docs:saveReadingProgress', (_e, args: {
    id: string
    pct: number
    lastParaIdx: number
    lastParaId: string
    offsetRatio: number
    readMask: number[]
  }) => {
    docstore.saveReadingProgress(args.id, args)
  })

  ipcMain.handle('docs:delete', (_e, id: string) => {
    docstore.deleteDoc(id)
    cleanupDocAssistantData(id)
  })

  ipcMain.handle('docs:move', (_e, args: { id: string; folderId: string }) => {
    docstore.moveDoc(args.id, args.folderId)
  })

  ipcMain.handle('docs:moveBatch', (_e, args: DocsMoveBatchInput) => {
    return docstore.moveDocs(args.ids, args.folderId)
  })
}
