import { BrowserWindow } from 'electron'
import { readFileSync } from 'node:fs'
import { basename, extname } from 'node:path'
import type { ImportProgressEvent } from '@shared/ipc'
import type { DocData, DocMeta, ParaPair, PdfPageInfo } from '@shared/types'
import { EMPTY_PROFILE, PDF_LAYOUT_VERSION, ROOT_FOLDER } from '@shared/types'
import { extractEpubText } from '../parsers/epub'
import { extractPdfText } from '../parsers/pdf'
import { parseDocument } from '../parsers/text'
import * as store from '../storage/docstore'
import { generateProfile, splitSentences, translateLabels, translateParagraph } from './llm'

export { parseDocument }

export function genDocId(): string {
  return 'doc_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8)
}

/* ============ 进度推送 ============ */

function emit(
  docId: string,
  phase: ImportProgressEvent['phase'],
  pct: number,
  message: string,
  translatedCount = 0,
  totalCount = 0
): void {
  BrowserWindow.getAllWindows()[0]?.webContents.send('import:progress', {
    docId,
    phase,
    pct,
    message,
    translatedCount,
    totalCount
  } satisfies ImportProgressEvent)
}

/* ============ 导入 pipeline ============ */

export async function importFile(path: string, folderId: string = ROOT_FOLDER): Promise<DocMeta> {
  const docId = genDocId()
  emit(docId, 'parse', 3, '正在解析文件…')

  const ext = extname(path).toLowerCase()
  let title: string
  let paragraphs: string[]
  let geoPairs: ParaPair[] | undefined
  let pdfPages: PdfPageInfo[] | undefined
  if (ext === '.pdf') {
    emit(docId, 'parse', 3, '正在解析 PDF 版面…')
    const r = await extractPdfText(path)
    ;({ title, paragraphs } = r)
    geoPairs = r.pairs
    pdfPages = r.pages
  } else if (ext === '.epub') {
    emit(docId, 'parse', 3, '正在解析 EPUB…')
    ;({ title, paragraphs } = await extractEpubText(path))
  } else {
    const raw = readFileSync(path, 'utf-8')
    ;({ title, paragraphs } = parseDocument(raw, path))
  }
  // 无文本层的扫描 PDF 仍可作为原页阅读；译文段落为空，但页面图片/图表由 PDF canvas 保留。
  if (paragraphs.length === 0 && !(ext === '.pdf' && pdfPages?.length)) {
    throw new Error('文件为空或无法解析出段落')
  }

  const pairs: ParaPair[] =
    geoPairs ?? paragraphs.map((en, i) => ({ id: `p${i}`, en, zh: '', zhStatus: 'pending' as const }))
  const sourceFormat = ext === '.markdown' ? 'md' : ext.slice(1) as 'md' | 'txt' | 'epub' | 'pdf'
  const resolvedFolderId = store.resolveFolderId(folderId)
  const doc: DocData = {
    id: docId,
    title,
    name: basename(path),
    sourcePath: path,
    folderId: resolvedFolderId,
    sourceFormat,
    direction: 'en-zh',
    createdAt: Date.now(),
    updatedAt: Date.now(),
    pct: 0,
    lastParaIdx: 0,
    lastParaId: pairs[0]?.id ?? '',
    offsetRatio: 0,
    readMask: [],
    profile: null,
    pairsCount: pairs.length,
    translatedCount: 0,
    translationStatus: 'running',
    layoutVersion: ext === '.pdf' ? PDF_LAYOUT_VERSION : undefined,
    pairs,
    // 页面尺寸独立于文本层：扫描型/图片型 PDF 没有 geoPairs，也必须保留原页 canvas。
    ...(pdfPages ? { pdfPages } : {})
  }
  store.saveDoc(doc)
  emit(docId, 'parse', 10, `解析完成：${pairs.length} 个段落`, 0, pairs.length)

  // ② 文档定位（/init 式全篇速读）
  try {
    emit(docId, 'profile', 15, 'LLM 全篇速读 → 生成文档定位…')
    doc.profile = await generateProfile(paragraphs.join('\n\n'))
    store.patchDoc(doc.id, (latest) => {
      latest.profile = doc.profile
    })
    emit(docId, 'profile', 25, `文档定位完成：${doc.profile.domain}`, 0, pairs.length)
  } catch (err) {
    emit(
      docId,
      'profile',
      25,
      `文档定位失败（${err instanceof Error ? err.message : '未知错误'}），将无术语表翻译`,
      0,
      pairs.length
    )
  }

  // ③ 逐段翻译（结合定位；逐段落盘，支撑断点续翻）
  await translateRemaining(doc)
  if (doc.translationStatus === 'done') emit(docId, 'done', 100, '导入完成', doc.translatedCount, doc.pairsCount)
  else emit(docId, 'error', translatePct(doc), doc.translationError ?? '翻译未完成，可稍后续翻', doc.translatedCount, doc.pairsCount)
  return store.toMeta(store.getDoc(doc.id) ?? doc)
}

