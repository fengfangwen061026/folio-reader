import { app } from 'electron'
import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { AssistantMessage, AssistantScope, AssistantSessionState, ProgressSummary } from '@shared/ipc'
import { scopeToKey } from '@shared/ipc'

export interface ProgressUpdate {
  read?: string[]
  questions?: string[]
  resolvedQuestions?: string[]
  nextStart?: string
}

const MAX_PERSISTED_MESSAGES = 60
const MAX_LOG_ENTRIES = 10

/* ============ 路径与作用域标准化 ============ */

function sanitizeKey(raw: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, '_').replace(/^_+|_+$/g, '')
  return cleaned || 'default'
}

const tutorDir = (): string => join(app.getPath('userData'), 'data', '.doc-tutor')
const sessionsDir = (): string => join(tutorDir(), 'sessions')

function progressPath(scope: AssistantScope): string {
  if (scope.type === 'doc') return join(tutorDir(), `进度-${sanitizeKey(scope.docId)}.md`)
  if (scope.type === 'folder') return join(tutorDir(), `进度-folder-${sanitizeKey(scope.folderId)}.md`)
  return join(tutorDir(), '进度.md')
}

function sessionPath(scope: AssistantScope): string {
  return join(sessionsDir(), `${scopeToKey(scope)}.json`)
}

/* ============ 会话持久化 ============ */

export function readSessionMessages(scope: AssistantScope): AssistantMessage[] {
  const file = sessionPath(scope)
  if (!existsSync(file)) return []
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf-8')) as unknown
    if (!Array.isArray(parsed)) return []
    return parsed.filter(
      (m): m is AssistantMessage =>
        Boolean(m) &&
        typeof m === 'object' &&
        ((m as AssistantMessage).role === 'user' || (m as AssistantMessage).role === 'assistant') &&
        typeof (m as AssistantMessage).content === 'string' &&
        !(m as AssistantMessage).isError
    )
  } catch (err) {
    console.error('[assistant] 读取会话历史失败:', err)
    return []
  }
}

export function writeSessionMessages(scope: AssistantScope, messages: AssistantMessage[]): void {
  mkdirSync(sessionsDir(), { recursive: true })
  const clean = messages
    .filter((m) => !m.isError && m.content.trim().length > 0)
    .slice(-MAX_PERSISTED_MESSAGES)
  writeFileSync(sessionPath(scope), JSON.stringify(clean, null, 2), 'utf-8')
}

export function deleteSessionFile(scope: AssistantScope): void {
  const file = sessionPath(scope)
  if (existsSync(file)) {
    try {
      unlinkSync(file)
    } catch (err) {
      console.error('[assistant] 清空会话失败:', err)
    }
  }
}

export function readAssistantSession(scope: AssistantScope): AssistantSessionState {
  return {
    scopeKey: scopeToKey(scope),
    messages: readSessionMessages(scope),
    progress: readProgressSummary(scope)
  }
}

export function cleanupDocAssistantData(docId: string): void {
  const scope: AssistantScope = { type: 'doc', docId }
  for (const file of [progressPath(scope), sessionPath(scope)]) {
    if (existsSync(file)) {
      try {
        unlinkSync(file)
      } catch {
        // 忽略清理失败，不影响文档删除主流程
      }
    }
  }
}

/* ============ 进度文件（.doc-tutor/进度.md 格式） ============ */

function normalizeLineEndings(md: string): string {
  return md.replace(/\r\n/g, '\n')
}

function parseSection(md: string, name: string): string[] {
  const normalized = normalizeLineEndings(md)
  const re = new RegExp(`## ${name}\\n([\\s\\S]*?)(?=\\n## |$)`)
  const m = normalized.match(re)
  if (!m) return []
  return m[1]
    .split('\n')
    .map((l) => l.replace(/^- \[[ xX]\]\s*/, '').replace(/^-\s*/, '').trim())
    .filter((l) => l && l !== '（暂无）' && l !== '（未设置）')
}

