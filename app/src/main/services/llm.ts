import type { DocProfile, LayoutType } from '@shared/types'
import { loadLlmConfig } from '../storage/settings'

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant'
  content: string
}

export interface ChatOptions {
  messages: ChatMessage[]
  baseUrl?: string
  model?: string
  temperature?: number
  signal?: AbortSignal
  /** 请求或流式空闲超时时间（毫秒），默认 90s */
  timeoutMs?: number
}

export interface ChatStreamOptions extends ChatOptions {
  onDelta?: (delta: string, accumulated: string) => void
}

const DEFAULT_TIMEOUT_MS = 90_000

/** 规范化 OpenAI 兼容端点 URL：支持已包含 /chat/completions 的填写方式 */
export function resolveCompletionsUrl(baseUrl: string): string {
  const cleaned = baseUrl.trim().replace(/\/+$/, '')
  if (!cleaned) return ''
  if (/\/chat\/completions$/i.test(cleaned)) return cleaned
  return `${cleaned}/chat/completions`
}

/** 兼容不同 OpenAI 代理返回的 message/delta content（字符串或内容块数组） */
export function extractMessageContent(content: unknown): string {
  if (typeof content === 'string') return content
  if (Array.isArray(content)) {
    return content
      .map((part) => {
        if (typeof part === 'string') return part
        if (part && typeof part === 'object') {
          const record = part as { type?: unknown; text?: unknown; content?: unknown }
          if (typeof record.text === 'string') return record.text
          if (typeof record.content === 'string') return record.content
        }
        return ''
      })
      .join('')
  }
  return ''
}

/** 去除模型偶发输出的 <think>...</think> 思考过程块；若去除后为空则保留原文本 */
export function stripThinkingBlocks(text: string): string {
  if (!text.includes('<think')) return text
  const stripped = text.replace(/<think>[\s\S]*?<\/think>\s*/gi, '').trim()
  return stripped || text.trim()
}

export function isAbortError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false
  const e = err as { name?: unknown; code?: unknown }
  return e.name === 'AbortError' || e.code === 'ABORT_ERR'
}

function formatHttpError(status: number, body: string): Error {
  const snippet = body.replace(/\s+/g, ' ').trim().slice(0, 260)
  if (status === 401 || status === 403) {
    return new Error(`LLM 鉴权失败（${status}）：请检查「设置」页 API Key 或模型权限${snippet ? `（${snippet}）` : ''}`)
  }
  if (status === 404) {
    return new Error(`LLM 接口地址不存在（404）：请检查 Base URL 与 Model 名称${snippet ? `（${snippet}）` : ''}`)
  }
  if (status === 429) {
    return new Error(`LLM 请求过于频繁或额度不足（429）${snippet ? `：${snippet}` : ''}`)
  }
  if (status >= 500) {
    return new Error(`LLM 服务端异常（${status}），请稍后重试${snippet ? `：${snippet}` : ''}`)
  }
  return new Error(`LLM 请求失败（${status}）${snippet ? `：${snippet}` : ''}`)
}

function formatNetworkError(err: unknown, timedOut: boolean, timeoutMs: number): Error {
  if (timedOut) {
    return new Error(`LLM 请求超时（超过 ${Math.round(timeoutMs / 1000)} 秒无响应），请检查网络或切换模型`)
  }
  if (isAbortError(err)) {
    const abortErr = new Error('已取消生成')
    abortErr.name = 'AbortError'
    return abortErr
  }
  const msg = err instanceof Error ? err.message : String(err)
  if (/fetch failed|ECONNREFUSED|ENOTFOUND|ETIMEDOUT|network/i.test(msg)) {
    return new Error(`无法连接到 LLM 服务（${msg}），请检查 Base URL 与网络连接`)
  }
  return err instanceof Error ? err : new Error(msg)
}

function shouldRetryWithoutTemperature(status: number, body: string, hasTemp: boolean): boolean {
  if (!hasTemp || status !== 400) return false
  return /temperature|unsupported[_\s-]?param|unsupported[_\s-]?value/i.test(body)
}

