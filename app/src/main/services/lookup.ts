import type { LookupContext, LookupResult } from '@shared/ipc'
import { chat, parseJsonLoose } from './llm'

export type { LookupContext, LookupResult }

/** 结合文档定位的语境化查词（M3 核心） */
export async function lookupWord(word: string, ctx: LookupContext): Promise<LookupResult> {
  const sys = `你是一位英文学术词典助手。用户正在阅读一篇英文文档时查询单词，请结合文档语境给出简洁准确的中文释义。
只输出 JSON（无任何解释文字、无 markdown 代码块）：
{
  "phon": "美式音标",
  "pos": "词性缩写，如 n. / v. / adj. / adv.",
  "def": "该语境下的精炼中文释义（10～28 字，先给核心词义，必要时括号内极简补充语境含义，勿写百科式长句）",
  "eg": "一句简短贴合语境的例句（25 字以内）"
}`
  const user = `【单词】${word}
【文档】${ctx.docTitle}（领域：${ctx.domain}）
【术语表】${ctx.terms.join('；') || '（无）'}
【原句】${ctx.sentence || '（未取到）'}`
  const raw = await chat({
    messages: [
      { role: 'system', content: sys },
      { role: 'user', content: user }
    ],
    temperature: 0.2
  })
  const parsed = parseJsonLoose(raw) as Partial<LookupResult>
  return {
    word,
    phon: parsed.phon ?? '',
    pos: parsed.pos ?? '',
    def: parsed.def ?? '',
    eg: parsed.eg ?? ''
  }
}
