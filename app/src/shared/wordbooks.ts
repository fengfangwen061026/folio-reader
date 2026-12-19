import type { DocMeta, Folder, WordItem, Wordbook } from './types'
import { ALL_WORDBOOK_ID } from './types'

export interface FolderTreeNode {
  folder: Folder
  depth: number
  path: string
  children: FolderTreeNode[]
  /** 所有后代文件夹 ID（不含自身） */
  descendantIds: string[]
}

export interface FlatFolderItem {
  folder: Folder
  depth: number
  path: string
  descendantIds: string[]
}

export interface DocFolderLookup {
  byId: Map<string, DocMeta>
  byNameFolder: Map<string, string | null>
}

export interface WordbookScopeSummary {
  boundFolders: Folder[]
  includedSubfolders: Folder[]
  allFolderIds: Set<string>
  missingFolderIds: string[]
}

function compareFolders(a: Folder, b: Folder): number {
  const orderDiff = (a.order ?? 0) - (b.order ?? 0)
  if (orderDiff !== 0) return orderDiff
  return a.name.localeCompare(b.name, 'zh-CN')
}

/**
 * 将扁平的 Folder[] 构建为有序树（支持任意层级的 parentId，且防环、防孤儿丢失）
 */
export function buildFolderTree(folders: Folder[]): FolderTreeNode[] {
  const sorted = [...folders].sort(compareFolders)
  const byId = new Map<string, Folder>()
  for (const f of sorted) byId.set(f.id, f)

  const childrenMap = new Map<string, Folder[]>()
  const rootFolders: Folder[] = []

  for (const f of sorted) {
    const pid = f.parentId
    if (!pid || pid === f.id || !byId.has(pid)) {
      rootFolders.push(f)
    } else {
      const list = childrenMap.get(pid) ?? []
      list.push(f)
      childrenMap.set(pid, list)
    }
  }

  const visited = new Set<string>()

  const buildNode = (folder: Folder, depth: number, parentPath: string, ancestors: Set<string>): FolderTreeNode => {
    visited.add(folder.id)
    const path = parentPath ? `${parentPath} / ${folder.name}` : folder.name
    const nextAncestors = new Set(ancestors)
    nextAncestors.add(folder.id)

    const rawChildren = childrenMap.get(folder.id) ?? []
    const children: FolderTreeNode[] = []
    const descendantIds: string[] = []

    for (const child of rawChildren) {
      if (nextAncestors.has(child.id) || visited.has(child.id)) continue
      const node = buildNode(child, depth + 1, path, nextAncestors)
      children.push(node)
      descendantIds.push(child.id, ...node.descendantIds)
    }

    return { folder, depth, path, children, descendantIds }
  }

  const roots = rootFolders.map((f) => buildNode(f, 0, '', new Set()))

  // 兜底：若存在彼此成环的孤立文件夹，依然挂到顶层避免丢失
  for (const f of sorted) {
    if (!visited.has(f.id)) {
      roots.push(buildNode(f, 0, '', new Set()))
    }
  }

  return roots
}

/** 先序展开文件夹树，便于下拉框和树形选择器直接渲染 */
export function flattenFolderTree(folders: Folder[]): FlatFolderItem[] {
  const out: FlatFolderItem[] = []
  const visit = (nodes: FolderTreeNode[]): void => {
    for (const node of nodes) {
      out.push({
        folder: node.folder,
        depth: node.depth,
        path: node.path,
        descendantIds: node.descendantIds
      })
      visit(node.children)
    }
  }
  visit(buildFolderTree(folders))
  return out
}

/**
 * 收集所选文件夹及其全部子文件夹（任意深度，防环）
 */
export function collectDescendantFolderIds(rootFolderIds: string[], folders: Folder[]): Set<string> {
  const existingIds = new Set(folders.map((f) => f.id))
  const childrenMap = new Map<string, string[]>()

  for (const f of folders) {
    if (!f.parentId || f.parentId === f.id || !existingIds.has(f.parentId)) continue
    const list = childrenMap.get(f.parentId) ?? []
    list.push(f.id)
    childrenMap.set(f.parentId, list)
  }

  const result = new Set<string>()
  const queue: string[] = []

  for (const id of rootFolderIds) {
    if (!existingIds.has(id) || result.has(id)) continue
    result.add(id)
    queue.push(id)
  }

  while (queue.length > 0) {
    const current = queue.shift()!
    const children = childrenMap.get(current)
    if (!children) continue
    for (const childId of children) {
      if (!result.has(childId)) {
        result.add(childId)
        queue.push(childId)
      }
    }
  }

  return result
}

