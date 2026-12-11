# SOURCE.md — Smart Streaming Sim (Project Bible)

> **Purpose:** Complete project context for all AI agents working on this repository. Read this together with `AGENTS.md` before starting any task.

---

## 1. What This Project Is

**Smart Streaming Sim** is an adaptive-bitrate (ABR) streaming simulation and comparison workbench built for the **Smart Streaming** challenge (`PS.md`).

On a weak or fluctuating mobile connection, a video player downloads 4-second segments at one of five bitrate levels. Each decision trades off:
- **Playback continuity** (avoiding stalls / rebuffering)
- **Startup delay** (time to first segment / target buffer)
- **Data usage** (total MB transferred)
- **Picture quality** (estimated via a precomputed proxy quality table, not real VMAF)

The repo lets us run a **baseline** policy and our **candidate** policy side by side on the exact same clip profile and network trace—both in the CLI (`sim.py`) and in a browser-based **Streaming Replay Desk** (`desk.py` + `web/`).

---

## 2. Project Goals & Challenge Scope

### Challenge Requirements (`PS.md`)
- Build a playback policy or viewer-facing control that improves a clearly explainable streaming experience.
- Compare **baseline** vs. **candidate** on the same segment profile and network conditions.
- Show where they behave differently on the timeline and explain trade-offs across **stalls**, **startup**, **data use**, and **estimated picture quality**.
- Be ready to replay a new/custom network trace and explain the result.

### Team's Chosen Objective
- **Status:** `Confirmed — Multi-Objective Smart ABR`
- **Primary Innovation:** A **Multi-Objective Marginal-Utility Smart ABR** algorithm that solves the core flaw of throughput-only ABR (which is content-blind, buffer-blind, budget-blind, and unexplainable) by jointly optimizing:
  1. **Live-match continuity & anti-stall protection:** Keep playback moving during bandwidth dips (near-zero stalls) via conservative downward-responsive bandwidth estimation and buffer-level safety margins.
  2. **Content- & complexity-aware bit allocation:** Spend extra bits where `segment.complexity` and `segment.quality` show real perceptual gain (e.g., fast-motion `football` scenes), and save bits on easier scenes (e.g., `news`).
  3. **Data-budget / cap-aware pacing:** Support viewer-defined MB data caps and playback modes so the player maximizes quality within a budget.
  4. **Explainable decision telemetry:** Emit structured per-segment reason codes, factor breakdowns, and plain-English explanations so the UI can explain every decision clearly to non-technical viewers (via simple language, flowcharts, and illustrations).

### Team Ownership Split
- **Algorithm & Telemetry Focus (This Track):** Developing, optimizing, and benchmarking the multi-objective smart ABR policy (`policy.py`) plus exposing clean explainability/telemetry data (`score.py` / `desk.py`).
- **UI & Visualization Focus (Teammate Track):** Building the visually rich, non-technical explanation interface in `web/` (simple language, flowcharts, illustrations, and interactive viewer controls).

---

## 3. Tech Stack

- **Language & Runtime:** Python 3.10+ (standard library only: `argparse`, `csv`, `dataclasses`, `http.server`, `json`, `pathlib`, `statistics`, `bisect`, `urllib.parse`).
- **Frontend (`web/`):** Vanilla HTML, CSS, and JavaScript (`index.html`, `desk.css`, `replay.js`, `player.js`), plus bundled 16-second sample MP4s (`training-ground.mp4`, `training-ground-low.mp4`).

---

## 4. Repository & Architecture Map

| Path | Role | Key Symbols / Details |
| :--- | :--- | :--- |
| `sim.py` | Core CLI replay engine | `replay(clip, trace, policy) -> Play`, `START_BUFFER = 8`, `Step`, `Play` |
| `policy.py` | ABR policy definitions | `State`, `baseline(state) -> int`, `choose_level(state) -> int` (currently delegates to `baseline`) |
| `clips.py` | Clip & segment loader | `LEVELS = (300, 750, 1500, 3000, 6000)` kbps, `SECONDS = 4`, `Segment(complexity, quality)`, `read_clips(path)` |
| `trace.py` | Network bandwidth trace loader & simulator | `Trace(times, rates)`, `rate_at(time)`, `finish(start, kilobits)`, `read_trace(path)` |
| `score.py` | Metrics & CSV export | `Summary`, `summarize(play)`, `compare(...)`, `write_steps(...)` |
| `desk.py` | Local HTTP server (`127.0.0.1:8000`) | Serves `web/` assets + `GET /replay?clip=...&trace=...` JSON API |
| `record_trace.py` | Live HTTP throughput sampler | Records real Wi-Fi/hotspot download traces to CSV |
| `web/` | Browser Replay Desk UI | `index.html`, `desk.css`, `replay.js`, `player.js`, `media/` |
| `data/` | Clips & network traces | `clips.json` (`news`, `football`, `animation`), `traces/mobile.csv`, `home.csv`, `evening.csv` |
| `PS.md`, `README.md`, `START-HERE.md`, `DEVLOG.md`, `IDEAS.md` | Original challenge docs & notes | Context, workflows, and Vihaan's devlog observations |

