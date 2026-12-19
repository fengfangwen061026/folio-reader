import { readFileSync } from 'node:fs'
import { basename } from 'node:path'
import type { BBox, LayoutType, ParaPair } from '@shared/types'
import { extractOcrLines, type OcrLine } from './ocr'

type PdfjsModule = typeof import('pdfjs-dist/legacy/build/pdf.mjs')

let pdfjsPromise: Promise<PdfjsModule> | null = null

function getPdfjs(): Promise<PdfjsModule> {
  if (!pdfjsPromise) {
    pdfjsPromise = import('pdfjs-dist/legacy/build/pdf.mjs')
  }
  return pdfjsPromise
}

/* ============ 数据结构 ============ */
/** 文本片段：pdfjs 的一个 text item（单位 pt，PDF 坐标系，原点左下，y 向上） */
interface Frag {
  text: string
  x: number
  y: number // 基线
  width: number
  height: number
  fontName: string
  fontSize: number
  page: number
}

interface PdfLine {
  frags: Frag[]
  bbox: BBox
  text: string
  fontSize: number
  column: number
}

interface PdfParagraph {
  lines: PdfLine[]
  bbox: BBox
  layoutType: LayoutType
  text: string
  fontSize: number
  origin?: 'text' | 'ocr'
}

interface PageData {
  page: number
  width: number
  height: number
  frags: Frag[]
  hasImage: boolean
}

/* ============ 提取 ============ */
async function loadPages(buffer: Buffer): Promise<PageData[]> {
  const pdfjs = await getPdfjs()
  if (!(globalThis as { pdfjsWorker?: unknown }).pdfjsWorker) {
    try {
      ;(globalThis as { pdfjsWorker?: unknown }).pdfjsWorker = await import('pdfjs-dist/legacy/build/pdf.worker.mjs')
    } catch {
      // ignore
    }
  }
  const pdf = await pdfjs.getDocument({ data: new Uint8Array(buffer), isEvalSupported: false }).promise
  const pages: PageData[] = []
  for (let n = 1; n <= pdf.numPages; n++) {
    const page = await pdf.getPage(n)
    const content = await page.getTextContent()
    const viewX = page.view[0]
    const viewY = page.view[1]
    const frags: Frag[] = []
    for (const raw of content.items) {
      const it = raw as { str?: string; transform?: number[]; width?: number; height?: number; fontName?: string }
      if (!it.str || !it.str.trim() || !it.transform) continue
      const fontSize = Math.hypot(it.transform[2], it.transform[3])
      // 非水平文字（竖排水印、页边注）不参与正文分析
      if (Math.abs(it.transform[1]) > Math.abs(it.transform[0]) * 0.3) continue
      frags.push({
        text: it.str,
        // Normalize crop-box offsets so renderer coordinates always start at
        // the top-left/left-bottom corner of the visible PDF page.
        x: it.transform[4] - viewX,
        y: it.transform[5] - viewY,
        width: it.width ?? 0,
        height: it.height || fontSize,
        fontName: it.fontName ?? '',
        fontSize,
        page: n
      })
    }
    let hasImage = false
    try {
      const operatorList = await page.getOperatorList()
      const ops = pdfjs.OPS as Record<string, number>
      const imageOps = new Set([
        ops.paintImageMaskXObject,
        ops.paintImageMaskXObjectRepeat,
        ops.paintImageXObject,
        ops.paintInlineImageXObject,
        ops.paintSolidColorImageMask
      ])
      hasImage = operatorList.fnArray.some((fn) => imageOps.has(fn))
    } catch {
      // Text extraction remains useful even when operator inspection is unavailable.
    }
    pages.push({ page: n, width: page.view[2] - page.view[0], height: page.view[3] - page.view[1], frags, hasImage })
  }
  await pdf.destroy()
  return pages
}

function median(xs: number[], fallback: number): number {
  if (xs.length === 0) return fallback
  const s = [...xs].sort((a, b) => a - b)
  return s[Math.floor(s.length / 2)]
}

