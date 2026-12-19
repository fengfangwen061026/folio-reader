import { ipcMain } from 'electron'
import type {
  LookupContext,
  WordExportInput,
  WordUpdateInput,
  WordbookCreateInput,
  WordbookUpdateInput
} from '@shared/ipc'
import type { WordItem } from '@shared/types'
import { lookupWord } from '../services/lookup'
import * as docstore from '../storage/docstore'

/** 注册语境查词、单词与单词本 IPC handlers */
export function registerWordsIpc(): void {
  ipcMain.handle('lookup:word', async (_e, args: { word: string; context: LookupContext }) => {
    return lookupWord(args.word, args.context)
  })

  ipcMain.handle('words:list', () => docstore.listWords())

  ipcMain.handle('words:add', (_e, word: WordItem) => docstore.addWord(word))

  ipcMain.handle('words:update', (_e, patch: WordUpdateInput) => docstore.updateWord(patch))

  ipcMain.handle('words:remove', (_e, id: string) => docstore.removeWord(id))

  ipcMain.handle('words:export', (_e, input: WordExportInput | 'csv' | 'md') => docstore.exportWords(input))

  ipcMain.handle('wordbooks:list', () => docstore.listWordbooks())

  ipcMain.handle('wordbooks:create', (_e, input: WordbookCreateInput) => docstore.createWordbook(input))

  ipcMain.handle('wordbooks:update', (_e, input: WordbookUpdateInput) => docstore.updateWordbook(input))

  ipcMain.handle('wordbooks:remove', (_e, id: string) => docstore.removeWordbook(id))
}
