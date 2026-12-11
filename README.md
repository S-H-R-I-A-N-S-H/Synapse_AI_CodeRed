# Smart Streaming Simulator (`Synapse_AI_CodeRed`)

**Primary Deliverable:** **Chrome Manifest V3 Extension (`extension/`)** — a standalone, zero-dependency client-side LAVA OTT adaptive bitrate (ABR) studio and live YouTube simulation monitor, alongside the companion **Python LAVA Simulation Engine & Web OTT Analytics Dashboard** (`sim.py`, `policy.py`, `desk.py`, `web/`, `benchmark.py`).

---

## Part 1 (Primary): Chrome Manifest V3 Extension (`extension/`)

A standalone, zero-dependency client-side Manifest V3 Chrome extension and pure ES-module simulator (`extension/engine/`) featuring LAVA OTT (`live`, `balanced`, `saver`), online Lagrangian data-cap pacing, real-time video simulation, and a simultaneous YouTube floating simulation window.

### Install

#### Option A: Load Unpacked in Chrome
1. Open `chrome://extensions/` in Chrome.
2. Enable **Developer mode** (top-right).
3. Click **Load unpacked** and select the `extension/` folder (or unzip `smart-streaming-sim-extension.zip` and select the extracted folder containing `manifest.json`).
4. Click the **Smart Streaming Sim** toolbar icon to open `app/index.html` in a new tab (or open any YouTube video to use the floating LAVA OTT Simulation Window).

#### Option B: Run Standalone Studio via Local Static Server
```sh
python3 -m http.server 8080 --bind 127.0.0.1 --directory extension
```
Open `http://127.0.0.1:8080/app/index.html`. Bundled clips, traces, and `extension/data/training-ground.mp4` load via relative `fetch()` URLs, and `chrome.storage.local` persistence is gracefully skipped outside Chrome.

### Extension Features & Usage

1. **LAVA OTT Modes & Controls:** Choose a **Clip** (`news`, `football`, `animation`), **Network trace** (`mobile`, `home`, `evening`, or an uploaded CSV), **Policy A** / **Policy B** (`baseline`, `adaptive`, `lava`), LAVA viewer mode (`live`, `balanced`, `saver`), optional **Data cap (MB)**, **Demo Presets**, and **Device profile** (`phone`, `laptop`, `tv`).
2. **Real-Time Video Simulation:** Upload a custom MP4/WebM/MOV/OGG video or run with the bundled `extension/data/training-ground.mp4` for synchronized side-by-side playback across Policy A & Policy B canvases.
3. **YouTube Simultaneous Simulation Window (`extension/content/youtube_monitor.js`):** Draggable, collapsible floating simulation window on YouTube comparing `Baseline` vs. `LAVA OTT` frames sampled from the active YouTube `<video>` synced to playback time, with scenario selector, `Drop` shock, `80MB Cap`, `reason_code` explainer, and `Open Full Studio` bridge.
4. **Interactive Flowchart & Explainability:** Inspect the live 4-node *"How LAVA Chooses Each Segment"* decision flowchart, per-segment `reason_code` counterfactual explanations, 6 summary cards with `B − A` deltas, and automated insights.
5. **Playback Timeline, Compare Matrix & CSV Export:** Scrub or play across aligned Bandwidth, Buffer, and Bitrate tracks (`MAX_BUFFER = 12.0 s`), inspect all `policy × clip × trace` runs in Compare View, and export via **Export Compare CSV**.
6. **Advanced CSV Imports:** Upload custom `time_s,kbps` network traces or import `clip,level,vmaf` quality CSVs (`"imported VMAF"` when complete across all segments × 5 levels, else `"proxy"`).

### Extension Assumptions & Limitations