/** Slides use several independent text boxes on the same baseline. */
function isSlidePage(page: PageData): boolean {
  if (page.height <= 0 || page.width / page.height < 1.25 || page.frags.length > 600) return false
  if (page.frags.length === 0) return true
  return median(page.frags.map((f) => f.fontSize), 10) >= 14
}

function calcBBox(frags: Frag[]): BBox {
  const x = Math.min(...frags.map((f) => f.x))
  // pdfjs 给的 y 是基线：向下补字体下沉量（g/p/y 的尾巴），否则译文白底盖不住原文
  const y = Math.min(...frags.map((f) => f.y - f.fontSize * 0.25))
  const x2 = Math.max(...frags.map((f) => f.x + f.width))
  const y2 = Math.max(...frags.map((f) => f.y + f.height))
  return { x, y, width: x2 - x, height: y2 - y, page: frags[0].page }
}

/* ============ 分栏（按 x 空白带检测，支持单栏/双栏） ============ */
/**
 * 返回各栏的 x 分界线（升序）。单栏返回 []。
 * 思路：把片段先按基线粗分成"行"，统计页面中部每个 x 位置上"不被任何行覆盖"的行占比。
 * 双栏论文里绝大多数正文行在栏间沟里是空的；标题/页眉等少数居中行不影响判断。
 */
export function detectColumnSplits(frags: Frag[], pageWidth: number): number[] {
  if (frags.length < 30) return []
  // 粗分行：基线相近的片段（不分栏）
  const sorted = [...frags].sort((a, b) => b.y - a.y)
  const rows: Frag[][] = []
  for (const f of sorted) {
    const last = rows[rows.length - 1]
    if (last && Math.abs(last[0].y - f.y) <= f.fontSize * 0.45) last.push(f)
    else rows.push([f])
  }
  // 只看"像正文"的行：总宽度超过页宽 35%（排除孤立短行）
  const wide = rows.filter((r) => {
    const x1 = Math.min(...r.map((f) => f.x))
    const x2 = Math.max(...r.map((f) => f.x + f.width))
    return x2 - x1 > pageWidth * 0.35
  })
  if (wide.length < 8) return []

  const step = 2
  const lo = Math.floor((pageWidth * 0.3) / step)
  const hi = Math.floor((pageWidth * 0.7) / step)
  const emptyRows = new Array(hi - lo + 1).fill(0)
  for (const r of wide) {
    for (let i = lo; i <= hi; i++) {
      const x = i * step
      // 该行在 x 处是否有字（容差 1pt）
      const covered = r.some((f) => f.x - 1 <= x && x <= f.x + f.width + 1)
      if (!covered) emptyRows[i - lo]++
    }
  }
  // 沟：≥ 65% 的宽行在此处为空的连续区间；取最宽的一段
  const need = wide.length * 0.65
  let best: { s: number; e: number } | null = null
  let cur: number | null = null
  for (let i = 0; i <= hi - lo; i++) {
    if (emptyRows[i] >= need) {
      if (cur === null) cur = i
    } else if (cur !== null) {
      if (!best || i - cur > best.e - best.s) best = { s: cur, e: i }
      cur = null
    }
  }
  if (cur !== null && (!best || hi - lo + 1 - cur > best.e - best.s)) best = { s: cur, e: hi - lo + 1 }
  if (!best || (best.e - best.s) * step < 8) return []

  const mid = (lo + (best.s + best.e) / 2) * step
  const left = frags.filter((f) => f.x + f.width <= mid + 1).length
  const right = frags.filter((f) => f.x >= mid - 1).length
  if (left < 10 || right < 10) return []
  return [mid]
}

