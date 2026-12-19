import type { WebContents } from 'electron'
import type {
  AssistantChatResponse,
  AssistantCitation,
  AssistantMessage,
  AssistantMode,
  AssistantScope,
  AssistantSessionState,
  AssistantStreamEvent
} from '@shared/ipc'
import { scopeToKey } from '@shared/ipc'
import type { DocData } from '@shared/types'
import * as docstore from '../storage/docstore'
import { chatStream, isAbortError } from './llm'
import {
  buildSystemPrompt,
  extractProgress,
  sanitizeConversationMessages,
  stripStreamingProgress
} from './assistant/protocol'
import { buildDocContext, buildKnowledgeBaseContext, tokenizeQuery } from './assistant/retrieval'
import {
  cleanupDocAssistantData,
  deleteSessionFile,
  readAssistantSession,
  readProgressSummary,
  readSessionMessages,
  removeProgressQuestion,
  resetProgressSummary,
  writeProgress,
  writeSessionMessages
} from './assistant/storage'

export {
  buildDocContext,
  buildKnowledgeBaseContext,
  cleanupDocAssistantData,
  extractProgress,
  readAssistantSession,
  removeProgressQuestion,
  resetProgressSummary,
  sanitizeConversationMessages,
  stripStreamingProgress,
  tokenizeQuery
}

export interface AssistantContext {
  /** 新参数：全库 / 文件夹 / 单文档 */
  scope: AssistantScope
  /** 问答模式 or doc-tutor 逐节导读模式 */
  mode?: AssistantMode
  /** 请求 ID（用于流式推送与取消） */
  requestId?: string
  /** 发起请求的渲染进程 WebContents（用于推送流式片段） */
  sender?: WebContents
}

const activeRequests = new Map<string, { controller: AbortController; scopeKey: string; discard: boolean }>()

/* ============ 流式推送与会话/请求控制 ============ */

function emitStream(sender: WebContents | undefined, payload: AssistantStreamEvent): void {
  if (!sender || sender.isDestroyed()) return
  sender.send('assistant:stream', payload)
}

export function cancelAssistantRequest(requestId: string): boolean {
  const request = activeRequests.get(requestId)
  if (!request) return false
  request.controller.abort()
  return true
}

export function clearAssistantSession(scope: AssistantScope): AssistantSessionState {
  const key = scopeToKey(scope)
  for (const request of activeRequests.values()) {
    if (request.scopeKey === key) {
      request.discard = true
      request.controller.abort()
    }
  }
  deleteSessionFile(scope)
  return {
    scopeKey: key,
    messages: [],
    progress: readProgressSummary(scope)
  }
}

/* ============ 主对话入口 ============ */

function loadDocsForScope(scope: AssistantScope): {
  targetDoc: DocData | null
  kbDocs: DocData[]
  scopeLabel: string
  missingDocError?: string
} {
  if (scope.type === 'doc') {
    const doc = docstore.getDoc(scope.docId)
    if (!doc) {
      return {
        targetDoc: null,
        kbDocs: [],
        scopeLabel: '文档不存在',
        missingDocError: '当前绑定的文档已不存在或已被删除，请在上方重新选择文档或切换到「全部知识库」。'
      }
    }
    return { targetDoc: doc, kbDocs: [doc], scopeLabel: `《${doc.name}》` }
  }

  const allMetas = docstore.listDocs()
  let filteredMetas = allMetas
  let scopeLabel = '全部知识库'
  if (scope.type === 'folder') {
    const folder = docstore.listFolders().find((f) => f.id === scope.folderId)
    scopeLabel = folder ? `文件夹「${folder.name}」` : '指定文件夹'
    filteredMetas = allMetas.filter((m) => m.folderId === scope.folderId)
  }

  const kbDocs = filteredMetas
    .map((m) => docstore.getDoc(m.id))
    .filter((d): d is DocData => d !== null)

  return { targetDoc: null, kbDocs, scopeLabel }
}

