@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo ========================================
echo   Sublite 本地轻量桥接服务 (Companion)
echo ========================================
echo.

where yt-dlp >nul 2>nul
if errorlevel 1 (
  echo 未检测到 yt-dlp，请先运行: pip install -U yt-dlp
  pause
  exit /b 1
)

echo 保持此窗口打开，回到浏览器即可自动继续识别（按 Ctrl+C 停止）
echo.
python server.py
pause