/* ============ 分行：同一栏内，基线接近的片段合为一行 ============ */
export function buildLines(page: PageData): PdfLine[] {
  const splits = detectColumnSplits(page.frags, page.width)
  const gutter = splits[0]
  const slide = isSlidePage(page)

  // 先按基线把整页粗分成行，再逐行决定：通栏（有片段跨过栏间沟）或在沟处切成左右两半。
  // 逐片段判断会把同一行里的 "[CLS]" 之类行内片段分到别的栏，导致段落被拆碎。
  const groups = new Map<number, Frag[]>()
  const push = (c: number, f: Frag): void => {
    if (!groups.has(c)) groups.set(c, [])
    groups.get(c)!.push(f)
  }
  const rows: Frag[][] = []
  for (const f of [...page.frags].sort((a, b) => b.y - a.y)) {
    const last = rows[rows.length - 1]
    if (last && Math.abs(last[0].y - f.y) <= Math.max(last[0].fontSize, f.fontSize) * 0.45) last.push(f)
    else rows.push([f])
  }
  let prevSpan: { x: number; y: number; size: number } | null = null
  for (const row of rows) {
    if (gutter === undefined) {
      row.forEach((f) => push(0, f))
      continue
    }
    const x1 = Math.min(...row.map((f) => f.x))
    const crosses = row.some((f) => f.x < gutter - 2 && f.x + f.width > gutter + 2)
    // 通栏段落的末行往往很短、不跨栏沟：紧接在通栏行下方且左对齐 → 仍属通栏
    const tailOfSpan =
      !crosses &&
      prevSpan !== null &&
      Math.abs(x1 - prevSpan.x) < 3 &&
      prevSpan.y - row[0].y < prevSpan.size * 1.6 &&
      row.every((f) => f.x + f.width < gutter)
    if (crosses || tailOfSpan) {
      row.forEach((f) => push(-1, f))
      prevSpan = { x: x1, y: row[0].y, size: row[0].fontSize }
    } else {
      row.forEach((f) => push(f.x + f.width / 2 < gutter ? 0 : 1, f))
      prevSpan = null
    }
  }

  const lines: PdfLine[] = []
  for (const [column, frags] of groups) {
    // 先按基线从上到下，再按 x
    const sorted = [...frags].sort((a, b) => b.y - a.y || a.x - b.x)
    let cur: Frag[] = []
    let curY = 0
    let curSize = 0
    const flush = (): void => {
      if (cur.length === 0) return
      cur.sort((a, b) => a.x - b.x)
      const runs: Frag[][] = []
      let run: Frag[] = []
      for (const f of cur) {
        const prev = run[run.length - 1]
        const gap = prev ? f.x - (prev.x + prev.width) : 0
        // On a slide, a large horizontal gap means a new text box (for
        // example G2 and Mitosis), not a word space inside one paragraph.
        if (slide && prev && gap > Math.max(prev.fontSize, f.fontSize) * 1.5) {
          runs.push(run)
          run = []
        }
        run.push(f)
      }
      if (run.length > 0) runs.push(run)
      for (const fragments of runs) {
        let text = ''
        for (let i = 0; i < fragments.length; i++) {
          const f = fragments[i]
          if (i > 0) {
            const prev = fragments[i - 1]
            const gap = f.x - (prev.x + prev.width)
            if (gap > Math.max(prev.fontSize, f.fontSize) * 0.15 && !/\s$/.test(text) && !/^\s/.test(f.text)) text += ' '
          }
          text += f.text
        }
        lines.push({
          frags: fragments,
          bbox: calcBBox(fragments),
          text: text.replace(/\s+/g, ' ').trim(),
          fontSize: median(fragments.map((f) => f.fontSize), 10),
          column
        })
      }
      cur = []
    }
    for (const f of sorted) {
      // 同一行：基线差小于 0.45×字号（容纳上下标），否则开新行
      if (cur.length > 0 && Math.abs(f.y - curY) > Math.max(curSize, f.fontSize) * 0.45) flush()
      if (cur.length === 0) {
        curY = f.y
        curSize = f.fontSize
      }
      cur.push(f)
    }
    flush()
  }

  if (slide) {
    // Keep visual top-to-bottom order for slide text while using x-bands only
    // to prevent independent boxes from being merged into one paragraph.
    const band = Math.max(40, median(page.frags.map((f) => f.fontSize), 18) * 2.5)
    lines.forEach((line) => { line.column = Math.floor(line.bbox.x / band) })
    // Group by x-band first so each independent slide column is contiguous;
    // groupLinesIntoParagraphs can then join only lines from one visual block.
    return lines.sort((a, b) => a.column - b.column || b.bbox.y - a.bbox.y)
  }

  // 阅读顺序：通栏(-1)按位置穿插；其余按栏号。这里统一按 (栏号, y 降序) 排；通栏行用 y 与各栏交织
  return orderLines(lines, splits.length > 0)
}

