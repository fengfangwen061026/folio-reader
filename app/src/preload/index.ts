import { contextBridge, ipcRenderer } from 'electron'
import { updaterApi } from './updater'
import type {
  AssistantChatRequest,
  AssistantChatResponse,
  AssistantCitation,
  AssistantMessage,
  AssistantMode,
  AssistantScope,
  AssistantSessionState,
  AssistantStreamEvent,
  DocsMoveBatchInput,
  DocsMoveBatchResult,
  ImportProgressEvent,
  LookupContext,
  LookupResult,
  ProgressSummary,
  PublicSettings,
  SelectionAskContextInput,
  SelectionAskContextMeta,
  SelectionAskMessage,
  SelectionAskRequest,
  SelectionAskResponse,
  SettingsInput,
  WordExportInput,
  WordUpdateInput,
  WordbookCreateInput,
  WordbookUpdateInput
} from '@shared/ipc'
import type { DocData, DocMeta, DocProfile, Folder, ParaPair, WordItem, Wordbook } from '@shared/types'

const api = {
  /* 设置 */
  getSettings: (): Promise<PublicSettings> => ipcRenderer.invoke('settings:get'),
  saveSettings: (input: SettingsInput): Promise<PublicSettings> =>
    ipcRenderer.invoke('settings:save', input),
  testLlm: (): Promise<string> => ipcRenderer.invoke('llm:test'),

  /* 查词（结合文档定位的语境化释义） */
  lookupWord: (args: { word: string; context: LookupContext }): Promise<LookupResult> =>
    ipcRenderer.invoke('lookup:word', args),

  /* 阅读器划词问 AI（自动携带文档简介、定位与整页上下文） */
  askSelection: (req: SelectionAskRequest): Promise<SelectionAskResponse> =>
    ipcRenderer.invoke('reader:askSelection', req),

  /* AI 知识库助手（支持范围检索、流式输出与会话落盘） */
  assistantChat: (args: AssistantChatRequest): Promise<AssistantChatResponse> =>
    ipcRenderer.invoke('assistant:chat', args),
  assistantCancel: (requestId: string): Promise<boolean> =>
    ipcRenderer.invoke('assistant:cancel', requestId),
  assistantSession: (scope?: AssistantScope): Promise<AssistantSessionState> =>
    ipcRenderer.invoke('assistant:session', scope),
  assistantClearSession: (scope?: AssistantScope): Promise<AssistantSessionState> =>
    ipcRenderer.invoke('assistant:clearSession', scope),
  assistantResetProgress: (scope?: AssistantScope): Promise<ProgressSummary> =>
    ipcRenderer.invoke('assistant:resetProgress', scope),
  assistantRemoveQuestion: (args: {
    scope: AssistantScope
    question: string
  }): Promise<ProgressSummary> => ipcRenderer.invoke('assistant:removeQuestion', args),
  onAssistantStream: (cb: (e: AssistantStreamEvent) => void): (() => void) => {
    const handler = (_event: unknown, payload: AssistantStreamEvent): void => cb(payload)
    ipcRenderer.on('assistant:stream', handler)
    return () => ipcRenderer.off('assistant:stream', handler)
  },

  /* 文件选择 */
  pickFiles: (): Promise<string[]> => ipcRenderer.invoke('dialog:pickFiles'),

  /* 文档 */
  docsList: (): Promise<DocMeta[]> => ipcRenderer.invoke('docs:list'),
  docGet: (id: string): Promise<DocData | null> => ipcRenderer.invoke('docs:get', id),
  docsImport: (args: { paths: string[]; folderId?: string }): Promise<DocMeta[]> =>
    ipcRenderer.invoke('docs:import', args),
  docPdfData: (id: string): Promise<Uint8Array | null> => ipcRenderer.invoke('docs:pdfData', id),
  docsContinue: (id: string): Promise<DocData | null> => ipcRenderer.invoke('docs:continue', id),
  docsRebuildLayout: (id: string): Promise<DocData | null> => ipcRenderer.invoke('docs:rebuildLayout', id),
  docsRetranslatePara: (args: { id: string; paraIdx: number }): Promise<ParaPair> =>
    ipcRenderer.invoke('docs:retranslatePara', args),
  docsSaveProgress: (args: { id: string; pct: number; lastParaIdx: number }): Promise<void> =>
    ipcRenderer.invoke('docs:saveProgress', args),
  docsSaveReadingProgress: (args: {
    id: string
    pct: number
    lastParaIdx: number
    lastParaId: string
    offsetRatio: number
    readMask: number[]
  }): Promise<void> => ipcRenderer.invoke('docs:saveReadingProgress', args),
  docsDelete: (id: string): Promise<void> => ipcRenderer.invoke('docs:delete', id),
  docsMove: (args: { id: string; folderId: string }): Promise<void> =>
    ipcRenderer.invoke('docs:move', args),
  docsMoveBatch: (args: DocsMoveBatchInput): Promise<DocsMoveBatchResult> =>
    ipcRenderer.invoke('docs:moveBatch', args),

  /* 文件夹 */
  foldersList: (): Promise<Folder[]> => ipcRenderer.invoke('folders:list'),
  foldersCreate: (name: string): Promise<Folder> => ipcRenderer.invoke('folders:create', name),
  foldersRename: (args: { id: string; name: string }): Promise<Folder[]> =>
    ipcRenderer.invoke('folders:rename', args),
  foldersRemove: (args: { id: string; moveDocsToRoot?: boolean }): Promise<Folder[]> =>
    ipcRenderer.invoke('folders:remove', args),

  /* 单词与单词本 */
  wordsList: (): Promise<WordItem[]> => ipcRenderer.invoke('words:list'),
  wordsAdd: (word: WordItem): Promise<WordItem[]> => ipcRenderer.invoke('words:add', word),
  wordsUpdate: (patch: WordUpdateInput): Promise<WordItem[]> => ipcRenderer.invoke('words:update', patch),
  wordsRemove: (id: string): Promise<WordItem[]> => ipcRenderer.invoke('words:remove', id),
  wordsExport: (input: WordExportInput | 'csv' | 'md'): Promise<string> =>
    ipcRenderer.invoke('words:export', input),
  wordbooksList: (): Promise<Wordbook[]> => ipcRenderer.invoke('wordbooks:list'),
  wordbooksCreate: (input: WordbookCreateInput): Promise<Wordbook> =>
    ipcRenderer.invoke('wordbooks:create', input),
  wordbooksUpdate: (input: WordbookUpdateInput): Promise<Wordbook[]> =>
    ipcRenderer.invoke('wordbooks:update', input),
  wordbooksRemove: (id: string): Promise<Wordbook[]> => ipcRenderer.invoke('wordbooks:remove', id),

  /* 导入进度事件 */
  onImportProgress: (cb: (e: ImportProgressEvent) => void): (() => void) => {
    const handler = (_event: unknown, payload: ImportProgressEvent): void => cb(payload)
    ipcRenderer.on('import:progress', handler)
    return () => ipcRenderer.off('import:progress', handler)
  },

  /* 自动更新 */
  ...updaterApi
}

export type ElectronAPI = typeof api
export type {
  DocData,
  DocMeta,
  DocProfile,
  ParaPair,
  WordItem,
  Wordbook,
  Folder,
  PublicSettings,
  SettingsInput,
  ImportProgressEvent,
  LookupContext,
  LookupResult,
  AssistantChatRequest,
  AssistantChatResponse,
  AssistantCitation,
  AssistantMessage,
  AssistantMode,
  AssistantScope,
  AssistantSessionState,
  AssistantStreamEvent,
  DocsMoveBatchInput,
  DocsMoveBatchResult,
  ProgressSummary,
  SelectionAskContextInput,
  SelectionAskContextMeta,
  SelectionAskMessage,
  SelectionAskRequest,
  SelectionAskResponse,
  WordExportInput,
  WordUpdateInput,
  WordbookCreateInput,
  WordbookUpdateInput
}
export type * from '@shared/updater'

contextBridge.exposeInMainWorld('electronAPI', api)
