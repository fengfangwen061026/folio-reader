import { registerAssistantIpc } from './assistant'
import { registerDocsIpc } from './docs'
import { registerFoldersIpc } from './folders'
import { registerSettingsIpc } from './settings'
import { registerUpdaterIpc } from './updater'
import { registerWordsIpc } from './words'

/** 注册全部 IPC handlers（主进程侧，按业务域拆分） */
export function registerIpc(): void {
  registerSettingsIpc()
  registerAssistantIpc()
  registerDocsIpc()
  registerFoldersIpc()
  registerWordsIpc()
  registerUpdaterIpc()
}