function orderLines(lines: PdfLine[], multiCol: boolean): PdfLine[] {
  if (!multiCol) return lines.sort((a, b) => b.bbox.y - a.bbox.y)
  const spanning = lines.filter((l) => l.column === -1).sort((a, b) => b.bbox.y - a.bbox.y)
  const cols = lines.filter((l) => l.column !== -1)
  // 通栏行把页面切成若干"带"，每带内先左栏后右栏
  const ordered: PdfLine[] = []
  const edges = [Infinity, ...spanning.map((l) => l.bbox.y), -Infinity]
  for (let i = 0; i < edges.length - 1; i++) {
    const top = edges[i]
    const bot = edges[i + 1]
    if (i > 0) ordered.push(spanning[i - 1])
    const band = cols.filter((l) => l.bbox.y < top && l.bbox.y >= bot)
    const maxCol = band.reduce((m, l) => Math.max(m, l.column), 0)
    for (let c = 0; c <= maxCol; c++) {
      ordered.push(...band.filter((l) => l.column === c).sort((a, b) => b.bbox.y - a.bbox.y))
    }
  }
  return ordered
}

/* ============ 版面分类 ============ */
const FORMULA_FONT = /(^|[^a-z])(cmsy|cmmi|cmex|cmr|msam|msbm|symbol|mathematica|mt-?extra|stix|cambria-?math)/i
const FORMULA_CHAR = /[∀-⋿⨀-⫿⟀-⟯⦀-⧿Ͱ-Ͽ←-⇿\u{1d400}-\u{1d7ff}]/u

function formulaScore(line: PdfLine): number {
  const chars = line.text.replace(/\s/g, '')
  if (chars.length === 0) return 0
  const mathChars = [...chars].filter((c) => FORMULA_CHAR.test(c) || /[=<>+\-*/^_{}|]/.test(c)).length
  const letters = [...chars].filter((c) => /[A-Za-z一-鿿]/.test(c)).length
  const fontHit = line.frags.filter((f) => FORMULA_FONT.test(f.fontName)).length / line.frags.length
  // 单词数：公式行很少有 3 个以上的完整英文单词
  const words = (line.text.match(/[A-Za-z]{3,}/g) ?? []).length
  let score = 0
  if (fontHit > 0.5) score += 0.5
  if (mathChars / chars.length > 0.3) score += 0.4
  if (words <= 2 && letters / chars.length < 0.6) score += 0.3
  return score
}

function classifyLine(line: PdfLine, bodySize: number): LayoutType {
  const t = line.text
  if (/^\d{1,4}$/.test(t)) return 'unknown' // 页码
  // 明显小于正文的字号：图表内标签、轴标、节点名（脚注一般 ≥ 0.8 倍正文）
  if (line.fontSize < bodySize * 0.75) return 'figure-text'
  if (/^(figure|fig\.|table)\s*\d+[.:]/i.test(t)) return 'figure-caption'
  if (formulaScore(line) >= 0.7) return 'formula'
  // 标题：明显大于正文，或是 "1 Introduction" / "2.1 Foo" 这类编号短标题
  // A single capital letter is only a section marker when it has a period;
  // otherwise ordinary slide prose such as "A short" or "Cell division"
  // must stay in the surrounding text block.
  const numbered = /^(\d+(\.\d+)*|[A-Z]\.)\s+[A-Z][^.!?]{1,70}$/.test(t) && t.length < 80
  if ((line.fontSize > bodySize * 1.18 && t.length < 120) || (numbered && line.fontSize >= bodySize * 0.98 && !/[,;]$/.test(t))) {
    return 'title'
  }
  return 'text'
}

