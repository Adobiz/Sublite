#!/usr/bin/env python3
"""
Sublite Lightweight Local Companion Server
------------------------------------------
Zero Python web framework dependencies (uses Python 3 standard library + yt-dlp).

Why it exists:
  YouTube protects direct audio streams with signatureCipher / SABR / PO Token,
  so browser extensions cannot fetch raw audio directly on captionless YouTube videos.
  This tiny loopback-only bridge uses `yt-dlp` to download the lowest-bitrate pure audio
  stream and forwards it directly to your configured Cloud ASR (Groq Whisper / SiliconFlow
  SenseVoice / OpenAI compatible) — or optionally runs local `faster-whisper`.

Usage:
  1. Install yt-dlp (e.g. `brew install yt-dlp` or `pip install -U yt-dlp`)
  2. Run: `python3 companion/server.py`
  3. Sublite automatically detects http://127.0.0.1:18765 when YouTube blocks browser audio,
     or you can explicitly select "本地 Companion / 自定义端点" in Sublite settings.
"""

from __future__ import annotations

import argparse
import glob
import importlib.util
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid
from concurrent.futures import ThreadPoolExecutor
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any
from pathlib import Path

VERSION = "0.5.0"
MAX_SINGLE_UPLOAD_BYTES = 23 * 1024 * 1024  # 23 MB safe threshold under 25 MB Whisper limit
CHUNK_DURATION_SEC = 900  # 15 minutes per chunk for long videos

PRESET_DEFAULTS = {
    "groq": ("https://api.groq.com/openai/v1", "whisper-large-v3-turbo"),
    "siliconflow": ("https://api.siliconflow.cn/v1", "FunAudioLLM/SenseVoiceSmall"),
    "openai": ("https://api.openai.com/v1", "whisper-1"),
}

_LOCAL_WHISPER_MODEL: Any = None
_LOCAL_WHISPER_MODEL_NAME: str = ""
_LOCAL_WHISPER_LOCK = threading.Lock()

_BINARY_PATHS: dict[str, str | None] = {}
_FASTER_WHISPER_AVAILABLE: bool | None = None
_PROXY_CACHE_TTL_SEC = 60.0
_PROXY_CACHE: dict[str, tuple[float, str]] = {}
_PROXY_CACHE_LOCK = threading.Lock()


def resolve_binary(name: str, refresh: bool = False) -> str | None:
    """Return a cached absolute binary path, probing lazily if the cache was not warmed."""
    if not refresh and name in _BINARY_PATHS:
        return _BINARY_PATHS[name]
    path = shutil.which(name)
    _BINARY_PATHS[name] = path
    return path


def has_faster_whisper(refresh: bool = False) -> bool:
    """Return whether faster-whisper is importable, cached after the first check."""
    global _FASTER_WHISPER_AVAILABLE
    if refresh or _FASTER_WHISPER_AVAILABLE is None:
        try:
            _FASTER_WHISPER_AVAILABLE = importlib.util.find_spec("faster_whisper") is not None
        except (ImportError, ValueError):
            _FASTER_WHISPER_AVAILABLE = False
    return _FASTER_WHISPER_AVAILABLE


def init_runtime_caches() -> None:
    """Warm binary/package caches once at server startup."""
    for name in ("yt-dlp", "ffmpeg", "curl"):
        resolve_binary(name, refresh=True)
    has_faster_whisper(refresh=True)


def get_cached_proxy(explicit_proxy: str = "") -> str:
    """Resolve proxy with a short TTL cache so scutil is not spawned on every request."""
    key = explicit_proxy.strip()
    with _PROXY_CACHE_LOCK:
        now = time.monotonic()
        cached = _PROXY_CACHE.get(key)
        if cached is not None and now - cached[0] < _PROXY_CACHE_TTL_SEC:
            return cached[1]
        resolved = detect_proxy(explicit_proxy)
        _PROXY_CACHE[key] = (time.monotonic(), resolved)
        return resolved


