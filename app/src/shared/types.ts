/** 文档定位（导入时 LLM 全篇预读生成，类似 /init） */
export interface DocProfile {
  title: string
  domain: string
  summary: string
  audience: string
  style: string
  keyTerms: { en: string; zh: string; note: string }[]
  outline: { gist: string }[]
}

export interface Sentence {
  en: string
  zh: string
}

/** 段落边界框（PDF 坐标系：左下角原点，y 向上） */
export interface BBox {
  x: number
  y: number
  width: number
  height: number
  page: number
}

/**
 * 版面类型（决定翻译策略与原位排版样式）
 * - text / title / figure-caption：逐段翻译
 * - figure-text：图表内短标签（含 OCR 识别的图片文字），按页批量翻译
 * - formula / unknown：不翻译、不覆盖（公式、页码、页眉页脚），解析阶段即丢弃
 */
export type LayoutType = 'text' | 'title' | 'formula' | 'figure-caption' | 'figure-text' | 'unknown'

export interface ParaPair {
  id: string
  en: string
  zh: string
  zhStatus: 'done' | 'pending'
  /** 逐句对齐（M6：翻译时生成；旧数据无此字段，回退段落级联动） */
  sentences?: Sentence[]
  /** 段落几何信息（M7+：用于原位渲染；旧数据无此字段） */
  bbox?: BBox
  /** 版面类型（M8+：公式不翻译，标题特殊处理） */
  layoutType?: LayoutType
  /** 原文主字号（PDF pt），原位排版的起始字号 */
  fontSize?: number
  /** 原段落行数，用于保持原始行距而不是按默认段落行距重排 */
  lineCount?: number
  /** 粗体提示（从 PDF 字体名/版面标题推断） */
  bold?: boolean
  /** 来源：文本层 / OCR（扫描页或图片内文字） */
  origin?: 'text' | 'ocr'
}

export interface DocMeta {
  id: string
  title: string
  name: string
  sourcePath: string
  folderId: string
  sourceFormat: 'md' | 'txt' | 'epub' | 'pdf'
  direction: 'en-zh'
  createdAt: number
  updatedAt: number
  pct: number
  lastParaIdx: number
  lastParaId: string
  offsetRatio: number
  readMask: number[]
  profile: DocProfile | null
  pairsCount: number
  translatedCount: number
  translationStatus: 'pending' | 'running' | 'paused' | 'done' | 'error'
  translationError?: string
  /** PDF 文本框布局版本；用于已有文档自动重建坐标单元 */
  layoutVersion?: number
}

export interface PdfPageInfo {
  page: number
  width: number
  height: number
}

export interface DocData extends DocMeta {
  pairs: ParaPair[]
  /** PDF 各页尺寸（pt）；有值表示该文档支持原位渲染 */
  pdfPages?: PdfPageInfo[]
}

export interface Folder {
  id: string
  name: string
  parentId: string | null
  order: number
}

export interface WordItem {
  id: string
  word: string
  phon: string
  pos?: string
  def: string
  src: string
  eg: string
  time: string
  /** 加入时间戳（ms） */
  createdAt?: number
  /** 来源文档 ID（跟随文档所属文件夹） */
  docId?: string
  /** 所属文件夹 ID（文档被删除或手动加词时的归属兜底） */
  folderId?: string
  /** 手动加入的单词本 ID 列表 */
  bookIds?: string[]
  /** 复习掌握状态 */
  known?: boolean
  /** 复习次数 */
  reviewCount?: number
  /** 最近复习时间戳（ms） */
  lastReviewedAt?: number
}

export interface Wordbook {
  id: string
  name: string
  /** 绑定的文件夹 ID 列表（所选文件夹及其全部子文件夹的单词都会自动收录） */
  folderIds: string[]
  createdAt: number
  updatedAt: number
}

export const ROOT_FOLDER = 'root'
export const ALL_WORDBOOK_ID = 'all'
export const PDF_LAYOUT_VERSION = 3

export const EMPTY_PROFILE: DocProfile = {
  title: '',
  domain: '未定位',
  summary: '',
  audience: '',
  style: '',
  keyTerms: [],
  outline: []
}