/**
 * 规范化单词本绑定的文件夹列表：去重、过滤不存在的文件夹，并去掉已被所选上级文件夹覆盖的子文件夹
 */
export function normalizeWordbookFolderIds(folderIds: string[], folders: Folder[]): string[] {
  const existingIds = new Set(folders.map((f) => f.id))
  const unique = [...new Set(folderIds.filter((id) => (folders.length === 0 ? Boolean(id) : existingIds.has(id))))]
  if (folders.length === 0 || unique.length <= 1) return unique

  const parentMap = new Map<string, string | null>()
  for (const f of folders) parentMap.set(f.id, f.parentId)

  const selected = new Set(unique)
  return unique.filter((id) => {
    const seen = new Set<string>([id])
    let cur = parentMap.get(id) ?? null
    while (cur && !seen.has(cur)) {
      if (selected.has(cur)) return false
      seen.add(cur)
      cur = parentMap.get(cur) ?? null
    }
    return true
  })
}

/** 返回文件夹完整层级路径（如 "论文 / LLM / Attention"） */
export function getFolderPath(folderId: string | null | undefined, folders: Folder[]): string {
  if (!folderId) return ''
  const byId = new Map<string, Folder>()
  for (const f of folders) byId.set(f.id, f)

  const parts: string[] = []
  const seen = new Set<string>()
  let cur: string | null | undefined = folderId

  while (cur && !seen.has(cur)) {
    const f = byId.get(cur)
    if (!f) break
    parts.unshift(f.name)
    seen.add(cur)
    cur = f.parentId
  }

  return parts.join(' / ')
}

export function createDocFolderLookup(docs: DocMeta[]): DocFolderLookup {
  const byId = new Map<string, DocMeta>()
  const byNameFolder = new Map<string, string | null>()

  const registerName = (name: string | undefined, folderId: string): void => {
    if (!name) return
    if (!byNameFolder.has(name)) {
      byNameFolder.set(name, folderId)
    } else if (byNameFolder.get(name) !== folderId) {
      byNameFolder.set(name, null)
    }
  }

  for (const doc of docs) {
    byId.set(doc.id, doc)
    registerName(doc.name, doc.folderId)
    if (doc.title && doc.title !== doc.name) registerName(doc.title, doc.folderId)
  }

  return { byId, byNameFolder }
}

/**
 * 解析单词当前归属的文件夹 ID：
 * 1. 优先跟随关联文档的实时 folderId（文档移动后自动同步）
 * 2. 其次使用单词自身记录的 folderId（文档被删或手动加词）
 * 3. 最后按来源文档名兼容旧版 words.json 数据
 */
export function resolveWordFolderIdWithLookup(word: WordItem, lookup: DocFolderLookup): string | null {
  if (word.docId) {
    const doc = lookup.byId.get(word.docId)
    if (doc) return doc.folderId
  }
  if (word.folderId) return word.folderId
  if (word.src) {
    const inferred = lookup.byNameFolder.get(word.src)
    if (inferred) return inferred
  }
  return null
}

export function resolveWordFolderId(word: WordItem, docs: DocMeta[]): string | null {
  return resolveWordFolderIdWithLookup(word, createDocFolderLookup(docs))
}

export function wordMatchesWordbook(
  word: WordItem,
  wordbook: Wordbook,
  scopeFolderIds: Set<string>,
  lookup: DocFolderLookup
): boolean {
  if (word.bookIds?.includes(wordbook.id)) return true
  const folderId = resolveWordFolderIdWithLookup(word, lookup)
  return folderId !== null && scopeFolderIds.has(folderId)
}