def build_transcription_url(base_url: str) -> str:
    clean = base_url.strip().rstrip("/")
    if clean.endswith("/audio/transcriptions"):
        return clean
    return f"{clean}/audio/transcriptions"


def is_http_url(url: str) -> bool:
    return url.startswith("https://") or url.startswith("http://")


def encode_multipart(
    fields: list[tuple[str, str]],
    file_field: tuple[str, str, str, bytes],
) -> tuple[bytes, str]:
    boundary = f"----SubliteBoundary{uuid.uuid4().hex}"
    chunks: list[bytes] = []
    for name, value in fields:
        chunks.append(f"--{boundary}\r\n".encode("utf-8"))
        chunks.append(f'Content-Disposition: form-data; name="{name}"\r\n\r\n'.encode("utf-8"))
        chunks.append(value.encode("utf-8"))
        chunks.append(b"\r\n")

    field_name, filename, content_type, data = file_field
    chunks.append(f"--{boundary}\r\n".encode("utf-8"))
    chunks.append(
        f'Content-Disposition: form-data; name="{field_name}"; filename="{filename}"\r\n'.encode(
            "utf-8"
        )
    )
    chunks.append(f"Content-Type: {content_type}\r\n\r\n".encode("utf-8"))
    chunks.append(data)
    chunks.append(b"\r\n")
    chunks.append(f"--{boundary}--\r\n".encode("utf-8"))
    return b"".join(chunks), f"multipart/form-data; boundary={boundary}"


def guess_audio_mime(path: str) -> str:
    ext = os.path.splitext(path)[1].lower()
    return {
        ".m4a": "audio/mp4",
        ".mp4": "audio/mp4",
        ".mp3": "audio/mpeg",
        ".webm": "audio/webm",
        ".opus": "audio/ogg",
        ".ogg": "audio/ogg",
        ".wav": "audio/wav",
    }.get(ext, "application/octet-stream")


def detect_proxy(explicit_proxy: str = "") -> str:
    """Resolve explicit, env, or macOS system proxy (HTTP/HTTPS/SOCKS5) for YouTube & cloud ASR."""
    if explicit_proxy.strip():
        return explicit_proxy.strip()
    for key in ("SUBLITE_PROXY", "HTTPS_PROXY", "https_proxy", "ALL_PROXY", "all_proxy", "HTTP_PROXY", "http_proxy"):
        val = os.environ.get(key, "").strip()
        if val:
            return val

    if sys.platform == "darwin" and resolve_binary("scutil"):
        try:
            out = subprocess.run(["scutil", "--proxy"], capture_output=True, text=True, timeout=3).stdout
            kv: dict[str, str] = {}
            for line in out.splitlines():
                m = re.match(r"^\s*([A-Za-z0-9_]+)\s*:\s*(.+?)\s*$", line)
                if m:
                    kv[m.group(1)] = m.group(2)
            if kv.get("HTTPSEnable") == "1" and kv.get("HTTPSProxy") and kv.get("HTTPSPort"):
                return f"http://{kv['HTTPSProxy']}:{kv['HTTPSPort']}"
            if kv.get("HTTPEnable") == "1" and kv.get("HTTPProxy") and kv.get("HTTPPort"):
                return f"http://{kv['HTTPProxy']}:{kv['HTTPPort']}"
            if kv.get("SOCKSEnable") == "1" and kv.get("SOCKSProxy") and kv.get("SOCKSPort"):
                return f"socks5h://{kv['SOCKSProxy']}:{kv['SOCKSPort']}"
        except Exception:
            pass
    return ""


def is_direct_cn_or_local_host(url: str) -> bool:
    try:
        host = (urllib.parse.urlparse(url).hostname or "").lower()
    except Exception:
        return False
    return (
        host in ("localhost", "127.0.0.1", "::1")
        or host.endswith(".cn")
        or host.endswith("deepseek.com")
        or host.endswith("bigmodel.cn")
        or host.endswith("aliyuncs.com")
        or host.endswith("siliconflow.cn")
    )


