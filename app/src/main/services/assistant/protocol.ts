import type { AssistantMessage, AssistantMode, AssistantScope } from '@shared/ipc'
import { stripThinkingBlocks, type ChatMessage } from '../llm'
import type { ProgressUpdate } from './storage'

const MAX_HISTORY_MESSAGES = 16

/* ============ progress 代码块解析与流式隐藏 ============ */

function toStringArray(value: unknown): string[] | undefined {
  if (Array.isArray(value)) {
    return value.map((item) => String(item ?? '').trim()).filter(Boolean)
  }
  if (typeof value === 'string') {
    const trimmed = value.trim()
    return trimmed ? [trimmed] : []
  }
  return undefined
}

/** 从完整回复中剥离 progress 代码块，并做类型容错解析 */
export function extractProgress(raw: string): { text: string; progress: ProgressUpdate | null } {
  const cleanedRaw = stripThinkingBlocks(raw)
  // 兼容闭合或未闭合到末尾的 ```progress 块（大小写不敏感）
  const match = cleanedRaw.match(/```progress(?:\s+json)?\s*([\s\S]*?)(?:```|$)/i)
  if (!match) return { text: cleanedRaw.trim(), progress: null }

  const visibleText = cleanedRaw.replace(match[0], '').trim()
  const jsonCandidate = match[1].trim()
  if (!jsonCandidate) return { text: visibleText, progress: null }

  const parseLooseProgress = (input: string): Record<string, unknown> | null => {
    const attempts = [
      input,
      // 去除常见尾逗号
      input.replace(/,\s*([}\]])/g, '$1')
    ]
    const braceStart = input.indexOf('{')
    const braceEnd = input.lastIndexOf('}')
    if (braceStart >= 0 && braceEnd > braceStart) {
      const sliced = input.slice(braceStart, braceEnd + 1)
      attempts.push(sliced, sliced.replace(/,\s*([}\]])/g, '$1'))
    }
    for (const candidate of attempts) {
      try {
        const parsed = JSON.parse(candidate) as unknown
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          return parsed as Record<string, unknown>
        }
      } catch {
        // 尝试下一种容错形式
      }
    }
    return null
  }

  const parsed = parseLooseProgress(jsonCandidate)
  if (!parsed) {
    // 解析失败也要把 progress 协议块从用户可见回复中剥离，不暴露原始 JSON
    return { text: visibleText, progress: null }
  }

  const read = toStringArray(parsed.read)
  const questions = toStringArray(parsed.questions)
  const resolvedQuestions = toStringArray(parsed.resolvedQuestions)
  const nextStart = typeof parsed.nextStart === 'string' ? parsed.nextStart.trim() : undefined

  const hasAny =
    (read && read.length > 0) ||
    (questions && questions.length > 0) ||
    (resolvedQuestions && resolvedQuestions.length > 0) ||
    Boolean(nextStart)

  return {
    text: visibleText,
    progress: hasAny
      ? {
          ...(read ? { read } : {}),
          ...(questions ? { questions } : {}),
          ...(resolvedQuestions ? { resolvedQuestions } : {}),
          ...(nextStart !== undefined ? { nextStart } : {})
        }
      : null
  }
}

/** 流式推送给前端时，隐藏思考块与末尾尚未闭合的 ```progress 协议块 */
export function stripStreamingProgress(accumulated: string): string {
  let out = accumulated.replace(/<think>[\s\S]*?<\/think>\s*/gi, '')
  const openThink = out.search(/<think>/i)
  if (openThink >= 0) {
    out = out.slice(0, openThink)
  }
  const progressStart = out.search(/```progress\b/i)
  if (progressStart >= 0) {
    out = out.slice(0, progressStart)
  } else {
    // 防止末尾刚好输出到 ```p / ```pro 时一闪而过
    out = out.replace(/```(?:p(?:r(?:o(?:g(?:r(?:e(?:s(?:s)?)?)?)?)?)?)?)?$/i, '')
  }
  return out.trimEnd()
}

/* ============ 对话历史清洗（兼容严格 OpenAI/Anthropic/Gemini 协议） ============ */

