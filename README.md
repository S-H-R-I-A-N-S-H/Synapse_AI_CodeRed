# Smart Streaming Simulator (`Synapse_AI_CodeRed`)

This repository contains two complementary implementations of the Smart Streaming Simulator (PS-04) for studying how changing network bandwidth impacts video playback quality, buffering interruptions, data usage, startup time, and adaptive bitrate (ABR) decisions:

1. **Python LAVA Simulation Engine & Web OTT Analytics Dashboard** (`sim.py`, `policy.py`, `desk.py`, `web/`, `benchmark.py`)
2. **Client-Side Chrome Manifest V3 Extension & Pure ES-Module Simulator** (`extension/`, `tests/*.test.js`)

---

## Part 1: Python LAVA Simulation Engine & Web OTT Analytics Dashboard

### Features

- **Side-by-Side Policy Comparison**: Runs a fixed **Baseline** policy and an adaptive **Candidate (LAVA)** policy against identical video segment profiles (`data/clips.json`) and network bandwidth traces (`data/traces/*.csv`).
- **Interactive Video Playback Demonstration**: Plays bundled high- and low-quality video samples (or user-uploaded custom video pairs) under a simulated bandwidth drop so anyone can see why lower quality avoids stalls.
- **OTT Analytics Dashboard (`web/`)**:
  - **LAVA Viewer Modes & Data-Budget Pacing**: Configure `live`, `balanced`, or `saver` modes, optional `data_cap_mb`, and 1-click demo presets.
  - **Performance Summary Cards**: Network speed, Baseline buffering, Candidate buffering, estimated picture quality, data used, and startup time.
  - **Multi-View Timeline Chart**: Switch between **Bitrate & Network**, **Buffer Depth**, and **Cumulative Stalls** with hover tooltips and click-to-inspect.
  - **Playback Timeline Inspector & LAVA Explainer**: Scrubber controls (`Play`, `Prev`, `Next`, `Jump-to-Diff`), per-segment counterfactual explanations, and live *"How LAVA Chooses Each Segment"* flowchart.
  - **Automatic Performance Analysis & Comparison Table**: Plain-English summary of buffering, data usage, quality, startup time, and trade-offs.
- **Custom Network Trace Recording**: Includes `record_trace.py` to sample HTTP download throughput into a CSV trace and load it via `--trace`.
- **Benchmark Suite**: `benchmark.py` runs reproducible Baseline vs. LAVA trade-off benchmarks across all clips and traces.

### Execution Commands (Python / Web)

Ensure **Python 3.10+** is installed (standard library only; no external `pip` packages required).

#### Start the Web Dashboard

```sh
python3 desk.py
```