function lineToParagraph(line: PdfLine, bodySize: number): PdfParagraph {
  return {
    lines: [line],
    bbox: line.bbox,
    layoutType: classifyLine(line, bodySize),
    text: line.text,
    fontSize: line.fontSize,
    origin: 'text'
  }
}

/**
 * Slides are composed of independent text boxes rather than prose
 * paragraphs. Keep every extracted line as its own translation unit so the
 * translated page can reproduce the original rows and columns exactly.
 */
function groupPdfLines(lines: PdfLine[], pages: PageData[]): PdfParagraph[] {
  const bodySize = median(lines.map((l) => l.fontSize), 10)
  void pages
  // PDF translation units are always individual extracted lines/text boxes.
  // Prose paragraphs are still useful for non-PDF documents, but merging PDF
  // lines destroys the source layout and makes exact overlay impossible.
  return lines
    .map((line) => lineToParagraph(line, bodySize))
    .sort((a, b) => a.bbox.page - b.bbox.page || b.bbox.y - a.bbox.y || a.bbox.x - b.bbox.x)
}

function boxesOverlap(a: BBox, b: BBox): boolean {
  if (a.page !== b.page) return false
  const x1 = Math.max(a.x, b.x)
  const y1 = Math.max(a.y, b.y)
  const x2 = Math.min(a.x + a.width, b.x + b.width)
  const y2 = Math.min(a.y + a.height, b.y + b.height)
  if (x2 <= x1 || y2 <= y1) return false
  const intersection = (x2 - x1) * (y2 - y1)
  return intersection / Math.max(1, Math.min(a.width * a.height, b.width * b.height)) > 0.45
}

/** OCR 识别出的已是纯中文文本（如课件角落中文校徽/院名）无需再送入英译中 */
export function isAlreadyChineseOcr(text: string): boolean {
  const hasCjk = /[\u3400-\u9fff\uf900-\ufaff]/.test(text)
  if (!hasCjk) return false
  const hasEnglishWord = /[A-Za-z]{2,}/.test(text)
  return !hasEnglishWord
}

/** Convert Vision's line boxes into the same line/paragraph model as pdfjs. */
function buildOcrParagraphs(lines: OcrLine[], pages: PageData[]): PdfParagraph[] {
  if (lines.length === 0) return []
  const pageMap = new Map(pages.map((p) => [p.page, p]))
  const byPage = new Map<number, PdfLine[]>()
  for (const item of lines) {
    const text = item.text.replace(/\s+/g, ' ').trim()
    // Keep low-confidence boxes too: a faint scan can still contain important
    // text, and the LLM translation prompt can correct an obvious OCR typo.
    if (!text || item.width <= 0 || item.height <= 0 || item.confidence < 0.35) continue
    if (isAlreadyChineseOcr(text)) continue
    const frag: Frag = {
      text,
      x: item.x,
      y: item.y + item.height,
      width: item.width,
      height: item.height,
      fontName: 'VisionOCR',
      fontSize: item.height,
      page: item.page
    }
    const line: PdfLine = {
      frags: [frag],
      bbox: { x: item.x, y: item.y, width: item.width, height: item.height, page: item.page },
      text,
      fontSize: item.height,
      column: 0
    }
    const list = byPage.get(item.page) ?? []
    list.push(line)
    byPage.set(item.page, list)
  }

  const result: PdfParagraph[] = []
  for (const [page, pageLines] of byPage) {
    const pageInfo = pageMap.get(page)
    if (!pageInfo) continue
    const ordered = pageLines.sort((a, b) => b.bbox.y - a.bbox.y || a.bbox.x - b.bbox.x)
    const grouped = ordered.map((line) => lineToParagraph(line, median(ordered.map((l) => l.fontSize), 10)))
    grouped.forEach((p) => {
      p.origin = 'ocr'
      result.push(p)
    })
  }
  return result.sort((a, b) => a.bbox.page - b.bbox.page || b.bbox.y - a.bbox.y || a.bbox.x - b.bbox.x)
}

