import { ipcMain } from 'electron'
import type { SettingsInput } from '@shared/ipc'
import { chat } from '../services/llm'
import { getSettings, saveSettings } from '../storage/settings'

/** 注册设置与 LLM 连通性测试 IPC handlers */
export function registerSettingsIpc(): void {
  ipcMain.handle('settings:get', () => getSettings())
  ipcMain.handle('settings:save', (_event, input: SettingsInput) => saveSettings(input))
  ipcMain.handle('llm:test', async () => {
    return chat({ messages: [{ role: 'user', content: '请只回复一句话：连接正常。' }], temperature: 0 })
  })
}
