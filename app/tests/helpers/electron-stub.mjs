// 测试用 electron stub（冒烟测试不启动真实 Electron）
export const BrowserWindow = { getAllWindows: () => [], getFocusedWindow: () => null }
export const app = {
  getPath: () => process.env.READER_TEST_USER_DATA || '/tmp/reader-test',
  getAppPath: () => process.cwd(),
  getVersion: () => '0.0.1',
  isPackaged: false,
  quit: () => {},
  dock: { setBadge: () => {}, setIcon: () => {} }
}
export const nativeImage = {
  createFromBuffer: (buf) => {
    const empty = !buf || buf.length === 0
    return { isEmpty: () => empty }
  },
  createFromPath: (filePath) => {
    const empty = !filePath
    return { isEmpty: () => empty }
  },
  createEmpty: () => ({ isEmpty: () => true })
}
export const safeStorage = {
  isEncryptionAvailable: () => false,
  encryptString: () => Buffer.from(''),
  decryptString: () => ''
}
export const dialog = {}
const ipcHandlers = new Map()
export const ipcMain = {
  handle: (channel, listener) => {
    if (ipcHandlers.has(channel)) {
      throw new Error(`Attempted to register a second handler for '${channel}'`)
    }
    ipcHandlers.set(channel, listener)
  },
  removeHandler: (channel) => {
    ipcHandlers.delete(channel)
  },
  _handlers: ipcHandlers
}
export const net = {
  fetch: (...args) => globalThis.fetch(...args)
}
export const shell = {
  openExternal: async () => {},
  showItemInFolder: () => {}
}
export const powerMonitor = {
  on: () => {},
  removeListener: () => {}
}
export class Notification {
  static isSupported() {
    return false
  }
  show() {}
}