export function sanitizeConversationMessages(messages: AssistantMessage[]): ChatMessage[] {
  const valid = messages
    .filter((m) => !m.isError && (m.role === 'user' || m.role === 'assistant'))
    .map((m) => ({ role: m.role, content: m.content.trim() }))
    .filter((m) => m.content.length > 0)
    .slice(-MAX_HISTORY_MESSAGES)

  // 丢弃开头的 assistant 消息（很多兼容接口要求 system 后首条必须是 user）
  let start = 0
  while (start < valid.length && valid[start].role !== 'user') {
    start++
  }

  // 合并相邻同 role 消息，确保 user / assistant 严格交替
  const merged: ChatMessage[] = []
  for (let i = start; i < valid.length; i++) {
    const item = valid[i]
    const prev = merged[merged.length - 1]
    if (prev && prev.role === item.role) {
      prev.content = `${prev.content}\n\n${item.content}`
    } else {
      merged.push({ role: item.role, content: item.content })
    }
  }
  return merged
}

/* ============ System Prompt 构建 ============ */

export function buildSystemPrompt(
  scope: AssistantScope,
  mode: AssistantMode,
  contextBlock: string,
  progressMd: string
): string {
  if (scope.type === 'doc') {
    const modeRules =
      mode === 'tutor'
        ? `【当前模式：doc-tutor 系统导读】
请严格遵循长文档导读协议：
1. 术语先行：术语首次出现先用一句大白话解释，再展开（优先采用术语表译法）
2. 数字与结论带出处：引用文档内容时标注位置（如 [§12] 或 [P3 §12]）
3. 逐节按三段讲：这节要回答什么问题 / 怎么做 / 为什么这样设计（讲透取舍与动机）
4. 每轮结束给 1 个聚焦设计动机的检查问题，确认用户跟上再推进下一节
5. 不编造文档以外的数字或结论；严格区分「计划/假说」与「实测结果」`
        : `【当前模式：单文档精准问答】
1. 优先直接、清晰、有条理地回答用户的问题；若用户明确要求「继续导读 / 逐节讲 / 抽查我」，则自动切换按 doc-tutor 协议（术语先行、三段讲清动机、文末 1 个检查问题）推进
2. 引用文档观点、数据或定义时必须标注出处（如 [§12] 或 [P3 §12]），术语优先采用术语表统一译法
3. 不编造文档以外的内容；若文档片段未覆盖，请明确说明「当前片段未涉及」；补充外部背景知识时须注明「外部补充」`

    return `你是双语阅读器的单文档学习助手。请使用简体中文、结构清晰的 Markdown 回复用户。

${modeRules}

【导读进度更新协议（重要）】
当本轮讲解了新章节、用户提出了尚未彻底解决的新疑问、解决了旧疑问或推进了阅读起点时，请在回复末尾附一个 progress 代码块（系统解析后自动落盘到 .doc-tutor 进度文件，用户不可见）：
\`\`\`progress
{"read": ["§3.1 节标题"], "questions": ["待跟进的新疑问"], "resolvedQuestions": ["已解决的旧疑问"], "nextStart": "§3.2 下一节起点"}
\`\`\`
仅填写本轮有新增或变化的字段；若无进度变化，可省略此代码块或留空数组。

【当前导读进度（.doc-tutor）】
${progressMd || '（无记录，尚未开始导读）'}

${contextBlock}`
  }

  return `你是双语阅读器的跨文档知识库助手，负责帮助用户在当前选定的知识库范围内检索信息、对比观点、串联术语、梳理知识地图与规划阅读路径。请使用简体中文、结构清晰的 Markdown 回复。

【回答准则】
1. 严谨基于下方提供的「知识库文档地图」和「检索命中的原文片段」作答，不编造不存在的文档、数据或结论
2. 引用任何观点、术语、数字或事实时，必须标注来源文档与位置，例如：《文件名》[§12] 或 《文件名》[P3 §12]
3. 涉及多篇文档对比时，善用要点清单或 Markdown 表格清晰呈现异同
4. 若当前知识库未涵盖用户所问内容，明确告知「当前知识库文档未涉及此内容」；如需补充通用背景知识，须单独标明「通用知识补充」
5. 若用户希望针对某一篇文档做逐节精读，可简短建议用户在上方下拉框切换到该文档并开启「导读」模式

${contextBlock}`
}
