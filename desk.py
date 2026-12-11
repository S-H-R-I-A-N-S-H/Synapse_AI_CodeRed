import argparse
import atexit
import csv
import json
import math
import mimetypes
import re
import shutil
import subprocess
import tempfile
import threading
import uuid
from dataclasses import asdict
from email.parser import BytesParser
from email.policy import default as email_policy
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, unquote, urlsplit

from policy import MODES, explain_step, get_mode_params, make_policy
from sim import DATA, LEVELS, baseline, read_clips, read_trace, replay
from score import summarize

UI = Path(__file__).resolve().parent / "web"
ASSETS = {
    "/": ("index.html", "text/html"), "/desk.css": ("desk.css", "text/css"),
    "/replay.js": ("replay.js", "text/javascript"), "/player.js": ("player.js", "text/javascript"),
    "/media/training-ground.mp4": ("media/training-ground.mp4", "video/mp4"),
    "/media/training-ground-low.mp4": ("media/training-ground-low.mp4", "video/mp4"),
}
TRACES = {name: DATA / "traces" / f"{name}.csv" for name in ("mobile", "home", "evening")}

ALLOWED_VIDEO_EXTS = {".mp4", ".webm", ".ogg", ".mov", ".m4v", ".mkv"}
VIDEO_MIME_BY_EXT = {
    ".mp4": "video/mp4",
    ".m4v": "video/mp4",
    ".webm": "video/webm",
    ".ogg": "video/ogg",
    ".mov": "video/quicktime",
    ".mkv": "video/x-matroska",
}
ALLOWED_UPLOAD_MIMES = {
    "application/octet-stream",
    "application/ogg",
    "audio/ogg",
    "application/x-matroska",
}
MAX_UPLOAD_BYTES = 100 * 1024 * 1024
MAX_STORED_UPLOADS = 5
TOKEN_RE = re.compile(r"^[0-9a-f]{32}$")
UPLOAD_LOCK = threading.Lock()
UPLOADS = {}
UPLOAD_ROOT = Path(tempfile.mkdtemp(prefix="synapse_uploads_"))


def _cleanup_all_uploads():
    with UPLOAD_LOCK:
        UPLOADS.clear()
    shutil.rmtree(UPLOAD_ROOT, ignore_errors=True)


atexit.register(_cleanup_all_uploads)


def cleanup_upload(token):
    if not isinstance(token, str) or not TOKEN_RE.fullmatch(token):
        return False
    with UPLOAD_LOCK:
        entry = UPLOADS.pop(token, None)
    if entry and entry.get("dir"):
        shutil.rmtree(entry["dir"], ignore_errors=True)
        return True
    return False


def _store_upload(entry):
    token = uuid.uuid4().hex
    with UPLOAD_LOCK:
        while len(UPLOADS) >= MAX_STORED_UPLOADS:
            oldest_token = next(iter(UPLOADS))
            oldest = UPLOADS.pop(oldest_token, None)
            if oldest and oldest.get("dir"):
                shutil.rmtree(oldest["dir"], ignore_errors=True)
        UPLOADS[token] = entry
    return token


def _convert_to_360p(ffmpeg_path, src_path, dst_path):
    cmd = [
        ffmpeg_path, "-y", "-hide_banner", "-loglevel", "error",
        "-i", str(src_path),
        "-vf", "scale=-2:360",
        "-c:v", "libx264", "-preset", "veryfast",
        "-b:v", "450k", "-maxrate", "600k", "-bufsize", "900k",
        "-pix_fmt", "yuv420p",
        "-c:a", "aac", "-b:a", "96k",
        "-movflags", "+faststart",
        str(dst_path),
    ]
    return subprocess.run(cmd, capture_output=True, text=True, timeout=120)


def play_data(clip, trace, policy, explanations=None):
    play = replay(clip, trace, policy)
    payload = {
        "summary": asdict(summarize(play)),
        "steps": [asdict(step) for step in play.steps],
        "playback_start": play.playback_start,
        "ended_at": play.ended_at,
    }
    if explanations is not None:
        payload["explanations"] = explanations(policy)
    return payload