- **Segment duration & sequential fetch:** Fixed `4 s` segments downloaded sequentially with zero HTTP/RTT handshake overhead and piecewise-constant trace rates.
- **Device caps:** `Phone (<= 1500 kbps)`, `Laptop (<= 3000 kbps)`, and `TV (<= 6000 kbps)` are modeling assumptions, not measured hardware limits.
- **No transport-layer modeling:** Does not simulate TCP slow start, packet loss, DNS/TLS latency, CDN switching, or parallel chunk requests. See [KNOWN_ISSUES.md](KNOWN_ISSUES.md) and [SPEC.md](SPEC.md) for details.

---

## Part 2: Python LAVA Simulation Engine & Web OTT Analytics Dashboard

### Features

- **Side-by-Side Policy Comparison**: Runs a fixed **Baseline** policy and an adaptive **Candidate (LAVA)** policy against identical video segment profiles (`data/clips.json`) and network bandwidth traces (`data/traces/*.csv`).
- **OTT Analytics Dashboard (`web/`)**:
  - **LAVA Viewer Modes & Data-Budget Pacing**: Configure `live`, `balanced`, or `saver` modes, optional `data_cap_mb`, and 1-click demo presets.
  - **Performance Summary Cards & Multi-View Timeline Chart**: Switch between **Bitrate & Network**, **Buffer Depth**, and **Cumulative Stalls** with hover tooltips and click-to-inspect.
  - **Playback Timeline Inspector & LAVA Explainer**: Scrubber controls (`Play`, `Prev`, `Next`, `Jump-to-Diff`), per-segment counterfactual explanations, and live *"How LAVA Chooses Each Segment"* flowchart.
- **Custom Network Trace Recording & Benchmark Suite**: `record_trace.py` samples HTTP download throughput into a CSV trace; `benchmark.py` runs reproducible Baseline vs. LAVA trade-off benchmarks across all clips and traces.

### Execution Commands (Python / Web)

Ensure **Python 3.10+** is installed (standard library only; no external `pip` packages required).

```sh
# Start the Web Dashboard (http://127.0.0.1:8000/)
python3 desk.py

# Run CLI Simulation & Benchmark
python3 sim.py
python3 sim.py --clip all --trace data/traces/home.csv
python3 sim.py --clip football --trace data/traces/mobile.csv --steps replay.csv
python3 benchmark.py
```

---

## Tests

### Node Tests (Chrome MV3 Extension, `node:test`, zero dependencies)

```sh
node --test
```

Suite coverage (`49` tests across 5 files):
- [tests/extension.test.js](tests/extension.test.js) — `manifest.json` MV3 checks, PNG icons (`16/48/128`), `background.js` YouTube LAVA bridge, MV3 CSP compliance, ES module imports, relative fetch paths, and `extension/engine/` purity.
- [tests/lava.test.js](tests/lava.test.js) — LAVA OTT unit rules, parameter validation, 36-run Python parity (`MAX_BUFFER = 12`), and `explainStep` counterfactual schemas.
- [tests/features.test.js](tests/features.test.js) — `adaptive` policy (`ADAPTIVE_CONFIG` rules), device profile caps, VMAF CSV import completeness (`"imported VMAF"` vs `"proxy"`), and Compare matrix + CSV export.
- [tests/parity.test.js](tests/parity.test.js) — Byte-for-byte data parity and physical invariants across all `24` (`3 clips × 8 traces`) fixture combinations.
- [tests/regression.test.js](tests/regression.test.js) — Exact boundary lookups, `0 kbps` outage pause/recovery, `0 kbps` end-of-trace errors, `1×` buffer drain, startup threshold, `roundHalfToEven`, `10,000`-row traces, `MAX_BUFFER` wait-gap accounting, and invalid CSV inputs.

### Python Tests (LAVA Engine, Simulator & Trace)

```sh
python3 -m unittest discover -s tests
python3 sim.py --clip all --trace data/traces/mobile.csv
```

- [tests/test_sim_and_trace.py](tests/test_sim_and_trace.py) — Simulator buffer drain, startup timing, and `bisect_right` trace lookup tests.
- [tests/test_policy.py](tests/test_policy.py) — LAVA core utility/penalties, `LAVAController` viewer modes, data-cap pacing, and `explain_step()` telemetry contract tests.