---

## 5. Core Domain Rules & Mechanics (Verified in Code)

- **Bitrate Levels (`clips.py`):** `LEVELS = (300, 750, 1500, 3000, 6000)` kbps; each segment is `SECONDS = 4` seconds (`size = LEVELS[level] * 4` kilobits).
- **Policy Input (`policy.py`):** `State` is a frozen dataclass with:
  - `segment_index: int`
  - `complexity: float` (in `[0, 1]`)
  - `quality: tuple[float, ...]` (5 precomputed proxy quality values in `[0, 100]`, non-decreasing across `LEVELS`)
  - `buffer_s: float` (current buffered seconds before this download)
  - `recent_kbps: tuple[float, ...]` (up to the last 3 measured download throughputs)
  - `previous_level: int | None`
- **Baseline Rule (`policy.py`):** Returns `0` on the first segment (`recent_kbps` empty), otherwise takes `0.75 * mean(recent_kbps[-3:])` and picks the highest level `<= budget` (or `0`).
- **Playback & Buffer (`sim.py`):**
  - Target startup buffer: `min(8, len(clip.segments) * 4)` seconds.
  - Before `playing` becomes `True`, downloaded segments add `4s` to `buffer` without draining it; once `buffer >= target`, `playing` starts.
  - While `playing`, `spent = elapsed + elapsed` (`sim.py:53`) — **Confirmed Fix (Task 1):** drains buffer at 2× real time; should drain `elapsed` (1× real time).
  - `trace.py:13` (`rate_at`): uses `bisect_left(...) - 1` — **Confirmed Fix (Task 1):** returns old rate at exact trace transition timestamps; should use `bisect_right(...) - 1`.
- **Scoring (`score.py`):**
  - `transferred_mb = sum(kilobits) / 8000` (decimal MB)
  - `quality_per_mb = mean_quality / transferred_mb`
  - `rebuffer_ratio = stall / (clip_seconds + stall)`
  - `startup_s = play.startup` (first segment arrival time at `sim.py:57-58` — **Confirmed Fix (Task 1):** should record `playback_start` when `buffer >= target`).

### Confirmed Architecture Decisions
- **Starter Simulator Fixes:** Fix all 3 verified bugs in `sim.py` and `trace.py` with regression unit tests before tuning the policy.
- **Default Policy Behavior:** `choose_level(state)` defaults to **Balanced Multi-Objective** (near-zero stalls + high quality per MB), preserving the exact `choose_level(state) -> int` signature for `sim.py`.
- **Viewer Modes & Data Cap Wiring:** Keep `choose_level(state)` unchanged for `sim.py`, and pass `mode` (`live`, `balanced`, `saver`) and optional `data_cap_mb` via an optional config/wrapper for `desk.py`.
- **Explainability Telemetry Contract:** Expose structured per-segment JSON (`reason_code`, `plain_english`, `factors`, `score_breakdown`) in the `/replay` API for the UI teammate.

---

## 6. How to Run & Verify

- **Run CLI comparison (default `football` + `mobile.csv`):**
  ```sh
  python sim.py
  ```
- **Run all clips on a specific trace and export step-by-step CSV:**
  ```sh
  python sim.py --clip all --trace data/traces/home.csv --steps replay.csv
  ```
- **Start Browser Replay Desk (`http://127.0.0.1:8000/`):**
  ```sh
  python desk.py
  ```
- **Add a custom trace to the Replay Desk menu:**
  ```sh
  python desk.py --trace path/to/trace.csv
  ```
- **Record a real network trace from another device:**
  ```sh
  python record_trace.py http://DEVICE_IP:8000/sample.bin wifi.csv
  ```
