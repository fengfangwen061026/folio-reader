// 冒烟测试：知识库助手（LLM 客户端加固、消息清洗、检索、progress 解析、流式与持久化、Markdown 防 XSS）
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { join } from 'node:path'
import type { DocData } from '@shared/types'
import {
  assistantChat,
  buildDocContext,
  buildKnowledgeBaseContext,
  cancelAssistantRequest,
  cleanupDocAssistantData,
  clearAssistantSession,
  extractProgress,
  readAssistantSession,
  removeProgressQuestion,
  resetProgressSummary,
  sanitizeConversationMessages,
  stripStreamingProgress,
  tokenizeQuery
} from '../../src/main/services/assistant.ts'
import { scopeToKey } from '@shared/ipc'
import {
  extractMessageContent,
  resolveCompletionsUrl,
  stripThinkingBlocks
} from '../../src/main/services/llm.ts'
import * as docstore from '../../src/main/storage/docstore.ts'
import { saveSettings } from '../../src/main/storage/settings.ts'
import { renderMarkdown } from '../../src/renderer/src/utils/markdown.ts'

const assert = (cond: boolean, msg: string): void => {
  if (!cond) {
    console.error('FAIL:', msg)
    process.exit(1)
  }
  console.log('PASS:', msg)
}

/* ============ 1. LLM 工具函数 ============ */
assert(
  resolveCompletionsUrl('https://api.example.com/v1/') === 'https://api.example.com/v1/chat/completions',
  'appends /chat/completions to standard baseUrl'
)
assert(
  resolveCompletionsUrl('https://api.example.com/v1/chat/completions/') ===
    'https://api.example.com/v1/chat/completions',
  'does not duplicate /chat/completions when already provided'
)
assert(
  extractMessageContent([{ type: 'text', text: 'Hello ' }, { type: 'text', text: 'World' }]) ===
    'Hello World',
  'extracts text from structured content array'
)
assert(
  stripThinkingBlocks('<think>internal reasoning</think>\n最终答案') === '最终答案',
  'strips thinking blocks while keeping final answer'
)
assert(
  stripThinkingBlocks('<think>only thought</think>') === '<think>only thought</think>',
  'falls back cleanly if stripping leaves empty text'
)

/* ============ 2. 作用域与路径安全 ============ */
assert(scopeToKey({ type: 'doc', docId: '../../etc/passwd' }) === 'doc-etc_passwd', 'sanitizes scope keys')
assert(scopeToKey({ type: 'doc', docId: 'doc_1' }) === 'doc-doc_1', 'doc scope key formatted')
assert(scopeToKey({ type: 'folder', folderId: 'f1' }) === 'folder-f1', 'folder scope key formatted')

/* ============ 3. 对话历史清洗（防 400） ============ */
const sanitized = sanitizeConversationMessages([
  { role: 'assistant', content: '欢迎语（绝不应排在最前面）' },
  { role: 'user', content: '第一个问题' },
  { role: 'assistant', content: '请求失败', isError: true },
  { role: 'user', content: '重试后的问题' },
  { role: 'assistant', content: '第一轮回答' },
  { role: 'user', content: '第二轮追问' }
])
assert(sanitized[0]?.role === 'user', 'drops leading assistant messages')
assert(
  sanitized.every((m) => m.content !== '请求失败'),
  'excludes error bubbles from API payload'
)
assert(
  sanitized.length === 3 &&
    sanitized[0].role === 'user' &&
    sanitized[1].role === 'assistant' &&
    sanitized[2].role === 'user',
  'merges adjacent same-role messages to enforce strict alternation'
)

/* ============ 4. progress 解析与流式隐藏 ============ */
const p1 = extractProgress(
  '这是正文内容。\n\n```PROGRESS\n{"read": "§2 方法", "questions": "样本量是否足够？", "nextStart": "§3 结果",}\n```'
)
assert(p1.text === '这是正文内容。', 'strips fenced progress block case-insensitively')
assert(
  Array.isArray(p1.progress?.read) && p1.progress?.read.length === 1 && p1.progress.read[0] === '§2 方法',
  'wraps scalar string read into single-element array instead of splitting characters'
)
assert(
  p1.progress?.questions?.[0] === '样本量是否足够？' && p1.progress?.nextStart === '§3 结果',
  'parses trailing comma JSON and scalar questions cleanly'
)

const pBroken = extractProgress('正文依旧干净\n```progress\n{not valid json\n```')
assert(
  pBroken.text === '正文依旧干净' && pBroken.progress === null,
  'strips malformed progress block without leaking raw JSON to user'
)