/* ============ 页眉页脚 / 图内碎片过滤 ============ */
export function dropNoise<T extends { bbox: BBox; text: string; fontSize: number; layoutType: LayoutType }>(
  paras: T[],
  pages: Array<{ page: number; width: number; height: number }>
): T[] {
  const pageDims = new Map(pages.map((p) => [p.page, p]))
  // 跨页重复出现的页眉页脚：同一文本在 ≥3 页出现，且位于页面上/下 8%
  const edgeCount = new Map<string, Set<number>>()
  // 跨页固定角落的极小徽标/水印（即使每页 OCR 字形略有抖动，空间位置仍高度一致）
  const cornerSlotCount = new Map<string, Set<number>>()
  const cornerKeyOf = (p: T): string | null => {
    const dim = pageDims.get(p.bbox.page)
    const w = dim?.width ?? 595
    const h = dim?.height ?? 842
    const nearVerticalEdge = p.bbox.y < h * 0.12 || p.bbox.y > h * 0.9
    const nearHorizontalCorner = p.bbox.x > w * 0.65 || p.bbox.x + p.bbox.width < w * 0.35
    if (!nearVerticalEdge || !nearHorizontalCorner) return null
    if (p.fontSize > 8.5 || p.bbox.width > w * 0.28 || p.text.length > 48) return null
    const gx = Math.round((p.bbox.x / Math.max(1, w)) * 20)
    const gy = Math.round((p.bbox.y / Math.max(1, h)) * 25)
    return `${gx}:${gy}`
  }

  for (const p of paras) {
    const h = pageDims.get(p.bbox.page)?.height ?? 842
    const nearEdge = p.bbox.y > h * 0.92 || p.bbox.y < h * 0.08
    if (nearEdge) {
      const key = p.text.replace(/\d+/g, '#').toLowerCase()
      if (!edgeCount.has(key)) edgeCount.set(key, new Set())
      edgeCount.get(key)!.add(p.bbox.page)
    }
    const cKey = cornerKeyOf(p)
    if (cKey) {
      if (!cornerSlotCount.has(cKey)) cornerSlotCount.set(cKey, new Set())
      cornerSlotCount.get(cKey)!.add(p.bbox.page)
    }
  }
  return paras.filter((p) => {
    const key = p.text.replace(/\d+/g, '#').toLowerCase()
    if ((edgeCount.get(key)?.size ?? 0) >= 3) return false
    const cKey = cornerKeyOf(p)
    if (cKey && (cornerSlotCount.get(cKey)?.size ?? 0) >= 3) return false
    if (p.layoutType === 'unknown') return false
    return true
  })
}

/* ============ 图内文字：短碎片归类 ============ */
function markFigureText(paras: PdfParagraph[]): void {
  for (const p of paras) {
    if (p.layoutType !== 'text') continue
    const words = p.text.split(/\s+/).length
    // 极短且无句末标点的"段"，多半是图表标签、作者栏、轴标
    if (p.text.length < 24 && words <= 4 && !/[.!?]$/.test(p.text)) p.layoutType = 'figure-text'
  }
}

/* ============ 回退方案：简单行距分段（兼容复杂版式） ============ */
interface SimpleLine {
  text: string
  y: number
}

