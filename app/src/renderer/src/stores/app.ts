import { reactive } from 'vue'
import type {
  AssistantMessage,
  AssistantMode,
  AssistantScope,
  ProgressSummary
} from '@shared/ipc'
import { scopeToKey } from '@shared/ipc'
import type { DocMeta, Folder, WordItem, Wordbook } from '@shared/types'
import { ALL_WORDBOOK_ID } from '@shared/types'

export const ui = reactive({
  activeView: 'shelf' as 'shelf' | 'reader' | 'vocab' | 'settings',
  activeFolder: 'all' as string,
  currentDocId: null as string | null,
  /** 最近查看的文档 */
  lastDocId: null as string | null,
  /** 单词本页当前选中的单词本 ID（'all' 表示全部单词） */
  activeWordbookId: ALL_WORDBOOK_ID as string
})

export const store = reactive({
  loaded: false,
  folders: [] as Folder[],
  docs: [] as DocMeta[],
  words: [] as WordItem[],
  wordbooks: [] as Wordbook[]
})

/** 导入进行中的状态（docId → 进度） */
export const importProgress = reactive<
  Record<string, { phase: string; pct: number; message: string; translatedCount: number; totalCount: number }>
>({})

let loadAllPromise: Promise<void> | null = null

function syncActiveFolder(): void {
  if (ui.activeFolder !== 'all' && !store.folders.some((f) => f.id === ui.activeFolder)) {
    ui.activeFolder = 'all'
  }
}

export async function loadAll(): Promise<void> {
  if (loadAllPromise) return loadAllPromise
  loadAllPromise = (async () => {
    const [folders, docs, words, wordbooks] = await Promise.all([
      window.electronAPI.foldersList(),
      window.electronAPI.docsList(),
      window.electronAPI.wordsList(),
      window.electronAPI.wordbooksList()
    ])
    store.folders = folders
    store.docs = docs
    store.words = words
    store.wordbooks = wordbooks
    syncActiveFolder()
    store.loaded = true
    // 若当前绑定的文档或文件夹已不存在，自动回退到全部知识库
    validateAssistantScope()
  })()
  try {
    await loadAllPromise
  } finally {
    loadAllPromise = null
  }
}

export async function refreshFolders(): Promise<void> {
  store.folders = await window.electronAPI.foldersList()
  syncActiveFolder()
  validateAssistantScope()
}

export async function refreshDocs(): Promise<void> {
  store.docs = await window.electronAPI.docsList()
  validateAssistantScope()
}

export async function refreshVocab(): Promise<void> {
  const [folders, docs, words, wordbooks] = await Promise.all([
    window.electronAPI.foldersList(),
    window.electronAPI.docsList(),
    window.electronAPI.wordsList(),
    window.electronAPI.wordbooksList()
  ])
  store.folders = folders
  store.docs = docs
  store.words = words
  store.wordbooks = wordbooks
}

export function docMeta(id: string | null): DocMeta | undefined {
  return store.docs.find((d) => d.id === id)
}

/* ============ AI 知识库助手全局状态（跨视图不丢失） ============ */

export const assistantScopeKey = scopeToKey

export function cleanIpcError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err ?? '请求失败')
  return raw.replace(/^Error invoking remote method '[^']+':\s*(?:Error:\s*)?/i, '').trim() || '请求失败'
}

export const assistantState = reactive({
  scope: { type: 'all' } as AssistantScope,
  mode: 'qa' as AssistantMode,
  /** 当前是否存在进行中的请求（向后兼容旧字段名） */
  loading: false,
  loadingScopeKey: null as string | null,
  activeRequestId: null as string | null,
  streamingText: '',
  /** 按 scopeKey 缓存的完整会话记录 */
  sessions: {} as Record<string, AssistantMessage[]>,
  /** 按 scopeKey 缓存的导读进度 */
  progressByScope: {} as Record<string, ProgressSummary>,
  /** 是否已完成 LLM 基础配置（baseUrl / model / keySet） */
  llmReady: null as boolean | null,
  /** 书架侧栏宽度（用户可拖拽调节） */
  panelWidth: 360
})

let assistantStreamUnsubscribe: (() => void) | null = null

export async function refreshLlmReady(): Promise<boolean> {
  try {
    const s = await window.electronAPI.getSettings()
    const ready = Boolean(s.baseUrl.trim() && s.model.trim() && s.keySet)
    assistantState.llmReady = ready
    return ready
  } catch {
    return false
  }
}

export async function initAssistant(): Promise<void> {
  if (!assistantStreamUnsubscribe) {
    assistantStreamUnsubscribe = window.electronAPI.onAssistantStream((event) => {
      if (event.requestId !== assistantState.activeRequestId) return
      if (event.type === 'delta') {
        assistantState.streamingText = event.content ?? ''
      }
    })
  }
  await Promise.all([refreshLlmReady(), loadAssistantSession(assistantState.scope)])
}

export function getCurrentAssistantMessages(): AssistantMessage[] {
  const key = assistantScopeKey(assistantState.scope)
  return assistantState.sessions[key] ?? []
}

export function getCurrentAssistantProgress(): ProgressSummary | null {
  const key = assistantScopeKey(assistantState.scope)
  return assistantState.progressByScope[key] ?? null
}

export async function loadAssistantSession(scope: AssistantScope = assistantState.scope): Promise<void> {
  const key = assistantScopeKey(scope)
  const session = await window.electronAPI.assistantSession(scope)
  // 若该作用域正在进行中，保留内存里的临时用户消息，不覆盖
  if (assistantState.loadingScopeKey !== key) {
    assistantState.sessions[key] = session.messages
  }
  assistantState.progressByScope[key] = session.progress
}