function parseLogEntries(md: string): string[] {
  const normalized = normalizeLineEndings(md)
  const m = normalized.match(/## 对话记录\n([\s\S]*)$/)
  if (!m) return []
  return m[1]
    .split(/(?=^### )/m)
    .map((block) => block.trim())
    .filter((block) => block.startsWith('### '))
}

export function readProgressSummary(scope: AssistantScope): ProgressSummary {
  const file = progressPath(scope)
  const md = existsSync(file) ? readFileSync(file, 'utf-8') : ''
  const nextStartLines = parseSection(md, '下次起点')
  return {
    read: parseSection(md, '已读章节'),
    questions: parseSection(md, '疑问清单'),
    nextStart: nextStartLines[0] ?? '',
    raw: md
  }
}

function writeProgressFile(
  scope: AssistantScope,
  state: { read: string[]; questions: string[]; nextStart: string; logs: string[] }
): void {
  const md = `# 导读进度

## 已读章节
${state.read.map((s) => `- ${s}`).join('\n') || '（暂无）'}

## 疑问清单
${state.questions.map((q) => `- [ ] ${q}`).join('\n') || '（暂无）'}

## 下次起点
${state.nextStart || '（未设置）'}

## 对话记录
${state.logs.slice(-MAX_LOG_ENTRIES).join('\n\n') || '（暂无）'}
`
  mkdirSync(tutorDir(), { recursive: true })
  writeFileSync(progressPath(scope), md, 'utf-8')
}

function normalizeQuestionKey(q: string): string {
  return q.trim().toLowerCase().replace(/[？?！!。.\s]+$/g, '')
}

function dedupe(items: string[]): string[] {
  return [...new Set(items.map((item) => item.trim()).filter(Boolean))]
}

export function writeProgress(
  update: ProgressUpdate,
  lastQ: string,
  lastA: string,
  scope: AssistantScope
): void {
  const current = readProgressSummary(scope)
  const read = dedupe([...current.read, ...(update.read ?? [])])
  const resolvedSet = new Set((update.resolvedQuestions ?? []).map(normalizeQuestionKey))
  const remaining = current.questions.filter((q) => !resolvedSet.has(normalizeQuestionKey(q)))
  const questions = update.questions ? dedupe([...remaining, ...update.questions]) : remaining
  const nextStart = update.nextStart?.trim() || current.nextStart

  const now = new Date()
  const stamp = `${now.toISOString().slice(0, 10)} ${now.toTimeString().slice(0, 5)}`
  const qCompact = lastQ.replace(/\s+/g, ' ').trim().slice(0, 200)
  const aCompact = lastA.replace(/\s+/g, ' ').trim().slice(0, 300)
  const logEntry = `### ${stamp}\nQ: ${qCompact}\nA: ${aCompact}`
  const prevLogs = parseLogEntries(current.raw)

  writeProgressFile(scope, {
    read,
    questions,
    nextStart,
    logs: [...prevLogs, logEntry]
  })
}

export function resetProgressSummary(scope: AssistantScope): ProgressSummary {
  const file = progressPath(scope)
  if (existsSync(file)) {
    try {
      unlinkSync(file)
    } catch (err) {
      console.error('[assistant] 重置进度失败:', err)
    }
  }
  return readProgressSummary(scope)
}

export function removeProgressQuestion(
  scope: AssistantScope,
  question: string
): ProgressSummary {
  const current = readProgressSummary(scope)
  const targetKey = normalizeQuestionKey(question)
  const nextQuestions = current.questions.filter((q) => normalizeQuestionKey(q) !== targetKey)
  writeProgressFile(scope, {
    read: current.read,
    questions: nextQuestions,
    nextStart: current.nextStart,
    logs: parseLogEntries(current.raw)
  })
  return readProgressSummary(scope)
}
