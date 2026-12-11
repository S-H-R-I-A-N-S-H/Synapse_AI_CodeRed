# Smart Streaming Simulator (`Synapse_Kit4`)

An interactive OTT playback analytics dashboard and Python simulation engine that demonstrates how changing network bandwidth impacts video playback quality, buffering interruptions, data usage, startup time, and adaptive bitrate (ABR) decisions.

---

## Features

- **Side-by-Side Policy Comparison**: Runs a fixed **Baseline** policy and an adaptive **Candidate** policy against identical video segment profiles (`data/clips.json`) and network bandwidth traces (`data/traces/*.csv`).
- **Interactive Video Playback Demonstration**: Plays bundled high- and low-quality video samples (or user-uploaded custom video pairs) under a simulated bandwidth drop so anyone can see why lower quality avoids stalls.
- **OTT Analytics Dashboard**:
  - **Performance Summary Cards**: Network speed, Baseline buffering, Candidate buffering, estimated picture quality, data used, and startup time.
  - **Cumulative Buffering Line Graph**: Red solid Baseline line vs cyan dashed Candidate line over the playback timeline, with hover tooltips, click-to-inspect, horizontal Y-axis labeling, and clear visual distinction even when curves are identical.
  - **Playback Timeline Inspector**: Interactive slider showing exact network speed, selected bitrates, buffer levels, and cumulative stalls at any timestamp.
  - **Automatic Performance Analysis & Comparison Table**: Honest, plain-English summary of buffering, data usage, quality, startup time, and trade-offs.
- **Custom Network Trace Recording**: Includes `record_trace.py` to sample HTTP download throughput into a CSV trace and load it via `--trace`.

---

## Technology Stack

- **Backend & Simulation**: Python 3.10+ (standard library HTTP server `ThreadingHTTPServer`, `dataclasses`, `csv`, `json`, `bisect`).
- **Frontend**: Vanilla HTML5, CSS3 (dark-navy OTT analytics theme, responsive desktop/tablet/mobile grid), and JavaScript (Canvas 2D telemetry chart, Fetch API, `ResizeObserver`).
- **Optional Media Tooling**: FFmpeg (optional, only for creating compressed copies of custom videos).

---

## Installation

No external Python or JavaScript packages are required.

1. Ensure **Python 3.10 or newer** is installed:
   ```sh
   python --version
   ```
2. Clone or open the repository folder (`Synapse_Kit4`).

---

## Execution Commands

### Start the Web Dashboard

```sh
python desk.py
```

Then open [http://127.0.0.1:8000/](http://127.0.0.1:8000/) in your browser.

Optional flags:

```sh
python desk.py --port 8080
python desk.py --trace path/to/custom_trace.csv
```

### Run the CLI Simulation

```sh
python sim.py
python sim.py --clip all --trace data/traces/home.csv
python sim.py --clip football --trace data/traces/mobile.csv --steps replay.csv
```

### Record a Real Network Trace (Optional)

Serve a test file from another device on your local network and sample throughput into a CSV:

```sh
python record_trace.py http://DEVICE_IP:8000/sample.bin wifi.csv --seconds 20
python desk.py --trace wifi.csv
```

---

## Optional FFmpeg Setup

FFmpeg is **not required** to run the simulator or bundled media. If you want to test your own video in the **Upload your own video pair** section and need a lower-quality copy:

1. Install FFmpeg and verify `ffmpeg -version`.
2. Generate a compressed lower-resolution copy:
   ```sh
   ffmpeg -i original.mp4 -vf scale=-2:180 -c:v libx264 -crf 28 -an lower.mp4
   ```
3. Upload `original.mp4` and `lower.mp4` in the browser dashboard.

---

## How to Use the Dashboard

1. **Interactive Playback Demo**: Click **High Quality** and **Low Quality** to watch how a 6-second buffer behaves when a slowdown occurs. Click **Stop** anytime, or expand **Upload your own video pair** to test your own clips.
2. **Simulation Configuration**: Choose a **Video Profile** (`news`, `football`, `animation`) and a **Network Condition** (`mobile`, `home`, `evening`, or `custom`), then click **Run Replay**.
3. **Performance Summary & Graph**: Inspect the 6 telemetry cards and the **Cumulative Buffering Time** graph (hover over the chart for exact values or click anywhere on the graph to jump the inspector).
4. **Timeline Inspector**: Drag the **Playback Timeline Inspector** slider to compare network speed, chosen bitrates, buffer occupancy, and cumulative stalls at any timestamp.
5. **Automatic Analysis & Detailed Table**: Read the plain-English breakdown of buffering, data usage, picture quality, startup time, and trade-offs alongside the metric table.

---

## How the Two Policies Are Compared

Both policies run in `sim.py` against the exact same 4-second video segments (`data/clips.json`), network trace (`trace.py`), initial playback target (`START_BUFFER = 8` s), and live buffer ceiling (`MAX_BUFFER = 12` s):

- **Baseline Policy (`baseline` in `policy.py`)**: Fixed throughput rule that sets the bitrate budget to 75% of the arithmetic mean of the last three segment download rates.
- **Candidate Policy (`choose_level` in `policy.py`)**: Adaptive bitrate policy combining:
  - Conservative pre-buffering for faster startup.
  - Harmonic mean bandwidth estimation with fast reaction to sudden drops.
  - Buffer-aware safety scaling (conservative when buffer is low, higher when buffer is healthy).
  - Segment complexity & marginal quality-per-MB checks to avoid wasting data on low-motion scenes.
  - Step-up hysteresis to prevent unnecessary quality oscillation.

Metrics are computed consistently by `score.py`:
- **Mean proxy quality**: Average precomputed segment quality (0–100 scale).
- **Data used (MB)**: Total downloaded kilobits divided by 8000 (decimal MB).
- **Quality per MB**: Mean proxy quality divided by total MB transferred.
- **Rebuffer ratio**: Total stall seconds divided by (`clip_seconds + stall_seconds`).
- **Startup time (s)**: Wall-clock time until the initial 8-second playback buffer target is filled.

---

## Team Responsibilities

- **Member 1 — Simulation Engine & Backend (`clips.py`, `trace.py`, `sim.py`, `desk.py`, `record_trace.py`)**
  - Network trace parsing and boundary-accurate throughput lookup (`rate_at`, `finish`).
  - Segment download, buffer consumption, and stall simulation (`replay`).
  - HTTP server, `/replay` JSON API, media range streaming, and CSV trace support.
- **Member 2 — Adaptive Streaming Algorithm & Analysis (`policy.py`, `score.py`)**
  - Fixed `baseline` reference and adaptive `choose_level` ABR algorithm.
  - Harmonic bandwidth estimation, buffer-aware scaling, complexity efficiency, and hysteresis.
  - Performance summary calculations and CSV step export (`summarize`, `compare`, `write_steps`).
- **Member 3 — Frontend & Dashboard (`web/index.html`, `web/desk.css`, `web/replay.js`, `web/player.js`)**
  - Dark-navy OTT Analytics Dashboard UI and responsive desktop/tablet/mobile layout.
  - Interactive video playback demo and custom upload flow.
  - Summary KPI cards, Canvas 2D cumulative buffering line graph with tooltips, timeline inspector, comparison table, and automatic performance analysis.
