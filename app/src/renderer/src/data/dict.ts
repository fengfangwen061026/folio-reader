/**
 * 本地词典（M1 查词兜底；M3 起未命中词走 LLM 语境化释义）
 */
export const DICT: Record<string, { phon: string; def: string }> = {
  photosynthesis: { phon: '/ˌfəʊtəʊˈsɪnθəsɪs/', def: 'n. 光合作用；光能合成作用' },
  chloroplasts: { phon: '/ˈklɒrəplɑːsts/', def: 'n. 叶绿体（chloroplast 的复数）' },
  chloroplast: { phon: '/ˈklɒrəplɑːst/', def: 'n. 叶绿体' },
  chlorophyll: { phon: '/ˈklɒrəfɪl/', def: 'n. 叶绿素' },
  pigment: { phon: '/ˈpɪɡmənt/', def: 'n. 色素；颜料' },
  glucose: { phon: '/ˈɡluːkəʊs/', def: 'n. 葡萄糖' },
  mesophyll: { phon: '/ˈmesə(ʊ)fɪl/', def: 'n. 叶肉' },
  photon: { phon: '/ˈfəʊtɒn/', def: 'n. 光子；光量子' },
  pathway: { phon: '/ˈpɑːθweɪ/', def: 'n. 途径；路径' },
  pathways: { phon: '/ˈpɑːθweɪz/', def: 'n. 途径（pathway 的复数）' },
  resilient: { phon: '/rɪˈzɪliənt/', def: 'adj. 有韧性的；能快速恢复的' },
  organelles: { phon: '/ˌɔːɡəˈnelz/', def: 'n. 细胞器（organelle 的复数）' },
  'by-product': { phon: '/ˈbaɪˌprɒdʌkt/', def: 'n. 副产品' },
  spectrum: { phon: '/ˈspektrəm/', def: 'n. 光谱；范围' }
}
