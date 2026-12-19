# 双语阅读器

英译中双语对照桌面阅读器 · Electron + Vue 3 + TypeScript · Mac 首发，支持多平台打包。

## 运行

```bash
npm install
npm run dev        # 开发模式（electron-vite dev）
```

> **首次运行（未签名构建）**：
> - **macOS**：将应用拖入 `/Applications` 后，若被 Gatekeeper 拦截提示「无法验证开发者」或「已损坏」，可在「系统设置 → 隐私与安全性」点击「仍要打开」，或在终端执行 `xattr -cr "/Applications/双语阅读器.app"`（仅首次）。
> - **Windows**：若出现 SmartScreen 提示，点击「更多信息 → 仍要运行」即可。

## 打包（多平台）

```bash
npm run build:mac     # dmg（arm64 + x64）
npm run build:win     # nsis 安装包（x64）
npm run build:linux   # AppImage（x64）
npm run build:all     # 三平台一次打完
```

核心业务逻辑为全 TypeScript 代码，`electron-builder.yml` 已配置三平台打包目标。平台差异说明：

- **PDF OCR（扫描页与图内文字）**：依赖 macOS Vision / PDFKit（运行时通过系统 `swiftc` 编译辅助程序）；非 macOS 平台会自动跳过 OCR，仅处理 PDF 文本层。
- **Force Click 重按查词**：依赖 macOS 触控板 WebKit 事件（`webkitmouseforcedown`），尚未在真机完整验证；所有平台均支持双击查词作为兜底。
- **密钥加密**：优先使用 Electron `safeStorage`（macOS Keychain）；未签名开发环境不可用时会回落到本地明文存储。

## 校验

```bash
npm run typecheck  # tsc + vue-tsc 类型检查
npm run test:smoke # 自动发现并运行全部冒烟测试
npm run build      # electron-vite 构建（输出 out/）
```

## 当前功能

- ✅ **四视图导航**：书架 / 阅读器 / 单词本 / 设置
- ✅ **设置页**：LLM 配置（`baseUrl` / `model` / `key`），走 OpenAI 兼容协议，支持测试连接；`key` 优先经 `safeStorage` 加密存储
- ✅ **导入 pipeline**：文件选择器导入（支持多选）→ 格式解析（md/txt 文本分段；PDF 文本/坐标提取 + 含图页/扫描页 macOS Vision OCR；EPUB 解压与 spine 提取）→ LLM 全篇速读生成文档定位（领域/概述/术语表/大纲）→ 图内短标签按页批量翻译 + 正文逐段翻译 → 落盘；支持进度实时推送、逐段落盘、失败断点续翻与单段重译
- ✅ **阅读页（普通文档 md / txt / epub）**：左英右中双栏对照、段落锚点同步滚动、句子级联动高亮（无逐句数据时自动回退段落级）、Force Click / 双击查词（三级：内置本地兜底词典 → 单词本缓存 → LLM 结合文档定位的语境化释义）、查词自动入单词本、已读百分比与上次阅读位置恢复
- ✅ **阅读页（PDF）**：默认左右双栏对照（左原页 canvas + 右同坐标原位译文），支持切换为单栏「原位译文」或「原文」；复用原页面 canvas 保留图片/图表/版式，译文按字号、行距与障碍检测自适应排版，支持两侧比例同步滚动与文本框点击联动高亮
- ✅ **书架**：平铺文件夹管理（新建 / 重命名 / 删除，数据层预留 `parentId` / `order` 字段）、文件列表（已读% + 文档定位摘要 + 翻译进度）、实时导入进度条、文档移动 / 续翻 / 删除
- ✅ **AI 知识库助手（doc-tutor 协议）**：真实 LLM 多轮对话，注入当前绑定文档的定位 + 截断至 30,000 字符的中英正文 + 文档进度；回复末尾解析 `progress` 代码块自动落盘至 `.doc-tutor/进度-{docId}.md`（未绑定文档时为 `进度.md`），面板顶部展示进度摘要
- ✅ **单词本与复习模式**：支持关键词搜索、来源筛选、删除与 CSV / Markdown 导出；复习模式支持卡片翻面与本轮认识/不认识循环统计（注：列表包含掌握状态筛选下拉项，但复习标记暂仅作用于当前轮次，尚未持久化 `known` 状态）
- ✅ **GitHub Actions 三端发版与客户端更新**：推送 `v*` 标签（或手动触发 `.github/workflows/release.yml`）自动构建 macOS（arm64 + x64 dmg）、Windows（x64 nsis）、Linux（x64 AppImage）并发布 GitHub Release；客户端定期检查 GitHub Releases 最新正式版、匹配当前系统架构安装包并支持一键下载定位或跳转发布页
- ⏳ **后续可选**：多级文件夹树 UI、复习掌握状态持久化、语音朗读、高亮/批注、云同步、非 macOS 端 OCR

## 数据位置

macOS 下位于 Electron `userData` 目录 `~/Library/Application Support/bilingual-reader/`：

- `settings.json`：LLM 配置与加密密钥（位于 `data/` 目录外上一级）
- `data/docs/{docId}.json`：文档元数据、文档定位、段落对与阅读进度
- `data/folders.json`：文件夹列表
- `data/words.json`：单词本数据
- `data/.doc-tutor/进度-{docId}.md`（未绑定文档时为 `进度.md`）：doc-tutor 协议导读进度

## 冒烟测试

```bash
npm run test:smoke                  # 自动发现并运行 tests/smoke/*.smoke.ts 全部冒烟测试
npm run test:smoke -- pdf updater   # 仅运行指定测试子集
```

打包中间产物输出到系统临时目录，不污染 `tests/`。

## 目录

```text
app/
├── scripts/
│   ├── run-smoke.mjs                # 统一冒烟测试运行器
│   └── write-build-info.mjs         # 打包前注入版本与 GitHub 仓库元数据
├── src/
│   ├── shared/                      # 跨进程共享类型、常量与 IPC DTO（@shared）
│   ├── main/
│   │   ├── index.ts                 # 主进程入口与窗口管理
│   │   ├── ipc/                     # 按业务域拆分的 IPC handlers（index.ts 汇总）
│   │   ├── storage/                 # docstore.ts（JSON 持久化）/ settings.ts（LLM 配置与密钥）
│   │   ├── services/                # llm / importer / lookup / assistant / updater
│   │   └── parsers/                 # text / pdf / epub / ocr
│   ├── preload/                     # contextBridge API
│   └── renderer/
│       └── src/
│           ├── App.vue              # 顶栏 + 视图切换
│           ├── views/               # ShelfView / ReaderView / VocabView / SettingsView
│           ├── components/          # PdfInplace（PDF 原位渲染组件）
│           ├── core/typeset.ts      # 原位译文排版纯函数引擎
│           ├── stores/app.ts        # 全局响应式状态（IPC 加载）
│           ├── data/dict.ts         # 本地词典（查词兜底）
│           ├── styles/main.css      # 全局样式
│           └── utils/toast.ts
├── tests/
│   ├── helpers/electron-stub.mjs    # Electron 测试 stub
│   └── smoke/                       # 冒烟测试（*.smoke.ts，自动发现运行）
├── out/                             # electron-vite 构建产物
└── dist/                            # electron-builder 打包产物
```
