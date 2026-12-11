"""Reproducible benchmark suite comparing Baseline vs. LAVA modes and data caps."""

from pathlib import Path
import time

from clips import Clip, Segment, read_clips
from policy import baseline, make_policy
from score import summarize
from sim import DATA, replay
from trace import Trace, read_trace


def mean_oscillation(play) -> float:
    if len(play.steps) < 2:
        return 0.0
    diffs = [
        abs(play.steps[i].quality - play.steps[i - 1].quality)
        for i in range(1, len(play.steps))
    ]
    return sum(diffs) / len(diffs)


def run_case(clip: Clip, trace: Trace, label: str, policy_fn) -> dict[str, float | str]:
    t0 = time.perf_counter()
    play = replay(clip, trace, policy_fn)
    elapsed_ms = (time.perf_counter() - t0) * 1000.0
    summary = summarize(play)
    per_dec_ms = elapsed_ms / max(1, len(play.steps))
    return {
        "policy": label,
        "quality": summary.quality,
        "mb": summary.transferred_mb,
        "q_per_mb": summary.quality_per_mb,
        "rebuffer_pct": summary.rebuffer_ratio * 100.0,
        "startup_s": summary.startup_s,
        "osc_pts": mean_oscillation(play),
        "ms_per_seg": per_dec_ms,
    }


def print_table(title: str, rows: list[dict[str, float | str]]) -> None:
    print(f"\n=== {title} ===")
    header = (
        f"{'Policy':<26}{'Qual':>8}{'MB':>9}{'Q/MB':>8}"
        f"{'Rebuf%':>8}{'Start':>8}{'Osc':>8}{'ms/seg':>9}"
    )
    print(header)
    print("-" * len(header))
    for row in rows:
        print(
            f"{row['policy']:<26}"
            f"{row['quality']:>8.2f}"
            f"{row['mb']:>9.2f}"
            f"{row['q_per_mb']:>8.3f}"
            f"{row['rebuffer_pct']:>7.2f}%"
            f"{row['startup_s']:>8.2f}"
            f"{row['osc_pts']:>8.2f}"
            f"{row['ms_per_seg']:>9.4f}"
        )


def synthetic_cliff_trace() -> Trace:
    return Trace(
        times=(0.0, 120.0, 160.0),
        rates=(5500.0, 1000.0, 4800.0),
    )


def synthetic_jitter_trace() -> Trace:
    times = tuple(float(t) for t in range(0, 600, 12))
    rates = tuple(3200.0 if idx % 2 == 0 else 800.0 for idx in range(len(times)))
    return Trace(times=times, rates=rates)


def main() -> None:
    clips = read_clips(DATA / "clips.json")
    traces = {
        name: read_trace(DATA / "traces" / f"{name}.csv")
        for name in ("home", "mobile", "evening")
    }

    for trace_name, trace in traces.items():
        if trace is None:
            continue
        for clip_name, clip in clips.items():
            n_seg = len(clip.segments)
            cap = 150.0 if trace_name == "home" else 80.0
            rows = [
                run_case(clip, trace, "Baseline", baseline),
                run_case(clip, trace, "LAVA (live)", make_policy("live")),
                run_case(clip, trace, "LAVA (balanced)", make_policy("balanced")),
                run_case(clip, trace, "LAVA (saver)", make_policy("saver")),
                run_case(
                    clip,
                    trace,
                    f"LAVA (bal, {int(cap)}MB cap)",
                    make_policy("balanced", data_cap_mb=cap, total_segments=n_seg),
                ),
            ]
            print_table(f"{clip_name} | {trace_name}.csv ({n_seg} segs)", rows)

    football = clips["football"]
    for label, synth_trace in (
        ("80% Bandwidth Cliff (5500->1000->4800)", synthetic_cliff_trace()),
        ("High-Jitter Oscillation (3200<->800)", synthetic_jitter_trace()),
    ):
        rows = [
            run_case(football, synth_trace, "Baseline", baseline),
            run_case(football, synth_trace, "LAVA (live)", make_policy("live")),
            run_case(football, synth_trace, "LAVA (balanced)", make_policy("balanced")),
            run_case(football, synth_trace, "LAVA (saver)", make_policy("saver")),
            run_case(
                football,
                synth_trace,
                "LAVA (bal, 60MB cap)",
                make_policy("balanced", data_cap_mb=60.0, total_segments=len(football.segments)),
            ),
        ]
        print_table(f"football | {label}", rows)


if __name__ == "__main__":
    main()