def download_audio_with_ytdlp(
    video_url: str,
    tmpdir: str,
    cookies_from_browser: str = "",
    proxy: str = "",
) -> tuple[str, float]:
    yt_dlp_bin = resolve_binary("yt-dlp")
    if not yt_dlp_bin:
        raise RuntimeError(
            "未检测到 yt-dlp，请先安装（macOS: `brew install yt-dlp`，或 `pip install -U yt-dlp`）"
        )

    out_template = os.path.join(tmpdir, "audio.%(ext)s")
    cmd = [
        yt_dlp_bin,
        "--no-playlist",
        "--no-warnings",
        "--socket-timeout",
        "30",
        "--retries",
        "3",
        "-f",
        "worstaudio[ext=m4a]/bestaudio[filesize<24M][ext=m4a]/worstaudio/bestaudio",
        "-o",
        out_template,
        "--print",
        "after_move:filepath",
        "--print",
        "duration",
    ]
    if proxy and not is_direct_cn_or_local_host(video_url):
        cmd.extend(["--proxy", proxy])
    if cookies_from_browser:
        cmd.extend(["--cookies-from-browser", cookies_from_browser])
    cmd.append(video_url)

    try:
        proc = subprocess.run(cmd, capture_output=True, text=True, timeout=180)
    except subprocess.TimeoutExpired as err:
        raise RuntimeError(
            "yt-dlp 下载音轨超时（180s）。若访问 YouTube 需要代理，请确认系统代理已开启或启动时加 `--proxy http://127.0.0.1:你的端口`"
        ) from err
    if proc.returncode != 0:
        err = (proc.stderr or proc.stdout or "").strip()
        raise RuntimeError(f"yt-dlp 下载音轨失败: {err[-260:]}")

    lines = [line.strip() for line in proc.stdout.splitlines() if line.strip()]
    duration = 0.0
    audio_path = ""
    for line in lines:
        if os.path.isfile(line):
            audio_path = line
        else:
            try:
                duration = float(line)
            except ValueError:
                pass

    if not audio_path:
        candidates = sorted(glob.glob(os.path.join(tmpdir, "audio.*")))
        if not candidates:
            raise RuntimeError("yt-dlp 未输出音轨文件")
        audio_path = candidates[0]

    return audio_path, duration


def split_audio_if_needed(audio_path: str, tmpdir: str) -> list[tuple[str, float]]:
    size = os.path.getsize(audio_path)
    if size <= MAX_SINGLE_UPLOAD_BYTES:
        return [(audio_path, 0.0)]

    ffmpeg_bin = resolve_binary("ffmpeg")
    if not ffmpeg_bin:
        raise RuntimeError(
            f"音轨体积 {size / (1024 * 1024):.1f} MB 超过单次上限，请安装 ffmpeg 以启用自动分段识别"
        )

    pattern = os.path.join(tmpdir, "chunk_%03d.m4a")
    cmd = [
        ffmpeg_bin,
        "-hide_banner",
        "-loglevel",
        "error",
        "-i",
        audio_path,
        "-vn",
        "-f",
        "segment",
        "-segment_time",
        str(CHUNK_DURATION_SEC),
        "-c:a",
        "aac",
        "-b:a",
        "48k",
        "-ac",
        "1",
        pattern,
    ]
    proc = subprocess.run(cmd, capture_output=True, text=True, timeout=240)
    if proc.returncode != 0:
        raise RuntimeError(f"ffmpeg 分段失败: {(proc.stderr or '')[-200:]}")

    chunk_files = sorted(glob.glob(os.path.join(tmpdir, "chunk_*.m4a")))
    if not chunk_files:
        raise RuntimeError("ffmpeg 未生成音频分段")
    return [(path, idx * float(CHUNK_DURATION_SEC)) for idx, path in enumerate(chunk_files)]