async function extractLinesSimple(buffer: Buffer): Promise<SimpleLine[]> {
  const pdfjs = await getPdfjs()
  if (!(globalThis as { pdfjsWorker?: unknown }).pdfjsWorker) {
    try {
      ;(globalThis as { pdfjsWorker?: unknown }).pdfjsWorker = await import('pdfjs-dist/legacy/build/pdf.worker.mjs')
    } catch {
      // ignore
    }
  }
  const data = new Uint8Array(buffer)
  const pdf = await pdfjs.getDocument({ data, isEvalSupported: false }).promise
  const lines: SimpleLine[] = []
  for (let p = 1; p <= pdf.numPages; p++) {
    const page = await pdf.getPage(p)
    const content = await page.getTextContent()
    let cur = ''
    let curY: number | null = null
    for (const rawItem of content.items) {
      const item = rawItem as { str?: string; transform?: number[]; hasEOL?: boolean }
      if (!item.str) continue
      const y = item.transform ? item.transform[5] : 0
      if (curY !== null && Math.abs(y - curY) > 2) {
        if (cur.trim()) lines.push({ text: cur.trim(), y: curY })
        cur = ''
      }
      cur += item.str
      curY = y
      if (item.hasEOL) {
        if (cur.trim()) lines.push({ text: cur.trim(), y: curY })
        cur = ''
        curY = null
      }
    }
    if (cur.trim()) lines.push({ text: cur.trim(), y: curY ?? 0 })
  }
  await pdf.destroy()
  return lines
}

function linesToParagraphsSimple(lines: SimpleLine[]): string[] {
  const diffs: number[] = []
  for (let i = 1; i < lines.length; i++) {
    const d = Math.abs(lines[i].y - lines[i - 1].y)
    if (d > 0 && d < 50) diffs.push(d)
  }
  diffs.sort((a, b) => a - b)
  const median = diffs.length ? diffs[Math.floor(diffs.length / 2)] : 14
  const paraGap = Math.max(median * 1.6, 20)

  const paras: string[] = []
  let cur = ''
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    const isNewPara =
      !cur ||
      (i > 0 && Math.abs(line.y - lines[i - 1].y) > paraGap) ||
      /[.!?:;]$/.test(cur)
    if (isNewPara) {
      if (cur) paras.push(cur.trim())
      cur = line.text
    } else {
      cur = cur.endsWith('-') ? cur.slice(0, -1) + line.text : cur + ' ' + line.text
    }
  }
  if (cur.trim()) paras.push(cur.trim())
  return paras.filter((p) => p.replace(/\s/g, '').length >= 10)
}

/* ============ 主入口 ============ */
export interface PdfExtractResult {
  title: string
  paragraphs: string[]
  /** 带几何信息的段落（文本型 PDF）；回退模式下为 undefined */
  pairs?: ParaPair[]
  /** 页面尺寸（pt），渲染叠加层用 */
  pages?: { page: number; width: number; height: number }[]
}

