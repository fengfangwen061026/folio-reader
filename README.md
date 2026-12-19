# 双语阅读器（Bilingual Reader）

英译中双语对照桌面阅读器（Electron + Vue 3 + TypeScript），支持普通文档（md / txt / epub）双栏对照与 PDF 原位译文双栏/单栏渲染、LLM 文档定位预读、语境化查词、单词本复习，以及遵循 `doc-tutor` 协议的 AI 导读助手。

> 核心业务为全 TypeScript 代码，支持打包 macOS / Windows / Linux；其中 PDF 扫描页与图内文字 OCR 依赖 macOS Vision（调用本机 `swiftc` 编译辅助程序，非 macOS 平台自动跳过 OCR，仅处理文本层 PDF）。

## 目录结构

```text
bilingual-reader/
├── .github/workflows/       # GitHub Actions 自动校验并打包三平台安装包发布 GitHub Release
├── app/                     # Electron + Vue 3 + TypeScript 桌面应用主体
│   ├── scripts/             # 工程脚本（run-smoke.mjs、write-build-info.mjs）
│   ├── src/
│   │   ├── shared/          # 跨进程共享类型、常量与 IPC DTO（@shared）
│   │   ├── main/            # 主进程：入口、ipc/、storage/、services/（含 GitHub Releases 更新器）、parsers/
│   │   ├── preload/         # contextBridge 暴露 window.electronAPI
│   │   └── renderer/        # Vue 3 渲染层（@renderer）
│   ├── tests/               # 冒烟测试（smoke/）与 Electron stub（helpers/）
│   ├── out/                 # electron-vite 构建产物（已忽略）
│   └── dist/                # electron-builder 安装包产物（已忽略）
└── .dsh/                    # 项目级 doc-tutor skill（通用长文档导读协议）
```

## 快速开始

应用开发与本地打包命令在 `app/` 目录下执行：

```bash
cd app
npm install
npm run dev          # 启动开发模式
npm run typecheck    # 主进程/预加载 + 渲染进程类型检查
npm run test:smoke   # 自动发现并运行全部冒烟测试（支持传子集，如 npm run test:smoke -- pdf updater）
npm run build        # 构建 out/ 产物
npm run build:mac    # 打包 macOS dmg（arm64 + x64，输出至 app/dist/）
npm run build:win    # 打包 Windows NSIS 安装包（x64）
npm run build:linux  # 打包 Linux AppImage（x64）
```

## GitHub Release 自动打包与客户端更新

- 推送 `v*` 标签（如 `v0.1.0`）或在 GitHub Actions 手动触发 **Build and Publish Desktop Release**（`.github/workflows/release.yml`），会自动在三端 runner 上完成校验并构建发布：
  - macOS：`bilingual-reader-<ver>-mac-arm64.dmg`、`bilingual-reader-<ver>-mac-x64.dmg`
  - Windows：`bilingual-reader-<ver>-win-x64.exe`
  - Linux：`bilingual-reader-<ver>-linux-x86_64.AppImage`
  - 校验文件：`SHA256SUMS.txt`
- 客户端启动与定期后台检查 GitHub Releases 最新正式版本，自动匹配当前系统与 CPU 架构安装包；发现新版时顶栏亮起提示，点击即可下载至系统下载目录并定位安装包，或在「设置」页前往发布页查看更新日志。

更多功能说明、首次打开指引与数据存储位置见 [app/README.md](app/README.md)。