def call_cloud_asr_file(
    base_url: str,
    api_key: str,
    model: str,
    audio_path: str,
    language: str,
    title_hint: str,
    preset: str,
    proxy: str = "",
    explicit_proxy: bool = False,
) -> dict[str, Any]:
    filename = os.path.basename(audio_path)
    mime = guess_audio_mime(audio_path)
    url = build_transcription_url(base_url)
    host = urllib.parse.urlparse(url).hostname or url
    effective_proxy = proxy if (explicit_proxy or (proxy and not is_direct_cn_or_local_host(url))) else ""

    curl_bin = resolve_binary("curl")

    def send_via_curl(verbose_json: bool) -> tuple[int, str]:
        cmd = [
            curl_bin or "curl",
            "-sS",
            "--connect-timeout",
            "25",
            "--max-time",
            "240",
            "-X",
            "POST",
            url,
            "-H",
            f"User-Agent: Sublite-Companion/{VERSION}",
            "-F",
            f"file=@{audio_path};type={mime};filename={filename}",
            "-F",
            f"model={model}",
            "-w",
            "\n%{http_code}",
        ]
        if api_key:
            cmd.extend(["-H", f"Authorization: Bearer {api_key}"])
        if verbose_json:
            cmd.extend(["-F", "response_format=verbose_json"])
        if language:
            cmd.extend(["-F", f"language={language}"])
        if preset != "siliconflow" and title_hint:
            cmd.extend(["-F", f"prompt={title_hint[:120]}"])
        if effective_proxy:
            cmd.extend(["--proxy", effective_proxy])

        try:
            proc = subprocess.run(cmd, capture_output=True, text=True, timeout=250)
        except subprocess.TimeoutExpired as err:
            raise RuntimeError(
                f"上传音频到云端 ASR ({host}) 超时，请检查网络或代理设置（--proxy），或改用国内直连 ASR"
            ) from err

        if proc.returncode != 0:
            err_detail = (proc.stderr or "").strip()[-200:]
            raise RuntimeError(
                f"连接云端 ASR ({host}) 失败: {err_detail or f'curl exit {proc.returncode}'}（如访问海外接口请确认代理已开启）"
            )

        out = proc.stdout
        body, _, status_str = out.rpartition("\n")
        try:
            status_code = int(status_str.strip())
        except ValueError:
            status_code = 0
        return status_code, body

    def send_via_urllib(verbose_json: bool) -> dict[str, Any]:
        with open(audio_path, "rb") as f:
            audio_bytes = f.read()
        fields: list[tuple[str, str]] = [("model", model)]
        if verbose_json:
            fields.append(("response_format", "verbose_json"))
        if language:
            fields.append(("language", language))
        if preset != "siliconflow" and title_hint:
            fields.append(("prompt", title_hint[:120]))

        body, content_type = encode_multipart(fields, ("file", filename, mime, audio_bytes))
        headers = {
            "Content-Type": content_type,
            "User-Agent": f"Sublite-Companion/{VERSION}",
        }
        if api_key:
            headers["Authorization"] = f"Bearer {api_key}"

        req = urllib.request.Request(url, data=body, headers=headers, method="POST")
        try:
            if effective_proxy:
                opener = urllib.request.build_opener(
                    urllib.request.ProxyHandler(
                        {"http": effective_proxy, "https": effective_proxy}
                    )
                )
                with opener.open(req, timeout=240) as resp:
                    return json.loads(resp.read().decode("utf-8"))
            with urllib.request.urlopen(req, timeout=240) as resp:
                return json.loads(resp.read().decode("utf-8"))
        except TimeoutError as err:
            raise RuntimeError(
                f"上传音频到云端 ASR ({host}) 超时，请检查代理或换用国内直连 ASR"
            ) from err

    prefer_verbose = preset != "siliconflow"
    if curl_bin:
        code, body = send_via_curl(prefer_verbose)
        if prefer_verbose and code in (400, 422):
            code, body = send_via_curl(False)
        if code < 200 or code >= 300:
            raise RuntimeError(f"云端 ASR 请求失败 ({code}): {body[:240]}")
        try:
            return json.loads(body)
        except Exception as err:
            raise RuntimeError(f"云端 ASR 返回非 JSON 数据: {body[:180]}") from err

    try:
        return send_via_urllib(prefer_verbose)
    except urllib.error.HTTPError as err:
        if prefer_verbose and err.code in (400, 422):
            return send_via_urllib(False)
        detail = err.read().decode("utf-8", errors="ignore")[:240]
        raise RuntimeError(f"云端 ASR 请求失败 ({err.code}): {detail}") from err


