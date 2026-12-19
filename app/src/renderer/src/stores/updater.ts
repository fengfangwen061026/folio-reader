import { reactive } from 'vue'
import type { UpdateStateSnapshot } from '@shared/updater'

/* ============ 自动更新状态（GitHub Releases） ============ */
export const updaterState = reactive<UpdateStateSnapshot>({
  status: 'idle',
  build: {
    version: '0.0.1',
    releaseTag: 'v0.0.1',
    commitSha: '',
    shortSha: 'dev',
    builtAtUtc: '',
    githubRepo: '',
    platform: '',
    arch: ''
  },
  release: null,
  stage: '',
  progress: null,
  downloadedPath: '',
  message: '',
  checkedAt: null
})

function applyUpdaterState(next: UpdateStateSnapshot): void {
  updaterState.status = next.status
  updaterState.build = { ...next.build }
  updaterState.release = next.release
    ? { ...next.release, asset: next.release.asset ? { ...next.release.asset } : null }
    : null
  updaterState.stage = next.stage
  updaterState.progress = next.progress
  updaterState.downloadedPath = next.downloadedPath
  updaterState.message = next.message
  updaterState.checkedAt = next.checkedAt
}

let updaterUnsubscribe: (() => void) | null = null

export async function initUpdater(): Promise<void> {
  if (!updaterUnsubscribe) {
    updaterUnsubscribe = window.electronAPI.onUpdaterState((next) => {
      applyUpdaterState(next)
    })
  }
  const current = await window.electronAPI.updaterGetState()
  applyUpdaterState(current)
}

export async function checkAppUpdate(): Promise<UpdateStateSnapshot> {
  const next = await window.electronAPI.updaterCheck()
  applyUpdaterState(next)
  return next
}

export async function downloadAppUpdate(): Promise<UpdateStateSnapshot> {
  const next = await window.electronAPI.updaterDownload()
  applyUpdaterState(next)
  return next
}

export async function openUpdateReleasePage(): Promise<boolean> {
  return window.electronAPI.updaterOpenRelease()
}
