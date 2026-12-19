# Sublite 极轻本地 Companion 桥接服务

零 Python 第三方 Web 框架依赖（纯 Python 3 标准库 + `yt-dlp`），专门解决 **YouTube 无字幕视频无法直接从浏览器提取加密音轨** 及 **超长视频超过 25 MB 限制** 的问题。

## 为什么极其轻量？

默认采用 **「本地只提音轨 + 转发给云端 ASR」** 架构：
- **不需要**下载几个 GB 的本地模型，**不需要** PyTorch / CUDA / 显卡；
- 本地只调用 `yt-dlp` 下载最低码率纯音轨，直接转发给你在 Sublite 中配置好的 **Groq Whisper / 硅基流动 SenseVoice / OpenAI 兼容接口**；
- 若本机有 `ffmpeg`，超过 23 MB 的超长视频会自动按 15 分钟切片转写并无缝拼接时间戳；
- 如需 100% 离线，也支持通过 `--mode local` 切换到本地 `faster-whisper`。

---

## 快速启动（两步）

### 1. 安装 `yt-dlp`

```bash
# macOS
brew install yt-dlp

# 或任意平台（Python）
pip install -U yt-dlp
```

> 可选：如需处理超过 25 MB 的超长视频自动分段，建议顺便安装 `ffmpeg`（`brew install ffmpeg`）。

### 2. 启动桥接服务

- **零基础双击启动（推荐）**：
  - **macOS**：直接双击 `companion/Start-Sublite-Companion.command`（会自动寻找可用 Python 3，缺失 `yt-dlp` 时自动提示/安装）
  - **Windows**：直接双击 `companion/Start-Sublite-Companion.bat`
- **命令行启动**：

```bash
python3 companion/server.py
```

启动后服务仅监听本机 `http://127.0.0.1:18765`：

- **无感自动桥接（最省心）**：在 Sublite 扩展中保持你的 **Groq Whisper** 或 **硅基流动** 配置不变；在 B 站继续走浏览器直取，在 YouTube 遇到受限音轨时 Sublite 会**自动检测本机 `127.0.0.1:18765` 并无缝桥接**，无需来回切换配置！
- **手动指定本地模式**：也可在 Sublite 设置中选择「本地 Companion / 自定义端点」（`http://127.0.0.1:18765/transcribe`），点击「测试 ASR 连接」即可验证。

---

## 常用启动参数

```bash
# 1. 默认：自动承接 Sublite 扩展里的云端 ASR 配置（推荐）
python3 companion/server.py

# 2. 需要识别年龄限制 / 登录可见的 YouTube 视频（借用浏览器 Cookie）
python3 companion/server.py --cookies-from-browser chrome

# 3. 100% 离线本地识别（需提前 `pip install faster-whisper`）
python3 companion/server.py --mode local --local-model small

# 4. 指定默认云端服务与端口
SUBLITE_ASR_API_KEY=gsk_xxx python3 companion/server.py --asr-preset groq --port 18765
```

### 从设置打开本地目录

在 Chrome 或 Edge 打开 **Sublite → 设置 → 高级设置**。

- **查看加载来源** 打开浏览器的扩展详情。对已解压的扩展，点击加载路径即可定位当前安装目录，无需启动 Companion。
- **源码 / 构建 / 桥接** 分别打开运行此脚本的项目根目录、该项目的 `.output/chrome-mv3` 或 `.output/edge-mv3`、以及 `companion` 目录。需要在本机默认端口 18765 启动新版 Companion。接口只接受固定的目录名称。
- 修改 `src` 后运行 `pnpm build` 或 `pnpm build:edge`。如果安装目录与构建目录不同，先将构建文件复制到安装目录。点击「重新加载插件」，再刷新视频页。直接编辑构建文件的改动会在下次构建时被覆盖。
- 修改 `server.py` 后需要重启 Companion。重新加载插件不会重启 Python 进程。
