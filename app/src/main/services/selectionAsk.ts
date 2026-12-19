import type { SelectionAskRequest, SelectionAskResponse } from '@shared/ipc'
import { buildSelectionAskMessages, resolveSelectionContext } from '@shared/selectionAsk'
import * as docstore from '../storage/docstore'
import { chat } from './llm'

/** 阅读器划词悬浮窗 AI 问答（自动携带文档简介、内容类型定位与整页背景上下文） */
export async function askSelection(req: SelectionAskRequest): Promise<SelectionAskResponse> {
  const docId = req?.context?.docId?.trim()
  if (!docId) {
    throw new Error('缺少当前文档标识，无法发起划词问答')
  }
  const doc = docstore.getDoc(docId)
  if (!doc) {
    throw new Error('当前文档不存在或已被删除，请返回书架重新打开')
  }

  const resolved = resolveSelectionContext(doc, req.context)
  const messages = buildSelectionAskMessages(resolved, req.messages ?? [])
  const hasUserTurn = messages.some((m) => m.role === 'user')
  if (!hasUserTurn) {
    throw new Error('请输入要向 AI 询问的内容')
  }

  const reply = await chat({
    messages,
    temperature: 0.3
  })

  return {
    reply: reply.trim(),
    contextMeta: {
      docTitle: resolved.docTitle,
      domain: resolved.domain,
      style: resolved.style,
      audience: resolved.audience,
      summary: resolved.summary,
      pageLabel: resolved.pageLabel,
      pageCharCount: resolved.pageCharCount
    }
  }
}
