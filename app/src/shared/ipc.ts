/** 对外暴露的设置（不含明文 key） */
export interface PublicSettings {
  baseUrl: string
  model: string
  keySet: boolean
  encryptionAvailable: boolean
}

/** 输入设置：key 为空字符串表示清除 */
export interface SettingsInput {
  baseUrl?: string
  model?: string
  key?: string
}

/** 结合文档定位查词的上下文 */
export interface LookupContext {
  docTitle: string
  domain: string
  /** 术语表条目 ["en zh", ...] */
  terms: string[]
  /** 单词所在的原句 */
  sentence: string
}

export interface LookupResult {
  word: string
  phon: string
  pos: string
  def: string
  eg: string
}

export type AssistantScope =
  | { type: 'all' }
  | { type: 'folder'; folderId: string }
  | { type: 'doc'; docId: string }

export type AssistantMode = 'qa' | 'tutor'

export function scopeToKey(scope: AssistantScope): string {
  const sanitize = (raw: string): string => {
    const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, '_').replace(/^_+|_+$/g, '')
    return cleaned || 'default'
  }
  if (scope.type === 'doc') return `doc-${sanitize(scope.docId)}`
  if (scope.type === 'folder') return `folder-${sanitize(scope.folderId)}`
  return 'all'
}

export interface AssistantCitation {
  docId: string
  docName: string
  paraIndices?: number[]
  pages?: number[]
}

export interface AssistantMessage {
  id?: string
  role: 'user' | 'assistant'
  content: string
  createdAt?: number
  sourceSummary?: string
  citations?: AssistantCitation[]
  isError?: boolean
  aborted?: boolean
}

/** 划词悬浮窗对话消息 */
export interface SelectionAskMessage {
  role: 'user' | 'assistant'
  content: string
  /** 该轮提问附带的划词引用 */
  quote?: string
}

/** 划词问 AI 的上下文定位参数 */
export interface SelectionAskContextInput {
  docId: string
  /** 划词选中的文字 */
  selectedText: string
  /** 选中来源：原文(en) / 译文(zh) / 混合 */
  sourceSide?: 'en' | 'zh' | 'mixed'
  /** 选中起始页码（PDF 1-based） */
  pageNumber?: number
  /** 跨页选中时的结束页码（PDF 1-based） */
  endPageNumber?: number
  /** 选中所在段落下标（0-based） */
  paraIdx?: number
  /** 非 PDF 模式下当前视口可见段落下标（用于构建整页上下文） */
  visibleParaIndices?: number[]
  /** 渲染端提取的整页纯文本兜底（如 PDF 文本层） */
  fallbackPageText?: string
}

export interface SelectionAskRequest {
  context: SelectionAskContextInput
  messages: SelectionAskMessage[]
}

export interface SelectionAskContextMeta {
  docTitle: string
  domain: string
  style: string
  audience: string
  summary: string
  pageLabel: string
  pageCharCount: number
}

export interface SelectionAskResponse {
  reply: string
  contextMeta: SelectionAskContextMeta
}

export interface ProgressSummary {
  read: string[]
  questions: string[]
  nextStart: string
  raw: string
}

export interface AssistantSessionState {
  scopeKey: string
  messages: AssistantMessage[]
  progress: ProgressSummary
}

export interface AssistantChatRequest {
  requestId?: string
  messages: AssistantMessage[]
  scope?: AssistantScope
  mode?: AssistantMode
}

export interface AssistantChatResponse {
  reply: string
  progress: ProgressSummary
  sourceSummary: string
  citations: AssistantCitation[]
  aborted?: boolean
}

export interface AssistantStreamEvent {
  requestId: string
  scopeKey: string
  type: 'delta' | 'done' | 'error'
  content?: string
  error?: string
}

export interface ImportProgressEvent {
  docId: string
  phase: 'parse' | 'profile' | 'translate' | 'done' | 'error'
  pct: number
  message: string
  translatedCount: number
  totalCount: number
}

export type * from './updater'

export interface WordUpdateInput {
  id: string
  word?: string
  phon?: string
  pos?: string
  def?: string
  src?: string
  eg?: string
  folderId?: string
  bookIds?: string[]
  known?: boolean
  reviewCount?: number
  lastReviewedAt?: number
}

export interface WordExportInput {
  format: 'csv' | 'md'
  wordbookId?: string | null
}

export interface WordbookCreateInput {
  name: string
  folderIds: string[]
}

export interface WordbookUpdateInput {
  id: string
  name?: string
  folderIds?: string[]
}

export interface DocsMoveBatchInput {
  ids: string[]
  folderId: string
}

export interface DocsMoveBatchResult {
  folderId: string
  movedIds: string[]
  skippedIds: string[]
  missingIds: string[]
}
