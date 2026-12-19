import { app } from 'electron'
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  unlinkSync,
  writeFileSync
} from 'node:fs'
import { dirname, join } from 'node:path'
import type {
  DocsMoveBatchResult,
  WordExportInput,
  WordUpdateInput,
  WordbookCreateInput,
  WordbookUpdateInput
} from '@shared/ipc'
import type { DocData, DocMeta, Folder, ParaPair, WordItem, Wordbook } from '@shared/types'
import { ALL_WORDBOOK_ID, ROOT_FOLDER } from '@shared/types'
import {
  createDocFolderLookup,
  formatWordTime,
  getFolderPath,
  getWordbookScopeSummary,
  getWordsForWordbook,
  normalizeWordText,
  normalizeWordbookFolderIds,
  resolveWordFolderIdWithLookup
} from '@shared/wordbooks'

/* ============ 目录 ============ */
const dataDir = (): string => join(app.getPath('userData'), 'data')
const docsDir = (): string => join(dataDir(), 'docs')
const foldersPath = (): string => join(dataDir(), 'folders.json')
const wordsPath = (): string => join(dataDir(), 'words.json')
const wordbooksPath = (): string => join(dataDir(), 'wordbooks.json')

function ensureDirs(): void {
  mkdirSync(docsDir(), { recursive: true })
}

function readJson<T>(path: string, fallback: T): T {
  try {
    if (existsSync(path)) return JSON.parse(readFileSync(path, 'utf-8')) as T
  } catch (err) {
    console.error('[docstore] 读取失败:', path, err)
  }
  return fallback
}

function writeJson(path: string, value: unknown): void {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, JSON.stringify(value, null, 2), 'utf-8')
}

function normalizeDoc(doc: DocData): DocData {
  const ext = doc.sourcePath?.split('.').pop()?.toLowerCase()
  const sourceFormat = ext === 'markdown' ? 'md' : ext === 'md' || ext === 'txt' || ext === 'epub' || ext === 'pdf' ? ext : 'txt'
  const pairs = (doc.pairs ?? []).map((p, i) => ({ ...p, id: p.id ?? `p${i}` }))
  const folderId = typeof doc.folderId === 'string' && doc.folderId.trim() ? doc.folderId.trim() : ROOT_FOLDER
  return {
    ...doc,
    folderId,
    sourceFormat: doc.sourceFormat ?? sourceFormat,
    direction: doc.direction ?? 'en-zh',
    lastParaId: doc.lastParaId ?? pairs[doc.lastParaIdx ?? 0]?.id ?? '',
    offsetRatio: doc.offsetRatio ?? 0,
    readMask: doc.readMask ?? [],
    translationStatus: doc.translationStatus ?? (doc.translatedCount >= pairs.length ? 'done' : 'pending'),
    pairsCount: doc.pairsCount ?? pairs.length,
    translatedCount: doc.translatedCount ?? pairs.filter((p) => p.zhStatus === 'done').length,
    ...(doc.layoutVersion !== undefined ? { layoutVersion: doc.layoutVersion } : {}),
    pairs
  }
}

/* ============ 文档 ============ */
function docPath(id: string): string {
  return join(docsDir(), `${id}.json`)
}

export function listDocs(): DocMeta[] {
  ensureDirs()
  const ids = readdirSync(docsDir()).filter((f) => f.endsWith('.json'))
  const metas = ids
    .map((f) => {
      const doc = readJson<DocData | null>(join(docsDir(), f), null)
      return doc ? normalizeDoc(doc) : null
    })
    .filter((d): d is DocData => d !== null)
    .map(toMeta)
  return metas.sort((a, b) => b.updatedAt - a.updatedAt)
}

export function getDoc(id: string): DocData | null {
  const doc = readJson<DocData | null>(docPath(id), null)
  return doc ? normalizeDoc(doc) : null
}

export function saveDoc(doc: DocData): void {
  ensureDirs()
  doc.updatedAt = Date.now()
  writeJson(docPath(doc.id), doc)
}

/**
 * 读取磁盘最新文档并局部更新后落盘。
 * 避免翻译/定位等长任务用陈旧内存快照覆盖并发修改的 folderId 或阅读进度；
 * 若文档在任务期间已被删除，则返回 null 且不重新落盘。
 */
export function patchDoc(id: string, updater: (latest: DocData) => void): DocData | null {
  const latest = getDoc(id)
  if (!latest) return null
  updater(latest)
  saveDoc(latest)
  return latest
}