export async function extractPdfText(path: string): Promise<PdfExtractResult> {
  const buffer = readFileSync(path)

  let pages: PageData[] = []
  try {
    pages = await loadPages(buffer)
  } catch (err) {
    console.warn('[pdf] 带坐标提取失败，回退到简单模式:', err)
  }

  const fallback = async (): Promise<PdfExtractResult> => {
    const lines = await extractLinesSimple(buffer)
    // 扫描型 PDF 可能没有文本层，但仍应作为可阅读的原始页面导入，保留其中的图片/图表。
    if (lines.length === 0 && pages.length > 0) {
      const ocrLines = await extractOcrLines(path)
      const ocrParas = buildOcrParagraphs(ocrLines, pages)
      const keptOcr = dropNoise(ocrParas, pages).filter((p) => p.text.replace(/\s/g, '').length >= 2)
      if (keptOcr.length > 0) {
        const pairs: ParaPair[] = keptOcr.map((p, i) => ({
          id: `p${i}`,
          en: p.text,
          zh: '',
          zhStatus: 'pending' as const,
          bbox: p.bbox,
          layoutType: p.layoutType,
          fontSize: p.fontSize,
          lineCount: p.lines.length,
          bold: p.layoutType === 'title' || p.lines.some((l) => l.frags.some((f) => /bold|black|heavy/i.test(f.fontName))),
          origin: 'ocr' as const
        }))
        return {
          title: basename(path),
          paragraphs: keptOcr.map((p) => p.text),
          pairs,
          pages: pages.map((p) => ({ page: p.page, width: p.width, height: p.height }))
        }
      }
      return {
        title: basename(path),
        paragraphs: [],
        pages: pages.map((p) => ({ page: p.page, width: p.width, height: p.height }))
      }
    }
    if (lines.length === 0) throw new Error('PDF 未提取到文本（可能是扫描件，需要 OCR）')
    const paragraphs = linesToParagraphsSimple(lines)
    let title = basename(path)
    if (paragraphs[0] && paragraphs[0].length <= 80) title = paragraphs[0].slice(0, 80)
    return {
      title,
      paragraphs,
      // 即使文本层不足，也返回页面尺寸，让阅读器继续用原 PDF canvas 保留图片/图表。
      pages: pages.map((p) => ({ page: p.page, width: p.width, height: p.height }))
    }
  }

  const textFrags = pages.reduce((n, p) => n + p.frags.length, 0)
  if (textFrags === 0) return fallback()

  const lines = pages.flatMap((p) => buildLines(p))
  let paras = groupPdfLines(lines, pages)
  paras.forEach((p) => { p.origin = 'text' })
  // Mixed PDFs often contain text pages followed by scanned/image pages. OCR
  // only the pages with no text layer and merge them back by page position.
  // A page with only a page number/header often still has a tiny text layer
  // while the actual slide or scan is an image. OCR those sparse pages too.
  // OCR every page containing an image: diagrams often have a perfectly valid
  // PDF text layer for headings while their important labels live inside the
  // raster image. Text-layer boxes are de-duplicated by coordinate afterwards.
  const pagesNeedingOcr = pages.filter((p) => p.frags.length === 0 || p.hasImage)
  if (pagesNeedingOcr.length > 0) {
    const ocrLines = await extractOcrLines(path)
    const pageSet = new Set(pagesNeedingOcr.map((p) => p.page))
    const ocrParas = buildOcrParagraphs(ocrLines.filter((l) => pageSet.has(l.page)), pagesNeedingOcr)
      .filter((ocr) => !paras.some((text) => boxesOverlap(ocr.bbox, text.bbox)))
    paras = [...paras, ...ocrParas].sort((a, b) => a.bbox.page - b.bbox.page || b.bbox.y - a.bbox.y || a.bbox.x - b.bbox.x)
  }
  markFigureText(paras)
  paras = dropNoise(paras, pages)

  // 公式段落不进入翻译流（保留在原页面）；图内碎片保留，后续按页批量翻译
  const kept = paras.filter((p) => p.layoutType !== 'formula' && p.text.replace(/\s/g, '').length >= 2)
  // 版式化 PDF（例如课件/幻灯片）可能只有一两个正文块；只在完全没有可定位段落时回退，
  // 否则会丢掉页面坐标，导致双栏译文无法覆盖回原页面。
  if (kept.length === 0) return fallback()

  let title = basename(path)
  const first = kept.find((p) => p.layoutType === 'title' && p.text.length < 120) ?? kept.find((p) => p.text.length <= 80)
  if (first) title = first.text

  const pairs: ParaPair[] = kept.map((p, i) => ({
    id: `p${i}`,
    en: p.text,
    zh: '',
    zhStatus: 'pending' as const,
    bbox: p.bbox,
    layoutType: p.layoutType,
    fontSize: p.fontSize,
    lineCount: p.lines.length,
    bold: p.layoutType === 'title' || p.lines.some((l) => l.frags.some((f) => /bold|black|heavy/i.test(f.fontName))),
    origin: p.origin ?? 'text'
  }))
  return {
    title,
    paragraphs: kept.map((p) => p.text),
    pairs,
    pages: pages.map((p) => ({ page: p.page, width: p.width, height: p.height }))
  }
}
