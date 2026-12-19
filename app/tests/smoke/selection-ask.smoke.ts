// 冒烟测试：阅读器划词问 AI（文档简介、内容类型定位、整页背景上下文与引用构造）
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const testUserData = mkdtempSync(join(tmpdir(), 'reader-selection-ask-'))
process.env.READER_TEST_USER_DATA = testUserData

import type { DocData } from '../../src/shared/types.ts'
import {
  buildSelectionAskMessages,
  normalizeSelectedText,
  resolveSelectionContext
} from '../../src/shared/selectionAsk.ts'
import { saveDoc } from '../../src/main/storage/docstore.ts'
import { askSelection } from '../../src/main/services/selectionAsk.ts'

const assert = (cond: boolean, msg: string): void => {
  if (!cond) {
    console.error('FAIL:', msg)
    rmSync(testUserData, { recursive: true, force: true })
    process.exit(1)
  }
  console.log('PASS:', msg)
}

async function run(): Promise<void> {
  // 1. 划词文本规范化
  const norm = normalizeSelectedText('  ATP   synthase \r\n\r\n\r\n drives  proton   flow  ')
  assert(norm === 'ATP synthase\n\ndrives proton flow', 'normalizes whitespace while preserving paragraphs')

  // 2. PDF 文档：携带简介、内容类型定位与精确整页上下文
  const pdfDoc: DocData = {
    id: 'doc_pdf_1',
    title: 'Chloroplast Bioenergetics',
    name: 'bioenergetics.pdf',
    sourcePath: '/tmp/bioenergetics.pdf',
    folderId: 'root',
    sourceFormat: 'pdf',
    direction: 'en-zh',
    createdAt: 1,
    updatedAt: 1,
    pct: 30,
    lastParaIdx: 1,
    lastParaId: 'p1',
    offsetRatio: 0,
    readMask: [0, 1],
    profile: {
      title: '叶绿体生物能量学综述',
      domain: '生命科学 · 植物生理',
      summary: '本文系统回顾了类囊体膜上的光反应电子传递链与质子梯度偶联合成 ATP 的分子机制。',
      audience: '生物化学研究生',
      style: '学术综述',
      keyTerms: [
        { en: 'thylakoid', zh: '类囊体', note: '叶绿体中进行光反应的膜结构' },
        { en: 'chemiosmosis', zh: '化学渗透', note: '跨膜质子梯度驱动 ATP 合成的机制' }
      ],
      outline: [{ gist: '引言' }, { gist: '光反应机制' }, { gist: '结论' }]
    },
    pairsCount: 4,
    translatedCount: 4,
    translationStatus: 'done',
    pdfPages: [
      { page: 1, width: 612, height: 792 },
      { page: 2, width: 612, height: 792 },
      { page: 3, width: 612, height: 792 }
    ],
    pairs: [
      {
        id: 'p0',
        en: 'Page one introduction about solar capture.',
        zh: '第一页关于太阳能捕获的引言。',
        zhStatus: 'done',
        bbox: { x: 40, y: 700, width: 500, height: 24, page: 1 }
      },
      {
        id: 'p1',
        en: 'Protons accumulate inside the thylakoid lumen during linear electron flow.',
        zh: '在线性电子传递过程中，质子在类囊体腔内不断累积。',
        zhStatus: 'done',
        bbox: { x: 40, y: 680, width: 500, height: 28, page: 2 }
      },
      {
        id: 'p2',
        en: 'The resulting proton-motive force drives ATP synthesis via chemiosmosis.',
        zh: '由此产生的质子动力通过化学渗透驱动 ATP 合成。',
        zhStatus: 'done',
        bbox: { x: 40, y: 640, width: 500, height: 28, page: 2 }
      },
      {
        id: 'p3',
        en: 'Page three discusses Calvin cycle carbon fixation.',
        zh: '第三页讨论卡尔文循环的碳固定过程。',
        zhStatus: 'done',
        bbox: { x: 40, y: 700, width: 500, height: 24, page: 3 }
      }
    ]
  }

  const pdfCtx = resolveSelectionContext(pdfDoc, {
    selectedText: 'proton-motive force',
    sourceSide: 'en',
    pageNumber: 2
  })
  assert(pdfCtx.docTitle === '叶绿体生物能量学综述', 'uses profile title when available')
  assert(pdfCtx.domain === '生命科学 · 植物生理', 'carries document domain positioning')
  assert(pdfCtx.style === '学术综述', 'carries document content style positioning')
  assert(pdfCtx.summary.includes('光反应电子传递链'), 'carries document summary')
  assert(pdfCtx.pageLabel === '第 2 页 / 共 3 页', 'formats exact PDF page label')
  assert(
    pdfCtx.pageText.includes('thylakoid lumen') && pdfCtx.pageText.includes('ATP 合成'),
    'includes all bilingual pairs on selected PDF page'
  )
  assert(
    !pdfCtx.pageText.includes('Page one introduction') && !pdfCtx.pageText.includes('Page three discusses'),
    'excludes content from unrelated PDF pages'
  )

  // 2b. PDF 跨页划词
  const crossPageCtx = resolveSelectionContext(pdfDoc, {
    selectedText: 'chemiosmosis',
    sourceSide: 'en',
    pageNumber: 2,
    endPageNumber: 3
  })
  assert(crossPageCtx.pageLabel === '第 2~3 页 / 共 3 页', 'formats cross-page PDF label')
  assert(
    crossPageCtx.pageText.includes('--- 第 2 页 ---') && crossPageCtx.pageText.includes('--- 第 3 页 ---'),
    'includes both pages on cross-page selection'
  )

  // 2c. PDF 选中被过滤掉的公式文本时补充原始文本层
  const formulaCtx = resolveSelectionContext(pdfDoc, {
    selectedText: 'Δp = Δψ - 2.3RT/F ΔpH',
    sourceSide: 'en',
    pageNumber: 2,
    fallbackPageText: 'Protons accumulate... Formula: Δp = Δψ - 2.3RT/F ΔpH'
  })
  assert(
    formulaCtx.pageText.includes('【本页原始文本层补充】') && formulaCtx.pageText.includes('Δp = Δψ'),
    'appends raw PDF text layer when selected text is outside filtered pairs'
  )

  // 3. Prompt 构造完整性校验
  const promptMessages = buildSelectionAskMessages(pdfCtx, [
    { role: 'user', quote: 'proton-motive force', content: '这里的质子动力由哪两部分组成？' },
    { role: 'assistant', content: '由跨膜电位差和 pH 梯度两部分组成。' },
    { role: 'user', content: '在本页语境里哪一部分占主导？' }
  ])
  assert(promptMessages.length === 4, 'builds system + 3 conversation turns')
  const sys = promptMessages[0].content
  assert(sys.includes('【当前文档简介】') && sys.includes(pdfDoc.profile!.summary), 'system prompt includes doc summary')
  assert(
    sys.includes('【内容类型定位】') &&
      sys.includes('生命科学 · 植物生理') &&
      sys.includes('学术综述') &&
      sys.includes('生物化学研究生'),
    'system prompt includes content type positioning'
  )
  assert(sys.includes('【选中文字所在整页背景上下文（第 2 页 / 共 3 页）】'), 'system prompt includes full page context header')
  assert(sys.includes('thylakoid = 类囊体'), 'system prompt includes key terms')
  assert(
    promptMessages[1].content.includes('【引用内容】\n> proton-motive force') &&
      promptMessages[1].content.includes('【我的问题】\n这里的质子动力由哪两部分组成？'),
    'first user turn formats embedded quote and question'
  )
  assert(
    promptMessages[3].content === '在本页语境里哪一部分占主导？',
    'follow-up turn without new quote stays clean'
  )

  // 4. 非 PDF 流式文档（Markdown）：按当前视口可见段落组页 + 无 profile 降级
  const mdDoc: DocData = {
    id: 'doc_md_1',
    title: 'Distributed Consensus Notes',
    name: 'consensus.md',
    sourcePath: '/tmp/consensus.md',
    folderId: 'root',
    sourceFormat: 'md',
    direction: 'en-zh',
    createdAt: 1,
    updatedAt: 1,
    pct: 40,
    lastParaIdx: 2,
    lastParaId: 'p2',
    offsetRatio: 0,
    readMask: [0, 1, 2],
    profile: null,
    pairsCount: 5,
    translatedCount: 5,
    translationStatus: 'done',
    pairs: Array.from({ length: 5 }, (_, i) => ({
      id: `p${i}`,
      en: `Paragraph ${i + 1}: ` + 'Consensus protocols replicate deterministic state machines across faulty nodes. '.repeat(4),
      zh: `第 ${i + 1} 段：` + '共识协议在容错节点之间复制确定性状态机。'.repeat(4),
      zhStatus: 'done' as const
    }))
  }

  const mdCtx = resolveSelectionContext(mdDoc, {
    selectedText: 'deterministic state machines',
    sourceSide: 'en',
    paraIdx: 2,
    visibleParaIndices: [1, 2, 3]
  })
  assert(mdCtx.domain === '未定位' && mdCtx.summary === '', 'gracefully handles doc without profile')
  assert(mdCtx.pageLabel === '当前页（第 2~4 段 / 共 5 段）', 'builds visible-page label for flow documents')
  assert(
    mdCtx.pageText.includes('[§2]') && mdCtx.pageText.includes('[§3]') && mdCtx.pageText.includes('[§4]'),
    'includes visible paragraphs in non-PDF page context'
  )

  // 5. 主进程服务参数校验（隔离临时 userData）
  saveDoc(pdfDoc)
  let missingDocErr = ''
  try {
    await askSelection({
      context: { docId: 'non_existent', selectedText: 'test' },
      messages: [{ role: 'user', content: '解释一下' }]
    })
  } catch (err) {
    missingDocErr = err instanceof Error ? err.message : String(err)
  }
  assert(missingDocErr.includes('文档不存在'), 'rejects missing document clearly')

  let emptyMsgErr = ''
  try {
    await askSelection({
      context: { docId: pdfDoc.id, selectedText: '' },
      messages: [{ role: 'user', content: '   ' }]
    })
  } catch (err) {
    emptyMsgErr = err instanceof Error ? err.message : String(err)
  }
  assert(emptyMsgErr.includes('请输入要向 AI 询问的内容'), 'rejects blank question cleanly')

  console.log('\nALL SELECTION ASK SMOKE TESTS PASSED')
}

run()
  .catch((err) => {
    console.error('UNEXPECTED ERROR:', err)
    process.exit(1)
  })
  .finally(() => {
    rmSync(testUserData, { recursive: true, force: true })
  })