/** 翻译落盘：只更新 pairs（逐段落盘，支撑断点续翻） */
export function updatePairs(id: string, pairs: ParaPair[]): boolean {
  return (
    patchDoc(id, (doc) => {
      doc.pairs = pairs
      doc.translatedCount = pairs.filter((p) => p.zhStatus === 'done').length
    }) !== null
  )
}

export function saveProgress(id: string, pct: number, lastParaIdx: number): void {
  patchDoc(id, (doc) => {
    doc.pct = pct
    doc.lastParaIdx = lastParaIdx
  })
}

export function saveReadingProgress(
  id: string,
  progress: { pct: number; lastParaIdx: number; lastParaId: string; offsetRatio: number; readMask: number[] }
): void {
  patchDoc(id, (doc) => {
    Object.assign(doc, progress)
  })
}

export function deleteDoc(id: string): void {
  const p = docPath(id)
  if (existsSync(p)) unlinkSync(p)
}

function syncWordsFolderForDocs(docIds: Set<string>, folderId: string): void {
  if (docIds.size === 0) return
  const words = listWords()
  let changed = false
  for (const w of words) {
    if (w.docId && docIds.has(w.docId) && w.folderId !== folderId) {
      w.folderId = folderId
      changed = true
    }
  }
  if (changed) {
    ensureDirs()
    writeJson(wordsPath(), words)
  }
}

export function moveDoc(id: string, folderId: string): DocMeta {
  const doc = getDoc(id)
  if (!doc) throw new Error('文档不存在')
  const folders = listFolders()
  if (!folders.some((f) => f.id === folderId)) {
    throw new Error('目标文件夹不存在')
  }
  if (doc.folderId === folderId) return toMeta(doc)
  doc.folderId = folderId
  saveDoc(doc)
  // 同步该文档下已收录单词的文件夹快照，确保文档以后即使被删除也能保留最新归属
  syncWordsFolderForDocs(new Set([id]), folderId)
  return toMeta(doc)
}

export function moveDocs(ids: string[], folderId: string): DocsMoveBatchResult {
  const folders = listFolders()
  if (!folders.some((f) => f.id === folderId)) {
    throw new Error('目标文件夹不存在')
  }

  const uniqueIds = [
    ...new Set(
      (Array.isArray(ids) ? ids : [])
        .filter((id): id is string => typeof id === 'string')
        .map((id) => id.trim())
        .filter((id) => id.length > 0)
    )
  ]

  const movedIds: string[] = []
  const skippedIds: string[] = []
  const missingIds: string[] = []

  for (const id of uniqueIds) {
    const doc = getDoc(id)
    if (!doc) {
      missingIds.push(id)
      continue
    }
    if (doc.folderId === folderId) {
      skippedIds.push(id)
      continue
    }
    doc.folderId = folderId
    saveDoc(doc)
    movedIds.push(id)
  }

  if (movedIds.length > 0) {
    syncWordsFolderForDocs(new Set(movedIds), folderId)
  }

  return { folderId, movedIds, skippedIds, missingIds }
}

export function toMeta(doc: DocData): DocMeta {
  const { pairs, pdfPages, ...meta } = doc
  void pairs
  void pdfPages
  return meta
}

/* ============ 文件夹 ============ */
const MAX_FOLDER_NAME_LEN = 60

function normalizeFolderName(rawName: string): string {
  const name = typeof rawName === 'string' ? rawName.trim() : ''
  if (!name) throw new Error('文件夹名称不能为空')
  if (name.length > MAX_FOLDER_NAME_LEN) {
    throw new Error(`文件夹名称不能超过 ${MAX_FOLDER_NAME_LEN} 个字符`)
  }
  if (name === '全部文件') {
    throw new Error('不能使用保留名称「全部文件」')
  }
  return name
}

function genFolderId(existing: Set<string>): string {
  let id = ''
  do {
    id = 'f_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6)
  } while (existing.has(id))
  return id
}

export function listFolders(): Folder[] {
  const folders = readJson<Folder[]>(foldersPath(), [
    { id: ROOT_FOLDER, name: '未分类', parentId: null, order: 0 }
  ]).map((folder, index) => ({
    ...folder,
    parentId: folder.parentId ?? null,
    order: folder.order ?? index
  }))

  if (!folders.some((folder) => folder.id === ROOT_FOLDER)) {
    folders.push({ id: ROOT_FOLDER, name: '未分类', parentId: null, order: 0 })
  }

  return folders.sort((a, b) => {
    if (a.id === ROOT_FOLDER) return -1
    if (b.id === ROOT_FOLDER) return 1
    return a.order - b.order
  })
}