def transcribe_via_cloud(
    chunks: list[tuple[str, float]],
    base_url: str,
    api_key: str,
    model: str,
    language: str,
    title_hint: str,
    preset: str,
    fallback_duration: float,
    proxy: str = "",
    explicit_proxy: bool = False,
) -> dict[str, Any]:
    if not base_url or not is_http_url(base_url):
        raise RuntimeError("未配置有效的上游 ASR Base URL")
    if not api_key:
        raise RuntimeError("未提供上游 ASR API Key（请在 Sublite 设置中填写或设置环境变量 SUBLITE_ASR_API_KEY）")

    merged_cues: list[dict[str, Any]] = []
    plain_texts: list[str] = []
    detected_lang = language or None
    total_duration = 0.0
    usage_input = 0
    usage_output = 0
    usage_total = 0
    has_usage = False

    def transcribe_chunk(item: tuple[str, float]) -> tuple[float, dict[str, Any]]:
        chunk_path, offset_sec = item
        data = call_cloud_asr_file(
            base_url=base_url,
            api_key=api_key,
            model=model,
            audio_path=chunk_path,
            language=language,
            title_hint=title_hint,
            preset=preset,
            proxy=proxy,
            explicit_proxy=explicit_proxy,
        )
        return offset_sec, data

    chunk_results: list[tuple[float, dict[str, Any]]] = []
    if chunks:
        with ThreadPoolExecutor(max_workers=min(3, len(chunks))) as executor:
            chunk_results = list(executor.map(transcribe_chunk, chunks))

    for offset_sec, data in chunk_results:
        if not detected_lang and isinstance(data.get("language"), str):
            detected_lang = data["language"]

        dur = data.get("duration")
        if isinstance(dur, (int, float)) and dur > 0:
            total_duration += float(dur)

        u = data.get("usage")
        if isinstance(u, dict):
            inp = int(u.get("input_tokens") or u.get("prompt_tokens") or 0)
            out = int(u.get("output_tokens") or u.get("completion_tokens") or 0)
            tot = int(u.get("total_tokens") or (inp + out))
            if tot > 0 or inp > 0 or out > 0:
                has_usage = True
                usage_input += inp
                usage_output += out
                usage_total += tot

        segments = data.get("segments")
        if isinstance(segments, list) and segments:
            for seg in segments:
                text = str(seg.get("text") or "").strip()
                if not text:
                    continue
                start = round(float(seg.get("start") or 0.0) + offset_sec, 2)
                end = round(float(seg.get("end") or start + 2.0) + offset_sec, 2)
                merged_cues.append({"start": start, "end": max(end, start + 0.3), "text": text})
        elif isinstance(data.get("text"), str) and data["text"].strip():
            plain_texts.append(data["text"].strip())

    result: dict[str, Any] = {
        "language": detected_lang,
        "duration": round(total_duration or fallback_duration, 1),
    }
    if merged_cues:
        result["cues"] = merged_cues
    elif plain_texts:
        result["text"] = "\n".join(plain_texts)
    else:
        raise RuntimeError("上游 ASR 返回内容为空")

    if has_usage:
        result["usage"] = {
            "input_tokens": usage_input,
            "output_tokens": usage_output,
            "total_tokens": usage_total,
        }
    return result


