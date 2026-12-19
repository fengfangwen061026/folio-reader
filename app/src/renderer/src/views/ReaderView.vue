<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import type { DocData, DocProfile, ParaPair, WordItem } from '@shared/types'
import { ALL_WORDBOOK_ID, PDF_LAYOUT_VERSION } from '@shared/types'
import {
  extractSentenceContaining,
  formatWordTime,
  getFolderPath,
  getMatchingWordbooksForFolder,
  normalizeWordText
} from '@shared/wordbooks'
import AppIcon from '@renderer/components/AppIcon.vue'
import AssistantPanel from '@renderer/components/AssistantPanel.vue'
import PdfInplace from '@renderer/components/PdfInplace.vue'
import SelectionAskFloat from '@renderer/components/SelectionAskFloat.vue'
import ReaderPdfWordTray, { type ReaderTextToken } from '@renderer/components/reader/ReaderPdfWordTray.vue'
import ReaderSelectionBar from '@renderer/components/reader/ReaderSelectionBar.vue'
import ReaderToolbar from '@renderer/components/reader/ReaderToolbar.vue'
import ReaderWordPopover, { type WordPopoverState } from '@renderer/components/reader/ReaderWordPopover.vue'
import { useReaderSelectionAsk, type PdfPaneHandle } from '@renderer/composables/useReaderSelectionAsk'
import { DICT } from '@renderer/data/dict'
import { refreshDocs, setAssistantScope, store, ui } from '@renderer/stores/app'
import { toast } from '@renderer/utils/toast'

const doc = ref<DocData | null>(null)
/** 视图模式：inplace = PDF 原位译文；orig = 原 PDF；dual = 双栏对照 */
const viewMode = ref<'inplace' | 'orig' | 'dual'>('dual')
const isPdf = computed(() => doc.value?.sourceFormat === 'pdf')
const canInplace = computed(() => isPdf.value)
const pairs = ref<ParaPair[]>([])
const profile = ref<DocProfile | null>(null)

const toolbarRef = ref<{
  dismissOnEscape: () => boolean
  handleOutsideMouseDown: (target: HTMLElement | null) => void
} | null>(null)
const paneEn = ref<HTMLElement | null>(null)
const paneZh = ref<HTMLElement | null>(null)
const pdfSingle = ref<PdfPaneHandle | null>(null)
const pdfEn = ref<PdfPaneHandle | null>(null)
const pdfZh = ref<PdfPaneHandle | null>(null)
const activePdfPairId = ref('')
const currentPdfPage = ref(1)

const activePdfPair = computed(() =>
  isPdf.value && activePdfPairId.value
    ? pairs.value.find((p) => p.id === activePdfPairId.value) ?? null
    : null
)

