import argparse
import csv
import json
import math
from dataclasses import asdict
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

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
        self.send_response(status)
        self.send_header("Content-Type", mime if mime == "video/mp4" else mime + "; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        if mime == "video/mp4":
            self.send_header("Accept-Ranges", "bytes")
        if extra_headers:
            for key, value in extra_headers.items():
                self.send_header(key, value)
        self.end_headers()
        self.wfile.write(body)

    def send_media(self, path, mime):
        total = path.stat().st_size
        range_header = self.headers.get("Range")
        if not range_header or not range_header.startswith("bytes="):
            start, end, status, extra = 0, total - 1, 200, None
        else:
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
            status = 206
            extra = {"Content-Range": f"bytes {start}-{end}/{total}"}

        length = max(0, end - start + 1)
        self.send_response(status)
        self.send_header("Content-Type", mime)
        self.send_header("Content-Length", str(length))
        self.send_header("Cache-Control", "no-store")
        self.send_header("Accept-Ranges", "bytes")
        if extra:
            for key, value in extra.items():
                self.send_header(key, value)
        self.end_headers()
        with path.open("rb") as stream:
            stream.seek(start)
            remaining = length
            while remaining > 0:
                chunk = stream.read(min(65536, remaining))
                if not chunk:
                    break
                self.wfile.write(chunk)
                remaining -= len(chunk)

    def send_json(self, data, status=200):
        self.send(json.dumps(data, allow_nan=False).encode(), "application/json", status)

    def do_GET(self):
        url = urlsplit(self.path)
        if url.path in ASSETS:
            filename, mime = ASSETS[url.path]
            if mime == "video/mp4":
                self.send_media(UI / filename, mime)
            else:
                self.send((UI / filename).read_bytes(), mime)
        elif url.path == "/replay":
            self.replay_request(parse_qs(url.query))
        elif url.path == "/favicon.ico":
            self.send_response(204)
            self.end_headers()
        else:
            self.send_error(404)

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
