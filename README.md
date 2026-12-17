<div align="center"><a name="readme-top"></a>

[![Sublite Banner][image-banner]][website]

轻量、极速、无冗余的开源视频字幕浏览器扩展，专为 **Bilibili** 与 **YouTube** 打造。<br/>
有原生字幕秒开；遇到无字幕视频，一键提取纯音轨接入云端 / 本地语音识别 (ASR) 兜底，无缝衔接上下文精校、流式 AI 总结与追问。<br/>
零闲置开销、零账号绑定、BYOK 本地隐私优先，让你在浏览器里安静高效地消化每一个长视频。

[![简体中文][chinese-shield]](./README.md) [![English][english-shield]](./README.en.md)

[核心功能](#-核心功能) · [浏览器支持与安装](#-快速开始与浏览器支持) · [本地 Companion 桥接](./companion/README.md) · [参与贡献](#-参与贡献)

<!-- SHIELD GROUP -->

[![Version][version-shield]][release-link]
[![Chrome][chrome-shield]][browser-table]
[![Edge][edge-shield]][browser-table]
[![Firefox][firefox-shield]][browser-table]<br/>
[![Bundle Size][bundle-shield]][tech-stack]
[![Manifest V3][mv3-shield]][tech-stack]
[![Preact + WXT][stack-shield]][tech-stack]
[![License][license-shield]][license-link]

</div>

<details>
<summary><kbd>目录 / Table of Contents</kbd></summary>

#### 目录

- [👋🏻 快速开始与浏览器支持](#-快速开始与浏览器支持)
  - [下载](#下载)
  - [本地构建与一键四包打包](#本地构建与一键四包打包)
- [✨ 核心功能](#-核心功能)
  - [🎬 原生字幕秒开 & 无字幕 ASR 无缝兜底](#-原生字幕秒开--无字幕-asr-无缝兜底)
  - [✨ 上下文术语精校](#-上下文术语精校)
  - [🤖 流式 AI 总结与视频追问](#-流式-ai-总结与视频追问)
  - [🎛️ 多方案保存 & 顶栏一键多选切换](#️-多方案保存--顶栏一键多选切换)
  - [📊 品牌配色用量可视化图表](#-品牌配色用量可视化图表)
  - [🎨 极简性能 / Material You (MD3) 双风格](#-极简性能--material-you-md3-双风格)
  - [🌉 极轻本地 Companion 桥接（解决 YouTube 限制）](#-极轻本地-companion-桥接解决-youtube-限制)
  - [💾 本地缓存检测 & 卸载重装自动恢复](#-本地缓存检测--卸载重装自动恢复)
- [🤖 支持的 ASR & AI 服务商（BYOK）](#-支持的-asr--ai-服务商byok)
- [🧱 技术架构与项目结构](#-技术架构与项目结构)
- [🤝 参与贡献](#-参与贡献)
- [📜 开源协议](#-开源协议)

<br/>

</details>

## 👋🏻 快速开始与浏览器支持

**Sublite** 诞生于一个很朴素的需求：市面上大多数视频 AI 扩展越来越臃肿（数 MB 包体、悬浮球、强登录、后台吃内存），而遇到没有字幕的视频又直接“哑火”。Sublite 坚持**开销小、占用小、启动快、不花哨、就是好用**——全量打包仅 **~271 KB**，页面默认休眠零请求，点击展开才按需工作。

### 下载

| 浏览器 | 版本 | 下载 |
| :--- | :---: | :--- |
| Chrome | [![Chrome Version][chrome-version-shield]][release-link] | [GitHub Releases][release-link]（兼容 Brave / Arc / Vivaldi） |
| Edge | [![Edge Version][edge-version-shield]][release-link] | [GitHub Releases][release-link]（Edge 专用包） |
| Firefox | [![Firefox Version][firefox-version-shield]][release-link] | [GitHub Releases][release-link]（Firefox 128+ MV3） |
| Sources | [![Sources Version][sources-version-shield]][release-link] | [GitHub Releases][release-link]（完整源码审查归档） |

> 注：解压下载的 ZIP 后，在浏览器扩展页（`chrome://extensions` / `edge://extensions` / `about:debugging`）开启开发者模式加载即可使用；Safari 暂未内置独立安装包。

### 本地构建与一键四包打包

环境要求：Node.js 18+ 与 `pnpm`。

```bash
git clone https://github.com/Adobiz/Sublite.git
cd Sublite
pnpm install

# 按浏览器单独构建
pnpm build          # Chrome (.output/chrome-mv3)
pnpm build:edge     # Edge   (.output/edge-mv3)
pnpm build:firefox  # Firefox 128+ (.output/firefox-mv3)

# 一键打包 Chrome / Edge / Firefox / Sources 全部 4 个发布包（输出至 .output/*.zip）
pnpm zip:all
```

> [!IMPORTANT]
> **⭐️ Star 本项目**，后续发布浏览器商店版本、离线安装包或新平台适配时，你可以第一时间收到 Release 通知。

<div align="right">

[![Back to top][back-to-top]](#readme-top)

</div>

## ✨ 核心功能

不堆砌花哨噱头，只把视频看字幕、听声转写与 AI 提炼的核心闭环打磨到极致顺手。

### 🎬 原生字幕秒开 & 无字幕 ASR 无缝兜底

打开 **Bilibili**（支持分 P、自动避开 Vue 3 水合冲突、不影响网页全屏，原生挂载在 UP 主下方 / 弹幕上方）或 **YouTube**（支持 SPA 切视频自动重置、多语言轨切换、`pot` 签名恢复与 `json3` / `srv3` / `WebVTT` 解析）：

- **有平台字幕**：毫秒级拉取并展示交互式字幕列表，支持播放实时高亮、自动跟随、点击任意一句精准跳转以及关键词搜索高亮。
- **无字幕兜底**：一键提取低码率纯音轨（B 站 DASH `.m4s` 直接抓取免转码），送往你配置的云端高速 ASR 或本地 Companion 生成带时间戳字幕，立即接入搜索、跳转、总结与导出全流程。

<div align="right">

[![Back to top][back-to-top]](#readme-top)

</div>

### ✨ 上下文术语精校

语音识别难免出现同音错字或专业名词拼写偏差。点击顶栏 **「精校」**（或在设置中开启 ASR 后自动精校），Sublite 会自动结合当前**视频标题与简介**作为领域上下文，通过 35 条小批次并发流式纠错，保持原始时间戳 100% 对齐。

完整兼容 DeepSeek-R1 / Qwen3 等带 `<think>` 思考段的推理模型，内置实时进度条、分批即时刷新与随时取消能力。

<div align="right">

[![Back to top][back-to-top]](#readme-top)

</div>

### 🤖 流式 AI 总结与视频追问

切换到 **「总结」** 标签页，内置三种高频克制模板与自由追问：

- **核心摘要**：一句话结论 + 高信息密度核心要点
- **时间线大纲**：按视频进度自动划分章节，每章附真实时间戳
- **关键要点**：提炼干货、参数、工具与金句，剔除口水话
- **自由追问**：基于完整字幕上下文多轮问答

总结与问答中出现的所有 `[MM:SS]` 时间戳均可**直接点击跳转视频对应秒数**；同时支持一键复制带时间戳 Markdown（Obsidian / Notion 友好）、纯文本或下载 `.srt` 字幕文件。

<div align="right">

[![Back to top][back-to-top]](#readme-top)

</div>

### 🎛️ 多方案保存 & 顶栏一键多选切换

不同视频场景适合不同模型（例如中文长视频用硅基流动 + DeepSeek，英文技术课用 Groq Whisper + Gemini）。

在设置弹窗底栏点击 **「方案保存」** 即可保存多套 ASR 与 AI 模型配置；回到视频页点击顶栏右侧 **「方案」** 按钮，下拉菜单同时展示已保存的 ASR 与 LLM 方案列表，支持**一次性勾选多套方案并点「确定」即时切换生效**。

<div align="right">

[![Back to top][back-to-top]](#readme-top)

</div>

### 📊 品牌配色用量可视化图表

点击浏览器右上角扩展图标切换到 **「用量」**，即可查看全部 LLM 输入/输出 Token、ASR 音频时长与流量消耗。

内置**零第三方图表库**的纯 SVG 交互趋势图，支持 **柱状图 / 折线图** 与 **7 天 / 14 天** 切换，并自动按模型品牌调配专属色系（DeepSeek 蓝、GLM 灰、OpenAI 绿、Claude 橙、Gemini 蓝、Qwen 紫、Groq 珊瑚橙、SenseVoice 碧青等；未见过的自定义模型曲线统一保持无填充）。

<div align="right">

[![Back to top][back-to-top]](#readme-top)

</div>

### 🎨 极简性能 / Material You (MD3) 双风格

- **极简性能（默认）**：原生零负担样式，所有 MD3 视觉与阴影规则严格隔离，不触发额外重绘开销。
- **Material You (MD3)**：性能充足的设备可在设置中一键切换 Material Design 3 柔和色调表面、胶囊交互与 **5 套主题色种子**（靛蓝 / 鼠尾草 / 海雾青 / 暖陶土 / 莓果红），同时提供独立的 **「界面过渡动画」** 开关，深浅色模式全自动适配。

<div align="right">

[![Back to top][back-to-top]](#readme-top)

</div>

### 🌉 极轻本地 Companion 桥接（解决 YouTube 限制）

遇到 YouTube 无字幕且加密限制浏览器直取音轨，或单视频音频超过 24 MB 上限时，仓库内置了零 Python Web 框架依赖的轻量桥接脚本 [companion/server.py](./companion/server.py)（纯 Python 3 标准库 + `yt-dlp`）：

- **零基础双击启动**：macOS 直接双击 `companion/Start-Sublite-Companion.command`（Windows 双击 `.bat`），或在终端运行 `python3 companion/server.py`。
- **零本地大模型**：默认仅在本机用 `yt-dlp` 提取最低码率纯音轨，直接转发给你在 Sublite 中配置好的云端 ASR（安装 `ffmpeg` 后还可自动切片处理超长视频）；也支持 `--mode local` 切换本地 `faster-whisper`。
- **自动无感接管**：插件端点击提示栏 **「启动本地桥接」** 后会自动监听 `127.0.0.1:18765`，服务一启动即自动继续识别，无需改动现有 ASR 配置。详见 [companion/README.md](./companion/README.md)。

<div align="right">

[![Back to top][back-to-top]](#readme-top)

</div>

### 💾 本地缓存检测 & 卸载重装自动恢复

- **容量检测与清理**：设置页实时统计 B 站 / YouTube 缓存条数、精确字节占用与扩展总存储配额，支持一键彻底清除本地缓存。
- **三层防丢恢复**：固定扩展 ID（Chromium `key` / Firefox `gecko.id`）+ Chrome Sync 配置同步 + 站点去敏镜像（**绝不向网页端写入任何 API Key**）+ 一键导出/导入 `.json` 完整备份，卸载重装也不丢历史字幕与配置。

<div align="right">

[![Back to top][back-to-top]](#readme-top)

</div>

## 🤖 支持的 ASR & AI 服务商（BYOK）

所有请求均由你的浏览器直连目标接口，无中转服务器、无额外抽成。

| 类别 | 内置预设 / 兼容服务 | 说明 |
| :--- | :--- | :--- |
| **语音识别 (ASR)** | **Groq Whisper**（推荐） | `whisper-large-v3-turbo`，极速且含精确逐句时间戳 |
| | **硅基流动 SenseVoice** | `FunAudioLLM/SenseVoiceSmall`，国内直连、中文精准 |
| | **OpenAI / 兼容接口** | 兼容任意 `/v1/audio/transcriptions` 接口 |
| | **本地 Companion 端点** | 配合 `companion/server.py` 支持 `yt-dlp` 桥接与本地 `faster-whisper` |
| **AI 模型 (LLM)** | **DeepSeek / OpenAI / Gemini / OpenRouter** | 开箱即用，自动统计真实或估算 Token 用量 |
| | **Ollama（本地模型）** | 完全本地免费运行，无需 API Key（需开启 `OLLAMA_ORIGINS=*`） |
| | **自定义 OpenAI 兼容端点** | 支持智谱 GLM、通义 Qwen、Kimi、MiniMax 及任意网关 |

<div align="right">

[![Back to top][back-to-top]](#readme-top)

</div>

## 🧱 技术架构与项目结构

```text
Sublite/
├── assets/
│   └── banner.svg               # 矢量宣传横幅
├── companion/
│   ├── server.py                # 零框架依赖极轻本地桥接（yt-dlp + 云端转发 / faster-whisper）
│   ├── Start-Sublite-Companion.command  # macOS 零基础双击启动脚本
│   ├── Start-Sublite-Companion.bat      # Windows 零基础双击启动脚本
│   └── README.md                # Companion 使用与参数说明
├── public/
│   ├── icon.svg & icon/         # 极简矢量 Logo 与多尺寸图标
│   └── rules/                   # MV3 declarativeNetRequest 音轨请求头规则
├── src/
│   ├── entrypoints/
│   │   ├── background.ts        # 纯事件驱动 Service Worker（流式代理 / 缓存 / 用量 / 桥接检测）
│   │   ├── page-probe.content.ts# 被动 MAIN world 探测脚本（仅展开时响应）
│   │   ├── content/             # Shadow DOM 侧边栏组件（SubliteApp / ProfileMenu / TranscriptPanel / SummaryPanel）
│   │   └── popup/               # 极简设置弹窗与零依赖 SVG 图表（PopupApp / UsageCharts / GeneralTab / UsageTab）
│   ├── extractors/              # Bilibili（零依赖 WBI 签名）& YouTube（含 pot 恢复）提取器
│   ├── services/                # ASR 管线 & LLM 流式总结 / 追问 / 并发精校
│   └── shared/                  # 类型、品牌配色、存储、IndexedDB 缓存、站点镜像与格式化工具
└── tests/                       # Vitest 单元测试
```

## 🤝 参与贡献

欢迎通过 Issue 反馈适配问题或提交 Pull Request！

```bash
pnpm dev            # Chrome 开发热重载
pnpm dev:edge       # Edge 开发热重载
pnpm dev:firefox    # Firefox MV3 开发热重载
pnpm test           # 运行 Vitest 单元测试
pnpm compile        # TypeScript 严格类型检查
pnpm build:all      # 依次构建 Chrome / Edge / Firefox 生产包
pnpm zip:all        # 一键打包 chrome / edge / firefox / sources 四个发布 ZIP
```

## 📜 开源协议

本项目基于 [MIT License](./LICENSE) 开源。

<div align="right">

[![Back to top][back-to-top]](#readme-top)

</div>

<!-- LINKS & SHIELDS -->
[website]: https://github.com/Adobiz/Sublite
[release-link]: https://github.com/Adobiz/Sublite/releases
[license-link]: ./LICENSE
[browser-table]: #下载
[tech-stack]: #-技术架构与项目结构

[image-banner]: ./assets/banner.svg
[chinese-shield]: https://img.shields.io/badge/简体中文-4F46E5?style=flat-square
[english-shield]: https://img.shields.io/badge/English-52525B?style=flat-square
[version-shield]: https://img.shields.io/badge/version-0.1.0-4F46E5?style=flat-square
[chrome-shield]: https://img.shields.io/badge/Chrome-supported-4285F4?style=flat-square&logo=googlechrome&logoColor=white
[edge-shield]: https://img.shields.io/badge/Edge-supported-0078D7?style=flat-square&logo=microsoftedge&logoColor=white
[firefox-shield]: https://img.shields.io/badge/Firefox-128%2B-FF7139?style=flat-square&logo=firefoxbrowser&logoColor=white
[chrome-version-shield]: https://img.shields.io/badge/Chrome%20Version-v0.1.0-D9A406?style=flat-square&labelColor=000000
[edge-version-shield]: https://img.shields.io/badge/Edge%20Version-v0.1.0-0078D7?style=flat-square&labelColor=000000
[firefox-version-shield]: https://img.shields.io/badge/Firefox%20Version-v0.1.0-E66000?style=flat-square&labelColor=000000
[sources-version-shield]: https://img.shields.io/badge/Sources-v0.1.0-6366F1?style=flat-square&labelColor=000000
[bundle-shield]: https://img.shields.io/badge/bundle-~271%20KB-10B981?style=flat-square
[mv3-shield]: https://img.shields.io/badge/Manifest-V3-6366F1?style=flat-square
[stack-shield]: https://img.shields.io/badge/WXT%20%2B%20Preact-TypeScript-3178C6?style=flat-square
[license-shield]: https://img.shields.io/badge/license-MIT-71717A?style=flat-square
[back-to-top]: https://img.shields.io/badge/-BACK_TO_TOP-18181B?style=flat-square
