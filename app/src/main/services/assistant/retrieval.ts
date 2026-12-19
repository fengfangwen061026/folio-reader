import type { AssistantCitation, ProgressSummary } from '@shared/ipc'
import type { DocData, DocProfile, ParaPair } from '@shared/types'

const CONTEXT_CHAR_BUDGET = 26_000
const KB_CATALOG_BUDGET = 8_000

const EN_STOPWORDS = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'have', 'what', 'which', 'about',
  'into', 'your', 'are', 'was', 'were', 'been', 'will', 'would', 'could', 'should', 'can',
  'does', 'did', 'not', 'but', 'all', 'any', 'how', 'why', 'who', 'where', 'when', 'there'
])

const ZH_STOPWORDS = new Set([
  '什么', '怎么', '请问', '帮我', '一下', '这个', '那个', '这些', '那些', '哪些', '为什么',
  '如何', '可以', '能不能', '文档', '文章', '内容', '总结', '概括', '解释', '介绍',
  '一下吧', '说说', '讲讲', '主要', '核心', '继续', '导读', '本节', '抽查', '汇总', '术语'
])

export interface ParsedQuery {
  terms: string[]
  paraHints: number[]
  pageHints: number[]
}

export interface DocContextResult {
  contextBlock: string
  sourceSummary: string
  citations: AssistantCitation[]
  totalParas: number
  includedParas: number
}

export interface KnowledgeBaseContextResult {
  contextBlock: string
  sourceSummary: string
  citations: AssistantCitation[]
  docCount: number
}

