import { reactive, ref, type ComputedRef, type Ref } from 'vue'
import type { SelectionAskContextInput } from '@shared/ipc'
import { normalizeSelectedText } from '@shared/selectionAsk'
import type { ParaPair } from '@shared/types'
import type { ReaderSelectionAnchor } from '@renderer/components/SelectionAskFloat.vue'

export interface PdfPaneHandle {
  getHost: () => HTMLElement | null
  getPageText: (pageNum: number) => string
}

interface UseReaderSelectionAskOptions {
  isPdf: ComputedRef<boolean>
  pairs: Ref<ParaPair[]>
  activePdfPair: ComputedRef<ParaPair | null>
  currentPdfPage: Ref<number>
  activeIdx: Ref<number>
  paneEn: Ref<HTMLElement | null>
  pdfSingle: Ref<PdfPaneHandle | null>
  pdfEn: Ref<PdfPaneHandle | null>
  pdfZh: Ref<PdfPaneHandle | null>
  isWordPopOpen: () => boolean
  closeWordPop: () => void
  lookupWord: (rawWord: string, rect: DOMRect, explicitSentence?: string) => Promise<void>
  paraOf: (node: Node | null) => HTMLElement | null
}

/** 阅读器划词选中气泡与「划词问 AI」悬浮窗上下文采集逻辑 */
export function useReaderSelectionAsk(opts: UseReaderSelectionAskOptions) {
  const askFloatOpen = ref(false)
  const askSelectionAnchor = ref<ReaderSelectionAnchor | null>(null)
  let askSeq = 0
  let selectionInspectTimer: ReturnType<typeof setTimeout> | null = null
  let suppressScrollHideUntil = 0

  const selectionBar = reactive({
    show: false,
    x: 0,
    y: 0,
    below: false,
    singleWord: '',
    pendingContext: null as Omit<SelectionAskContextInput, 'docId'> | null,
    anchorRect: null as { left: number; top: number; right: number; bottom: number } | null
  })

  function suppressScrollHide(ms = 220): void {
    suppressScrollHideUntil = Date.now() + ms
  }

  function getPdfPageFallbackText(startPage: number, endPage = startPage): string {
    const parts: string[] = []
    for (let p = startPage; p <= endPage; p++) {
      const text =
        opts.pdfEn.value?.getPageText(p) ||
        opts.pdfSingle.value?.getPageText(p) ||
        opts.pdfZh.value?.getPageText(p) ||
        ''
      if (text) {
        parts.push(startPage === endPage ? text : `--- 第 ${p} 页 ---\n${text}`)
      }
    }
    return parts.join('\n\n')
  }

  function collectVisibleParaIndices(pane: HTMLElement | null): number[] {
    if (!pane) return []
    const top = pane.scrollTop
    const bottom = top + pane.clientHeight
    const indices: number[] = []
    pane.querySelectorAll<HTMLElement>('.para').forEach((el) => {
      if (el.offsetTop + el.offsetHeight > top && el.offsetTop < bottom) {
        const idx = Number(el.dataset.p)
        if (Number.isInteger(idx)) indices.push(idx)
      }
    })
    return indices
  }

  function captureReaderSelection(): {
    context: Omit<SelectionAskContextInput, 'docId'>
    rect: { left: number; top: number; right: number; bottom: number }
  } | null {
    const sel = window.getSelection()
    if (!sel || sel.isCollapsed || sel.rangeCount === 0) return null
    const selectedText = normalizeSelectedText(sel.toString())
    if (!selectedText) return null

    const range = sel.getRangeAt(0)
    const startNode = range.startContainer
    const endNode = range.endContainer
    const startEl = startNode.nodeType === 3 ? startNode.parentElement : (startNode as HTMLElement | null)
    const endEl = endNode.nodeType === 3 ? endNode.parentElement : (endNode as HTMLElement | null)
    if (!startEl) return null

    const rawRect = range.getBoundingClientRect()
    const rectObj =
      rawRect.width > 0 || rawRect.height > 0
        ? rawRect
        : (range.getClientRects()[0] ?? null)
    if (!rectObj) return null
    const rect = {
      left: rectObj.left,
      top: rectObj.top,
      right: rectObj.right,
      bottom: rectObj.bottom
    }

    // 1) PDF 原文页或译文页划词
    const startPageEl = startEl.closest<HTMLElement>('.pdf-page')
    if (startPageEl) {
      const p1 = Number(startPageEl.dataset.page) || opts.currentPdfPage.value || 1
      const endPageEl = endEl?.closest<HTMLElement>('.pdf-page')
      const p2 = endPageEl ? Number(endPageEl.dataset.page) || p1 : p1
      const pageNumber = Math.min(p1, p2)
      const endPageNumber = Math.max(p1, p2)
      const sourceSide: 'en' | 'zh' = startPageEl.dataset.pdfMode === 'zh' ? 'zh' : 'en'
      const pairHolder = startEl.closest<HTMLElement>('[data-pair-id]')
      const pairId = pairHolder?.dataset.pairId
      const paraIdx = pairId ? opts.pairs.value.findIndex((p) => p.id === pairId) : -1
      const fallbackPageText = getPdfPageFallbackText(pageNumber, endPageNumber)
      return {
        context: {
          selectedText,
          sourceSide,
          pageNumber,
          ...(endPageNumber !== pageNumber ? { endPageNumber } : {}),
          ...(paraIdx >= 0 ? { paraIdx } : {}),
          ...(fallbackPageText ? { fallbackPageText } : {})
        },
        rect
      }
    }

    // 2) PDF 底部选段取词条内拖选
    if (startEl.closest('.pdf-word-text')) {
      const pair = opts.activePdfPair.value
      const pageNumber = pair?.bbox?.page ?? opts.currentPdfPage.value
      const paraIdx = pair ? opts.pairs.value.findIndex((p) => p.id === pair.id) : -1
      const fallbackPageText = pageNumber ? getPdfPageFallbackText(pageNumber) : ''
      return {
        context: {
          selectedText,
          sourceSide: 'en',
          ...(pageNumber ? { pageNumber } : {}),
          ...(paraIdx >= 0 ? { paraIdx } : {}),
          ...(fallbackPageText ? { fallbackPageText } : {})
        },
        rect
      }
    }

    // 3) 非 PDF 双栏阅读（英文左栏 / 中文右栏）
    const paneEl = startEl.closest<HTMLElement>('.pane')
    if (paneEl) {
      const sourceSide: 'en' | 'zh' = paneEl.classList.contains('pane-zh') ? 'zh' : 'en'
      const paraEl = startEl.closest<HTMLElement>('.para') ?? opts.paraOf(sel.anchorNode)
      const paraIdx =
        paraEl && paraEl.dataset.p !== undefined ? Number(paraEl.dataset.p) : opts.activeIdx.value
      const visibleParaIndices = collectVisibleParaIndices(paneEl)
      return {
        context: {
          selectedText,
          sourceSide,
          ...(paraIdx >= 0 ? { paraIdx } : {}),
          ...(visibleParaIndices.length > 0 ? { visibleParaIndices } : {})
        },
        rect
      }
    }

    return null
  }

  function hideSelectionBar(): void {
    if (!selectionBar.show) return
    if (Date.now() < suppressScrollHideUntil) return
    selectionBar.show = false
  }

  function inspectReaderSelection(): void {
    if (opts.isWordPopOpen()) {
      selectionBar.show = false
      return
    }
    const captured = captureReaderSelection()
    if (!captured) {
      selectionBar.show = false
      return
    }
    const { context, rect } = captured
    const singleWord = /^[a-zA-Z]+(?:['’-][a-zA-Z]+)*$/.test(context.selectedText)
      ? context.selectedText.replace(/’/g, "'")
      : ''
    const estimatedHalfW = singleWord ? 90 : 52
    const centerX = rect.left + (rect.right - rect.left) / 2
    const below = rect.top < 110
    selectionBar.x = Math.min(Math.max(estimatedHalfW + 10, centerX), Math.max(estimatedHalfW + 10, window.innerWidth - estimatedHalfW - 10))
    selectionBar.y = below ? Math.min(window.innerHeight - 48, rect.bottom + 10) : Math.max(60, rect.top - 10)
    selectionBar.below = below
    selectionBar.singleWord = singleWord
    selectionBar.pendingContext = context
    selectionBar.anchorRect = rect
    selectionBar.show = true
  }

  function onReaderMouseUp(e: MouseEvent): void {
    const target = e.target as HTMLElement | null
    if (
      target?.closest('.selection-bar') ||
      target?.closest('.word-pop') ||
      target?.closest('.ask-float') ||
      target?.closest('.reader-top')
    ) {
      return
    }
    if (selectionInspectTimer) clearTimeout(selectionInspectTimer)
    selectionInspectTimer = setTimeout(() => {
      selectionInspectTimer = null
      inspectReaderSelection()
    }, 24)
  }

  function onSelectionChange(): void {
    if (!selectionBar.show) return
    const sel = window.getSelection()
    if (!sel || sel.isCollapsed || !sel.toString().trim()) {
      selectionBar.show = false
    }
  }

  function openSelectionAsk(
    context: Omit<SelectionAskContextInput, 'docId'>,
    anchorRect?: { left: number; top: number; right: number; bottom: number }
  ): void {
    selectionBar.show = false
    opts.closeWordPop()
    askSelectionAnchor.value = {
      seq: ++askSeq,
      context,
      anchorRect
    }
    askFloatOpen.value = true
  }

  function openAskFromSelectionBar(): void {
    if (!selectionBar.pendingContext) return
    openSelectionAsk({ ...selectionBar.pendingContext }, selectionBar.anchorRect ?? undefined)
  }

  function lookupFromSelectionBar(): void {
    if (!selectionBar.singleWord || !selectionBar.anchorRect) return
    const r = selectionBar.anchorRect
    const word = selectionBar.singleWord
    selectionBar.show = false
    void opts.lookupWord(word, new DOMRect(r.left, r.top, Math.max(1, r.right - r.left), Math.max(1, r.bottom - r.top)))
  }

  function openAskFromWordPop(rawWord: string, x: number, y: number): void {
    const word = rawWord.trim()
    if (!word) return
    const rect = { left: x, top: y, right: x + 300, bottom: y + 120 }
    if (opts.isPdf.value) {
      const pageNumber = opts.activePdfPair.value?.bbox?.page ?? opts.currentPdfPage.value
      const paraIdx = opts.activePdfPair.value
        ? opts.pairs.value.findIndex((p) => p.id === opts.activePdfPair.value!.id)
        : -1
      const fallbackPageText = pageNumber ? getPdfPageFallbackText(pageNumber) : ''
      openSelectionAsk(
        {
          selectedText: word,
          sourceSide: 'en',
          ...(pageNumber ? { pageNumber } : {}),
          ...(paraIdx >= 0 ? { paraIdx } : {}),
          ...(fallbackPageText ? { fallbackPageText } : {})
        },
        rect
      )
      return
    }
    const visibleParaIndices = collectVisibleParaIndices(opts.paneEn.value)
    openSelectionAsk(
      {
        selectedText: word,
        sourceSide: 'en',
        ...(opts.activeIdx.value >= 0 ? { paraIdx: opts.activeIdx.value } : {}),
        ...(visibleParaIndices.length > 0 ? { visibleParaIndices } : {})
      },
      rect
    )
  }

  function openAskFromPdfBar(): void {
    const pair = opts.activePdfPair.value
    if (!pair) return
    const pageNumber = pair.bbox?.page ?? opts.currentPdfPage.value
    const paraIdx = opts.pairs.value.findIndex((p) => p.id === pair.id)
    const fallbackPageText = pageNumber ? getPdfPageFallbackText(pageNumber) : ''
    openSelectionAsk({
      selectedText: pair.en,
      sourceSide: 'en',
      ...(pageNumber ? { pageNumber } : {}),
      ...(paraIdx >= 0 ? { paraIdx } : {}),
      ...(fallbackPageText ? { fallbackPageText } : {})
    })
  }

  function getVisiblePdfPage(): number {
    const host = opts.pdfEn.value?.getHost() ?? opts.pdfSingle.value?.getHost() ?? opts.pdfZh.value?.getHost()
    if (!host) return opts.currentPdfPage.value || 1
    const hostRect = host.getBoundingClientRect()
    const midY = hostRect.top + hostRect.height * 0.5
    let bestPage = opts.currentPdfPage.value || 1
    let bestDist = Infinity
    host.querySelectorAll<HTMLElement>('.pdf-page').forEach((el) => {
      const r = el.getBoundingClientRect()
      const pageNum = Number(el.dataset.page)
      if (!Number.isInteger(pageNum) || pageNum <= 0) return
      if (r.top <= midY && r.bottom >= midY) {
        bestPage = pageNum
        bestDist = 0
        return
      }
      const dist = Math.min(Math.abs(r.top - midY), Math.abs(r.bottom - midY))
      if (dist < bestDist) {
        bestDist = dist
        bestPage = pageNum
      }
    })
    return bestPage
  }

  function toggleAskFloatFromToolbar(): void {
    const captured = captureReaderSelection()
    if (captured) {
      openSelectionAsk(captured.context, captured.rect)
      return
    }
    if (askFloatOpen.value) {
      askFloatOpen.value = false
      return
    }
    if (!askSelectionAnchor.value) {
      if (opts.isPdf.value) {
        const pageNumber = opts.activePdfPair.value?.bbox?.page ?? getVisiblePdfPage()
        const fallbackPageText = pageNumber ? getPdfPageFallbackText(pageNumber) : ''
        askSelectionAnchor.value = {
          seq: ++askSeq,
          context: {
            selectedText: '',
            sourceSide: 'en',
            ...(pageNumber ? { pageNumber } : {}),
            ...(fallbackPageText ? { fallbackPageText } : {})
          }
        }
      } else {
        const visibleParaIndices = collectVisibleParaIndices(opts.paneEn.value)
        askSelectionAnchor.value = {
          seq: ++askSeq,
          context: {
            selectedText: '',
            sourceSide: 'en',
            ...(opts.activeIdx.value >= 0 ? { paraIdx: opts.activeIdx.value } : {}),
            ...(visibleParaIndices.length > 0 ? { visibleParaIndices } : {})
          }
        }
      }
    }
    askFloatOpen.value = true
  }

  function cleanup(): void {
    if (selectionInspectTimer) clearTimeout(selectionInspectTimer)
  }

  return {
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
    cleanup
  }
}