async function fetchCompletions(
  opts: ChatOptions,
  stream: boolean,
  includeTemperature: boolean
): Promise<{ res: Response; resetIdleTimer: () => void; cleanup: () => void; wasTimedOut: () => boolean }> {
  const { baseUrl, model, key } = loadLlmConfig()
  const endpoint = resolveCompletionsUrl(opts.baseUrl ?? baseUrl)
  const mdl = (opts.model ?? model).trim()
  if (!endpoint || !mdl || !key) {
    throw new Error('LLM 未配置：请在「设置」页填写 Base URL / Model / API Key')
  }

  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS
  const controller = new AbortController()
  let timedOut = false
  let timer: ReturnType<typeof setTimeout> | null = null

  const resetIdleTimer = (): void => {
    if (timer) clearTimeout(timer)
    timer = setTimeout(() => {
      timedOut = true
      controller.abort()
    }, timeoutMs)
  }

  const onExternalAbort = (): void => {
    controller.abort()
  }

  if (opts.signal) {
    if (opts.signal.aborted) {
      controller.abort()
    } else {
      opts.signal.addEventListener('abort', onExternalAbort, { once: true })
    }
  }

  const cleanup = (): void => {
    if (timer) {
      clearTimeout(timer)
      timer = null
    }
    opts.signal?.removeEventListener('abort', onExternalAbort)
  }

  resetIdleTimer()

  const payload: Record<string, unknown> = {
    model: mdl,
    messages: opts.messages
  }
  if (includeTemperature) {
    payload.temperature = opts.temperature ?? 0.3
  }
  if (stream) {
    payload.stream = true
  }

  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${key}`,
        ...(stream ? { Accept: 'text/event-stream, application/json' } : {})
      },
      body: JSON.stringify(payload),
      signal: controller.signal
    })
    resetIdleTimer()
    return { res, resetIdleTimer, cleanup, wasTimedOut: () => timedOut }
  } catch (err) {
    cleanup()
    throw formatNetworkError(err, timedOut, timeoutMs)
  }
}

/** OpenAI 兼容协议的 chat/completions 客户端（任何兼容 provider 通用） */
export async function chat(opts: ChatOptions): Promise<string> {
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS
  for (let attempt = 0; attempt < 2; attempt++) {
    const includeTemp = attempt === 0
    const { res, cleanup, wasTimedOut } = await fetchCompletions(opts, false, includeTemp)
    try {
      if (!res.ok) {
        const body = await res.text().catch(() => '')
        if (shouldRetryWithoutTemperature(res.status, body, includeTemp)) {
          continue
        }
        throw formatHttpError(res.status, body)
      }
      const data = (await res.json()) as {
        choices?: { message?: { content?: unknown }; text?: unknown }[]
      }
      const rawContent =
        extractMessageContent(data.choices?.[0]?.message?.content) ||
        (typeof data.choices?.[0]?.text === 'string' ? data.choices[0].text : '')
      const content = stripThinkingBlocks(rawContent)
      if (!content) throw new Error('LLM 返回为空，请检查模型名称或稍后重试')
      return content
    } catch (err) {
      if (wasTimedOut() || isAbortError(err)) {
        throw formatNetworkError(err, wasTimedOut(), timeoutMs)
      }
      throw err
    } finally {
      cleanup()
    }
  }
  throw new Error('LLM 请求失败')
}

/** 流式 chat/completions（SSE）；若服务端不支持流式而直接返回 JSON，则自动无缝回退解析 */
export async function chatStream(opts: ChatStreamOptions): Promise<string> {
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS
  for (let attempt = 0; attempt < 2; attempt++) {
    const includeTemp = attempt === 0
    const { res, resetIdleTimer, cleanup, wasTimedOut } = await fetchCompletions(opts, true, includeTemp)
    try {
      if (!res.ok) {
        const body = await res.text().catch(() => '')
        if (shouldRetryWithoutTemperature(res.status, body, includeTemp)) {
          continue
        }
        throw formatHttpError(res.status, body)
      }

      const contentType = res.headers.get('content-type') ?? ''
      if (contentType.includes('application/json') || !res.body) {
        const data = (await res.json()) as {
          choices?: { message?: { content?: unknown }; text?: unknown }[]
        }
        const rawContent =
          extractMessageContent(data.choices?.[0]?.message?.content) ||
          (typeof data.choices?.[0]?.text === 'string' ? data.choices[0].text : '')
        const content = stripThinkingBlocks(rawContent)
        if (!content) throw new Error('LLM 返回为空，请检查模型名称或稍后重试')
        opts.onDelta?.(content, content)
        return content
      }

      const reader = res.body.getReader()
      const decoder = new TextDecoder()
      let buffer = ''
      let accumulated = ''
      let streamError = ''

      const processLine = (rawLine: string): void => {
        const line = rawLine.trim()
        if (!line || line.startsWith(':')) return
        if (!line.startsWith('data:')) return
        const payload = line.slice(5).trim()
        if (!payload || payload === '[DONE]') return
        try {
          const parsed = JSON.parse(payload) as {
            choices?: {
              delta?: { content?: unknown }
              message?: { content?: unknown }
              text?: unknown
            }[]
            error?: { message?: unknown } | string
          }
          if (parsed.error) {
            streamError =
              typeof parsed.error === 'string'
                ? parsed.error
                : typeof parsed.error.message === 'string'
                  ? parsed.error.message
                  : JSON.stringify(parsed.error)
          }
          const choice = parsed.choices?.[0]
          const piece =
            extractMessageContent(choice?.delta?.content) ||
            extractMessageContent(choice?.message?.content) ||
            (typeof choice?.text === 'string' ? choice.text : '')
          if (piece) {
            accumulated += piece
            opts.onDelta?.(piece, accumulated)
          }
        } catch {
          // 忽略非标准 SSE 注释或半包事件
        }
      }

      while (true) {
        const { value, done } = await reader.read()
        if (done) break
        resetIdleTimer()
        buffer += decoder.decode(value, { stream: true })
        let idx = buffer.indexOf('\n')
        while (idx !== -1) {
          processLine(buffer.slice(0, idx))
          buffer = buffer.slice(idx + 1)
          idx = buffer.indexOf('\n')
        }
      }
      buffer += decoder.decode()
      if (buffer.trim()) {
        for (const line of buffer.split('\n')) processLine(line)
      }

      const content = stripThinkingBlocks(accumulated)
      if (!content) {
        if (streamError) throw new Error(`LLM 返回错误：${streamError.slice(0, 260)}`)
        throw new Error('LLM 返回为空，请检查模型名称或稍后重试')
      }
      return content
    } catch (err) {
      if (wasTimedOut() || isAbortError(err)) {
        throw formatNetworkError(err, wasTimedOut(), timeoutMs)
      }
      throw err
    } finally {
      cleanup()
    }
  }
  throw new Error('LLM 请求失败')
}

/* ============ 文档定位生成（/init 式全篇预读） ============ */

const PROFILE_PROMPT = `你是一位文档分析助手。请通读以下英文文档全文（段落以空行分隔），输出一份严格的 JSON 文档定位。
只输出 JSON 本身，不要输出任何解释文字，不要使用 markdown 代码块：
{
  "title": "文档标题",
  "domain": "领域分类，如 '生命科学 · 植物生理'",
  "summary": "2~3 句话概述全文核心内容",
  "audience": "目标读者",
  "style": "文体，如 '学术综述' / '科普' / '新闻'",
  "keyTerms": [{"en": "英文术语", "zh": "推荐统一译法", "note": "一句话解释"}],
  "outline": [{"gist": "对应段落的一句话概括"}]
}
要求：keyTerms 选 5~15 个对翻译与理解最重要的术语；outline 与输入段落一一对应、数量相同。`

/** 容错解析 LLM 返回的 JSON（剥离 markdown fence 等） */
export function parseJsonLoose(text: string): unknown {
  const fence = text.match(/```(?:json)?\s*([\s\S]*?)```/)
  const raw = (fence ? fence[1] : text).trim()
  return JSON.parse(raw)
}

export async function generateProfile(fullText: string): Promise<DocProfile> {
  let lastErr: unknown
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const raw = await chat({
        messages: [
          { role: 'system', content: PROFILE_PROMPT },
          { role: 'user', content: fullText.slice(0, 60000) }
        ],
        temperature: 0.2
      })
      const parsed = parseJsonLoose(raw) as Partial<DocProfile>
      return {
        title: parsed.title ?? '',
        domain: parsed.domain ?? '未定位',
        summary: parsed.summary ?? '',
        audience: parsed.audience ?? '',
        style: parsed.style ?? '',
        keyTerms: Array.isArray(parsed.keyTerms) ? parsed.keyTerms : [],
        outline: Array.isArray(parsed.outline) ? parsed.outline : []
      }
    } catch (err) {
      lastErr = err
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error('文档定位生成失败')
}

/* ============ 逐句切分（与翻译 prompt 对齐用） ============ */

export function splitSentences(text: string): string[] {
  const t = text.trim()
  if (!t) return []
  // Markdown 标题整段视为一句
  if (/^#{1,6}\s/.test(t)) return [t]
  // 缩写保护：Mr. Dr. e.g. 等不参与断句（用占位符替换句点）
  const guarded = t.replace(/\b(Mr|Mrs|Ms|Dr|Prof|Sr|Jr|St|vs|etc|Fig|Eq|No)\.\s/g, '$1․ ')
  // 按句末标点 + 后续大写开头切分（避免小数、缩写误切）
  const parts = guarded.split(/(?<=[.!?])\s+(?=[A-Z"'(\[])/g)
  return parts
    .map((s) => s.replace(/․/g, '.').trim())
    .filter(Boolean)
}

/* ============ 逐段翻译（结合文档定位，术语统一，逐句对齐） ============ */

export interface TranslateResult {
  /** 逐句译文；数量与 splitSentences(en) 一致时可做句子级联动；回退时仅 1 条整段译文 */
  sentences: string[]
}

export async function translateParagraph(
  en: string,
  profile: DocProfile,
  context: { layoutType?: LayoutType; origin?: 'text' | 'ocr' } = {}
): Promise<TranslateResult> {
  const terms = profile.keyTerms.map((t) => `${t.en} = ${t.zh}`).join('；')
  const enSentences = splitSentences(en)
  const isHeading = /^#{1,6}\s/.test(en.trim()) || context.layoutType === 'title'
  const ocrHint = context.origin === 'ocr'
    ? '该段来自 OCR，若有明显的识别错误，请结合上下文做最小修正；不要臆造原文。'
    : ''

  const sys = `你是专业学术译者，将英文内容逐句译为自然、适合直接放回原版面的中文。
【文档定位】领域：${profile.domain}；文体：${profile.style}；概述：${profile.summary}
【术语表】${terms || '（无）'}
【要求】
1. 逐句翻译，句序与原文一致，句数必须与原文相同（原文共 ${enSentences.length} 句${isHeading ? '，本段是标题或幻灯片短标题' : ''}）
2. 术语必须使用术语表译法，全文统一
3. 中文要符合教材/课件的专业表达，避免逐词硬译；标题、图注和短标签用简洁的出版物式译法，不要补充解释性句子
4. 尽量保持原文的数字、单位、缩写、专有名词和换行语义；译文应能放入与原文相同的版面区域
5. 若段落是 Markdown 标题，保留 # 前缀
6. ${ocrHint}
7. 只输出 JSON，无任何解释、无 markdown 代码块：
{"sentences": ["第1句译文", "第2句译文"]}`

  const raw = await chat({
    messages: [
      { role: 'system', content: sys },
      { role: 'user', content: en }
    ],
    temperature: 0.3
  })

  // 校验逐句数量；不符重试一次，再不符回退整段
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const parsed = parseJsonLoose(raw) as { sentences?: unknown }
      if (Array.isArray(parsed.sentences) && parsed.sentences.length === enSentences.length) {
        return { sentences: parsed.sentences.map((s) => String(s).trim()) }
      }
    } catch {
      // 解析失败走重试
    }
    if (attempt === 0) {
      const retry = await chat({
        messages: [
          { role: 'system', content: sys },
          { role: 'user', content: `请重新输出，严格满足句数要求（原文 ${enSentences.length} 句）。原文：\n${en}` }
        ],
        temperature: 0.2
      })
      try {
        const parsed = parseJsonLoose(retry) as { sentences?: unknown }
        if (Array.isArray(parsed.sentences) && parsed.sentences.length === enSentences.length) {
          return { sentences: parsed.sentences.map((s) => String(s).trim()) }
        }
      } catch {
        // 继续回退
      }
    }
  }

  // 回退：整段翻译（无句子级对齐）
  const zh = await chat({
    messages: [
      {
        role: 'system',
        content: `你是专业学术译者，将英文内容译为自然、简洁、适合直接放回原版面的中文。术语必须使用术语表译法；标题、图注和短标签不要补充解释；若段落是 Markdown 标题保留 # 前缀；只输出译文本身。术语表：${terms || '（无）'}`
      },
      { role: 'user', content: en }
    ],
    temperature: 0.3
  })
  return { sentences: [zh.trim()] }
}

