import { app, safeStorage } from 'electron'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { PublicSettings, SettingsInput } from '@shared/ipc'

export type { PublicSettings, SettingsInput }

interface StoredSettings {
  baseUrl: string
  model: string
  encryptedKey?: string // base64，safeStorage 加密
  plainKey?: string // 开发环境兜底（未签名 macOS 上 safeStorage 不可用时）
}

const empty: StoredSettings = { baseUrl: '', model: '' }

function settingsPath(): string {
  return join(app.getPath('userData'), 'settings.json')
}

function readStored(): StoredSettings {
  try {
    if (existsSync(settingsPath())) {
      return { ...empty, ...JSON.parse(readFileSync(settingsPath(), 'utf-8')) }
    }
  } catch (err) {
    console.error('[store] 读取设置失败:', err)
  }
  return { ...empty }
}

function writeStored(s: StoredSettings): void {
  writeFileSync(settingsPath(), JSON.stringify(s, null, 2), 'utf-8')
}

export function getSettings(): PublicSettings {
  const s = readStored()
  return {
    baseUrl: s.baseUrl,
    model: s.model,
    keySet: Boolean(s.encryptedKey || s.plainKey),
    encryptionAvailable: safeStorage.isEncryptionAvailable()
  }
}

export function saveSettings(input: SettingsInput): PublicSettings {
  const s = readStored()
  if (input.baseUrl !== undefined) s.baseUrl = input.baseUrl.trim()
  if (input.model !== undefined) s.model = input.model.trim()
  if (input.key !== undefined) {
    const key = input.key.trim()
    if (!key) {
      delete s.encryptedKey
      delete s.plainKey
    } else if (safeStorage.isEncryptionAvailable()) {
      s.encryptedKey = safeStorage.encryptString(key).toString('base64')
      delete s.plainKey
    } else {
      // macOS 未签名应用 safeStorage 不可用，开发期兜底（仅本地存储）
      s.plainKey = key
      delete s.encryptedKey
    }
  }
  writeStored(s)
  return getSettings()
}

/** 读取 LLM 完整配置（baseUrl / model / key），供主进程内部使用 */
export function loadLlmConfig(): { baseUrl: string; model: string; key: string } {
  const s = readStored()
  let key = ''
  if (s.encryptedKey && safeStorage.isEncryptionAvailable()) {
    try {
      key = safeStorage.decryptString(Buffer.from(s.encryptedKey, 'base64'))
    } catch (err) {
      console.error('[store] 解密 key 失败:', err)
    }
  } else if (s.plainKey) {
    key = s.plainKey
  }
  return { baseUrl: s.baseUrl, model: s.model, key }
}