assert(
  stripStreamingProgress('正在回复正文\n```progress\n{"read": ["§1"]') === '正在回复正文',
  'hides unclosed trailing progress block during streaming'
)
assert(
  stripStreamingProgress('<think>思考中') === '',
  'hides unclosed thinking block during streaming'
)

/* ============ 5. 查询分词与长文档/跨文档检索 ============ */
const q1 = tokenizeQuery('请问第5页的 gpt4 和 top10 在 §12 和第18段怎么解释？')
assert(q1.pageHints.includes(5) && q1.pageHints.length === 1, 'extracts page 5 without false positives from gpt4/top10')
assert(q1.paraHints.includes(12) && q1.paraHints.includes(18) && !q1.paraHints.includes(5), 'extracts para hints cleanly without mixing page number')

const longPairs = Array.from({ length: 90 }, (_, i) => ({
  id: `p${i}`,
  en:
    i === 79
      ? 'Chloroplast ATP synthase uses the proton motive force across the thylakoid membrane to synthesize ATP.'
      : `Filler paragraph ${i + 1} discussing general botanical background and experimental protocol details. `.repeat(8),
  zh:
    i === 79
      ? '叶绿体 ATP 合酶利用类囊体膜两侧的质子动力势来合成 ATP。'
      : `第 ${i + 1} 段常规背景说明与实验步骤描述，用于构造超长文档上下文窗口测试。`.repeat(6),
  zhStatus: 'done' as const,
  bbox: { x: 0, y: 0, width: 100, height: 20, page: Math.floor(i / 5) + 1 }
}))

const longDoc: DocData = {
  id: 'doc_long',
  title: 'Plant Bioenergetics',
  name: 'bioenergetics.pdf',
  sourcePath: '/tmp/bioenergetics.pdf',
  folderId: 'root',
  sourceFormat: 'pdf',
  direction: 'en-zh',
  createdAt: Date.now(),
  updatedAt: Date.now(),
  pct: 5,
  lastParaIdx: 2,
  lastParaId: 'p2',
  offsetRatio: 0,
  readMask: [0, 1, 2],
  profile: {
    title: 'Plant Bioenergetics',
    domain: '生命科学 · 植物生理',
    summary: '探讨光合作用能量转换机制。',
    audience: '研究生',
    style: '学术综述',
    keyTerms: [{ en: 'thylakoid', zh: '类囊体', note: '叶绿体内部膜结构' }],
    outline: []
  },
  pairsCount: longPairs.length,
  translatedCount: longPairs.length,
  translationStatus: 'done',
  pairs: longPairs
}

const longCtx = buildDocContext(
  longDoc,
  { read: [], questions: [], nextStart: '', raw: '' },
  '类囊体膜质子动力势和 ATP 合酶是如何工作的？',
  12_000
)
assert(
  longCtx.contextBlock.includes('§80') && longCtx.contextBlock.includes('质子动力势'),
  'retrieves matching paragraph deep inside a long document beyond prefix truncation'
)
assert(longCtx.contextBlock.includes('省略'), 'marks omitted ranges transparently in long doc context')

const docB: DocData = {
  ...longDoc,
  id: 'doc_b',
  title: 'CRISPR Guide',
  name: 'crispr.md',
  sourceFormat: 'md',
  profile: null,
  pairs: [
    {
      id: 'p0',
      en: 'CRISPR-Cas9 introduces targeted double-strand breaks guided by sgRNA.',
      zh: 'CRISPR-Cas9 在 sgRNA 引导下引入定点双链断裂。',
      zhStatus: 'done'
    }
  ],
  pairsCount: 1,
  translatedCount: 1
}

const kbCtx = buildKnowledgeBaseContext([longDoc, docB], '全部知识库', '对比类囊体 ATP 合酶与 CRISPR-Cas9')
assert(
  kbCtx.citations.some((c) => c.docId === 'doc_long') && kbCtx.citations.some((c) => c.docId === 'doc_b'),
  'cross-document retrieval cites both relevant documents'
)
assert(
  kbCtx.contextBlock.includes('CRISPR-Cas9') && kbCtx.contextBlock.includes('类囊体'),
  'cross-document context includes excerpts from multiple matched docs'
)