export function saveFolders(folders: Folder[]): void {
  ensureDirs()
  writeJson(foldersPath(), folders)
}

/* ============ 单词本与词条 ============ */
function makeId(prefix: string): string {
  return `${prefix}${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`
}

export function resolveFolderId(folderId?: string | null): string {
  if (!folderId || typeof folderId !== 'string') return ROOT_FOLDER
  const folders = listFolders()
  return folders.some((f) => f.id === folderId) ? folderId : ROOT_FOLDER
}

export function createFolder(name: string): Folder {
  const trimmed = normalizeFolderName(name)
  const folders = listFolders()
  if (folders.some((f) => f.name === trimmed)) {
    throw new Error(`已存在同名文件夹「${trimmed}」`)
  }
  const nextOrder = folders.reduce((max, f) => Math.max(max, f.order), 0) + 1
  const folder: Folder = {
    id: genFolderId(new Set(folders.map((f) => f.id))),
    name: trimmed,
    parentId: null,
    order: nextOrder
  }
  folders.push(folder)
  saveFolders(folders)
  return folder
}

export function renameFolder(id: string, name: string): Folder[] {
  if (id === ROOT_FOLDER) throw new Error('不能重命名「未分类」')
  const trimmed = normalizeFolderName(name)
  const folders = listFolders()
  const target = folders.find((x) => x.id === id)
  if (!target) throw new Error('文件夹不存在')
  if (folders.some((x) => x.id !== id && x.name === trimmed)) {
    throw new Error(`已存在同名文件夹「${trimmed}」`)
  }
  if (target.name !== trimmed) {
    target.name = trimmed
    saveFolders(folders)
  }
  return folders
}

export function removeFolder(id: string, options?: { moveDocsToRoot?: boolean }): Folder[] {
  if (id === ROOT_FOLDER) throw new Error('不能删除「未分类」')
  const folders = listFolders()
  if (!folders.some((f) => f.id === id)) throw new Error('文件夹不存在')
  const docsInFolder = listDocs().filter((d) => d.folderId === id)
  if (docsInFolder.length > 0) {
    if (!options?.moveDocsToRoot) {
      throw new Error('文件夹内还有文件，请先移走')
    }
    for (const doc of docsInFolder) {
      moveDoc(doc.id, ROOT_FOLDER)
    }
  }
  const next = folders.filter((f) => f.id !== id)
  saveFolders(next)
  return next
}

function normalizeWord(raw: WordItem): WordItem {
  const createdAt = typeof raw.createdAt === 'number' && Number.isFinite(raw.createdAt) && raw.createdAt > 0
    ? raw.createdAt
    : undefined
  const bookIds = Array.isArray(raw.bookIds)
    ? [...new Set(raw.bookIds.filter((id): id is string => typeof id === 'string' && id.length > 0))]
    : undefined
  return {
    id: raw.id || makeId('w'),
    word: (raw.word ?? '').trim(),
    phon: raw.phon ?? '',
    ...(raw.pos ? { pos: raw.pos } : {}),
    def: raw.def ?? '',
    src: raw.src ?? '—',
    eg: raw.eg ?? '',
    time: raw.time && raw.time !== '刚刚' ? raw.time : formatWordTime(createdAt, raw.time),
    ...(createdAt !== undefined ? { createdAt } : {}),
    ...(raw.docId ? { docId: raw.docId } : {}),
    ...(raw.folderId ? { folderId: raw.folderId } : {}),
    ...(bookIds && bookIds.length > 0 ? { bookIds } : {}),
    known: Boolean(raw.known),
    reviewCount: typeof raw.reviewCount === 'number' && Number.isFinite(raw.reviewCount) ? raw.reviewCount : 0,
    ...(typeof raw.lastReviewedAt === 'number' && Number.isFinite(raw.lastReviewedAt)
      ? { lastReviewedAt: raw.lastReviewedAt }
      : {})
  }
}

function normalizeWordbook(raw: Partial<Wordbook> & Pick<Wordbook, 'id' | 'name'>): Wordbook {
  const now = Date.now()
  const createdAt = typeof raw.createdAt === 'number' && Number.isFinite(raw.createdAt) ? raw.createdAt : now
  const updatedAt = typeof raw.updatedAt === 'number' && Number.isFinite(raw.updatedAt) ? raw.updatedAt : createdAt
  const folderIds = Array.isArray(raw.folderIds)
    ? [...new Set(raw.folderIds.filter((id): id is string => typeof id === 'string' && id.length > 0))]
    : []
  return {
    id: raw.id,
    name: raw.name.trim(),
    folderIds,
    createdAt,
    updatedAt
  }
}