export async function setAssistantScope(scope: AssistantScope): Promise<void> {
  assistantState.scope = scope
  if (scope.type === 'doc') {
    ui.lastDocId = scope.docId
  } else {
    assistantState.mode = 'qa'
  }
  await loadAssistantSession(scope)
}

export function validateAssistantScope(): void {
  const scope = assistantState.scope
  if (scope.type === 'doc') {
    const exists = store.docs.some((d) => d.id === scope.docId)
    if (!exists) {
      if (ui.lastDocId === scope.docId) ui.lastDocId = null
      void setAssistantScope({ type: 'all' })
    }
  } else if (scope.type === 'folder') {
    const exists = store.folders.some((f) => f.id === scope.folderId)
    if (!exists) {
      void setAssistantScope({ type: 'all' })
    }
  }
}

export function handleDocDeleted(docId: string): void {
  const key = assistantScopeKey({ type: 'doc', docId })
  delete assistantState.sessions[key]
  delete assistantState.progressByScope[key]
  if (ui.lastDocId === docId) ui.lastDocId = null
  if (assistantState.scope.type === 'doc' && assistantState.scope.docId === docId) {
    void setAssistantScope({ type: 'all' })
  }
}

export async function sendAssistantMessage(
  rawText: string,
  options?: { forceMode?: AssistantMode; scope?: AssistantScope }
): Promise<void> {
  const text = rawText.trim()
  if (!text || assistantState.loading) return

  const scope = options?.scope ?? assistantState.scope
  const key = assistantScopeKey(scope)
  const mode: AssistantMode =
    scope.type === 'doc' ? (options?.forceMode ?? assistantState.mode) : 'qa'

  if (!assistantState.sessions[key]) {
    assistantState.sessions[key] = []
  }

  // 清除紧邻末尾的错误重试提示，避免堆积
  const list = assistantState.sessions[key]
  const userMsg: AssistantMessage = {
    id: `u_${Date.now()}`,
    role: 'user',
    content: text,
    createdAt: Date.now()
  }
  list.push(userMsg)

  // 仅发送有效历史消息：过滤错误气泡以及其紧前那条失败的 user 提问，避免污染后续上下文
  const apiMessages: AssistantMessage[] = []
  for (let i = 0; i < list.length; i++) {
    const m = list[i]
    if (m.isError || !m.content.trim()) continue
    if (m.role === 'user' && list[i + 1]?.isError) continue
    apiMessages.push({ role: m.role, content: m.content })
  }

  const requestId = `req_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`
  assistantState.loading = true
  assistantState.loadingScopeKey = key
  assistantState.activeRequestId = requestId
  assistantState.streamingText = ''

  try {
    const res = await window.electronAPI.assistantChat({
      requestId,
      messages: apiMessages,
      scope,
      mode
    })

    if (res.reply) {
      list.push({
        id: `a_${Date.now()}`,
        role: 'assistant',
        content: res.reply,
        createdAt: Date.now(),
        sourceSummary: res.sourceSummary,
        citations: res.citations,
        aborted: res.aborted
      })
    } else if (res.aborted) {
      // 用户在收到任何字符前取消，回退刚压入的 user 消息避免悬空
      const last = list[list.length - 1]
      if (last && last.id === userMsg.id) list.pop()
    }

    assistantState.progressByScope[key] = res.progress
    assistantState.llmReady = true
  } catch (err) {
    const msg = cleanIpcError(err)
    if (/未配置|鉴权失败|401|403/i.test(msg)) {
      void refreshLlmReady()
    }
    list.push({
      id: `err_${Date.now()}`,
      role: 'assistant',
      content: msg,
      createdAt: Date.now(),
      isError: true
    })
  } finally {
    if (assistantState.activeRequestId === requestId) {
      assistantState.loading = false
      assistantState.loadingScopeKey = null
      assistantState.activeRequestId = null
      assistantState.streamingText = ''
    }
  }
}

export async function stopAssistantMessage(): Promise<void> {
  const reqId = assistantState.activeRequestId
  if (!reqId) return
  await window.electronAPI.assistantCancel(reqId)
}

export async function retryLastAssistantMessage(): Promise<void> {
  if (assistantState.loading) return
  const key = assistantScopeKey(assistantState.scope)
  const list = assistantState.sessions[key]
  if (!list || list.length === 0) return

  // 弹出末尾错误消息，并取出紧前的用户消息重发
  if (list[list.length - 1]?.isError) {
    list.pop()
  }
  const lastUser = list[list.length - 1]
  if (!lastUser || lastUser.role !== 'user') return
  const content = lastUser.content
  list.pop()
  await sendAssistantMessage(content)
}

export async function clearAssistantSession(): Promise<void> {
  if (assistantState.loading && assistantState.loadingScopeKey === assistantScopeKey(assistantState.scope)) {
    await stopAssistantMessage()
  }
  const scope = assistantState.scope
  const key = assistantScopeKey(scope)
  const cleared = await window.electronAPI.assistantClearSession(scope)
  assistantState.sessions[key] = cleared.messages
  assistantState.progressByScope[key] = cleared.progress
}

export async function resetAssistantProgress(): Promise<void> {
  const scope = assistantState.scope
  const key = assistantScopeKey(scope)
  const progress = await window.electronAPI.assistantResetProgress(scope)
  assistantState.progressByScope[key] = progress
}

export async function removeAssistantQuestion(question: string): Promise<void> {
  const scope = assistantState.scope
  const key = assistantScopeKey(scope)
  const progress = await window.electronAPI.assistantRemoveQuestion({ scope, question })
  assistantState.progressByScope[key] = progress
}