const pdfWordTokens = computed<ReaderTextToken[]>(() => {
  const raw = activePdfPair.value?.en ?? ''
  if (!raw.trim()) return []
  const tokens: ReaderTextToken[] = []
  const re = /[a-zA-Z]+(?:['’-][a-zA-Z]+)*/g
  let last = 0
  let match: RegExpExecArray | null
  while ((match = re.exec(raw)) !== null) {
    if (match.index > last) {
      tokens.push({ text: raw.slice(last, match.index), isWord: false, normalized: '' })
    }
    const wordText = match[0]
    tokens.push({
      text: wordText,
      isWord: true,
      normalized: wordText.replace(/’/g, "'").toLowerCase()
    })
    last = match.index + wordText.length
  }
  if (last < raw.length) {
    tokens.push({ text: raw.slice(last), isWord: false, normalized: '' })
  }
  return tokens
})

const currentDocWordSet = computed(() => {
  const id = doc.value?.id
  const name = doc.value?.name
  const set = new Set<string>()
  for (const w of store.words) {
    if ((id && w.docId === id) || (!w.docId && name && w.src === name)) {
      set.add(normalizeWordText(w.word))
    }
  }
  return set
})

const matchedWordbooks = computed(() =>
  getMatchingWordbooksForFolder(doc.value?.folderId, store.wordbooks, store.folders)
)

const vocabLabel = computed(() => matchedWordbooks.value[0]?.name ?? '单词本')
const currentFolderPath = computed(() => getFolderPath(doc.value?.folderId, store.folders))

const activeIdx = ref(-1)
const linkedIdx = ref(-1)
/** 句子级联动：段落下标 + 句下标（-1 = 整段联动） */
const linkedSent = ref(-1)
const pct = ref(0)
const readSet = new Set<number>()
const retranslating = ref<Set<number>>(new Set())
const showAssistant = ref(false)
const quotedText = ref('')
const readerAssistant = ref<{ focusInput: () => void } | null>(null)

const pop = reactive<WordPopoverState>({
  show: false,
  loading: false,
  failed: false,
  x: 0,
  y: 0,
  word: '',
  wordId: '',
  phon: '',
  pos: '',
  def: '',
  eg: '',
  source: '',
  ctx: '',
  term: '',
  booksHint: '',
  inBook: false
})

/* ============ 核心：双栏同步滚动（段落锚点算法） ============ */
let syncing = false
let pdfSyncing = false
const pdfSyncCleanups: (() => void)[] = []

function bindPdfSync(src: { getHost: () => HTMLElement | null }, dst: { getHost: () => HTMLElement | null }): void {
  const source = src.getHost()
  const target = dst.getHost()
  if (!source || !target) return
  const onScroll = (): void => {
    if (pdfSyncing) return
    pdfSyncing = true
    const sourceMax = Math.max(1, source.scrollHeight - source.clientHeight)
    const targetMax = Math.max(0, target.scrollHeight - target.clientHeight)
    target.scrollTop = (source.scrollTop / sourceMax) * targetMax
    requestAnimationFrame(() => {
      pdfSyncing = false
    })
  }
  source.addEventListener('scroll', onScroll, { passive: true })
  pdfSyncCleanups.push(() => source.removeEventListener('scroll', onScroll))
}

async function syncPdfPanes(): Promise<void> {
  pdfSyncCleanups.splice(0).forEach((cleanup) => cleanup())
  if (!isPdf.value || viewMode.value !== 'dual') return
  await nextTick()
  if (pdfEn.value && pdfZh.value) {
    bindPdfSync(pdfEn.value, pdfZh.value)
    bindPdfSync(pdfZh.value, pdfEn.value)
  }
}

watch([viewMode, isPdf], () => {
  selectionBar.show = false
  void syncPdfPanes()
})

function bindSyncScroll(src: HTMLElement, dst: HTMLElement): void {
  src.addEventListener('scroll', () => {
    if (syncing) return
    syncing = true
    const mid = src.scrollTop + src.clientHeight * 0.5 // 视口中线
    let anchor: HTMLElement | null = null
    let next: HTMLElement | null = null
    src.querySelectorAll('.para').forEach((el) => {
      const e = el as HTMLElement
      const top = e.offsetTop
      const bot = top + e.offsetHeight
      if (mid >= top && mid < bot) {
        anchor = e
        return
      }
      if (!next && top > mid) next = e
    })
    if (!anchor) anchor = next
    if (anchor) {
      const a = anchor as HTMLElement
      const r = (mid - a.offsetTop) / a.offsetHeight // 段内相对位置 0~1
      const dstEl = dst.querySelector<HTMLElement>(`.para[data-p="${a.dataset.p}"]`)
      if (dstEl) dst.scrollTop = dstEl.offsetTop + r * dstEl.offsetHeight - dst.clientHeight * 0.5
      activeIdx.value = Number(a.dataset.p)
    }
    updateProgress()
    requestAnimationFrame(() => {
      syncing = false
    })
  })
}

/* ============ 进度百分比（已读 = 视口覆盖过的段落） ============ */
let saveTimer: ReturnType<typeof setTimeout> | null = null

function updateProgress(): void {
  const en = paneEn.value
  if (!en) return
  const top = en.scrollTop
  const bottom = top + en.clientHeight
  en.querySelectorAll('.para').forEach((el) => {
    const e = el as HTMLElement
    if (e.offsetTop + e.offsetHeight > top && e.offsetTop < bottom) {
      readSet.add(Number(e.dataset.p))
    }
  })
  pct.value = Math.round((readSet.size / Math.max(1, pairs.value.length)) * 100)
  if (saveTimer) clearTimeout(saveTimer)
  saveTimer = setTimeout(() => {
    if (doc.value) {
      const active = paneEn.value?.querySelector<HTMLElement>(`.para[data-p="${activeIdx.value}"]`)
      const ratio = active && active.offsetHeight > 0
        ? Math.max(0, Math.min(1, (en.scrollTop + en.clientHeight * 0.5 - active.offsetTop) / active.offsetHeight))
        : 0
      window.electronAPI.docsSaveReadingProgress({
        id: doc.value.id,
        pct: pct.value,
        lastParaIdx: activeIdx.value,
        lastParaId: pairs.value[activeIdx.value]?.id ?? '',
        offsetRatio: ratio,
        readMask: [...readSet].sort((a, b) => a - b)
      })
      refreshDocs()
    }
  }, 800)
}

/* ============ 选中联动高亮（句子级优先，回退段落级） ============ */
function paraOf(node: Node | null): HTMLElement | null {
  const el = node && (node.nodeType === 3 ? node.parentElement : (node as HTMLElement))
  return el && el.closest ? el.closest<HTMLElement>('.para') : null
}

function sentOf(node: Node | null): HTMLElement | null {
  const el = node && (node.nodeType === 3 ? node.parentElement : (node as HTMLElement))
  return el && el.closest ? el.closest<HTMLElement>('.sent') : null
}

function linkPara(idx: number, sentIdx = -1): void {
  linkedIdx.value = idx
  linkedSent.value = sentIdx
  suppressScrollHide(220)
  const zhEl = paneZh.value?.querySelector<HTMLElement>(`.para[data-p="${idx}"]`)
  zhEl?.scrollIntoView({ block: 'nearest' })
}

function onEnMouseUp(): void {
  setTimeout(() => {
    const sel = window.getSelection()
    if (!sel || sel.isCollapsed || !sel.toString().trim()) return
    const selectedText = sel.toString().trim()
    if (showAssistant.value && selectedText.length >= 6) {
      quotedText.value = selectedText.slice(0, 600)
    }
    const p = paraOf(sel.anchorNode)
    if (!p) return
    const pIdx = Number(p.dataset.p)
    const sentEl = sentOf(sel.anchorNode)
    const sentIdx = sentEl && sentEl.dataset.s !== undefined ? Number(sentEl.dataset.s) : -1
    linkPara(pIdx, sentIdx)
  }, 0)
}

/* ============ 查词浮窗（重按 Force Click / 双击） ============ */
function wordAtPoint(x: number, y: number): { word: string; rect: DOMRect } | null {
  let range: Range | null = document.caretRangeFromPoint(x, y)
  if (!range && document.caretPositionFromPoint) {
    const pos = document.caretPositionFromPoint(x, y)
    if (pos) {
      range = document.createRange()
      range.setStart(pos.offsetNode, pos.offset)
    }
  }
  if (!range || !range.startContainer || range.startContainer.nodeType !== 3) return null
  const node = range.startContainer
  const text = node.textContent ?? ''
  let s = range.startOffset
  let e = s
  while (s > 0 && /[\w'-]/.test(text[s - 1])) s--
  while (e < text.length && /[\w'-]/.test(text[e])) e++
  if (s === e) return null
  const r = document.createRange()
  r.setStart(node, s)
  r.setEnd(node, e)
  return { word: text.slice(s, e), rect: r.getBoundingClientRect() }
}

const WORD_POP_WIDTH = 352

function adjustPopPosition(rect: DOMRect): void {
  void nextTick(() => {
    requestAnimationFrame(() => {
      const el = document.querySelector<HTMLElement>('.word-pop')
      if (!el) return
      const margin = 12
      const gap = 10
      const width = el.offsetWidth || WORD_POP_WIDTH
      const height = el.offsetHeight || 200
      pop.x = Math.min(Math.max(margin, rect.left), Math.max(margin, window.innerWidth - width - margin))
      const belowY = rect.bottom + gap
      const aboveY = rect.top - height - gap
      if (belowY + height <= window.innerHeight - margin) {
        pop.y = Math.max(margin, belowY)
      } else if (aboveY >= margin) {
        pop.y = aboveY
      } else {
        pop.y = Math.max(margin, window.innerHeight - height - margin)
      }
    })
  })
}

function fillPop(
  r: { phon?: string; pos?: string; def?: string; eg?: string },
  source: string,
  docEg: string,
  rect: DOMRect
): void {
  pop.phon = r.phon || ''
  pop.pos = r.pos ?? ''
  pop.def = r.def ?? ''
  pop.eg = r.eg || docEg
  pop.source = source
  pop.loading = false
  pop.failed = false
  adjustPopPosition(rect)
}

function findWordInCurrentDoc(word: string): WordItem | undefined {
  const norm = normalizeWordText(word)
  const docId = doc.value?.id
  const docName = doc.value?.name
  return store.words.find((v) => {
    if (normalizeWordText(v.word) !== norm) return false
    if (docId && v.docId) return v.docId === docId
    if (!v.docId && docName) return v.src === docName
    return false
  })
}

function buildBooksHint(): string {
  const folderLabel = currentFolderPath.value ? `${currentFolderPath.value}` : ''
  const books = matchedWordbooks.value.map((wb) => `「${wb.name}」`)
  if (books.length > 0 && folderLabel) return `${folderLabel} · 自动收录至 ${books.join('、')}`
  if (books.length > 0) return `自动收录至 ${books.join('、')}`
  if (folderLabel) return `${folderLabel}（创建关联该文件夹的单词本后会自动归入）`
  return ''
}

async function addToBook(word: string, phon: string, pos: string, def: string, eg: string): Promise<void> {
  const existing = findWordInCurrentDoc(word)
  if (existing && (existing.def || !def)) {
    pop.inBook = true
    pop.wordId = existing.id
    pop.booksHint = buildBooksHint()
    return
  }
  const now = Date.now()
  const newId = existing?.id ?? `w${now.toString(36)}-${Math.random().toString(36).slice(2, 6)}`
  const item: WordItem = {
    id: newId,
    word,
    phon,
    ...(pos ? { pos } : {}),
    def,
    src: doc.value?.name ?? '—',
    eg,
    time: formatWordTime(now),
    createdAt: now,
    ...(doc.value?.id ? { docId: doc.value.id } : {}),
    ...(doc.value?.folderId ? { folderId: doc.value.folderId } : {}),
    known: false
  }
  store.words = await window.electronAPI.wordsAdd(item)
  const saved = findWordInCurrentDoc(word)
  pop.wordId = saved?.id ?? newId
  pop.inBook = true
  pop.booksHint = buildBooksHint()
  const books = matchedWordbooks.value.map((wb) => `「${wb.name}」`)
  toast(
    books.length > 0
      ? `「${word}」已收录至 ${books.join('、')}`
      : `「${word}」已自动加入单词本`
  )
}

async function lookupWord(rawWord: string, rect: DOMRect, explicitSentence = ''): Promise<void> {
  const word = rawWord.replace(/’/g, "'").replace(/[^a-zA-Z'-]/g, '').replace(/^['-]+|['-]+$/g, '').toLowerCase()
  if (!word) return

  let docEg = explicitSentence.trim()
  if (!docEg && paneEn.value) {
    paneEn.value.querySelectorAll('.para').forEach((el) => {
      if (docEg) return
      const e = el as HTMLElement
      const r = e.getBoundingClientRect()
      if (r.top <= rect.top + 4 && r.bottom >= rect.top - 4) {
        docEg = extractSentenceContaining(e.textContent ?? '', word)
      }
    })
  }
  const termHit = profile.value?.keyTerms.find((t) => t.en.toLowerCase() === word)
  const existingInDoc = findWordInCurrentDoc(word)

  // 浮窗先出，进入查询态
  selectionBar.show = false
  pop.word = word
  pop.wordId = existingInDoc?.id ?? ''
  pop.pos = ''
  pop.phon = ''
  pop.def = ''
  pop.eg = docEg
  pop.ctx = profile.value ? `结合文档定位释义 · ${profile.value.domain}` : ''
  pop.term = termHit ? `术语表统一译法：${termHit.zh}（${termHit.note}）` : ''
  pop.booksHint = buildBooksHint()
  pop.inBook = Boolean(existingInDoc)
  pop.failed = false
  pop.x = Math.min(Math.max(12, rect.left), Math.max(12, window.innerWidth - WORD_POP_WIDTH - 12))
  pop.y = Math.max(12, rect.bottom + 10)
  pop.show = true
  adjustPopPosition(rect)

  const hit = DICT[word]
  if (hit) {
    fillPop(hit, '本地词典', docEg, rect)
    await addToBook(word, hit.phon, '', hit.def, docEg)
    return
  }

  if (existingInDoc && existingInDoc.def) {
    fillPop(
      { phon: existingInDoc.phon, pos: existingInDoc.pos, def: existingInDoc.def, eg: existingInDoc.eg },
      '当前文档缓存',
      docEg,
      rect
    )
    pop.inBook = true
    return
  }

  pop.loading = true
  pop.source = 'LLM 查询中…'
  try {
    const result = await window.electronAPI.lookupWord({
      word,
      context: {
        docTitle: doc.value?.title ?? doc.value?.name ?? '',
        domain: profile.value?.domain ?? '未定位',
        terms: (profile.value?.keyTerms ?? []).map((t) => `${t.en} ${t.zh}`),
        sentence: docEg
      }
    })
    fillPop(
      { phon: result.phon, pos: result.pos, def: result.def, eg: result.eg },
      'LLM · 语境释义',
      docEg,
      rect
    )
    await addToBook(word, result.phon, result.pos, result.def, result.eg || docEg)
  } catch (err) {
    const fallbackCached = store.words.find((v) => normalizeWordText(v.word) === word && Boolean(v.def))
    if (fallbackCached) {
      fillPop(
        { phon: fallbackCached.phon, pos: fallbackCached.pos, def: fallbackCached.def, eg: docEg || fallbackCached.eg },
        '复用已有词库释义（LLM 未就绪）',
        docEg,
        rect
      )
      await addToBook(word, fallbackCached.phon, fallbackCached.pos ?? '', fallbackCached.def, docEg || fallbackCached.eg)
      return
    }
    pop.loading = false
    pop.failed = true
    pop.source = '查询失败'
    pop.def = err instanceof Error ? `查询失败：${err.message}（可在设置页检查 LLM 配置）` : '查询失败'
    adjustPopPosition(rect)
  }
}

async function addManualFallback(): Promise<void> {
  if (!pop.word) return
  await addToBook(pop.word, pop.phon === '—' ? '' : pop.phon, pop.pos, '', pop.eg)
  pop.failed = false
}

async function undoWord(): Promise<void> {
  const target = pop.wordId
    ? store.words.find((v) => v.id === pop.wordId)
    : findWordInCurrentDoc(pop.word)
  if (target) store.words = await window.electronAPI.wordsRemove(target.id)
  pop.show = false
  toast('已从单词本移除')
}

function closePop(): void {
  pop.show = false
}

function onPdfWordClick(token: ReaderTextToken, ev: MouseEvent): void {
  if (!token.isWord) return
  const sel = window.getSelection()
  if (sel && !sel.isCollapsed && sel.toString().trim()) return
  const target = ev.currentTarget as HTMLElement | null
  const rect = target?.getBoundingClientRect() ?? new DOMRect(ev.clientX, ev.clientY, 1, 1)
  const sentence = extractSentenceContaining(activePdfPair.value?.en ?? '', token.normalized)
  void lookupWord(token.normalized, rect, sentence)
}

const {
  askFloatOpen,
  askSelectionAnchor,
  selectionBar,
  suppressScrollHide,
  hideSelectionBar,
  onReaderMouseUp,
  onSelectionChange,
  openAskFromSelectionBar,
  lookupFromSelectionBar,
  openAskFromWordPop,
  openAskFromPdfBar,
  toggleAskFloatFromToolbar,
  cleanup: cleanupSelectionAsk
} = useReaderSelectionAsk({
  isPdf,
  pairs,
  activePdfPair,
  currentPdfPage,
  activeIdx,
  paneEn,
  pdfSingle,
  pdfEn,
  pdfZh,
  isWordPopOpen: () => pop.show,
  closeWordPop: closePop,
  lookupWord,
  paraOf
})

function openSettingsFromAsk(): void {
  askFloatOpen.value = false
  ui.activeView = 'settings'
}

function openVocabFromReader(): void {
  const bestBook = matchedWordbooks.value[0]
  ui.activeWordbookId = bestBook ? bestBook.id : ALL_WORDBOOK_ID
  ui.activeView = 'vocab'
}

function onGlobalKeyDown(e: KeyboardEvent): void {
  if (e.key === 'Escape' && !e.isComposing) {
    if (selectionBar.show) {
      selectionBar.show = false
      return
    }
    if (pop.show) {
      pop.show = false
      return
    }
    if (toolbarRef.value?.dismissOnEscape()) {
      return
    }
    if (askFloatOpen.value) {
      askFloatOpen.value = false
    }
  }
}

function onGlobalMouseDown(e: MouseEvent): void {
  const target = e.target as HTMLElement | null
  if (selectionBar.show && !target?.closest('.selection-bar')) {
    selectionBar.show = false
  }
  if (pop.show && !target?.closest('.word-pop') && !target?.closest('.pdf-word-token')) {
    pop.show = false
  }
  toolbarRef.value?.handleOutsideMouseDown(target)
}

function onEnDblClick(): void {
  const sel = window.getSelection()
  const text = sel ? sel.toString().trim() : ''
  if (text && /^[a-zA-Z'-]+$/.test(text) && sel!.rangeCount > 0) {
    void lookupWord(text, sel!.getRangeAt(0).getBoundingClientRect())
  }
}

function onEnForceDown(e: any): void {
  if (e.webkitForce >= 2) {
    const w = wordAtPoint(e.clientX, e.clientY)
    if (w) {
      window.getSelection()?.removeAllRanges()
      void lookupWord(w.word, w.rect)
    }
  }
}

/* ============ 翻译相关 ============ */
async function continueTranslate(): Promise<void> {
  if (!doc.value) return
  toast('继续翻译未完成段落…')
  await window.electronAPI.docsContinue(doc.value.id)
  const data = await window.electronAPI.docGet(doc.value.id)
  if (data) {
    doc.value = data
    pairs.value = data.pairs
  }
  await refreshDocs()
  toast(data?.translationStatus === 'done' ? '翻译完成' : (data?.translationError ?? '翻译未完成，可稍后续翻'))
}

async function retranslate(i: number): Promise<void> {
  if (!doc.value) return
  retranslating.value.add(i)
  try {
    const pair = await window.electronAPI.docsRetranslatePara({ id: doc.value.id, paraIdx: i })
    pairs.value[i] = pair
    if (doc.value) doc.value.translatedCount = pairs.value.filter((p) => p.zhStatus === 'done').length
    toast('已重新翻译本段')
  } catch (e) {
    toast(e instanceof Error ? e.message : '重译失败')
  } finally {
    retranslating.value.delete(i)
  }
}

function back(): void {
  ui.activeView = 'shelf'
}

async function toggleAssistant(): Promise<void> {
  showAssistant.value = !showAssistant.value
  if (showAssistant.value) {
    const sel = window.getSelection()?.toString().trim() ?? ''
    if (sel.length >= 6) quotedText.value = sel.slice(0, 600)
    if (doc.value?.id) {
      await setAssistantScope({ type: 'doc', docId: doc.value.id })
    }
    await nextTick()
    readerAssistant.value?.focusInput()
  }
}

function switchDocFromAssistant(docId: string): void {
  if (docId === ui.currentDocId) return
  ui.currentDocId = docId
  ui.activeView = 'reader'
}

onMounted(async () => {
  window.addEventListener('keydown', onGlobalKeyDown)
  window.addEventListener('mousedown', onGlobalMouseDown)
  window.addEventListener('mouseup', onReaderMouseUp)
  document.addEventListener('selectionchange', onSelectionChange)
  const id = ui.currentDocId
  if (!id) {
    ui.activeView = 'shelf'
    return
  }
  ui.lastDocId = id
  void setAssistantScope({ type: 'doc', docId: id }) // AI 助手绑定当前文档
  let data = await window.electronAPI.docGet(id)
  if (!data) {
    toast('文档不存在')
    ui.activeView = 'shelf'
    return
  }
  if (data.sourceFormat === 'pdf' && data.layoutVersion !== PDF_LAYOUT_VERSION) {
    toast('正在重建 PDF 文本框坐标…')
    data = await window.electronAPI.docsRebuildLayout(id)
    if (!data) {
      toast('PDF 版面重建失败')
      ui.activeView = 'shelf'
      return
    }
  }
  doc.value = data
  pairs.value = data.pairs
  profile.value = data.profile
  pct.value = data.pct
  viewMode.value = 'dual'

  const resumeIdx = Math.min(
    pairs.value.length - 1,
    data.lastParaIdx || Math.floor((data.pct / 100) * pairs.value.length)
  )
  for (const i of data.readMask ?? []) readSet.add(i)

  await nextTick()
  if (!isPdf.value && paneEn.value && paneZh.value) {
    bindSyncScroll(paneEn.value, paneZh.value)
    bindSyncScroll(paneZh.value, paneEn.value)
    paneEn.value.addEventListener('mouseup', onEnMouseUp)
    paneEn.value.addEventListener('dblclick', onEnDblClick)
    paneEn.value.addEventListener('webkitmouseforcedown', onEnForceDown as EventListener)
    paneZh.value.addEventListener('click', (e) => {
      const sent = sentOf(e.target as HTMLElement)
      if (sent && sent.dataset.s !== undefined) {
        const p = paraOf(sent)
        if (p) linkPara(Number(p.dataset.p), Number(sent.dataset.s))
        return
      }
      const p = paraOf(e.target as HTMLElement)
      if (p) linkPara(Number(p.dataset.p))
    })
  }

  if (paneEn.value) {
    const el = paneEn.value.querySelector<HTMLElement>(`.para[data-p="${resumeIdx}"]`)
    if (el) paneEn.value.scrollTop = Math.max(0, el.offsetTop + (data.offsetRatio ?? 0) * el.offsetHeight - paneEn.value.clientHeight * 0.5)
    updateProgress()
    toast(`已恢复上次阅读位置（第 ${resumeIdx + 1} / ${pairs.value.length} 段）`)
  }
})

onBeforeUnmount(() => {
  cleanupSelectionAsk()
  window.removeEventListener('keydown', onGlobalKeyDown)
  window.removeEventListener('mousedown', onGlobalMouseDown)
  window.removeEventListener('mouseup', onReaderMouseUp)
  document.removeEventListener('selectionchange', onSelectionChange)
  pdfSyncCleanups.splice(0).forEach((cleanup) => cleanup())
})
</script>

<template>
  <div class="reader-view" @scroll.capture="hideSelectionBar">
    <div class="reader-body">
      <ReaderToolbar
        ref="toolbarRef"
        :doc-name="doc?.name ?? '—'"
        :domain="profile?.domain ?? ''"
        :translated-count="doc?.translatedCount ?? 0"
        :pairs-count="doc?.pairsCount ?? 0"
        :pct="pct"
        :is-pdf="isPdf"
        :can-inplace="canInplace"
        :view-mode="viewMode"
        :show-assistant="showAssistant"
        :ask-float-open="askFloatOpen"
        :vocab-label="vocabLabel"
        :doc-word-count="currentDocWordSet.size"
        :total-word-count="store.words.length"
        @back="back"
        @continue-translate="continueTranslate"
        @update:view-mode="viewMode = $event"
        @toggle-assistant="toggleAssistant"
        @quick-lookup="lookupWord($event.word, $event.rect)"
        @toggle-ask="toggleAskFloatFromToolbar"
        @open-vocab="openVocabFromReader"
      />

      <!-- 翻译中断提示（仅异常时出现） -->
      <div v-if="doc?.translationError && doc.translatedCount < doc.pairsCount" class="translation-warning">
        <AppIcon name="alert" :size="14" />
        <span>{{ doc.translationError }}</span>
        <button class="mini-btn" @click="continueTranslate">继续翻译 →</button>
      </div>

      <div class="reader-content">
        <!-- PDF 单栏（原位译文 / 原版 PDF） -->
        <div v-if="canInplace && viewMode !== 'dual' && doc" class="inplace-wrap">
          <PdfInplace
            ref="pdfSingle"
            :key="doc.id + viewMode"
            :doc="doc"
            :mode="viewMode === 'inplace' ? 'zh' : 'orig'"
            :active-pair-id="activePdfPairId"
            @page-visible="currentPdfPage = $event"
            @pair-select="activePdfPairId = $event"
          />
        </div>

        <!-- PDF 左右双栏 -->
        <div v-if="viewMode === 'dual' && isPdf && doc" class="pdf-dual">
          <div class="pdf-pane">
            <PdfInplace
              ref="pdfEn"
              :doc="doc"
              mode="orig"
              :active-pair-id="activePdfPairId"
              @page-visible="currentPdfPage = $event"
              @pair-select="activePdfPairId = $event"
            />
          </div>
          <div class="pdf-pane">
            <PdfInplace
              ref="pdfZh"
              :doc="doc"
              mode="zh"
              :active-pair-id="activePdfPairId"
              @page-visible="currentPdfPage = $event"
              @pair-select="activePdfPairId = $event"
            />
          </div>
        </div>

        <!-- 文本双栏精读画布（EPUB / MD / TXT） -->
        <div v-else-if="viewMode === 'dual'" class="panes">
          <div ref="paneEn" class="pane pane-en" lang="en">
            <div class="pane-measure">
              <div class="pane-kicker">ORIGINAL · ENGLISH</div>
              <div
                v-for="(pair, i) in pairs"
                :key="'en' + i"
                :data-p="i"
                class="para"
                :class="{ active: i === activeIdx && i !== linkedIdx, linked: i === linkedIdx && linkedSent < 0 }"
              >
                <template v-if="pair.sentences && pair.sentences.length">
                  <span
                    v-for="(s, j) in pair.sentences"
                    :key="j"
                    class="sent"
                    :data-s="j"
                    :class="{ 'sent-linked': i === linkedIdx && j === linkedSent }"
                    >{{ s.en }}</span
                  >
                </template>
                <template v-else>{{ pair.en }}</template>
                <button
                  v-if="pair.en.trim()"
                  type="button"
                  class="retranslate"
                  title="重新翻译本段"
                  @click.stop="retranslate(i)"
                >
                  <AppIcon name="refresh" :size="12" :class="{ spinning: retranslating.has(i) }" />
                </button>
              </div>
            </div>
          </div>

          <div ref="paneZh" class="pane pane-zh" lang="zh-CN">
            <div class="pane-measure">
              <div class="pane-kicker">译文 · CHINESE</div>
              <div
                v-for="(pair, i) in pairs"
                :key="'zh' + i"
                :data-p="i"
                class="para"
                :class="{
                  active: i === activeIdx && i !== linkedIdx,
                  linked: i === linkedIdx && linkedSent < 0,
                  pending: pair.zhStatus === 'pending'
                }"
              >
                <template v-if="pair.sentences && pair.sentences.length">
                  <span
                    v-for="(s, j) in pair.sentences"
                    :key="j"
                    class="sent"
                    :data-s="j"
                    :class="{ 'sent-linked': i === linkedIdx && j === linkedSent }"
                    >{{ s.zh }}</span
                  >
                </template>
                <template v-else>{{ pair.zh || (pair.en.trim() ? '（待翻译）' : '') }}</template>
              </div>
            </div>
          </div>
        </div>

        <AssistantPanel
          v-if="showAssistant"
          ref="readerAssistant"
          class="reader-assistant"
          closable
          :quoted-text="quotedText"
          @close="showAssistant = false"
          @clear-quote="quotedText = ''"
          @open-doc="switchDocFromAssistant"
        />
      </div>

      <ReaderPdfWordTray
        v-if="isPdf && activePdfPair && pdfWordTokens.length > 0"
        :tokens="pdfWordTokens"
        :saved-words="currentDocWordSet"
        :folder-path="currentFolderPath"
        @word-click="onPdfWordClick($event.token, $event.event)"
        @ask-para="openAskFromPdfBar"
        @close="activePdfPairId = ''"
      />
    </div>

    <ReaderSelectionBar
      :show="selectionBar.show"
      :x="selectionBar.x"
      :y="selectionBar.y"
      :below="selectionBar.below"
      :single-word="selectionBar.singleWord"
      @ask="openAskFromSelectionBar"
      @lookup="lookupFromSelectionBar"
    />

    <SelectionAskFloat
      v-if="doc"
      :open="askFloatOpen"
      :doc="doc"
      :selection="askSelectionAnchor"
      @close="askFloatOpen = false"
      @open-settings="openSettingsFromAsk"
    />

    <ReaderWordPopover
      :pop="pop"
      @close="closePop"
      @undo="undoWord"
      @manual-add="addManualFallback"
      @ask="openAskFromWordPop(pop.word, pop.x, pop.y)"
    />
  </div>
</template>

<style scoped>
.reader-view {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  background: var(--bg-reader);
}

/* Error Notice */
.translation-warning {
  display: flex;
  align-items: center;
  gap: 8px;
  background: var(--amber-soft);
  border-bottom: 1px solid var(--amber-border);
  color: var(--amber);
  font-size: var(--text-sm);
  line-height: var(--leading-snug);
  padding: 8px 18px;
  flex-shrink: 0;
}

/* ===== PDF Canvases ===== */
.inplace-wrap {
  flex: 1;
  min-height: 0;
}

.pdf-dual {
  flex: 1;
  min-width: 0;
  min-height: 0;
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 1px;
  background: var(--border-subtle);
}

.pdf-pane {
  min-width: 0;
  min-height: 0;
  background: var(--bg-pdf-desk);
}

/* ===== Dual-Pane Editorial Text Spread ===== */
.reader-body {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
}

.reader-content {
  flex: 1;
  min-height: 0;
  display: flex;
}

.reader-assistant {
  height: 100%;
}

.panes {
  flex: 1;
  min-width: 0;
  min-height: 0;
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 1px;
  background: var(--border-subtle);
}

.pane {
  position: relative;
  overflow-y: auto;
  padding: 36px 40px 58vh;
}

.pane-measure {
  max-width: 650px;
  margin: 0 auto;
}

.pane-kicker {
  font-family: var(--font-mono);
  font-size: var(--text-2xs);
  font-weight: var(--weight-medium);
  letter-spacing: var(--tracking-wider);
  color: var(--ink-faint);
  padding: 0 16px 16px;
  margin-bottom: 10px;
  border-bottom: 1px solid var(--border-subtle);
  user-select: none;
}

.pane-en {
  background: var(--bg-reader);
  font-family: var(--reader-en-font);
  font-size: var(--reader-en-size);
  line-height: var(--reader-en-leading);
  text-wrap: pretty;
  color: var(--ink-primary);
}

.pane-zh {
  background: var(--bg-reader-alt);
  font-family: var(--reader-zh-font);
  font-size: var(--reader-zh-size);
  line-height: var(--reader-zh-leading);
  letter-spacing: var(--reader-zh-tracking);
  hanging-punctuation: allow-end;
  line-break: strict;
  color: var(--ink-primary);
}

.para {
  position: relative;
  padding: 12px 18px;
  border-radius: 9px;
  transition: background 0.24s var(--ease-out), box-shadow 0.24s var(--ease-out);
  margin-bottom: 10px;
}

.para.active {
  background: var(--para-active-bg);
  box-shadow: inset 2.5px 0 0 var(--para-active-bar);
}

.para.linked {
  background: var(--para-linked-bg);
  box-shadow: inset 2.5px 0 0 var(--accent);
}

.para.pending {
  color: var(--ink-muted);
  font-style: italic;
}

.sent {
  border-radius: 4px;
  padding: 1px 0;
  transition: background 0.18s var(--ease-out), box-shadow 0.18s var(--ease-out);
}

.sent.sent-linked {
  background: var(--para-linked-bg);
  box-shadow: inset 0 -1.5px 0 var(--para-linked-border);
}

.retranslate {
  position: absolute;
  right: 8px;
  top: 8px;
  opacity: 0;
  pointer-events: none;
  border: 1px solid var(--border-subtle);
  background: var(--bg-elevated);
  color: var(--ink-muted);
  width: 26px;
  height: 26px;
  border-radius: 7px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  box-shadow: var(--shadow-xs);
  transition: opacity 0.16s, color 0.16s, border-color 0.16s, background 0.16s;
}

.para:hover .retranslate,
.retranslate:focus-visible {
  opacity: 1;
  pointer-events: auto;
}

.retranslate:hover {
  color: var(--accent-ink);
  border-color: var(--accent-ring);
  background: var(--accent-soft);
}

.spinning {
  animation: spin 0.8s linear infinite;
}
</style>