def transcribe_via_faster_whisper(
    audio_path: str,
    model_name: str,
    language: str,
    fallback_duration: float,
) -> dict[str, Any]:
    global _LOCAL_WHISPER_MODEL, _LOCAL_WHISPER_MODEL_NAME
    try:
        from faster_whisper import WhisperModel  # type: ignore
    except ImportError as err:
        raise RuntimeError(
            "当前为本地 faster-whisper 模式，但未安装 faster-whisper（可执行 `pip install faster-whisper` 或改用默认的云端转发模式）"
        ) from err

    target_model = model_name or "small"
    if target_model == "faster-whisper":
        target_model = "small"

    with _LOCAL_WHISPER_LOCK:
        if _LOCAL_WHISPER_MODEL is None or _LOCAL_WHISPER_MODEL_NAME != target_model:
            _LOCAL_WHISPER_MODEL = WhisperModel(target_model, device="auto", compute_type="int8")
            _LOCAL_WHISPER_MODEL_NAME = target_model

        segments, info = _LOCAL_WHISPER_MODEL.transcribe(
            audio_path,
            language=language or None,
            vad_filter=True,
        )
        cues = []
        for seg in segments:
            text = (seg.text or "").strip()
            if text:
                cues.append(
                    {
                        "start": round(float(seg.start), 2),
                        "end": round(float(seg.end), 2),
                        "text": text,
                    }
                )
    if not cues:
        raise RuntimeError("faster-whisper 未识别到有效语音内容")

    return {
        "language": getattr(info, "language", language or None),
        "duration": round(float(getattr(info, "duration", 0.0) or fallback_duration), 1),
        "cues": cues,
    }


# Fixed Chromium ID derived from the public key in wxt.config.ts.
EXTENSION_ORIGIN = "chrome-extension://iijgoijoekpinfggikopandofgaaicmg"
PROJECT = Path(__file__).resolve().parent.parent
FOLDERS = {
    "project": PROJECT,
    "companion": PROJECT / "companion",
    "chrome-mv3": PROJECT / ".output" / "chrome-mv3",
    "edge-mv3": PROJECT / ".output" / "edge-mv3",
}


def reveal_folder(folder: Path) -> None:
    if sys.platform == "win32":
        os.startfile(str(folder))
    else:
        opener = "open" if sys.platform == "darwin" else "xdg-open"
        subprocess.run([opener, str(folder)], check=True, timeout=3)