/* ============ 6. Markdown 防 XSS 与基础排版 ============ */
const mdHtml = renderMarkdown(
  '### 标题\n\n含 **粗体**、[P3 §12]、<script>alert(1)</script>、[坏链接](javascript:alert(1)) 和 [文档](https://example.com)\n\n- 项 1\n- 项 2'
)
assert(
  !mdHtml.includes('<script>') && mdHtml.includes('&lt;script&gt;'),
  'escapes raw HTML tags to prevent XSS'
)
assert(
  !mdHtml.includes('href="javascript:') && mdHtml.includes('href="https://example.com"'),
  'blocks javascript: links while allowing safe https links'
)
assert(mdHtml.includes('<h3>标题</h3>') && mdHtml.includes('<strong>粗体</strong>'), 'renders headings and bold text')
assert(mdHtml.includes('class="md-ref">P3 §12</span>'), 'highlights section citations cleanly')

/* ============ 7. 端到端 Mock LLM 流式 / 非流式 / 取消 / 持久化测试 ============ */
const testRoot = '/tmp/reader-test'
rmSync(testRoot, { recursive: true, force: true })
mkdirSync(testRoot, { recursive: true })

docstore.saveDoc(longDoc)
docstore.saveDoc(docB)

let serverMode: 'sse' | 'json' | 'temp400' | 'slow-cancel' = 'sse'
let tempAttempts = 0
let lastReceivedMessages: { role: string; content: string }[] = []

const server = createServer((req, res) => {
  let rawBody = ''
  req.on('data', (chunk) => {
    rawBody += chunk
  })
  req.on('end', () => {
    const body = JSON.parse(rawBody || '{}') as {
      messages?: { role: string; content: string }[]
      temperature?: number
    }
    lastReceivedMessages = body.messages ?? []

    if (serverMode === 'temp400' && body.temperature !== undefined) {
      tempAttempts++
      res.writeHead(400, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ error: { message: 'Unsupported parameter: temperature' } }))
      return
    }

    if (serverMode === 'json' || serverMode === 'temp400') {
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(
        JSON.stringify({
          choices: [
            {
              message: {
                content:
                  '这是 JSON 非流式回退回答 [§80]。\n```progress\n{"read": ["§80 能量转换"], "resolvedQuestions": ["质子梯度的来源是什么？"], "nextStart": "§81"}\n```'
              }
            }
          ]
        })
      )
      return
    }

    if (serverMode === 'slow-cancel') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream' })
      res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: '先输出前半段内容' } }] })}\n\n`)
      const timer = setTimeout(() => {
        if (!res.writableEnded) {
          res.write('data: [DONE]\n\n')
          res.end()
        }
      }, 8_000)
      req.on('close', () => clearTimeout(timer))
      return
    }

    // 默认 SSE 流式响应
    res.writeHead(200, { 'Content-Type': 'text/event-stream' })
    const chunks = [
      '核心答案：',
      '叶绿体 ATP 合酶利用质子动力势 [P16 §80]。\n\n',
      '```progress\n',
      '{"read": ["§1 导言"], "questions": ["质子梯度的来源是什么？"], "nextStart": "§2 光反应"}\n',
      '```'
    ]
    for (const piece of chunks) {
      res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: piece } }] })}\n\n`)
    }
    res.write('data: [DONE]\n\n')
    res.end()
  })
})

await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()))
const addr = server.address()
if (!addr || typeof addr === 'string') throw new Error('failed to bind mock server')

// 配置指向本地 mock 服务（仅测试用假凭证）
saveSettings({
  baseUrl: `http://127.0.0.1:${addr.port}/v1/chat/completions`,
  model: 'mock-model',
  key: 'test-only-dummy-key'
})

