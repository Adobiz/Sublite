#!/bin/bash
# Sublite Companion - macOS 双击一键启动脚本
set -e
cd "$(dirname "$0")"

echo "========================================"
echo "  Sublite 本地轻量桥接服务 (Companion)"
echo "========================================"
echo ""

# Pick a working python3 (prefer valid PATH python3, fallback to /usr/bin/python3)
PY_BIN=""
for candidate in "$(command -v python3 2>/dev/null || true)" /opt/homebrew/bin/python3 /usr/local/bin/python3 /usr/bin/python3; do
  if [ -n "$candidate" ] && [ -x "$candidate" ] && "$candidate" --version >/dev/null 2>&1; then
    PY_BIN="$candidate"
    break
  fi
done

if [ -z "$PY_BIN" ]; then
  echo "错误：未检测到可用的 Python 3，请先安装 Python 3。"
  read -r -p "按回车键退出..."
  exit 1
fi

if ! command -v yt-dlp >/dev/null 2>&1; then
  echo "未检测到 yt-dlp（用于绕过 YouTube 音轨限制）。"
  if command -v brew >/dev/null 2>&1; then
    echo "正在通过 Homebrew 自动安装 yt-dlp..."
    brew install yt-dlp
  else
    echo "请先安装 yt-dlp："
    echo "  brew install yt-dlp   或   $PY_BIN -m pip install -U yt-dlp"
    echo ""
    read -r -p "安装完成后按回车键退出并重新双击此脚本..."
    exit 1
  fi
fi

echo "使用 Python: $PY_BIN"
echo "保持此窗口打开，回到浏览器即可自动继续识别（按 Ctrl+C 停止）"
echo ""
exec "$PY_BIN" ./server.py