/* ============ 图内短标签批量翻译（图表轴标、图例、OCR 碎片） ============ */

/** 一次请求翻译一组短标签，按编号返回；个别缺失的返回空串（调用方保留原文）。
 * 响应结构不完整时抛错，由调用方回退到逐条翻译。 */
export async function translateLabels(labels: string[], profile: DocProfile): Promise<string[]> {
  if (labels.length === 0) return []
  const terms = profile.keyTerms.map((t) => `${t.en} = ${t.zh}`).join('；')
  const sys = `你是专业学术译者。下面是论文图表中的短标签（轴标、图例、表头、节点名），请逐条译为简洁中文。
【领域】${profile.domain}
【术语表】${terms || '（无）'}
【要求】
1. 严格按编号输出，条数与输入一致；
2. 缩写、变量名、数字、单位、专有名词（模型名、数据集名）保持原样；
3. 译文尽量短，以便排进图中；
4. 只输出 JSON，无解释：{"items": ["译文1", "译文2"]}`
  const user = labels.map((l, i) => `${i + 1}. ${l}`).join('\n')
  const raw = await chat({ messages: [{ role: 'system', content: sys }, { role: 'user', content: user }], temperature: 0.2 })
  try {
    const parsed = parseJsonLoose(raw) as { items?: unknown }
    if (Array.isArray(parsed.items) && parsed.items.length === labels.length) {
      return parsed.items.map((s) => String(s ?? '').trim())
    }
  } catch {
    // 批量响应格式错误时抛出，让调用方回退到逐条翻译；不能把整批
    // 标签静默标记为“已完成”，否则这些段落会永久保持英文且无法续翻。
  }
  throw new Error('短标签翻译返回格式不正确')
}
