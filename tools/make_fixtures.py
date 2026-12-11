"""Generate full-precision reference test fixtures for every clip x trace."""
import csv
import json
import sys
from dataclasses import asdict
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from clips import LEVELS, SECONDS, read_clips
from policy import baseline, choose_level
from score import summarize
from sim import START_BUFFER, replay
from trace import Trace, read_trace

DATA_DIR = ROOT / "data"
TEST_TRACES_DIR = ROOT / "tests" / "traces"
FIXTURES_DIR = ROOT / "tests" / "fixtures"

SYNTHETIC_TRACES: dict[str, list[tuple[float, float]]] = {
    "steady_fast": [(0, 10000)],
    "steady_slow": [(0, 250)],
    "sudden_drop": [(0, 8000), (40, 400)],
    "oscillating": [
        (t, 5000 if (i % 2 == 0) else 500)
        for i, t in enumerate(range(0, 600, 20))
    ],
    "temp_outage": [(0, 4000), (20, 0), (32, 4000)],
}


def write_synthetic_traces() -> dict[str, Path]:
    TEST_TRACES_DIR.mkdir(parents=True, exist_ok=True)
    paths: dict[str, Path] = {}
    for name, rows in SYNTHETIC_TRACES.items():
        path = TEST_TRACES_DIR / f"{name}.csv"
        with path.open("w", encoding="utf-8", newline="") as stream:
            writer = csv.writer(stream)
            writer.writerow(("time_s", "kbps"))
            writer.writerows(rows)
        paths[name] = path
    return paths


def load_trace(name: str, path: Path) -> tuple[Trace, str | None]:
    try:
        loaded = read_trace(path)
        if loaded is None:
            raise ValueError(f"Trace {path} is empty.")
        return loaded, None
    except ValueError as error:
        if name != "temp_outage":
            raise
        rows = SYNTHETIC_TRACES[name]
        times = tuple(float(t) for t, _ in rows)
        rates = tuple(float(r) for _, r in rows)
        return Trace(times, rates), f"{type(error).__name__}: {error}"


def run_policy(clip, trace_obj: Trace, policy_fn) -> dict:
    try:
        play = replay(clip, trace_obj, policy_fn)
        return {
            "ok": True,
            "summary": asdict(summarize(play)),
            "startup": play.startup,
            "playback_start": play.playback_start,
            "ended_at": play.ended_at,
            "steps": [asdict(step) for step in play.steps],
        }
    except Exception as error:  # noqa: BLE001 — capture reference crashes (e.g. ZeroDivisionError)
        return {
            "ok": False,
            "error": {
                "type": type(error).__name__,
                "message": str(error),
            },
        }


def main() -> int:
    clips = read_clips(DATA_DIR / "clips.json")
    synthetic_paths = write_synthetic_traces()

    trace_paths: dict[str, tuple[str, Path]] = {
        name: ("reference", DATA_DIR / "traces" / f"{name}.csv")
        for name in ("mobile", "home", "evening")
    }
    for name, path in synthetic_paths.items():
        trace_paths[name] = ("synthetic", path)

    FIXTURES_DIR.mkdir(parents=True, exist_ok=True)
    written = 0
    errors = 0

    for trace_name, (trace_kind, trace_path) in trace_paths.items():
        trace_obj, read_trace_error = load_trace(trace_name, trace_path)
        network = [[t, r] for t, r in zip(trace_obj.times, trace_obj.rates)]
        for clip_name, clip in clips.items():
            baseline_result = run_policy(clip, trace_obj, baseline)
            candidate_result = run_policy(clip, trace_obj, choose_level)
            if not baseline_result["ok"] or not candidate_result["ok"]:
                errors += 1
            payload = {
                "clip": clip_name,
                "trace": trace_name,
                "trace_kind": trace_kind,
                "trace_path": str(trace_path.relative_to(ROOT)),
                "read_trace_error": read_trace_error,
                "levels": list(LEVELS),
                "seconds_per_segment": SECONDS,
                "start_buffer_s": START_BUFFER,
                "network": network,
                "baseline": baseline_result,
                "candidate": candidate_result,
            }
            out_path = FIXTURES_DIR / f"{clip_name}__{trace_name}.json"
            out_path.write_text(
                json.dumps(payload, indent=2, allow_nan=False) + "\n",
                encoding="utf-8",
            )
            written += 1

    print(f"Wrote {written} fixture files to {FIXTURES_DIR.relative_to(ROOT)} ({errors} with reference runtime errors).")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