export async function assistantChat(
  messages: AssistantMessage[],
  ctx: AssistantContext
): Promise<AssistantChatResponse> {
  const scope = ctx.scope
  const scopeKey = scopeToKey(scope)
  const mode: AssistantMode = ctx.mode ?? 'qa'
  const requestId = ctx.requestId || `req_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`

  const sanitizedHistory = sanitizeConversationMessages(messages)
  const lastUser = [...sanitizedHistory].reverse().find((m) => m.role === 'user')
  if (!lastUser) {
    throw new Error('请输入有效的问题后再发送')
  }

  const loaded = loadDocsForScope(scope)
  if (loaded.missingDocError) {
    throw new Error(loaded.missingDocError)
  }

  const progress = readProgressSummary(scope)

  // 用最近两轮用户问题联合做检索，兼顾追问指代
  const recentUserQueries = sanitizedHistory
    .filter((m) => m.role === 'user')
    .slice(-2)
    .map((m) => m.content)
    .join(' ')

  let contextBlock = ''
  let sourceSummary = ''
  let citations: AssistantCitation[] = []

  if (scope.type === 'doc' && loaded.targetDoc) {
    const built = buildDocContext(loaded.targetDoc, progress, recentUserQueries)
    contextBlock = built.contextBlock
    sourceSummary = built.sourceSummary
    citations = built.citations
  } else {
    const built = buildKnowledgeBaseContext(loaded.kbDocs, loaded.scopeLabel, recentUserQueries)
    contextBlock = built.contextBlock
    sourceSummary = built.sourceSummary
    citations = built.citations
  }

  const systemContent = buildSystemPrompt(scope, mode, contextBlock, progress.raw)
  const controller = new AbortController()
  const request = { controller, scopeKey, discard: false }
  activeRequests.set(requestId, request)

  let streamedRaw = ''
  let lastEmittedVisible = ''

  try {
    const raw = await chatStream({
      messages: [{ role: 'system', content: systemContent }, ...sanitizedHistory],
      temperature: mode === 'tutor' ? 0.4 : 0.3,
      signal: controller.signal,
      timeoutMs: 90_000,
      onDelta: (_delta, accumulated) => {
        streamedRaw = accumulated
        const visible = stripStreamingProgress(accumulated)
        if (visible !== lastEmittedVisible) {
          lastEmittedVisible = visible
          emitStream(ctx.sender, {
            requestId,
            scopeKey,
            type: 'delta',
            content: visible
          })
        }
      }
    })

    const { text, progress: progressUpdate } = extractProgress(raw)
    if (progressUpdate && scope.type === 'doc') {
      writeProgress(progressUpdate, lastUser.content, text, scope)
    }

    const updatedProgress = readProgressSummary(scope)
    const now = Date.now()
    const replyText = text || '（助手未生成有效正文内容）'
    const fullSourceSummary =
      scope.type === 'doc' && updatedProgress.nextStart
        ? `${sourceSummary} · 起点：${updatedProgress.nextStart}`
        : sourceSummary

    // 持久化本轮真实对话到会话存储
    const persisted = readSessionMessages(scope)
    const lastPersisted = persisted[persisted.length - 1]
    const nextPersisted: AssistantMessage[] = [...persisted]
    if (!lastPersisted || lastPersisted.role !== 'user' || lastPersisted.content !== lastUser.content) {
      nextPersisted.push({
        id: `u_${now}`,
        role: 'user',
        content: lastUser.content,
        createdAt: now
      })
    }
    nextPersisted.push({
      id: `a_${now + 1}`,
      role: 'assistant',
      content: replyText,
      createdAt: now + 1,
      sourceSummary: fullSourceSummary,
      citations
    })
    writeSessionMessages(scope, nextPersisted)

    emitStream(ctx.sender, {
      requestId,
      scopeKey,
      type: 'done',
      content: replyText
    })

    return {
      reply: replyText,
      progress: updatedProgress,
      sourceSummary: fullSourceSummary,
      citations
    }
  } catch (err) {
    if (isAbortError(err)) {
      const partialVisible = stripStreamingProgress(streamedRaw).trim()
      if (partialVisible && !request.discard) {
        const now = Date.now()
        const persisted = readSessionMessages(scope)
        persisted.push(
          {
            id: `u_${now}`,
            role: 'user',
            content: lastUser.content,
            createdAt: now
          },
          {
            id: `a_${now + 1}`,
            role: 'assistant',
            content: partialVisible,
            createdAt: now + 1,
            sourceSummary,
            citations,
            aborted: true
          }
        )
        writeSessionMessages(scope, persisted)
      }
      emitStream(ctx.sender, {
        requestId,
        scopeKey,
        type: 'done',
        content: partialVisible
      })
      return {
        reply: partialVisible,
        progress: readProgressSummary(scope),
        sourceSummary,
        citations,
        aborted: true
      }
    }

    const message = err instanceof Error ? err.message : String(err)
    emitStream(ctx.sender, {
      requestId,
      scopeKey,
      type: 'error',
      error: message
    })
    throw err
  } finally {
    if (activeRequests.get(requestId) === request) activeRequests.delete(requestId)
  }
}