function isSameWordScope(existing: WordItem, incoming: WordItem): boolean {
  if (normalizeWordText(existing.word) !== normalizeWordText(incoming.word)) return false
  if (incoming.docId) {
    if (existing.docId) return existing.docId === incoming.docId
    return !existing.folderId && existing.src === incoming.src
  }
  if (incoming.folderId) {
    return !existing.docId && existing.folderId === incoming.folderId
  }
  if (incoming.bookIds?.length) {
    return (
      !existing.docId &&
      !existing.folderId &&
      Boolean(existing.bookIds?.some((id) => incoming.bookIds!.includes(id)))
    )
  }
  return !existing.docId && !existing.folderId && !existing.bookIds?.length
}

export function listWords(): WordItem[] {
  return readJson<WordItem[]>(wordsPath(), []).map(normalizeWord)
}

export function addWord(input: WordItem): WordItem[] {
  const words = listWords()
  const now = Date.now()
  const createdAt = input.createdAt ?? now
  const docFolderId = !input.folderId && input.docId ? getDoc(input.docId)?.folderId : undefined
  const incoming = normalizeWord({
    ...input,
    id: input.id || makeId('w'),
    createdAt,
    time: input.time && input.time !== '刚刚' ? input.time : formatWordTime(createdAt),
    folderId: input.folderId ?? docFolderId
  })

  if (!incoming.word) return words

  const existingIdx = words.findIndex((w) => isSameWordScope(w, incoming))
  if (existingIdx >= 0) {
    const existing = words[existingIdx]
    const mergedBookIds = [
      ...new Set([...(existing.bookIds ?? []), ...(incoming.bookIds ?? [])])
    ]
    words[existingIdx] = normalizeWord({
      ...existing,
      phon: existing.phon || incoming.phon,
      pos: existing.pos || incoming.pos,
      def: existing.def || incoming.def,
      eg: existing.eg || incoming.eg,
      docId: existing.docId || incoming.docId,
      folderId: existing.folderId || incoming.folderId,
      bookIds: mergedBookIds.length > 0 ? mergedBookIds : undefined
    })
  } else {
    words.unshift(incoming)
  }

  ensureDirs()
  writeJson(wordsPath(), words)
  return words
}

export function updateWord(patch: WordUpdateInput): WordItem[] {
  const words = listWords()
  const idx = words.findIndex((w) => w.id === patch.id)
  if (idx < 0) return words

  const current = words[idx]
  const next: WordItem = {
    ...current,
    ...(patch.word !== undefined ? { word: patch.word.trim() || current.word } : {}),
    ...(patch.phon !== undefined ? { phon: patch.phon.trim() } : {}),
    ...(patch.pos !== undefined ? { pos: patch.pos.trim() || undefined } : {}),
    ...(patch.def !== undefined ? { def: patch.def.trim() } : {}),
    ...(patch.src !== undefined ? { src: patch.src.trim() || '—' } : {}),
    ...(patch.eg !== undefined ? { eg: patch.eg.trim() } : {}),
    ...(patch.folderId !== undefined ? { folderId: patch.folderId || undefined } : {}),
    ...(patch.bookIds !== undefined ? { bookIds: patch.bookIds } : {}),
    ...(patch.known !== undefined ? { known: patch.known } : {}),
    ...(patch.reviewCount !== undefined ? { reviewCount: patch.reviewCount } : {}),
    ...(patch.lastReviewedAt !== undefined ? { lastReviewedAt: patch.lastReviewedAt } : {})
  }
  words[idx] = normalizeWord(next)
  ensureDirs()
  writeJson(wordsPath(), words)
  return words
}

export function removeWord(id: string): WordItem[] {
  const words = listWords().filter((w) => w.id !== id)
  ensureDirs()
  writeJson(wordsPath(), words)
  return words
}

export function listWordbooks(): Wordbook[] {
  const raw = readJson<Array<Partial<Wordbook> & Pick<Wordbook, 'id' | 'name'>>>(wordbooksPath(), [])
  return raw
    .filter((wb) => wb && typeof wb.id === 'string' && typeof wb.name === 'string')
    .map(normalizeWordbook)
}

export function saveWordbooks(wordbooks: Wordbook[]): void {
  ensureDirs()
  writeJson(wordbooksPath(), wordbooks)
}

