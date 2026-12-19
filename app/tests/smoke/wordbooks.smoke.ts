// 冒烟测试：按文件夹（含子文件夹）划分的独立单词本、动态归属、状态持久化与按单词本导出
import { rmSync } from 'node:fs'
import type { DocData, Folder, WordItem } from '../../src/shared/types.ts'
import { ALL_WORDBOOK_ID, ROOT_FOLDER } from '../../src/shared/types.ts'
import {
  buildFolderTree,
  collectDescendantFolderIds,
  extractSentenceContaining,
  flattenFolderTree,
  getFolderPath,
  getMatchingWordbooksForFolder,
  getWordsForWordbook,
  normalizeWordbookFolderIds
} from '../../src/shared/wordbooks.ts'
import * as docstore from '../../src/main/storage/docstore.ts'

const assert = (cond: boolean, msg: string): void => {
  if (!cond) {
    console.error('FAIL:', msg)
    process.exit(1)
  }
  console.log('PASS:', msg)
}

const assertThrows = (fn: () => void, msg: string): void => {
  let threw = false
  try {
    fn()
  } catch {
    threw = true
  }
  assert(threw, msg)
}

const testDataDir = '/tmp/reader-test/data'
rmSync(testDataDir, { recursive: true, force: true })

try {
  /* ===== 1. 文件夹树与子文件夹递归收集（纯函数） ===== */
  const folders: Folder[] = [
    { id: ROOT_FOLDER, name: '未分类', parentId: null, order: -1 },
    { id: 'f_cs', name: 'CS 论文', parentId: null, order: 1 },
    { id: 'f_llm', name: 'LLM', parentId: 'f_cs', order: 2 },
    { id: 'f_attn', name: 'Attention', parentId: 'f_llm', order: 3 },
    { id: 'f_sys', name: 'Systems', parentId: 'f_cs', order: 4 },
    { id: 'f_econ', name: '经济学', parentId: null, order: 5 }
  ]

  const tree = buildFolderTree(folders)
  assert(tree.length === 3, '顶层包含 未分类 / CS 论文 / 经济学 3 个根文件夹')
  const flat = flattenFolderTree(folders)
  const attnNode = flat.find((n) => n.folder.id === 'f_attn')
  assert(attnNode?.depth === 2 && attnNode.path === 'CS 论文 / LLM / Attention', '多层子文件夹深度与路径正确')
  assert(getFolderPath('f_attn', folders) === 'CS 论文 / LLM / Attention', 'getFolderPath 返回完整路径')

  const csScope = collectDescendantFolderIds(['f_cs'], folders)
  assert(
    csScope.size === 4 &&
      csScope.has('f_cs') &&
      csScope.has('f_llm') &&
      csScope.has('f_attn') &&
      csScope.has('f_sys') &&
      !csScope.has('f_econ'),
    '递归收集父文件夹及其全部多层子文件夹'
  )

  const normalizedIds = normalizeWordbookFolderIds(['f_cs', 'f_attn', 'f_cs', 'f_nonexistent'], folders)
  assert(
    normalizedIds.length === 1 && normalizedIds[0] === 'f_cs',
    '规范化自动去重、去掉已由上级涵盖的子文件夹及无效 ID'
  )

  // 环路保护
  const cyclicFolders: Folder[] = [
    { id: 'a', name: 'A', parentId: 'b', order: 0 },
    { id: 'b', name: 'B', parentId: 'a', order: 1 }
  ]
  const cyclicFlat = flattenFolderTree(cyclicFolders)
  assert(cyclicFlat.length === 2, '异常循环 parentId 不死循环且不丢失文件夹')
  const cyclicScope = collectDescendantFolderIds(['a'], cyclicFolders)
  assert(cyclicScope.size === 2 && cyclicScope.has('a') && cyclicScope.has('b'), '循环 parentId 下递归收集安全结束')

  // 原句提取
  const longPara =
    'First sentence introduces the topic cleanly. Second sentence explains how self-attention aggregates token context across sequences. Third sentence concludes.'
  const extracted = extractSentenceContaining(longPara, 'aggregates')
  assert(
    extracted.includes('self-attention aggregates token context') && !extracted.includes('First sentence'),
    'extractSentenceContaining 精准定位目标词所在原句'
  )

  /* ===== 2. docstore 持久化 + 多单词本动态收录 ===== */
  docstore.saveFolders(folders)

  const makeDoc = (id: string, name: string, folderId: string): DocData => ({
    id,
    title: name,
    name,
    sourcePath: `/tmp/${name}`,
    folderId,
    sourceFormat: 'pdf',
    direction: 'en-zh',
    createdAt: Date.now(),
    updatedAt: Date.now(),
    pct: 0,
    lastParaIdx: 0,
    lastParaId: 'p0',
    offsetRatio: 0,
    readMask: [],
    profile: null,
    pairsCount: 1,
    translatedCount: 1,
    translationStatus: 'done',
    pairs: [{ id: 'p0', en: 'Attention is all you need.', zh: '注意力机制足矣。', zhStatus: 'done' }]
  })

  docstore.saveDoc(makeDoc('doc_llm', 'llm-survey.pdf', 'f_llm'))
  docstore.saveDoc(makeDoc('doc_attn', 'attention.pdf', 'f_attn'))
  docstore.saveDoc(makeDoc('doc_econ', 'macro-econ.pdf', 'f_econ'))

  assertThrows(() => docstore.createWordbook({ name: '   ', folderIds: ['f_cs'] }), '空名称创建单词本会被拒绝')
  assertThrows(() => docstore.createWordbook({ name: '空范围', folderIds: [] }), '未选文件夹创建单词本会被拒绝')

  const wbCs = docstore.createWordbook({ name: 'CS 论文', folderIds: ['f_cs', 'f_attn'] })
  const wbAttn = docstore.createWordbook({ name: 'Attention 专题', folderIds: ['f_attn'] })
  const wbEcon = docstore.createWordbook({ name: '经济学', folderIds: ['f_econ'] })
  assert(wbCs.folderIds.length === 1 && wbCs.folderIds[0] === 'f_cs', '创建单词本时自动折叠冗余子文件夹')

  const matchedForAttn = getMatchingWordbooksForFolder('f_attn', docstore.listWordbooks(), docstore.listFolders())
  assert(
    matchedForAttn.length === 2 && matchedForAttn[0].id === wbAttn.id && matchedForAttn[1].id === wbCs.id,
    '文件夹匹配的单词本按范围由精准到宽泛排序'
  )

  // 添加词条：同词不同文档/领域不互吞，同文档重复查词去重
  docstore.addWord({
    id: 'w_attn_1',
    word: 'transformer',
    phon: '/trænsˈfɔːrmər/',
    pos: 'n.',
    def: '变换器神经网络架构',
    src: 'attention.pdf',
    eg: 'The Transformer relies entirely on attention.',
    time: '刚刚',
    docId: 'doc_attn',
    folderId: 'f_attn'
  })
  // 同一文档再次添加同词应去重
  docstore.addWord({
    id: 'w_attn_dup',
    word: 'Transformer',
    phon: '',
    def: '重复项',
    src: 'attention.pdf',
    eg: '',
    time: '刚刚',
    docId: 'doc_attn',
    folderId: 'f_attn'
  })
  // 另一文档（经济学）添加同词不应被吞掉
  docstore.addWord({
    id: 'w_econ_1',
    word: 'transformer',
    phon: '/trænsˈfɔːrmər/',
    def: '产业转型推动者',
    src: 'macro-econ.pdf',
    eg: 'Infrastructure acts as an economic transformer.',
    time: '刚刚',
    docId: 'doc_econ',
    folderId: 'f_econ'
  })
  // 兼容旧版数据（无 docId/folderId，仅靠 src 匹配到 doc_llm）
  docstore.addWord({
    id: 'w_legacy_llm',
    word: 'hallucination',
    phon: '/həˌluːsɪˈneɪʃən/',
    def: '模型幻觉',
    src: 'llm-survey.pdf',
    eg: 'LLMs can suffer from hallucination.',
    time: '2026-12-01'
  })

  const allWords = docstore.listWords()
  assert(allWords.length === 3, `同文档去重且跨文档保留独立词条（共 ${allWords.length} 词）`)
  assert(allWords.every((w) => w.time !== '刚刚'), '新词不再落盘硬编码的「刚刚」时间')

  let docs = docstore.listDocs()
  let currentFolders = docstore.listFolders()
  const csWords = getWordsForWordbook(wbCs, allWords, docs, currentFolders)
  const attnWords = getWordsForWordbook(wbAttn, allWords, docs, currentFolders)
  const econWords = getWordsForWordbook(wbEcon, allWords, docs, currentFolders)

  assert(
    csWords.length === 2 &&
      csWords.some((w) => w.id === 'w_attn_1') &&
      csWords.some((w) => w.id === 'w_legacy_llm'),
    '父文件夹单词本自动收录子文件夹与孙文件夹（含旧版 src 兼容词条）'
  )
  assert(attnWords.length === 1 && attnWords[0].id === 'w_attn_1', '子文件夹单词本仅收录自身范围')
  assert(econWords.length === 1 && econWords[0].id === 'w_econ_1', '独立文件夹单词本互不串词')

  /* ===== 3. 新增子文件夹自动纳入 + 文档移动跟随同步 + 删除文档保留兜底 ===== */
  const withRag: Folder[] = [
    ...currentFolders,
    { id: 'f_rag', name: 'RAG', parentId: 'f_llm', order: 6 }
  ]
  docstore.saveFolders(withRag)
  docstore.saveDoc(makeDoc('doc_rag', 'rag-guide.pdf', 'f_rag'))
  docstore.addWord({
    id: 'w_rag_1',
    word: 'retrieval',
    phon: '/rɪˈtriːvəl/',
    def: '检索',
    src: 'rag-guide.pdf',
    eg: 'Retrieval-augmented generation.',
    time: '',
    docId: 'doc_rag'
  })

  docs = docstore.listDocs()
  currentFolders = docstore.listFolders()
  assert(
    getWordsForWordbook(wbCs, docstore.listWords(), docs, currentFolders).some((w) => w.id === 'w_rag_1'),
    '后续新建的子文件夹无需重新配置，自动被上级单词本收录'
  )

  // 将 doc_rag 移到经济学文件夹
  docstore.moveDoc('doc_rag', 'f_econ')
  docs = docstore.listDocs()
  assert(
    !getWordsForWordbook(wbCs, docstore.listWords(), docs, currentFolders).some((w) => w.id === 'w_rag_1') &&
      getWordsForWordbook(wbEcon, docstore.listWords(), docs, currentFolders).some((w) => w.id === 'w_rag_1'),
    '文档移动文件夹后，单词本收录自动跟随更新'
  )

  // 即使之后删除 doc_rag，词条仍保留最新 folderId=f_econ
  docstore.deleteDoc('doc_rag')
  docs = docstore.listDocs()
  assert(
    getWordsForWordbook(wbEcon, docstore.listWords(), docs, currentFolders).some((w) => w.id === 'w_rag_1'),
    '文档删除后词条保留最新文件夹快照，仍归属对应单词本'
  )

  /* ===== 4. 复习掌握状态持久化 & 编辑 ===== */
  docstore.updateWord({ id: 'w_attn_1', known: true, reviewCount: 2, def: 'Transformer 架构（已修订）' })
  const reloadedAttnWord: WordItem | undefined = docstore.listWords().find((w) => w.id === 'w_attn_1')
  assert(
    reloadedAttnWord?.known === true &&
      reloadedAttnWord.reviewCount === 2 &&
      reloadedAttnWord.def === 'Transformer 架构（已修订）',
    '单词已掌握状态、复习次数与编辑内容真实持久化'
  )

  /* ===== 5. 按单词本导出 CSV / Markdown ===== */
  const csvAttn = docstore.exportWords({ format: 'csv', wordbookId: wbAttn.id })
  assert(
    csvAttn.startsWith('\uFEFFword,phon,pos,definition,source,folder,example,status,time') &&
      csvAttn.includes('Transformer 架构（已修订）') &&
      csvAttn.includes('已掌握') &&
      !csvAttn.includes('产业转型推动者'),
    'CSV 导出含 UTF-8 BOM、完整列且仅导出当前单词本范围'
  )

  const mdAttn = docstore.exportWords({ format: 'md', wordbookId: wbAttn.id })
  assert(
    mdAttn.includes('# 单词本：Attention 专题') &&
      mdAttn.includes('CS 论文 / LLM / Attention') &&
      mdAttn.includes('[已掌握]') &&
      !mdAttn.includes('retrieval'),
    'Markdown 导出含单词本标题、文件夹范围与掌握状态'
  )

  const mdAll = docstore.exportWords({ format: 'md', wordbookId: ALL_WORDBOOK_ID })
  assert(mdAll.includes('# 全部单词') && mdAll.includes('retrieval'), '全部单词导出包含全部词条')

  /* ===== 6. 更新与删除单词本（不误删词条） ===== */
  docstore.updateWordbook({ id: wbEcon.id, name: '宏观经济词库' })
  assert(docstore.listWordbooks().some((b) => b.id === wbEcon.id && b.name === '宏观经济词库'), '重命名单词本持久化成功')

  docstore.removeWordbook(wbAttn.id)
  assert(!docstore.listWordbooks().some((b) => b.id === wbAttn.id), '删除单词本成功')
  assert(
    docstore.listWords().some((w) => w.id === 'w_attn_1'),
    '删除单词本不会误删已收录的单词记录'
  )

  console.log('\nALL WORDBOOKS SMOKE TESTS PASSED')
} finally {
  rmSync(testDataDir, { recursive: true, force: true })
}