/** Rebuild an existing PDF into line/text-box units without translating prose paragraphs. */
export async function rebuildPdfLayout(docId: string): Promise<DocData | null> {
  const doc = store.getDoc(docId)
  if (!doc || doc.sourceFormat !== 'pdf') return doc
  const extracted = await extractPdfText(doc.sourcePath)
  const oldByKey = new Map(doc.pairs.map((p) => [`${p.bbox?.page ?? ''}|${p.en}`, p]))
  const pairs = (extracted.pairs ?? []).map((p, i) => {
    const old = oldByKey.get(`${p.bbox?.page ?? ''}|${p.en}`)
    return {
      ...p,
      id: `p${i}`,
      zh: old?.zh ?? '',
      zhStatus: old?.zhStatus ?? 'pending' as const,
      ...(old?.sentences ? { sentences: old.sentences } : {})
    }
  })
  const pending = pairs.filter((p) => p.zhStatus !== 'done').length
  return store.patchDoc(docId, (latest) => {
    latest.pairs = pairs
    latest.pairsCount = pairs.length
    latest.translatedCount = pairs.length - pending
    latest.layoutVersion = PDF_LAYOUT_VERSION
    latest.pdfPages = extracted.pages ?? latest.pdfPages
    latest.translationStatus = pending > 0 ? 'paused' : 'done'
    if (pending > 0) latest.translationError = `PDF 版面已重建，${pending} 个文本框待翻译`
    else delete latest.translationError
    latest.lastParaIdx = 0
    latest.lastParaId = pairs[0]?.id ?? ''
  })
}

async function translateRemaining(doc: DocData): Promise<void> {
  const profile = doc.profile ?? EMPTY_PROFILE
  let done = doc.translatedCount
  // 只统计连续失败。一次临时的网络/限流错误不应把整篇文档永久截断。
  let consecutiveFailures = 0
  doc.translationStatus = 'running'
  delete doc.translationError
  if (
    !store.patchDoc(doc.id, (latest) => {
      latest.translationStatus = 'running'
      delete latest.translationError
    })
  ) {
    return
  }
  // 图内短标签：按页批量翻译（一页一次请求，避免逐条调用）
  if (!(await translateFigureLabels(doc, profile))) return
  done = doc.pairs.filter((p) => p.zhStatus === 'done').length
  doc.translatedCount = done
  for (let i = 0; i < doc.pairs.length; i++) {
    const pair = doc.pairs[i]
    if (pair.zhStatus === 'done' || !pair.en.trim()) continue
    try {
      const result = await translatePairWithRetry(pair, profile)
      pair.zh = result.sentences.join(' ')
      pair.zhStatus = 'done'
      // 句子级对齐：译文句数与原文切句一致时才写入
      const enParts = splitSentences(pair.en)
      pair.sentences =
        result.sentences.length === enParts.length
          ? enParts.map((s, j) => ({ en: s, zh: result.sentences[j] }))
          : undefined
      done++
      doc.translatedCount = done
      consecutiveFailures = 0
    } catch (err) {
      consecutiveFailures++
      const detail = err instanceof Error ? err.message : String(err)
      console.warn(`[translate] 段落 ${pair.id} 翻译失败（第 ${consecutiveFailures} 次连续失败）:`, detail)
      if (consecutiveFailures >= 3) {
        doc.translationStatus = 'paused'
        doc.translationError = `连续 3 次翻译失败（${detail}），请检查 LLM 配置后重试`
        store.patchDoc(doc.id, (latest) => {
          latest.pairs = doc.pairs
          latest.translatedCount = doc.translatedCount
          latest.translationStatus = 'paused'
          latest.translationError = doc.translationError
        })
        emit(
          doc.id,
          'translate',
          translatePct(doc),
          `连续失败，暂停翻译（${pair.id}，已译 ${done}/${doc.pairs.length}，可断点续翻）`,
          done,
          doc.pairs.length
        )
        break
      }
      continue
    }
    const pct = translatePct(doc)
    emit(doc.id, 'translate', pct, `翻译中 ${done}/${doc.pairs.length}`, done, doc.pairs.length)
    if (!store.updatePairs(doc.id, doc.pairs)) return // 逐段落盘；文档若已被删则提前中止
  }
  if (done >= doc.pairs.length) {
    doc.translationStatus = 'done'
    delete doc.translationError
    store.patchDoc(doc.id, (latest) => {
      latest.pairs = doc.pairs
      latest.translatedCount = doc.translatedCount
      latest.translationStatus = 'done'
      delete latest.translationError
    })
  }
}