try {
  // 7a. SSE 流式 + 进度落盘 + 会话持久化
  const deltas: string[] = []
  const fakeSender = {
    isDestroyed: () => false,
    send: (_channel: string, payload: { type: string; content?: string }) => {
      if (payload.type === 'delta' && payload.content) deltas.push(payload.content)
    }
  } as unknown as Parameters<typeof assistantChat>[1]['sender']

  const r1 = await assistantChat(
    [
      { role: 'assistant', content: '不应发出的开场白' },
      { role: 'user', content: 'ATP 合酶怎么工作？' }
    ],
    { scope: { type: 'doc', docId: longDoc.id }, mode: 'tutor', requestId: 'req_sse_1', sender: fakeSender }
  )
  assert(
    lastReceivedMessages[0]?.role === 'system' && lastReceivedMessages[1]?.role === 'user',
    'API request starts with system followed immediately by user'
  )
  assert(
    deltas.length > 0 && deltas.every((d) => !d.includes('```progress')),
    'streamed deltas never expose progress protocol block'
  )
  assert(
    r1.reply.includes('质子动力势') && !r1.reply.includes('```progress'),
    'final SSE reply keeps clean answer and strips progress block'
  )
  assert(
    r1.progress.nextStart === '§2 光反应' && r1.progress.questions.includes('质子梯度的来源是什么？'),
    'persists doc-tutor progress summary'
  )

  const session1 = readAssistantSession({ type: 'doc', docId: longDoc.id })
  assert(session1.messages.length === 2, 'persists user + assistant turn to session storage')

  // 7b. temperature 400 自动回退 + 非流式 JSON 自动降级 + resolvedQuestions 消疑
  serverMode = 'temp400'
  const r2 = await assistantChat(
    [...session1.messages, { role: 'user', content: '我懂了，继续下一节' }],
    { scope: { type: 'doc', docId: longDoc.id }, mode: 'tutor', requestId: 'req_json_2' }
  )
  assert(tempAttempts === 1, 'automatically retries without temperature on 400 unsupported param')
  assert(r2.reply.includes('JSON 非流式回退回答'), 'falls back seamlessly when server returns JSON instead of SSE')
  assert(
    r2.progress.questions.length === 0 && r2.progress.nextStart === '§81',
    'resolves completed question and advances nextStart'
  )
  assert(
    (r2.progress.raw.match(/^### /gm) ?? []).length === 2,
    'retains multiple conversation log entries in progress markdown'
  )

  // 7c. 手动删除疑问 / 重置进度 / 清空会话
  writeFileSync(
    join(testRoot, 'data', '.doc-tutor', `进度-${longDoc.id}.md`),
    '# 导读进度\n\n## 已读章节\n- §1\n\n## 疑问清单\n- [ ] 待删疑问\n\n## 下次起点\n§2\n',
    'utf-8'
  )
  const afterRemove = removeProgressQuestion({ type: 'doc', docId: longDoc.id }, '待删疑问')
  assert(afterRemove.questions.length === 0, 'removeProgressQuestion deletes specified question')
  const afterReset = resetProgressSummary({ type: 'doc', docId: longDoc.id })
  assert(afterReset.read.length === 0 && afterReset.nextStart === '', 'resetProgressSummary clears progress file')
  const afterClear = clearAssistantSession({ type: 'doc', docId: longDoc.id })
  assert(afterClear.messages.length === 0, 'clearAssistantSession clears saved chat messages')

  // 7d. 流式途中用户点击停止（取消请求并保留已生成片段）
  serverMode = 'slow-cancel'
  let cancelTriggered = false
  const cancelSender = {
    isDestroyed: () => false,
    send: (_channel: string, payload: { type: string; content?: string }) => {
      if (payload.type === 'delta' && payload.content && !cancelTriggered) {
        cancelTriggered = true
        setTimeout(() => cancelAssistantRequest('req_cancel_3'), 20)
      }
    }
  } as unknown as Parameters<typeof assistantChat>[1]['sender']

  const r3 = await assistantChat([{ role: 'user', content: '长回答测试' }], {
    scope: { type: 'all' },
    requestId: 'req_cancel_3',
    sender: cancelSender
  })
  assert(
    r3.aborted === true && r3.reply.includes('先输出前半段内容'),
    'cancellation aborts in-flight stream cleanly and keeps partial answer'
  )

  // 7e. 删除文档联动清理
  writeFileSync(join(testRoot, 'data', '.doc-tutor', `进度-${longDoc.id}.md`), 'progress')
  mkdirSync(join(testRoot, 'data', '.doc-tutor', 'sessions'), { recursive: true })
  writeFileSync(join(testRoot, 'data', '.doc-tutor', 'sessions', `doc-${longDoc.id}.json`), '[]')
  assert(
    existsSync(join(testRoot, 'data', '.doc-tutor', `进度-${longDoc.id}.md`)) &&
      existsSync(join(testRoot, 'data', '.doc-tutor', 'sessions', `doc-${longDoc.id}.json`)),
    'assistant data exists before cleanup'
  )
  cleanupDocAssistantData(longDoc.id)
  assert(
    !existsSync(join(testRoot, 'data', '.doc-tutor', `进度-${longDoc.id}.md`)) &&
      !existsSync(join(testRoot, 'data', '.doc-tutor', 'sessions', `doc-${longDoc.id}.json`)),
    'cleanupDocAssistantData removes doc session file'
  )
} finally {
  server.close()
  rmSync(testRoot, { recursive: true, force: true })
}

console.log('\nALL ASSISTANT SMOKE TESTS PASSED')
