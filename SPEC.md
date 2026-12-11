# Smart Streaming Sim — Behavioral Specification (Reference Audit)

This specification documents the exact behavior observed in the Python/web reference codebase (`clips.py`, `trace.py`, `policy.py`, `sim.py`, `score.py`, `desk.py`, `record_trace.py`, `web/replay.js`, `README.md`, `DEVLOG.md`). Known bugs in the unmodified Python reference code are marked with `[BUG]` (and tracked alongside the corrected JavaScript `extension/engine/` implementation in [KNOWN_ISSUES.md](file:///Users/raghvendra/Desktop/Desktop/Synapse/Synapse_AI_CodeRed/KNOWN_ISSUES.md)).

---

## 1. Core Constants & Units

| Constant / Quantity | Value / Formula | Unit & Convention | Source Citation |
|---|---|---|---|
| `LEVELS` | `(300, 750, 1500, 3000, 6000)` | Kilobits per second (**kbps**), decimal (`1 kbps = 1000 bits/s`) | `clips.py:5` |
| `SECONDS` | `4` | Seconds per video segment | `clips.py:6` |
| `START_BUFFER` | `8` | Target initial buffer in seconds (2 segments) | `sim.py:13` |
| Segment size (`kilobits`) | `LEVELS[level] * SECONDS` | **Kilobits** (`1200`, `3000`, `6000`, `12000`, `24000` kb) | `sim.py:47` |
| Bytes / Kilobits conversion | `0.008 * bytes` = `kilobits`; `kilobits / 8000` = decimal MB | **Decimal** units: `1 kb = 1000 bits = 125 bytes`; `1 MB = 1,000,000 bytes = 8,000,000 bits = 8,000 kb` | `score.py:21`, `record_trace.py:23`, `README.md:18-19` |
| Throughput (`size / elapsed`) | `kilobits / seconds` | **kbps** | `sim.py:50` |

---

## 2. Data Formats & Validation

### 2.1 Clips JSON (`data/clips.json`)
Parsed by `read_clips(path)` (`clips.py:37-47`):
- Encoding: UTF-8 with optional BOM (`utf-8-sig`, `clips.py:38`).
- Empty / whitespace-only file parses to `{}` (`clips.py:39`).
- Top-level value must be a JSON object (`dict`) (`clips.py:40-41`).
- Each key-value pair `(name, rows)`:
  - `name` must be non-empty after `.strip()` (`clips.py:44`).
  - `rows` must be a JSON array (`list`) (`clips.py:44`).
  - Returns `dict[str, Clip]` where `Clip(name: str, segments: tuple[Segment, ...])` (`clips.py:15-18, 46-47`).
- Each element `item` in `rows` is validated by `segment_of(item)` (`clips.py:27-34`):
  - Must be a JSON object (`dict`) with `"quality"` as a `list` (`clips.py:28-29`).
  - `"complexity"`: finite `int` or `float` (specifically `type(value) in (int, float)` — rejects `bool`), `0 <= complexity <= 1`, stored as `float` (`clips.py:21-24, 30`).
  - `"quality"`: `list` of exact length `len(LEVELS)` (`5`) (`clips.py:32`), each element a finite `int` or `float` (not `bool`) in `[0, 100]` (`clips.py:21-24, 31`), monotonically non-decreasing (`tuple(sorted(quality)) == quality`) (`clips.py:32`). Stored as `tuple[float, ...]` (`clips.py:12, 31, 34`).
- Bundled `data/clips.json` contains 3 clips (`news`, `football`, `animation`), each with 150 segments (600 s total duration at 4 s/segment).

### 2.2 Network Trace CSV (`data/traces/*.csv`)
Parsed by `read_trace(path)` (`trace.py:32-51`):
- Encoding: UTF-8 with optional BOM (`utf-8-sig`, `trace.py:33`), parsed with `csv.DictReader(stream, strict=True)` (`trace.py:34`).
- Empty file (`reader.fieldnames is None`) or header-only file (`not times`) returns `None` (`trace.py:35-36, 51`).
- Required columns: `{"time_s", "kbps"}.issubset(reader.fieldnames)` (`trace.py:37-38`); extra columns are ignored.
- Each row (`trace.py:40-50`):
  - `time_s` and `kbps` parsed with `float(...)` (`trace.py:42`).
  - Both must be finite (`isfinite`) and `kbps > 0` (`rate <= 0` raises `ValueError`) (`trace.py:45-46`).
    - **[LIMITATION / BUG]:** `read_trace` forbids `kbps == 0`, so a `0 kbps` outage trace cannot be loaded from CSV without changing validation.
  - First row must have `time_s == 0` (`not times and time != 0` raises `ValueError`) (`trace.py:47-48`).
  - Subsequent rows must have strictly increasing timestamps (`times and time <= times[-1]` raises `ValueError`) (`trace.py:47-48`).
- Returns `Trace(times: tuple[float, ...], rates: tuple[float, ...])` (`trace.py:7-10, 51`).
- Bundled traces: `mobile.csv` (9 rows), `home.csv` (5 rows), `evening.csv` (7 rows) (`desk.py:19`).

### 2.3 Recorded Trace Format (`record_trace.py`)
- Outputs CSV with header `("time_s", "kbps")` (`record_trace.py:45`).
- Every >= 1 second (or on stream EOF when `count > 0`):
  - `rate = max(1, round(0.008 * count / max(elapsed, 0.000001)))` (`record_trace.py:23`) — integer kbps >= 1.
  - Timestamp: `round(window - started, 3)` (`record_trace.py:24`) — seconds rounded to 3 decimal places.

### 2.4 HTTP `/replay` JSON Payload (`desk.py`)
- `GET /replay` (without `clip` parameter) returns `{"clips": list[str], "traces": list[str]}` (`desk.py:53-54`).
- `GET /replay?clip=<name>&trace=<name>` (trace defaults to `"mobile"`, `desk.py:57`) returns (`desk.py:22-25, 65-69`):
  - `"levels"`: `[300, 750, 1500, 3000, 6000]` (`LEVELS`)
  - `"network"`: `[[time_s, kbps], ...]` (`list(zip(trace.times, trace.rates))`)
  - `"baseline"` and `"candidate"`: each `{ "summary": Summary, "steps": list[Step], "playback_start": float, "ended_at": float }`.
- Serialized with `json.dumps(data, allow_nan=False)` (`desk.py:38`).

### 2.5 `--steps` CSV Output (`score.py:46-57`)
- Header: `("clip", "policy", "segment", "bitrate_kbps", "proxy_quality", "start_s", "arrival_s", "buffer_s", "stall_s")` (`score.py:50-51`).
- Rows for `"baseline"` and `"policy"` (`score.py:53`):
  - `segment`: `step.index + 1` (1-based) (`score.py:55`).
  - `bitrate_kbps`: `LEVELS[step.level]` (`score.py:55`).
  - `proxy_quality`: `step.quality` (unrounded float) (`score.py:55`).
  - `start_s`, `arrival_s`, `buffer_s`, `stall_s`: `round(..., 6)` (`score.py:56-57`).

---

## 3. Bandwidth Trace Lookup & Segment Download (`Trace`)

- Intended semantics (`README.md:13-14`, `web/replay.js:68-72, 99`): each `(time_s, kbps)` row sets the available bandwidth from `time_s` onward until the next row's `time_s`, and the last row's rate carries through the end of playback.
- **`Trace.rate_at(self, time)`** (`trace.py:12-13`):
  - Implemented as: `self.rates[max(0, bisect_left(self.times, time) - 1)]`.
  - **[BUG]:** Using `bisect_left` instead of `bisect_right` causes an off-by-one error at exact trace timestamps `time == self.times[i]` for any `i >= 1`: `bisect_left` returns `i`, so `i - 1` selects `self.rates[i - 1]` (the **old** rate) instead of `self.rates[i]` (the new rate). Notice `web/replay.js:99` (`network.findLast(([time]) => time <= cursor)`) uses the intended `<=` (`bisect_right - 1`) semantics for display.
- **`Trace.finish(self, start, kilobits)`** (`trace.py:15-29`):
  - Initializes `now = start`, `left = kilobits` (`trace.py:16-17`).
  - Loops `while left > 1e-9:` (`trace.py:18`):
    1. `position = bisect_right(self.times, now)` — index of the next timestamp strictly greater than `now` (`trace.py:19`).
    2. `rate = self.rate_at(now)` (`trace.py:20`).
    3. If `position == len(self.times)` (no later timestamp): returns `now + left / rate` (`trace.py:21-22`).
    4. Otherwise `edge = self.times[position]` (`trace.py:23`), `capacity = rate * (edge - now)` (`trace.py:24`).
    5. If `left <= capacity`: returns `now + left / rate` (`trace.py:25-26`).
    6. Otherwise `left -= capacity`, `now = edge` (`trace.py:27-28`).
  - Returns `now` if `left <= 1e-9` (`trace.py:29`).
  - **[BUG INTERACTION WITH `rate_at`]:** Whenever a download crosses a trace boundary `edge = self.times[position]`, the next iteration runs at `now = edge`, where `rate_at(edge)` returns the *previous* interval's rate `rates[position - 1]` instead of `rates[position]`. Thus the segment downloads through the entire `[times[position], times[position+1])` interval (or to completion if at the last interval) using the stale rate! Furthermore, if an interval has `rate == 0`, advancing to the recovery edge `t_rec` causes `rate_at(t_rec)` to return `0.0`, which either extends the outage into the next interval or raises `ZeroDivisionError` at `left / rate` (`trace.py:22`) when `t_rec` is the final trace timestamp.

---

## 4. Playback Simulation Loop (`sim.replay`)

Executed in `replay(clip, trace, policy)` (`sim.py:36-65`):

### 4.1 Initialization (`sim.py:37-40`)
- `now = 0.0`, `buffer = 0.0`, `startup = 0.0`, `playback_start = 0.0` (`sim.py:37`).
- `playing = False` (`sim.py:38`).
- `steps = []`, `recent = []` (`sim.py:39`).
- `target = min(START_BUFFER, len(clip.segments) * SECONDS)` (`sim.py:40`), i.e., `8.0` s or total clip duration if shorter (`README.md:20-21`).

### 4.2 Per-Segment Step (`sim.py:41-64`)
Segments are downloaded sequentially back-to-back with no idle gap between downloads (`now = arrival` at `sim.py:64`). For each `(index, segment)` in `enumerate(clip.segments)` (`sim.py:41`):

1. **Construct `State` and invoke `policy(state)`** (`sim.py:42-44`):
   - `state` fields (`policy.py:7-13`, `sim.py:42-43`):
     - `segment_index: int` — 0-based index `index`.
     - `complexity: float` — `segment.complexity` (`[0, 1]`).
     - `quality: tuple[float, ...]` — `segment.quality` (5 floats in `[0, 100]`).
     - `buffer_s: float` — current `buffer` in seconds *before* downloading segment `index`.
     - `recent_kbps: tuple[float, ...]` — `tuple(recent[-3:])`, last up to 3 throughput samples in kbps (`()` when `index == 0`).
     - `previous_level: int | None` — `steps[-1].level` if `steps` is non-empty, else `None` when `index == 0`.
   - Validate return value (`sim.py:45-46`): `type(level) is int` and `0 <= level < len(LEVELS)` (`0..4`); otherwise raise `ValueError`.

2. **Download segment & record throughput** (`sim.py:47-50`):
   - `size = LEVELS[level] * SECONDS` (kilobits, `sim.py:47`).
   - `arrival = trace.finish(now, size)` (`sim.py:48`).
   - `elapsed = arrival - now` (`sim.py:49`).
   - `recent.append(size / elapsed)` (average segment throughput in kbps, `sim.py:50`).

3. **Buffer update & stall accounting** (`sim.py:51-56`):
   - `stall = 0.0` (`sim.py:51`).
   - If `playing` is `True` (`sim.py:52-55`):
     - `spent = elapsed + elapsed` (`sim.py:53`) — **[BUG]:** drains buffer at `2 * elapsed` instead of `1 * elapsed` (noted in `DEVLOG.md:9`).
     - `stall = max(0.0, spent - buffer)` (`sim.py:54`).
     - `buffer = max(0.0, buffer - spent)` (`sim.py:55`).
   - If `playing` is `False`: `stall` remains `0.0` and `buffer` is not drained.
   - `buffer += SECONDS` (`sim.py:56`) — adds the newly arrived segment's 4 seconds to the buffer.

4. **Startup & playback start rule** (`sim.py:57-61`):
   - `if not steps: startup = arrival` (`sim.py:57-58`) — records the completion time of segment `0` in `Play.startup`.
     - **[BUG]:** `DEVLOG.md:13` and `web/replay.js:15` ("Reported startup (s)") flag that `startup` reports only the first segment's download time even though playback does not start until `buffer >= target` (2 segments = 8 s for clips >= 8 s).
   - `if not playing and buffer >= target:` (`sim.py:59-61`):
     - `playing = True` (`sim.py:60`).
     - `playback_start = arrival` (`sim.py:61`).

5. **Record `Step` & advance clock** (`sim.py:62-64`):
   - Appends `Step(index, level, segment.quality[level], size, now, arrival, buffer, stall)` (`sim.py:62-63`).
     - Note: `Step.buffer_s` is the buffer level *immediately after* segment arrival and adding `SECONDS`.
   - `now = arrival` (`sim.py:64`).

### 4.3 End of Simulation (`sim.py:65`)
- Returns `Play(steps, startup, playback_start, now + buffer)` (`sim.py:65`), where `ended_at = now + buffer` is the time when the remaining buffered video finishes playing.

---

## 5. Baseline Policy & `choose_level` (`policy.py`)

- **`baseline(state)`** (`policy.py:16-22`):
  1. If `state.recent_kbps` is empty, return `0` (`300` kbps) (`policy.py:17-18`).
  2. Slice `estimates = state.recent_kbps[-3:]` (`policy.py:19`).
  3. Compute `budget = 0.75 * sum(estimates) / len(estimates)` (`policy.py:20`) — 75% safety margin on the arithmetic mean of up to the last 3 segment throughputs.
  4. `feasible = [index for index, bitrate in enumerate(LEVELS) if bitrate <= budget]` (`policy.py:21`).
  5. Return `feasible[-1]` if `feasible` is non-empty, else `0` (`policy.py:22`).
- **`choose_level(state)`** (`policy.py:25-26`):
  - Currently returns `baseline(state)` (`policy.py:26`), ignoring `segment_index`, `complexity`, `quality`, `buffer_s`, and `previous_level`.

---

## 6. Quality Scoring & Summary Metrics (`score.py`)

### 6.1 Per-Segment Quality
- `Step.quality = segment.quality[level]` (`sim.py:62`), taken from the precomputed proxy quality table (`0..100`) in `clips.json` (`README.md:17-18`).

### 6.2 `summarize(play)` (`score.py:17-25`)
- Empty `play.steps` returns `Summary(0, 0, 0, 0, 0)` (`score.py:18-19`).
- Non-empty `play.steps` returns `Summary` (`score.py:8-15, 20-25`):
  1. `quality`: `mean(step.quality for step in play.steps)` (`score.py:20`) — arithmetic mean of selected per-segment proxy quality scores.
  2. `transferred_mb`: `sum(step.kilobits for step in play.steps) / 8000` (`score.py:21`) — total decimal MB downloaded.
  3. `quality_per_mb`: `quality / transferred` (`score.py:24`) — mean proxy quality per decimal MB (`README.md:18-19`).
  4. `rebuffer_ratio`: `stall / (clip_seconds + stall)` (`score.py:22-25`), where `stall = sum(step.stall_s for step in play.steps)` (`score.py:22`) and `clip_seconds = len(play.steps) * SECONDS` (`score.py:23`). Represents fraction of total session time spent stalled (`README.md:19-20`).
  5. `startup_s`: `play.startup` (`score.py:25`), i.e., segment 0's `arrival` time (`sim.py:57-58`).

---

## 7. Rounding & Display Formatting

- **Core engine (`sim.py`, `trace.py`, `score.summarize`, `desk.py:24-25, 38`)**: Full IEEE-754 double-precision floats; **no rounding** is applied during simulation, summary calculation, or `/replay` JSON serialization.
- **CLI table (`score.compare`, `score.py:28-43`)**:
  - `quality`: `.2f` (`score.py:30`)
  - `transferred_mb`: `.2f` (`score.py:31`)
  - `quality_per_mb`: `.3f` (`score.py:32`)
  - `rebuffer_ratio`: `.2%` — multiplied by 100, 2 decimal places, trailing `%` (`score.py:33`)
  - `startup_s`: `.2f` (`score.py:34`)
- **CSV export (`score.write_steps`, `score.py:46-57`)**:
  - `start_s`, `arrival_s`, `buffer_s`, `stall_s` rounded with `round(..., 6)` (`score.py:56-57`).
  - `proxy_quality` (`step.quality`) is unrounded (`score.py:55`).
- **Web UI (`web/replay.js`)**:
  - Metrics table (`web/replay.js:10-16`): `quality` `toFixed(2)`, `transferred_mb` `toFixed(2)`, `quality_per_mb` `toFixed(3)`, `rebuffer_ratio` `(value * 100).toFixed(2)` (labeled `"Time stalled (%)"`), `startup_s` `toFixed(2)`.
  - Chart duration: `Math.ceil(Math.max(baseline.ended_at, candidate.ended_at))` (`web/replay.js:118`).
  - Axis peaks: `networkMax.toFixed(0)`, `bufferMax.toFixed(0)`, `duration.toFixed(0) + " s"` (`web/replay.js:41-42, 96`).
  - Scrubber readout: `cursor.toFixed(1)`, `stall_s.toFixed(1)`, `buffer_s.toFixed(1)` (`web/replay.js:105-108`).
