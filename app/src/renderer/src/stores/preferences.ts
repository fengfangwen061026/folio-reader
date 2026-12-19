import { reactive, watch } from 'vue'

export type AppTheme = 'paper' | 'sepia' | 'ink'
export type ReaderFontStyle = 'editorial' | 'sans'
export type ReaderLeading = 'compact' | 'normal' | 'relaxed'

export interface PreferencesState {
  theme: AppTheme
  readerFontSize: number
  readerLeading: ReaderLeading
  readerFontStyle: ReaderFontStyle
  assistantOpen: boolean
}

const STORAGE_KEY = 'bilingual-reader:prefs:v1'

const DEFAULTS: PreferencesState = {
  theme: 'paper',
  readerFontSize: 17,
  readerLeading: 'normal',
  readerFontStyle: 'editorial',
  assistantOpen: true
}

function loadPreferences(): PreferencesState {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    if (!raw) return { ...DEFAULTS }
    const parsed = JSON.parse(raw) as Partial<PreferencesState>
    const theme: AppTheme =
      parsed.theme === 'paper' || parsed.theme === 'sepia' || parsed.theme === 'ink'
        ? parsed.theme
        : DEFAULTS.theme
    const readerFontSize =
      typeof parsed.readerFontSize === 'number' && parsed.readerFontSize >= 14 && parsed.readerFontSize <= 22
        ? Math.round(parsed.readerFontSize)
        : DEFAULTS.readerFontSize
    const readerLeading: ReaderLeading =
      parsed.readerLeading === 'compact' ||
      parsed.readerLeading === 'normal' ||
      parsed.readerLeading === 'relaxed'
        ? parsed.readerLeading
        : DEFAULTS.readerLeading
    const readerFontStyle: ReaderFontStyle =
      parsed.readerFontStyle === 'editorial' || parsed.readerFontStyle === 'sans'
        ? parsed.readerFontStyle
        : DEFAULTS.readerFontStyle
    const assistantOpen =
      typeof parsed.assistantOpen === 'boolean' ? parsed.assistantOpen : DEFAULTS.assistantOpen

    return { theme, readerFontSize, readerLeading, readerFontStyle, assistantOpen }
  } catch {
    return { ...DEFAULTS }
  }
}

export const prefs = reactive<PreferencesState>(loadPreferences())

const LEADING_EN: Record<ReaderLeading, string> = {
  compact: '1.6',
  normal: '1.78',
  relaxed: '1.98'
}

const LEADING_ZH: Record<ReaderLeading, string> = {
  compact: '1.72',
  normal: '1.9',
  relaxed: '2.1'
}

export function applyPreferences(state: PreferencesState = prefs): void {
  const root = document.documentElement
  root.dataset.theme = state.theme
  root.dataset.readerFont = state.readerFontStyle
  root.style.setProperty('--reader-en-size', `${state.readerFontSize}px`)
  root.style.setProperty('--reader-zh-size', `${Math.max(13, state.readerFontSize - 1)}px`)
  root.style.setProperty('--reader-en-leading', LEADING_EN[state.readerLeading])
  root.style.setProperty('--reader-zh-leading', LEADING_ZH[state.readerLeading])
}

export function cycleTheme(): void {
  const order: AppTheme[] = ['paper', 'sepia', 'ink']
  const next = order[(order.indexOf(prefs.theme) + 1) % order.length]
  prefs.theme = next
}

export const THEME_META: Record<
  AppTheme,
  { name: string; subtitle: string; shell: string; surface: string; sidebar: string; ink: string; accent: string }
> = {
  paper: {
    name: '宣纸',
    subtitle: '温润象牙白 · 日间精读',
    shell: '#F3F0E9',
    surface: '#FCFBF8',
    sidebar: '#EFECE4',
    ink: '#1F1D1A',
    accent: '#2B4C7E'
  },
  sepia: {
    name: '羊皮',
    subtitle: '复古棉纸感 · 柔和护眼',
    shell: '#EAE1CF',
    surface: '#F6EFE0',
    sidebar: '#E6DCC8',
    ink: '#2F261D',
    accent: '#8B4A2B'
  },
  ink: {
    name: '墨夜',
    subtitle: '深邃炭黑纸 · 沉浸夜读',
    shell: '#151413',
    surface: '#1C1B19',
    sidebar: '#171614',
    ink: '#E9E4DC',
    accent: '#7CA3DC'
  }
}

watch(
  prefs,
  (next) => {
    applyPreferences(next)
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next))
    } catch {
      // Ignore storage quota errors in restricted environments
    }
  },
  { deep: true, immediate: true }
)