class Desk(BaseHTTPRequestHandler):
    def send(self, body, mime, status=200, extra_headers=None):
        try:
            self.send_response(status)
            self.send_header("Content-Type", mime if mime.startswith("video/") else mime + "; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            if mime.startswith("video/"):
                self.send_header("Accept-Ranges", "bytes")
            if extra_headers:
                for key, value in extra_headers.items():
                    self.send_header(key, value)
            self.end_headers()
            self.wfile.write(body)
        except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
            pass

    def _send_file_stream(self, path, mime, start, length, status=200, extra_headers=None):
        try:
            with path.open("rb") as handle:
                handle.seek(start)
                self.send_response(status)
                self.send_header("Content-Type", mime if mime.startswith("video/") else mime + "; charset=utf-8")
                self.send_header("Content-Length", str(length))
                self.send_header("Cache-Control", "no-store")
                if mime.startswith("video/"):
                    self.send_header("Accept-Ranges", "bytes")
                if extra_headers:
                    for key, value in extra_headers.items():
                        self.send_header(key, value)
                self.end_headers()
                remaining = length
                while remaining > 0:
                    chunk = handle.read(min(remaining, 65536))
                    if not chunk:
                        break
                    self.wfile.write(chunk)
                    remaining -= len(chunk)
        except FileNotFoundError:
            self.send_error(404)
        except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
            pass

    def send_media(self, path, mime):
        try:
            total = path.stat().st_size
        except FileNotFoundError:
            self.send_error(404)
            return
        range_header = self.headers.get("Range")
        if not range_header or not range_header.lower().startswith("bytes=") or total == 0:
            self._send_file_stream(path, mime, 0, total, status=200)
            return
        spec = range_header[6:].split(",")[0].strip()
        start_str, _, end_str = spec.partition("-")
        try:
            if start_str == "":
                suffix = int(end_str)
                if suffix <= 0:
                    raise ValueError("empty suffix")
                start = max(0, total - suffix)
                end = total - 1
            else:
                start = int(start_str)
                end = int(end_str) if end_str else total - 1
        except ValueError:
            self.send_error(416)
            return
        if start < 0 or start >= total or end < start:
            self.send_error(416)
            return
        end = min(end, total - 1)
        length = end - start + 1
        self._send_file_stream(
            path,
            mime,
            start,
            length,
            status=206,
            extra_headers={"Content-Range": f"bytes {start}-{end}/{total}"},
        )

    def send_json(self, data, status=200):
        self.send(json.dumps(data, allow_nan=False).encode(), "application/json", status)

    def do_GET(self):
        url = urlsplit(self.path)
        if url.path in ASSETS:
            filename, mime = ASSETS[url.path]
            if mime.startswith("video/"):
                self.send_media(UI / filename, mime)
            else:
                self.send((UI / filename).read_bytes(), mime)
        elif url.path == "/replay":
            self.replay_request(parse_qs(url.query, keep_blank_values=True))
        elif url.path == "/favicon.ico":
            self.send_response(204)
            self.end_headers()
        elif url.path == "/upload-status":
            self.send_json({
                "ffmpeg_available": bool(shutil.which("ffmpeg")),
                "max_upload_mb": MAX_UPLOAD_BYTES // (1024 * 1024),
            })
        elif url.path.startswith("/uploaded/"):
            parts = url.path.split("/")
            if len(parts) != 4 or parts[3] not in {"high", "low"} or not TOKEN_RE.fullmatch(parts[2]):
                self.send_error(404)
                return
            with UPLOAD_LOCK:
                entry = UPLOADS.get(parts[2])
            if not entry:
                self.send_error(404)
                return
            variant = parts[3]
            file_path = entry.get(variant)
            mime = entry.get(f"{variant}_mime", "video/mp4")
            if not file_path or not file_path.exists():
                self.send_error(404)
                return
            self.send_media(file_path, mime)
        else:
            self.send_error(404)

    def do_POST(self):
        url = urlsplit(self.path)
        if url.path == "/upload-video":
            self.upload_video_request()
        elif url.path == "/upload-cleanup":
            self.upload_cleanup_request()
        else:
            self.send_error(404)

    def upload_cleanup_request(self):
        try:
            length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            self.send_json({"error": "Invalid Content-Length."}, 400)
            return
        if length < 0:
            self.send_json({"error": "Invalid Content-Length."}, 400)
            return
        if length > 4096:
            self.send_json({"error": "Cleanup request body too large."}, 413)
            return
        body = self.rfile.read(length) if length > 0 else b"{}"
        try:
            payload = json.loads(body.decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError):
            self.send_json({"error": "Invalid JSON body."}, 400)
            return
        token = payload.get("upload_id", "") if isinstance(payload, dict) else ""
        self.send_json({"cleaned": cleanup_upload(token)})

    def _read_bounded_body(self, max_bytes):
        try:
            length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            raise ValueError("Invalid Content-Length header.")
        if length <= 0:
            raise ValueError("Uploaded video file is empty.")
        if length > max_bytes:
            # Drain up to +16 MB over limit so slightly oversized uploads get JSON 413 cleanly
            if length <= max_bytes + 16 * 1024 * 1024:
                remaining = length
                while remaining > 0:
                    chunk = self.rfile.read(min(remaining, 65536))
                    if not chunk:
                        break
                    remaining -= len(chunk)
            else:
                self.close_connection = True
            raise OverflowError(f"File exceeds the {MAX_UPLOAD_BYTES // (1024 * 1024)} MB upload limit.")
        chunks = []
        remaining = length
        while remaining > 0:
            chunk = self.rfile.read(min(remaining, 65536))
            if not chunk:
                break
            chunks.append(chunk)
            remaining -= len(chunk)
        body = b"".join(chunks)
        if not body or remaining > 0:
            raise ValueError("Incomplete video upload received.")
        return body

    def _parse_upload_payload(self, body):
        raw_ct = self.headers.get("Content-Type", "")
        content_type = raw_ct.split(";")[0].strip().lower()
        prev_token = self.headers.get("X-Previous-Upload", "").strip()

        if content_type.startswith("multipart/form-data"):
            header_prefix = f"Content-Type: {raw_ct}\r\nMIME-Version: 1.0\r\n\r\n".encode("latin-1")
            msg = BytesParser(policy=email_policy).parsebytes(header_prefix + body)
            if not msg.is_multipart():
                raise ValueError("Malformed multipart upload request.")
            file_part = None
            for part in msg.iter_parts():
                field_name = part.get_param("name", header="content-disposition")
                if field_name == "previous_id" and not prev_token:
                    val = part.get_payload(decode=True) or b""
                    prev_token = val.decode("utf-8", errors="ignore").strip()
                elif field_name == "video" or part.get_filename():
                    file_part = part
            if file_part is None:
                raise ValueError("No video file field found in upload.")
            raw_name = file_part.get_filename() or "upload.mp4"
            part_ctype = (file_part.get_content_type() or "").lower()
            file_bytes = file_part.get_payload(decode=True) or b""
            return raw_name, part_ctype, file_bytes, prev_token

        raw_name = unquote(self.headers.get("X-File-Name", "upload.mp4"))
        return raw_name, content_type, body, prev_token

    def upload_video_request(self):
        try:
            body = self._read_bounded_body(MAX_UPLOAD_BYTES + 262144)
        except OverflowError as error:
            self.send_json({"error": str(error)}, 413)
            return
        except ValueError as error:
            self.send_json({"error": str(error)}, 400)
            return

        try:
            raw_name, part_ctype, file_bytes, prev_token = self._parse_upload_payload(body)
        except ValueError as error:
            self.send_json({"error": str(error)}, 400)
            return

        ffmpeg_path = shutil.which("ffmpeg")
        if not ffmpeg_path:
            self.send_json({
                "error": (
                    "FFmpeg is not installed on this server. Automatic 360p conversion requires FFmpeg "
                    "(install via 'winget install Gyan.FFmpeg' or https://ffmpeg.org/download.html and restart desk.py)."
                ),
                "ffmpeg_available": False,
            }, 503)
            return

        if not file_bytes:
            self.send_json({"error": "Uploaded video file is empty."}, 400)
            return
        if len(file_bytes) > MAX_UPLOAD_BYTES:
            self.send_json({
                "error": f"File exceeds the {MAX_UPLOAD_BYTES // (1024 * 1024)} MB upload limit."
            }, 413)
            return

        safe_name = Path(raw_name).name or "upload.mp4"
        ext = Path(safe_name).suffix.lower()
        if ext not in ALLOWED_VIDEO_EXTS:
            self.send_json({
                "error": "Unsupported video format. Upload MP4, WebM, OGG, MOV, M4V, or MKV."
            }, 400)
            return
        if part_ctype and part_ctype not in ALLOWED_UPLOAD_MIMES and not part_ctype.startswith("video/"):
            self.send_json({"error": "Invalid Content-Type. Please upload a video file."}, 400)
            return

        UPLOAD_ROOT.mkdir(parents=True, exist_ok=True)
        pair_dir = Path(tempfile.mkdtemp(dir=UPLOAD_ROOT, prefix="pair_"))
        orig_path = pair_dir / f"original{ext}"
        low_path = pair_dir / "low_360p.mp4"
        try:
            orig_path.write_bytes(file_bytes)
            result = _convert_to_360p(ffmpeg_path, orig_path, low_path)
            if result.returncode != 0 or not low_path.exists() or low_path.stat().st_size == 0:
                detail = (result.stderr or "").strip().splitlines()[-1] if result.stderr else "FFmpeg exited with an error."
                for p in (orig_path, low_path, pair_dir):
                    detail = detail.replace(str(p), p.name)
                raise RuntimeError(f"FFmpeg 360p conversion failed: {detail}")

            guessed_mime = mimetypes.guess_type(orig_path.name)[0] or ""
            if not guessed_mime.startswith("video/"):
                guessed_mime = VIDEO_MIME_BY_EXT.get(ext, "video/mp4")
            if prev_token:
                cleanup_upload(prev_token)
            token = _store_upload({
                "dir": pair_dir,
                "high": orig_path,
                "high_mime": guessed_mime,
                "low": low_path,
                "low_mime": "video/mp4",
            })
            self.send_json({
                "upload_id": token,
                "high_url": f"/uploaded/{token}/high",
                "low_url": f"/uploaded/{token}/low",
                "high_bytes": orig_path.stat().st_size,
                "low_bytes": low_path.stat().st_size,
            })
        except subprocess.TimeoutExpired:
            shutil.rmtree(pair_dir, ignore_errors=True)
            self.send_json({"error": "FFmpeg conversion timed out. Try a shorter clip."}, 504)
        except (OSError, ValueError, RuntimeError) as error:
            shutil.rmtree(pair_dir, ignore_errors=True)
            self.send_json({"error": str(error)}, 422 if isinstance(error, RuntimeError) else 400)

    def replay_request(self, query):
        try:
            clips = read_clips(DATA / "clips.json")
            if "clip" not in query:
                self.send_json({
                    "clips": list(clips),
                    "traces": list(self.server.traces),
                    "modes": list(MODES),
                })
                return
            clip = clips.get(query["clip"][0])
            path = self.server.traces.get(query.get("trace", ["mobile"])[0])
            if clip is None or path is None:
                self.send_json({"error": "Choose a clip and a network trace from the menu."}, 400)
                return
            mode = query.get("mode", ["balanced"])[0]
            get_mode_params(mode)
            raw_cap = query.get("data_cap_mb", [""])[0].strip()
            data_cap_mb = None
            if raw_cap:
                try:
                    data_cap_mb = float(raw_cap)
                except ValueError as error:
                    raise ValueError("data_cap_mb must be a positive number.") from error
                if not math.isfinite(data_cap_mb) or data_cap_mb <= 0:
                    raise ValueError("data_cap_mb must be a positive finite number.")
            trace = read_trace(path)
            if not clip.segments or trace is None:
                self.send_json({"error": "This replay has no segments or network samples."}, 400)
                return
            controller = make_policy(
                mode=mode,
                data_cap_mb=data_cap_mb,
                total_segments=len(clip.segments),
            )
            self.send_json({
                "levels": LEVELS,
                "network": list(zip(trace.times, trace.rates)),
                "config": {"mode": mode, "data_cap_mb": data_cap_mb},
                "baseline": play_data(clip, trace, baseline),
                "candidate": play_data(
                    clip,
                    trace,
                    controller,
                    explanations=lambda ctrl: [explain_step(rec, mode=mode) for rec in ctrl.history],
                ),
            })
        except (OSError, ValueError, csv.Error) as error:
            self.send_json({"error": str(error)}, 400)


def main():
    parser = argparse.ArgumentParser(description="Start the streaming replay desk.")
    parser.add_argument("--port", type=int, default=8000)
    parser.add_argument("--trace", type=Path, help="Add a custom network trace to the menu.")
    args = parser.parse_args()
    with ThreadingHTTPServer(("127.0.0.1", args.port), Desk) as server:
        server.traces = dict(TRACES)
        if args.trace:
            server.traces["custom"] = args.trace.resolve()
        print(f"Replay desk: http://127.0.0.1:{server.server_port}/", flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == "__main__":
    main()
