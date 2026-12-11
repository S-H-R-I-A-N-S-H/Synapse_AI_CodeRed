import argparse
import csv
import json
from dataclasses import asdict
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

from sim import DATA, LEVELS, baseline, choose_level, read_clips, read_trace, replay
from score import summarize

UI = Path(__file__).resolve().parent / "web"
ASSETS = {
    "/": ("index.html", "text/html"), "/desk.css": ("desk.css", "text/css"),
    "/replay.js": ("replay.js", "text/javascript"), "/player.js": ("player.js", "text/javascript"),
    "/media/training-ground.mp4": ("media/training-ground.mp4", "video/mp4"),
    "/media/training-ground-low.mp4": ("media/training-ground-low.mp4", "video/mp4"),
}
TRACES = {name: DATA / "traces" / f"{name}.csv" for name in ("mobile", "home", "evening")}


def play_data(clip, trace, policy):
    play = replay(clip, trace, policy)
    return {"summary": asdict(summarize(play)), "steps": [asdict(step) for step in play.steps],
            "playback_start": play.playback_start, "ended_at": play.ended_at}


class Desk(BaseHTTPRequestHandler):
    def send(self, body, mime, status=200):
        self.send_response(status)
        self.send_header("Content-Type", mime if mime == "video/mp4" else mime + "; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def send_json(self, data, status=200):
        self.send(json.dumps(data, allow_nan=False).encode(), "application/json", status)

    def do_GET(self):
        url = urlsplit(self.path)
        if url.path in ASSETS:
            filename, mime = ASSETS[url.path]
            self.send((UI / filename).read_bytes(), mime)
        elif url.path == "/replay":
            self.replay_request(parse_qs(url.query))
        else:
            self.send_error(404)

    def replay_request(self, query):
        try:
            clips = read_clips(DATA / "clips.json")
            if "clip" not in query:
                self.send_json({"clips": list(clips), "traces": list(self.server.traces)})
                return
            clip = clips.get(query["clip"][0])
            path = self.server.traces.get(query.get("trace", ["mobile"])[0])
            if clip is None or path is None:
                self.send_json({"error": "Choose a clip and a network trace from the menu."}, 400)
                return
            trace = read_trace(path)
            if not clip.segments or trace is None:
                self.send_json({"error": "This replay has no segments or network samples."}, 400)
                return
            self.send_json({
                "levels": LEVELS, "network": list(zip(trace.times, trace.rates)),
                "baseline": play_data(clip, trace, baseline),
                "candidate": play_data(clip, trace, choose_level),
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