export function getWordsForWordbook(
  wordbook: Wordbook | null | undefined,
  words: WordItem[],
  docs: DocMeta[],
  folders: Folder[]
): WordItem[] {
  if (!wordbook || wordbook.id === ALL_WORDBOOK_ID) return words
  const scopeFolderIds = collectDescendantFolderIds(wordbook.folderIds, folders)
  const lookup = createDocFolderLookup(docs)
  return words.filter((w) => wordMatchesWordbook(w, wordbook, scopeFolderIds, lookup))
}

export function getWordbookScopeSummary(wordbook: Wordbook, folders: Folder[]): WordbookScopeSummary {
  const byId = new Map<string, Folder>()
  for (const f of folders) byId.set(f.id, f)

  const boundSet = new Set<string>()
  const boundFolders: Folder[] = []
  const missingFolderIds: string[] = []

  for (const id of wordbook.folderIds) {
    const f = byId.get(id)
    if (f) {
      boundSet.add(id)
      boundFolders.push(f)
    } else {
      missingFolderIds.push(id)
    }
  }

  const allFolderIds = collectDescendantFolderIds(wordbook.folderIds, folders)
  const flat = flattenFolderTree(folders)
  const includedSubfolders = flat
    .filter((item) => allFolderIds.has(item.folder.id) && !boundSet.has(item.folder.id))
    .map((item) => item.folder)

  return { boundFolders, includedSubfolders, allFolderIds, missingFolderIds }
}

/**
 * 查找某个文件夹会被哪些单词本自动收录（按范围从最精准到最宽泛排序）
 */
export function getMatchingWordbooksForFolder(
  folderId: string | null | undefined,
  wordbooks: Wordbook[],
  folders: Folder[]
): Wordbook[] {
  if (!folderId) return []
  const matched: Array<{ wordbook: Wordbook; scopeSize: number }> = []
  for (const wordbook of wordbooks) {
    const scope = collectDescendantFolderIds(wordbook.folderIds, folders)
    if (scope.has(folderId)) {
      matched.push({ wordbook, scopeSize: scope.size })
    }
  }
  matched.sort((a, b) => a.scopeSize - b.scopeSize || a.wordbook.name.localeCompare(b.wordbook.name, 'zh-CN'))
  return matched.map((m) => m.wordbook)
}

export function normalizeWordText(raw: string): string {
  return raw.trim().toLowerCase()
}

export function formatWordTime(createdAt?: number, legacyTime?: string): string {
  if (typeof createdAt === 'number' && Number.isFinite(createdAt) && createdAt > 0) {
    const d = new Date(createdAt)
    const yyyy = d.getFullYear()
    const mm = String(d.getMonth() + 1).padStart(2, '0')
    const dd = String(d.getDate()).padStart(2, '0')
    const hh = String(d.getHours()).padStart(2, '0')
    const min = String(d.getMinutes()).padStart(2, '0')
    return `${yyyy}-${mm}-${dd} ${hh}:${min}`
  }
  return legacyTime && legacyTime.trim() ? legacyTime : '—'
}

/** 从整段英文中提取包含目标词的原句（替代旧版固定截断前 90 字符的做法） */
export function extractSentenceContaining(text: string, word: string, maxLen = 180): string {
  const cleaned = text.replace(/\s+/g, ' ').trim()
  if (!cleaned) return ''
  const target = normalizeWordText(word)
  if (!target) return cleaned.length > maxLen ? `${cleaned.slice(0, maxLen)}…` : cleaned

  const escaped = target.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const wordRe = new RegExp(`\\b${escaped}\\b`, 'i')
  const sentences = cleaned.split(/(?<=[.!?])\s+/)
  const hit = sentences.find((s) => wordRe.test(s)) ?? sentences.find((s) => s.toLowerCase().includes(target))
  if (hit) {
    if (hit.length <= maxLen) return hit
    const idx = hit.toLowerCase().indexOf(target)
    const start = Math.max(0, idx - Math.floor(maxLen * 0.4))
    const end = Math.min(hit.length, start + maxLen)
    return `${start > 0 ? '…' : ''}${hit.slice(start, end).trim()}${end < hit.length ? '…' : ''}`
  }
  return cleaned.length > maxLen ? `${cleaned.slice(0, maxLen)}…` : cleaned
}