export function tokenizeQuery(query: string): ParsedQuery {
  const paraHints = new Set<number>()
  const pageHints = new Set<number>()

  for (const m of query.matchAll(/(?:§\s*|(?<![a-z])para(?:graph)?\s*#?)(\d{1,4})(?![a-z0-9])|第\s*(\d{1,4})\s*段/gi)) {
    const n = Number(m[1] ?? m[2])
    if (n > 0) paraHints.add(n)
  }
  for (const m of query.matchAll(/(?<![a-z])(?:page\s*|p\.\s*|p)(\d{1,4})(?![a-z0-9])|第\s*(\d{1,4})\s*页/gi)) {
    const n = Number(m[1] ?? m[2])
    if (n > 0) pageHints.add(n)
  }

  const terms = new Set<string>()
  // 英文词元与缩写
  for (const m of query.toLowerCase().matchAll(/[a-z0-9][a-z0-9_-]{1,}/g)) {
    const token = m[0]
    if (!EN_STOPWORDS.has(token) && !/^\d+$/.test(token)) {
      terms.add(token)
    }
  }
  // 中文词块 + 2-gram
  for (const m of query.matchAll(/[\u4e00-\u9fff]{2,}/g)) {
    const chunk = m[0]
    if (chunk.length <= 6 && !ZH_STOPWORDS.has(chunk)) {
      terms.add(chunk)
    }
    for (let i = 0; i < chunk.length - 1; i++) {
      const bi = chunk.slice(i, i + 2)
      if (!ZH_STOPWORDS.has(bi)) terms.add(bi)
    }
  }

  return {
    terms: [...terms].slice(0, 32),
    paraHints: [...paraHints],
    pageHints: [...pageHints]
  }
}

function scoreText(text: string, terms: string[]): number {
  if (!text || terms.length === 0) return 0
  const lower = text.toLowerCase()
  let score = 0
  let distinctHits = 0
  for (const term of terms) {
    let idx = lower.indexOf(term)
    if (idx === -1) continue
    distinctHits++
    let count = 0
    while (idx !== -1 && count < 4) {
      count++
      idx = lower.indexOf(term, idx + term.length)
    }
    const lenWeight = Math.min(3, Math.max(1, term.length / 2))
    score += count * lenWeight
  }
  return score + distinctHits * 2.5
}

function formatParaTag(pair: ParaPair, index0: number): string {
  const sec = `§${index0 + 1}`
  return pair.bbox?.page ? `[P${pair.bbox.page} ${sec}]` : `[${sec}]`
}

function formatPairText(pair: ParaPair, index0: number, compact: boolean): string {
  const tag = formatParaTag(pair, index0)
  const en = pair.en.trim()
  const zh = pair.zh.trim()
  if (compact) {
    // 紧凑格式：中英并存但限制单段过长，兼顾术语核对与容量
    if (zh && en) return `${tag} ${zh}\n(EN) ${en}`
    return `${tag} ${zh || en}`
  }
  return `${tag}\n${en}\n（译文）${zh || '（未译）'}`
}

function isHeadingPair(pair: ParaPair): boolean {
  return pair.layoutType === 'title' || /^#{1,6}\s/.test(pair.en.trim())
}

function formatProfileBlock(profile: DocProfile | null): string {
  if (!profile) return '【当前文档定位】未生成（请直接基于文档正文回答与导读）'
  const terms =
    profile.keyTerms
      .slice(0, 30)
      .map((t) => `${t.en} = ${t.zh}${t.note ? `（${t.note}）` : ''}`)
      .join('；') || '（无）'
  return `【当前文档定位】
标题：${profile.title || '（未命名）'}
领域：${profile.domain || '未定位'}
文体：${profile.style || '—'}｜目标读者：${profile.audience || '—'}
概述：${profile.summary || '（无）'}
【术语表】${terms}`
}

/** 为单篇文档构建高信息密度上下文：短文档全量，长文档=目录骨架+进度窗口+查询检索命中 */
export function buildDocContext(
  doc: DocData,
  progress: ProgressSummary,
  query: string,
  charBudget: number = CONTEXT_CHAR_BUDGET
): DocContextResult {
  const validIndices: number[] = []
  for (let i = 0; i < doc.pairs.length; i++) {
    const p = doc.pairs[i]
    if (p.en.trim() || p.zh.trim()) validIndices.push(i)
  }

  const metaLine = `【文档元信息】文件名：${doc.name}｜格式：${doc.sourceFormat.toUpperCase()}｜总段数：${validIndices.length}｜阅读进度：${doc.pct}%（当前约在 §${Math.min(validIndices.length, (doc.lastParaIdx ?? 0) + 1)}）｜翻译进度：${doc.translatedCount}/${doc.pairsCount}`

  // 先尝试直接全量塞入（短中篇文档最完整）
  const fullChunks = validIndices.map((i) => formatPairText(doc.pairs[i], i, false))
  const fullJoined = fullChunks.join('\n\n')
  if (fullJoined.length <= charBudget) {
    return {
      contextBlock: `${metaLine}\n\n${formatProfileBlock(doc.profile)}\n\n【文档全文（共 ${validIndices.length} 段）】\n${fullJoined || '（该文档暂无可提取文本内容）'}`,
      sourceSummary: `《${doc.name}》· 定位 + 全文 ${validIndices.length} 段`,
      citations: [
        {
          docId: doc.id,
          docName: doc.name,
          paraIndices: validIndices.length > 0 ? [1, validIndices.length] : []
        }
      ],
      totalParas: validIndices.length,
      includedParas: validIndices.length
    }
  }

  // 长文档分层组装：目录骨架 + 开头 + 进度焦点窗口 + 查询检索命中
  const parsed = tokenizeQuery(query)
  const headingLines: string[] = []
  for (const i of validIndices) {
    const p = doc.pairs[i]
    if (isHeadingPair(p)) {
      const label = (p.zh || p.en).replace(/\s+/g, ' ').trim().slice(0, 90)
      headingLines.push(`${formatParaTag(p, i)} ${label}`)
    }
  }
  const outlineLines =
    headingLines.length > 0
      ? headingLines.slice(0, 45)
      : (doc.profile?.outline ?? [])
          .slice(0, 35)
          .map((item, idx) => `[§${idx + 1}] ${item.gist.slice(0, 80)}`)
  const skeletonBlock = outlineLines.length
    ? `【文档目录/结构概览】\n${outlineLines.join('\n').slice(0, 2600)}`
    : ''

  // 决定焦点锚点（优先 progress.nextStart，其次用户阅读位置 lastParaIdx）
  let anchorIdx = Math.max(0, Math.min(doc.pairs.length - 1, doc.lastParaIdx ?? 0))
  if (progress.nextStart) {
    const nextParsed = tokenizeQuery(progress.nextStart)
    if (nextParsed.paraHints.length > 0) {
      anchorIdx = Math.max(0, Math.min(doc.pairs.length - 1, nextParsed.paraHints[0] - 1))
    } else if (nextParsed.pageHints.length > 0) {
      const pageIdx = validIndices.find((i) => doc.pairs[i].bbox?.page === nextParsed.pageHints[0])
      if (pageIdx !== undefined) anchorIdx = pageIdx
    } else if (nextParsed.terms.length > 0) {
      let bestI = -1
      let bestScore = 0
      for (const i of validIndices) {
        const p = doc.pairs[i]
        const s = scoreText(`${p.en} ${p.zh}`, nextParsed.terms) + (isHeadingPair(p) ? 2 : 0)
        if (s > bestScore) {
          bestScore = s
          bestI = i
        }
      }
      if (bestI >= 0) anchorIdx = bestI
    }
  }

  // 给每个段落计算优先级分（同时决定必选段与检索段）
  const priorityScores = new Map<number, number>()
  const addScore = (idx: number, delta: number): void => {
    if (idx < 0 || idx >= doc.pairs.length) return
    const p = doc.pairs[idx]
    if (!p.en.trim() && !p.zh.trim()) return
    priorityScores.set(idx, (priorityScores.get(idx) ?? 0) + delta)
  }

  // 1) 文档开头几段（非 figure-text）
  let leadAdded = 0
  for (const i of validIndices) {
    if (doc.pairs[i].layoutType === 'figure-text') continue
    addScore(i, 40 - leadAdded * 4)
    leadAdded++
    if (leadAdded >= 4) break
  }

  // 2) 当前进度/阅读位置焦点窗口
  for (let offset = -3; offset <= 6; offset++) {
    const idx = anchorIdx + offset
    if (idx >= 0 && idx < doc.pairs.length && doc.pairs[idx].layoutType !== 'figure-text') {
      addScore(idx, offset === 0 ? 55 : Math.max(18, 42 - Math.abs(offset) * 4))
    }
  }

  // 3) 查询显式段落/页码定位 & 关键词相关性打分
  const hitIndices: { idx: number; score: number }[] = []
  for (const i of validIndices) {
    const p = doc.pairs[i]
    let s = 0
    if (parsed.paraHints.includes(i + 1)) s += 120
    if (p.bbox?.page && parsed.pageHints.includes(p.bbox.page)) s += 95
    if (parsed.terms.length > 0) {
      const textScore = scoreText(`${p.en}\n${p.zh}`, parsed.terms)
      if (textScore > 0) {
        s += p.layoutType === 'figure-text' ? textScore * 0.7 : textScore * 4
      }
    }
    if (s > 0) {
      hitIndices.push({ idx: i, score: s })
    }
  }
  hitIndices.sort((a, b) => b.score - a.score)
  for (const hit of hitIndices.slice(0, 18)) {
    addScore(hit.idx, hit.score + 30)
    // 带上紧邻上下文，保证语义连贯
    addScore(hit.idx - 1, Math.min(25, hit.score * 0.4))
    addScore(hit.idx + 1, Math.min(25, hit.score * 0.4))
  }

  // 按分数从高到低挑选段落直到填满预算
  const excerptBudget = Math.max(8_000, charBudget - skeletonBlock.length - 1_500)
  const ranked = [...priorityScores.entries()].sort((a, b) => b[1] - a[1])
  const selected = new Set<number>()
  let usedChars = 0

  for (const [idx] of ranked) {
    const formatted = formatPairText(doc.pairs[idx], idx, true)
    if (usedChars + formatted.length + 2 > excerptBudget && selected.size >= 6) continue
    selected.add(idx)
    usedChars += formatted.length + 2
    if (usedChars >= excerptBudget) break
  }

  // 若仍有余量且段落不多，顺序补充正文
  if (usedChars < excerptBudget * 0.7) {
    for (const i of validIndices) {
      if (selected.has(i) || doc.pairs[i].layoutType === 'figure-text') continue
      const formatted = formatPairText(doc.pairs[i], i, true)
      if (usedChars + formatted.length + 2 > excerptBudget) break
      selected.add(i)
      usedChars += formatted.length + 2
    }
  }

  const ordered = [...selected].sort((a, b) => a - b)
  const assembled: string[] = []
  let prevIdx = -1
  for (const idx of ordered) {
    if (prevIdx >= 0 && idx > prevIdx + 1) {
      assembled.push(`……（此处省略 §${prevIdx + 2} ~ §${idx}）……`)
    }
    assembled.push(formatPairText(doc.pairs[idx], idx, true))
    prevIdx = idx
  }
  if (ordered.length > 0 && ordered[ordered.length - 1] < doc.pairs.length - 1) {
    assembled.push(`……（后续还有 §${ordered[ordered.length - 1] + 2} ~ §${doc.pairs.length}）……`)
  }

  const pages = [
    ...new Set(
      ordered
        .map((i) => doc.pairs[i].bbox?.page)
        .filter((p): p is number => typeof p === 'number')
    )
  ].slice(0, 6)

  const matchedCount = hitIndices.length
  const summaryDetail =
    matchedCount > 0
      ? `定位 + 检索命中 ${Math.min(matchedCount, ordered.length)}/${ordered.length} 段正文（共 ${validIndices.length} 段）`
      : `定位 + 焦点窗口 ${ordered.length}/${validIndices.length} 段正文`

  return {
    contextBlock: [
      metaLine,
      formatProfileBlock(doc.profile),
      skeletonBlock,
      `【精选正文片段（已按当前进度与提问相关性提取 ${ordered.length}/${validIndices.length} 段）】\n${assembled.join('\n\n')}`
    ]
      .filter(Boolean)
      .join('\n\n'),
    sourceSummary: `《${doc.name}》· ${summaryDetail}`,
    citations: [
      {
        docId: doc.id,
        docName: doc.name,
        paraIndices: ordered.slice(0, 8).map((i) => i + 1),
        ...(pages.length > 0 ? { pages } : {})
      }
    ],
    totalParas: validIndices.length,
    includedParas: ordered.length
  }
}

/** 为「全部知识库」或「指定文件夹」构建跨文档地图与多文档相关性检索片段 */
export function buildKnowledgeBaseContext(
  docs: DocData[],
  scopeLabel: string,
  query: string,
  charBudget: number = CONTEXT_CHAR_BUDGET
): KnowledgeBaseContextResult {
  if (docs.length === 0) {
    return {
      contextBlock: `【知识库范围】${scopeLabel}\n（当前范围内暂无文档，请先在书架导入 PDF / EPUB / Markdown / TXT 文档）`,
      sourceSummary: `${scopeLabel}（暂无文档）`,
      citations: [],
      docCount: 0
    }
  }

  const parsed = tokenizeQuery(query)

  // 1) 构建紧凑的知识库文档目录地图
  const catalogLines: string[] = []
  let catalogChars = 0
  for (let dIdx = 0; dIdx < docs.length; dIdx++) {
    const doc = docs[dIdx]
    const fallbackLead = doc.pairs
      .filter((p) => p.layoutType !== 'figure-text' && (p.zh.trim() || p.en.trim()))
      .slice(0, 2)
      .map((p) => (p.zh || p.en).replace(/\s+/g, ' ').trim())
      .join(' ')
      .slice(0, 200)
    const summary = doc.profile?.summary?.trim() || fallbackLead || '（无摘要）'
    const terms = (doc.profile?.keyTerms ?? [])
      .slice(0, 8)
      .map((t) => `${t.en}=${t.zh}`)
      .join('；')
    const entry = `[D${dIdx + 1}] 《${doc.name}》${doc.title && doc.title !== doc.name ? `（${doc.title}）` : ''}
  领域：${doc.profile?.domain || '未定位'}｜段数：${doc.pairs.length}｜已读：${doc.pct}%｜译完：${doc.translatedCount}/${doc.pairsCount}
  概述：${summary}${terms ? `\n  术语：${terms}` : ''}`
    if (catalogChars + entry.length > KB_CATALOG_BUDGET && catalogLines.length > 0) {
      catalogLines.push(`……（其余 ${docs.length - dIdx} 篇文档未展开目录）`)
      break
    }
    catalogLines.push(entry)
    catalogChars += entry.length + 2
  }

  // 2) 跨文档段落打分
  interface Candidate {
    doc: DocData
    paraIdx: number
    score: number
    matched: boolean
  }

  const perDocBest = new Map<string, Candidate[]>()
  const docBaseScores = new Map<string, number>()

  for (const doc of docs) {
    const metaText = [
      doc.name,
      doc.title,
      doc.profile?.domain ?? '',
      doc.profile?.summary ?? '',
      ...(doc.profile?.keyTerms ?? []).map((t) => `${t.en} ${t.zh} ${t.note}`)
    ].join(' ')
    const baseScore = scoreText(metaText, parsed.terms)
    docBaseScores.set(doc.id, baseScore)

    const list: Candidate[] = []
    for (let i = 0; i < doc.pairs.length; i++) {
      const p = doc.pairs[i]
      if (!p.en.trim() && !p.zh.trim()) continue
      let s = 0
      if (parsed.paraHints.includes(i + 1)) s += 30
      if (p.bbox?.page && parsed.pageHints.includes(p.bbox.page)) s += 30
      const textScore = scoreText(`${p.en}\n${p.zh}`, parsed.terms)
      if (textScore > 0) {
        s += p.layoutType === 'figure-text' ? textScore * 0.7 : textScore * 3.5
      }
      if (s > 0) {
        list.push({ doc, paraIdx: i, score: s + baseScore * 0.35, matched: true })
      }
    }
    list.sort((a, b) => b.score - a.score)
    perDocBest.set(doc.id, list)
  }

  // 平衡多篇文档的摘录配额：先轮流从每篇高分文档取 Top 片段，再补充次优片段
  const sortedDocs = [...docs].sort((a, b) => {
    const scoreA = (perDocBest.get(a.id)?.[0]?.score ?? 0) + (docBaseScores.get(a.id) ?? 0)
    const scoreB = (perDocBest.get(b.id)?.[0]?.score ?? 0) + (docBaseScores.get(b.id) ?? 0)
    return scoreB - scoreA
  })

  const excerptBudget = Math.max(8_000, charBudget - catalogChars - 1_200)
  const pickedByDoc = new Map<string, Set<number>>()
  const pickedList: { doc: DocData; paraIdx: number }[] = []
  let usedChars = 0

  const tryPick = (doc: DocData, paraIdx: number): boolean => {
    if (paraIdx < 0 || paraIdx >= doc.pairs.length) return false
    const p = doc.pairs[paraIdx]
    if (!p.en.trim() && !p.zh.trim()) return false
    const set = pickedByDoc.get(doc.id) ?? new Set<number>()
    if (set.has(paraIdx)) return false
    const formatted = `[《${doc.name}》${formatParaTag(p, paraIdx).slice(1)} ${p.zh.trim() || p.en.trim()}${p.zh.trim() && p.en.trim() ? `\n(EN) ${p.en.trim()}` : ''}`
    if (usedChars + formatted.length + 2 > excerptBudget && pickedList.length >= 4) return false
    set.add(paraIdx)
    pickedByDoc.set(doc.id, set)
    pickedList.push({ doc, paraIdx })
    usedChars += formatted.length + 2
    return true
  }

  // 轮询抓取匹配段落（每篇最多先取 4 处，让跨文档对比都能看到各方证据）
  const hasAnyMatches = sortedDocs.some((d) => (perDocBest.get(d.id)?.length ?? 0) > 0)
  if (hasAnyMatches) {
    for (let round = 0; round < 5; round++) {
      for (const doc of sortedDocs) {
        const candidates = perDocBest.get(doc.id) ?? []
        const cand = candidates[round]
        if (!cand) continue
        tryPick(doc, cand.paraIdx)
        if (round === 0) {
          // 最相关命中的下一段常包含解释或数据，顺带纳入
          tryPick(doc, cand.paraIdx + 1)
        }
        if (usedChars >= excerptBudget) break
      }
      if (usedChars >= excerptBudget) break
    }
  } else {
    // 宽泛提问（如“总结书架文档”“推荐阅读顺序”）：每篇均匀取代表性开头/标题段
    for (let round = 0; round < 3; round++) {
      for (const doc of sortedDocs) {
        const bodyIndices = doc.pairs
          .map((p, idx) => ({ p, idx }))
          .filter(({ p }) => p.layoutType !== 'figure-text' && (p.en.trim() || p.zh.trim()))
          .map(({ idx }) => idx)
        const target = bodyIndices[round]
        if (target !== undefined) tryPick(doc, target)
        if (usedChars >= excerptBudget) break
      }
      if (usedChars >= excerptBudget) break
    }
  }

  // 按文档分组输出精选片段
  const excerptBlocks: string[] = []
  const citations: AssistantCitation[] = []

  for (const doc of sortedDocs) {
    const set = pickedByDoc.get(doc.id)
    if (!set || set.size === 0) continue
    const ordered = [...set].sort((a, b) => a - b)
    const lines = ordered.map((idx) => formatPairText(doc.pairs[idx], idx, true))
    excerptBlocks.push(`--- 《${doc.name}》 ---\n${lines.join('\n\n')}`)
    const pages = [
      ...new Set(
        ordered
          .map((i) => doc.pairs[i].bbox?.page)
          .filter((p): p is number => typeof p === 'number')
      )
    ].slice(0, 5)
    citations.push({
      docId: doc.id,
      docName: doc.name,
      paraIndices: ordered.slice(0, 6).map((i) => i + 1),
      ...(pages.length > 0 ? { pages } : {})
    })
  }

  // 即使没有摘录，也把前几篇文档列进来源摘要
  const hitDocNames = citations.slice(0, 3).map((c) => `《${c.docName}》`).join('、')
  const moreTag = citations.length > 3 ? ` 等 ${citations.length} 篇` : ''
  const sourceSummary =
    citations.length > 0
      ? `${scopeLabel}（共 ${docs.length} 篇）· 命中 ${hitDocNames}${moreTag} 共 ${pickedList.length} 处片段`
      : `${scopeLabel}（共 ${docs.length} 篇）· 文档目录地图`

  return {
    contextBlock: [
      `【知识库范围】${scopeLabel}（共 ${docs.length} 篇文档）`,
      `【知识库文档地图】\n${catalogLines.join('\n\n')}`,
      excerptBlocks.length > 0
        ? `【跨文档检索命中的原文片段】\n${excerptBlocks.join('\n\n')}`
        : ''
    ]
      .filter(Boolean)
      .join('\n\n'),
    sourceSummary,
    citations,
    docCount: docs.length
  }
}