def make_handler(config: argparse.Namespace):
    class CompanionHandler(BaseHTTPRequestHandler):
        def log_message(self, fmt: str, *args: Any) -> None:
            sys.stderr.write(f"[sublite-companion] {self.address_string()} - {fmt % args}\n")

        def send_cors_headers(self) -> None:
            self.send_header("Access-Control-Allow-Origin", "*")
            self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
            self.send_header("Access-Control-Allow-Headers", "Content-Type, Authorization")

        def send_json(self, status: int, payload: dict[str, Any]) -> None:
            raw = json.dumps(payload, ensure_ascii=False).encode("utf-8")
            self.send_response(status)
            self.send_cors_headers()
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(raw)))
            self.end_headers()
            self.wfile.write(raw)

        def do_OPTIONS(self) -> None:
            self.send_response(204)
            self.send_cors_headers()
            self.end_headers()

        def do_GET(self) -> None:
            if self.path.rstrip("/") == "/health":
                self.send_json(
                    200,
                    {
                        "ok": True,
                        "service": "sublite-companion",
                        "version": VERSION,
                        "mode": config.mode,
                        "ytDlp": bool(resolve_binary("yt-dlp")),
                        "ffmpeg": bool(resolve_binary("ffmpeg")),
                        "fasterWhisper": has_faster_whisper(),
                        "hasDefaultAsr": bool(config.asr_url and config.asr_key),
                    },
                )
                return
            self.send_json(404, {"error": "Not found"})

        def open_folder(self, name: str) -> None:
            # No user-supplied paths or commands. Never allow a web page or LAN client.
            if (self.client_address[0] != "127.0.0.1"
                    or self.headers.get("Host") != f"127.0.0.1:{self.server.server_port}"
                    or self.headers.get("Origin") != EXTENSION_ORIGIN):
                self.send_json(403, {"error": "仅允许本机 Sublite 扩展打开目录"})
                return
            folder = FOLDERS.get(name)
            if name != "companion" and not (PROJECT / "src" / "entrypoints" / "background.ts").is_file():
                self.send_json(409, {"error": "独立桥接包不含源码和构建目录，请使用「查看加载来源」。"})
                return
            if folder is None:
                self.send_json(400, {"error": "未知目录"})
                return
            try:
                if not folder.is_dir() or folder.resolve() != folder:
                    self.send_json(409, {"error": "目录不存在或为符号链接，请检查项目构建目录。"})
                    return
                reveal_folder(folder)
            except (OSError, subprocess.SubprocessError):
                self.send_json(500, {"error": "无法启动系统文件管理器"})
                return
            self.send_json(200, {"ok": True, "service": "sublite-companion"})

        def do_POST(self) -> None:
            if self.path.startswith("/open-folder/"):
                self.open_folder(self.path[len("/open-folder/"):])
                return
            if self.path.rstrip("/") != "/transcribe":
                self.send_json(404, {"error": "Use POST /transcribe"})
                return

            try:
                content_len = int(self.headers.get("Content-Length") or "0")
                raw_body = self.rfile.read(content_len) if content_len > 0 else b"{}"
                payload = json.loads(raw_body.decode("utf-8"))
            except Exception as err:
                self.send_json(400, {"error": f"无效的 JSON 请求体: {err}"})
                return

            video_url = str(payload.get("url") or "").strip()
            if not video_url or not is_http_url(video_url):
                self.send_json(400, {"error": "缺少有效的视频 URL"})
                return

            title_hint = str(payload.get("title") or "").strip()
            language = str(payload.get("language") or "").strip()
            req_model = str(payload.get("model") or "").strip()
            upstream = payload.get("upstreamAsr") if isinstance(payload.get("upstreamAsr"), dict) else {}

            auth_header = (self.headers.get("Authorization") or "").strip()
            bearer_key = auth_header[7:].strip() if auth_header.lower().startswith("bearer ") else ""

            with tempfile.TemporaryDirectory(prefix="sublite_asr_") as tmpdir:
                try:
                    resolved_proxy = get_cached_proxy(config.proxy)
                    audio_path, duration = download_audio_with_ytdlp(
                        video_url=video_url,
                        tmpdir=tmpdir,
                        cookies_from_browser=config.cookies_from_browser,
                        proxy=resolved_proxy,
                    )
                    audio_bytes = os.path.getsize(audio_path)

                    use_local = config.mode == "local" and not upstream.get("baseUrl")
                    if use_local:
                        res = transcribe_via_faster_whisper(
                            audio_path=audio_path,
                            model_name=req_model or config.local_model,
                            language=language,
                            fallback_duration=duration,
                        )
                    else:
                        preset = str(upstream.get("preset") or config.asr_preset or "").strip().lower()
                        preset_url, preset_model = PRESET_DEFAULTS.get(preset, ("", ""))
                        asr_base_url = str(
                            upstream.get("baseUrl") or config.asr_url or preset_url
                        ).strip()
                        asr_api_key = str(
                            upstream.get("apiKey") or config.asr_key or bearer_key
                        ).strip()
                        asr_model = str(
                            upstream.get("model") or req_model or config.asr_model or preset_model
                        ).strip()
                        asr_lang = str(upstream.get("language") or language).strip()

                        chunks = split_audio_if_needed(audio_path, tmpdir)
                        res = transcribe_via_cloud(
                            chunks=chunks,
                            base_url=asr_base_url,
                            api_key=asr_api_key,
                            model=asr_model,
                            language=asr_lang,
                            title_hint=title_hint,
                            preset=preset,
                            fallback_duration=duration,
                            proxy=resolved_proxy,
                            explicit_proxy=bool(config.proxy.strip()),
                        )

                    res["audioBytes"] = audio_bytes
                    self.send_json(200, res)
                except Exception as err:
                    self.send_json(500, {"error": str(err)})

    return CompanionHandler


