import { ipcMain } from 'electron'
import type { AssistantChatRequest, AssistantScope, SelectionAskRequest } from '@shared/ipc'
import {
  assistantChat,
  cancelAssistantRequest,
  clearAssistantSession,
  readAssistantSession,
  removeProgressQuestion,
  resetProgressSummary
} from '../services/assistant'
import { askSelection } from '../services/selectionAsk'

/** 注册 AI 知识库助手与阅读器划词问 AI IPC handlers */
export function registerAssistantIpc(): void {
  ipcMain.handle('reader:askSelection', async (_e, req: SelectionAskRequest) => {
    return askSelection(req)
  })

  ipcMain.handle('assistant:chat', async (event, args: AssistantChatRequest) => {
    return assistantChat(args.messages, {
      scope: args.scope ?? { type: 'all' },
      mode: args.mode,
      requestId: args.requestId,
      sender: event.sender
    })
  })

  ipcMain.handle('assistant:cancel', (_e, requestId: string) => cancelAssistantRequest(requestId))

  ipcMain.handle('assistant:session', (_e, scope?: AssistantScope) =>
    readAssistantSession(scope ?? { type: 'all' })
  )

  ipcMain.handle('assistant:clearSession', (_e, scope?: AssistantScope) =>
    clearAssistantSession(scope ?? { type: 'all' })
  )

  ipcMain.handle('assistant:resetProgress', (_e, scope?: AssistantScope) =>
    resetProgressSummary(scope ?? { type: 'all' })
  )

  ipcMain.handle(
    'assistant:removeQuestion',
    (_e, args: { scope: AssistantScope; question: string }) =>
      removeProgressQuestion(args.scope, args.question)
  )
}