Then open [http://127.0.0.1:8000/](http://127.0.0.1:8000/) in your browser. Optional flags:

```sh
python3 desk.py --port 8080
python3 desk.py --trace path/to/custom_trace.csv
```

#### Run the CLI Simulation & Benchmark

```sh
python3 sim.py
python3 sim.py --clip all --trace data/traces/home.csv
python3 sim.py --clip football --trace data/traces/mobile.csv --steps replay.csv
python3 benchmark.py
```

#### Record a Real Network Trace (Optional)

```sh
python3 record_trace.py http://DEVICE_IP:8000/sample.bin wifi.csv --seconds 20
python3 desk.py --trace wifi.csv
```

#### Optional FFmpeg Setup (for custom video pairs)

```sh
ffmpeg -i original.mp4 -vf scale=-2:180 -c:v libx264 -crf 28 -an lower.mp4
```

### How the Two Python Policies Are Compared

Both policies run in `sim.py` against the same 4-second video segments (`data/clips.json`), network trace (`trace.py`), initial playback target (`START_BUFFER = 8` s), and live buffer ceiling (`MAX_BUFFER = 12` s):

- **Baseline Policy (`baseline` in `policy.py`)**: Fixed throughput rule that sets the bitrate budget to 75% of the arithmetic mean of the last three segment download rates.
- **Candidate Policy (`choose_level` / `LAVAController` in `policy.py`)**: Multi-objective adaptive bitrate policy combining conservative pre-buffering, harmonic mean bandwidth estimation, buffer-aware safety scaling, segment complexity & marginal quality-per-MB utility, step-up hysteresis, and online Lagrangian dual data-cap pacing.

---

## Part 2: Chrome Manifest V3 Extension (`extension/`)

A standalone, zero-dependency client-side Manifest V3 Chrome extension and pure ES-module simulator (`extension/engine/`).

### Install

#### Option A: Load Unpacked in Chrome
1. Open `chrome://extensions/` in Chrome.
2. Enable **Developer mode** (top-right).
3. Click **Load unpacked** and select the `extension/` folder (or unzip `smart-streaming-sim-extension.zip` and select the extracted folder containing `manifest.json`).
4. Click the **Smart Streaming Sim** toolbar icon to open `app/index.html` in a new tab.

#### Option B: Run via Local Static Server
```sh
python3 -m http.server 8080 --bind 127.0.0.1 --directory extension
```
Open `http://127.0.0.1:8080/app/index.html`. Bundled clips and traces load via relative `fetch()` URLs, and `chrome.storage.local` persistence is gracefully skipped outside Chrome.

### Extension Features & Usage

1. **Controls:** Choose a **Clip** (`news`, `football`, `animation`), **Network trace** (`mobile`, `home`, `evening`, or an uploaded CSV), **Policy A** / **Policy B** (`baseline`, `adaptive`), and **Device profile** (`phone`, `laptop`, `tv`), then click **Run**.
2. **Custom Trace Upload:** Upload any `time_s,kbps` CSV starting at `time_s = 0` with strictly increasing timestamps and non-negative `kbps` (supports temporary `0 kbps` outages with recovery).
3. **VMAF Quality CSV Import:** Import a `clip,level,vmaf` CSV (optional `segment` column, `level` as `0–4` or bitrate `300–6000`, `vmaf` in `0–100`). Results are labeled **`imported VMAF`** only when every segment × all 5 levels needed for that clip is present; otherwise results fall back to **`proxy`**.
4. **Summary & Preview:** View 6 summary cards (**Data used**, **Mean quality**, **Startup delay**, **Stall count**, **Total stall time**, **Quality switches**, plus `B − A` difference) and side-by-side procedural quality/stall previews (*Illustration, not real video*).
5. **Playback Timeline, Compare View & CSV Export:** Scrub or play at `1x`/`4x`/`16x` across aligned Bandwidth, Buffer, and Bitrate tracks, inspect all `policy × clip × trace` runs in Compare View, and export via **Export Compare CSV**.

### Extension Assumptions & Limitations

- **Segment duration & sequential fetch:** Fixed `4 s` segments downloaded sequentially with zero HTTP/RTT handshake overhead and piecewise-constant trace rates.
- **Device caps:** `Phone (<= 1500 kbps)`, `Laptop (<= 3000 kbps)`, and `TV (<= 6000 kbps)` are modeling assumptions, not measured hardware limits.
- **No real media decoding or transport-layer modeling:** The extension preview canvas is an algorithmic illustration (`Illustration, not real video`), not decoded MP4/H.264 frames, and does not simulate TCP slow start, packet loss, or parallel chunk requests. See [KNOWN_ISSUES.md](KNOWN_ISSUES.md) for details.

---

## Tests

### Python Tests (LAVA Engine, Simulator & Trace)

```sh
python3 -m unittest discover -s tests
python3 sim.py --clip all --trace data/traces/mobile.csv
```

- [tests/test_sim_and_trace.py](tests/test_sim_and_trace.py) — Simulator buffer drain, startup timing, and `bisect_right` trace lookup tests.
- [tests/test_policy.py](tests/test_policy.py) — LAVA core utility/penalties, `LAVAController` viewer modes, data-cap pacing, and `explain_step()` telemetry contract tests.

### Node Tests (Chrome MV3 Extension, `node:test`, zero dependencies)

```sh
node --test
```

Suite coverage (`44` tests across 4 files):
- [tests/parity.test.js](tests/parity.test.js) — Byte-for-byte data parity and physical invariants across all `24` (`3 clips × 8 traces`) fixture combinations.
- [tests/regression.test.js](tests/regression.test.js) — Exact boundary lookups, `0 kbps` outage pause/recovery, `0 kbps` end-of-trace errors, `1×` buffer drain, startup threshold, `roundHalfToEven`, `10,000`-row traces, and invalid CSV inputs.
- [tests/features.test.js](tests/features.test.js) — `adaptive` policy (`ADAPTIVE_CONFIG` rules), device profile caps, VMAF CSV import completeness (`"imported VMAF"` vs `"proxy"`), and Compare matrix + CSV export.
- [tests/extension.test.js](tests/extension.test.js) — `manifest.json` MV3 checks, PNG icon dimensions (`16/48/128`), `background.js`, MV3 CSP compliance (no inline scripts/handlers/CDNs/`innerHTML`), ES module imports, relative fetch paths, and `extension/engine/` purity.