def parse_args() -> argparse.Namespace:
    preset_env = os.environ.get("SUBLITE_ASR_PRESET", "groq").strip().lower()
    default_url, default_model = PRESET_DEFAULTS.get(preset_env, PRESET_DEFAULTS["groq"])

    parser = argparse.ArgumentParser(
        description="Sublite 极轻本地 Companion 桥接服务（yt-dlp 纯音轨提取 + 云端 ASR 转发 / 可选本地 faster-whisper）"
    )
    parser.add_argument("--host", default="127.0.0.1", help="监听地址（默认 127.0.0.1 仅本机可访问）")
    parser.add_argument("--port", type=int, default=18765, help="监听端口（默认 18765）")
    parser.add_argument(
        "--mode",
        choices=["cloud", "local"],
        default=os.environ.get("SUBLITE_COMPANION_MODE", "cloud"),
        help="cloud: yt-dlp 提音轨后转发给云端 ASR（零本地大模型，默认）；local: 使用本地 faster-whisper",
    )
    parser.add_argument(
        "--asr-preset",
        choices=["groq", "siliconflow", "openai"],
        default=preset_env if preset_env in PRESET_DEFAULTS else "groq",
        help="默认云端 ASR 预设（Sublite 桥接时会自动传入当前扩展配置，可覆盖）",
    )
    parser.add_argument(
        "--asr-url",
        default=os.environ.get("SUBLITE_ASR_BASE_URL", default_url),
        help="默认上游云端 ASR Base URL",
    )
    parser.add_argument(
        "--asr-key",
        default=os.environ.get("SUBLITE_ASR_API_KEY", ""),
        help="默认上游云端 ASR API Key（可选，留空时直接使用 Sublite 扩展传来的 Key）",
    )
    parser.add_argument(
        "--asr-model",
        default=os.environ.get("SUBLITE_ASR_MODEL", default_model),
        help="默认上游云端 ASR 模型名",
    )
    parser.add_argument(
        "--local-model",
        default=os.environ.get("SUBLITE_LOCAL_MODEL", "small"),
        help="--mode local 时使用的 faster-whisper 模型名（默认 small）",
    )
    parser.add_argument(
        "--cookies-from-browser",
        default=os.environ.get("SUBLITE_YT_COOKIES_BROWSER", ""),
        help="可选：传给 yt-dlp 的浏览器名称（如 chrome / edge / firefox），用于会员或年龄限制视频",
    )
    parser.add_argument(
        "--proxy",
        default=os.environ.get("SUBLITE_PROXY", ""),
        help="可选：手动指定代理地址（如 http://127.0.0.1:7890 或 socks5h://127.0.0.1:7890）；留空时 macOS 自动读取系统代理",
    )
    return parser.parse_args()


def main() -> None:
    args = parse_args()
    if args.asr_preset in PRESET_DEFAULTS and args.asr_url == PRESET_DEFAULTS["groq"][0] and args.asr_preset != "groq":
        args.asr_url, args.asr_model = PRESET_DEFAULTS[args.asr_preset]

    init_runtime_caches()
    server = ThreadingHTTPServer((args.host, args.port), make_handler(args))
    yt_dlp_ok = bool(resolve_binary("yt-dlp"))
    ffmpeg_ok = bool(resolve_binary("ffmpeg"))
    curl_ok = bool(resolve_binary("curl"))
    detected_proxy = get_cached_proxy(args.proxy)
    print(f"Sublite Companion 已启动: http://{args.host}:{args.port}")
    print(
        f"  模式: {args.mode} | yt-dlp: {'✓' if yt_dlp_ok else '✗ 未安装'} | "
        f"ffmpeg: {'✓' if ffmpeg_ok else '未安装'} | curl: {'✓' if curl_ok else 'urllib'}"
    )
    print(f"  代理: {detected_proxy or '直连（未检测到系统/环境代理）'}")
    if not yt_dlp_ok:
        print("  提示: 请先安装 yt-dlp，例如 `brew install yt-dlp` 或 `pip install -U yt-dlp`")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nSublite Companion 已停止。")
        server.server_close()


if __name__ == "__main__":
    main()