export function createWordbook(input: WordbookCreateInput): Wordbook {
  const name = input.name.trim()
  if (!name) throw new Error('请输入单词本名称')
  const folders = listFolders()
  const folderIds = normalizeWordbookFolderIds(input.folderIds ?? [], folders)
  if (folderIds.length === 0) throw new Error('请至少选择一个文件夹')

  const now = Date.now()
  const wordbook: Wordbook = {
    id: makeId('wb'),
    name,
    folderIds,
    createdAt: now,
    updatedAt: now
  }
  const wordbooks = listWordbooks()
  wordbooks.push(wordbook)
  saveWordbooks(wordbooks)
  return wordbook
}

export function updateWordbook(input: WordbookUpdateInput): Wordbook[] {
  const wordbooks = listWordbooks()
  const target = wordbooks.find((wb) => wb.id === input.id)
  if (!target) throw new Error('单词本不存在')

  if (input.name !== undefined) {
    const trimmed = input.name.trim()
    if (!trimmed) throw new Error('单词本名称不能为空')
    target.name = trimmed
  }
  if (input.folderIds !== undefined) {
    const folders = listFolders()
    const normalized = normalizeWordbookFolderIds(input.folderIds, folders)
    if (normalized.length === 0) throw new Error('请至少选择一个文件夹')
    target.folderIds = normalized
  }
  target.updatedAt = Date.now()
  saveWordbooks(wordbooks)
  return wordbooks
}

export function removeWordbook(id: string): Wordbook[] {
  const wordbooks = listWordbooks().filter((wb) => wb.id !== id)
  saveWordbooks(wordbooks)

  // 仅清除手动绑定标记，不删除单词本身和文档
  const words = listWords()
  let wordsChanged = false
  for (const w of words) {
    if (w.bookIds?.includes(id)) {
      const rest = w.bookIds.filter((bid) => bid !== id)
      w.bookIds = rest.length > 0 ? rest : undefined
      wordsChanged = true
    }
  }
  if (wordsChanged) {
    ensureDirs()
    writeJson(wordsPath(), words)
  }
  return wordbooks
}

export function exportWords(input: WordExportInput | 'csv' | 'md'): string {
  const format = typeof input === 'string' ? input : input.format
  const wordbookId = typeof input === 'string' ? ALL_WORDBOOK_ID : (input.wordbookId ?? ALL_WORDBOOK_ID)

  const allWords = listWords()
  const docs = listDocs()
  const folders = listFolders()
  const wordbooks = listWordbooks()
  const activeBook = wordbookId && wordbookId !== ALL_WORDBOOK_ID
    ? wordbooks.find((wb) => wb.id === wordbookId) ?? null
    : null
  const words = getWordsForWordbook(activeBook, allWords, docs, folders)
  const docLookup = createDocFolderLookup(docs)

  if (format === 'md') {
    const title = activeBook ? `# 单词本：${activeBook.name}` : '# 全部单词'
    const lines = [title, '']
    if (activeBook) {
      const summary = getWordbookScopeSummary(activeBook, folders)
      const folderNames = summary.boundFolders.map((f) => getFolderPath(f.id, folders) || f.name)
      const subText = summary.includedSubfolders.length > 0
        ? `（含 ${summary.includedSubfolders.length} 个子文件夹）`
        : ''
      if (folderNames.length > 0) {
        lines.push(`> 收录文件夹：${folderNames.join('、')}${subText}`, '')
      }
    }
    for (const w of words) {
      const folderId = resolveWordFolderIdWithLookup(w, docLookup)
      const folderPath = getFolderPath(folderId, folders)
      const posPart = w.pos ? ` \`${w.pos}\`` : ''
      const phonPart = w.phon ? ` ${w.phon}` : ''
      const statusPart = w.known ? '已掌握' : '待复习'
      const sourcePart = folderPath ? `${w.src} · ${folderPath}` : w.src
      lines.push(`- **${w.word}**${posPart}${phonPart}：${w.def || '—'} [${statusPart}]（${sourcePart}）`)
      if (w.eg) lines.push(`  > ${w.eg}`)
    }
    return lines.join('\n')
  }

  const esc = (v: string): string => `"${(v ?? '').replace(/"/g, '""')}"`
  const rows = words.map((w) => {
    const folderId = resolveWordFolderIdWithLookup(w, docLookup)
    const folderPath = getFolderPath(folderId, folders)
    return [
      w.word,
      w.phon,
      w.pos ?? '',
      w.def,
      w.src,
      folderPath,
      w.eg,
      w.known ? '已掌握' : '待复习',
      formatWordTime(w.createdAt, w.time)
    ].map(esc).join(',')
  })
  return '\uFEFF' + ['word,phon,pos,definition,source,folder,example,status,time', ...rows].join('\n')
}