async function translateFigureLabels(doc: DocData, profile: DocData['profile']): Promise<boolean> {
  const byPage = new Map<number, number[]>()
  doc.pairs.forEach((p, i) => {
    if (p.layoutType !== 'figure-text' || p.zhStatus === 'done' || !p.bbox) return
    const list = byPage.get(p.bbox.page) ?? []
    list.push(i)
    byPage.set(p.bbox.page, list)
  })
  for (const idxs of byPage.values()) {
    for (let k = 0; k < idxs.length; k += 60) {
      const chunk = idxs.slice(k, k + 60)
      try {
        const out = await translateLabels(chunk.map((i) => doc.pairs[i].en), profile ?? EMPTY_PROFILE)
        chunk.forEach((i, j) => {
          // 译文为空 = 保持原样（缩写/数字），仍标记完成，避免反复重试
          doc.pairs[i].zh = out[j] || doc.pairs[i].en
          doc.pairs[i].zhStatus = 'done'
        })
      } catch {
        // 批量失败时保留 pending；主循环会用逐段翻译兜底，续翻时也可再次批量尝试。
      }
    }
  }
  return store.updatePairs(doc.id, doc.pairs)
}

function translatePct(doc: DocData): number {
  return Math.round(25 + 73 * (doc.translatedCount / Math.max(1, doc.pairs.length)))
}

/** 对单段的瞬时网络/限流错误做一次短暂重试，避免偶发错误直接形成失败连锁。 */
async function translatePairWithRetry(
  pair: ParaPair,
  profile: DocData['profile']
): Promise<Awaited<ReturnType<typeof translateParagraph>>> {
  let lastErr: unknown
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      return await translateParagraph(pair.en, profile ?? EMPTY_PROFILE, {
        layoutType: pair.layoutType,
        origin: pair.origin
      })
    } catch (err) {
      lastErr = err
      if (attempt === 0) await new Promise((resolve) => setTimeout(resolve, 800))
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error(String(lastErr ?? '翻译失败'))
}

/* ============ 断点续翻 / 重译 ============ */

export async function continueTranslation(docId: string): Promise<void> {
  const doc = store.getDoc(docId)
  if (!doc) return
  emit(docId, 'translate', translatePct(doc), '继续翻译未完成段落…', doc.translatedCount, doc.pairsCount)
  await translateRemaining(doc)
  if (doc.translationStatus === 'done') emit(docId, 'done', 100, '翻译完成', doc.translatedCount, doc.pairsCount)
  else emit(docId, 'error', translatePct(doc), doc.translationError ?? '翻译未完成，可稍后续翻', doc.translatedCount, doc.pairsCount)
}

export async function retranslatePara(docId: string, paraIdx: number): Promise<ParaPair> {
  const doc = store.getDoc(docId)
  if (!doc) throw new Error('文档不存在')
  const pair = doc.pairs[paraIdx]
  if (!pair) throw new Error('段落不存在')
  const result = await translatePairWithRetry(pair, doc.profile)
  pair.zh = result.sentences.join(' ')
  pair.zhStatus = 'done'
  const enParts = splitSentences(pair.en)
  pair.sentences =
    result.sentences.length === enParts.length
      ? enParts.map((s, j) => ({ en: s, zh: result.sentences[j] }))
      : undefined
  store.updatePairs(docId, doc.pairs)
  return pair
}
