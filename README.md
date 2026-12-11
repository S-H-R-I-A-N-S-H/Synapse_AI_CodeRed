# Smart Streaming Sim (Chrome Manifest V3 Extension)

A client-side Manifest V3 Chrome extension and pure ES-module simulator for examining how changing network speeds affect data use, picture quality, and buffering (PS-04).

---

## Install

### Option A: Load Unpacked in Chrome
1. Open `chrome://extensions/` in Chrome.
2. Enable **Developer mode** (top-right).
3. Click **Load unpacked** and select the `extension/` folder (or unzip `smart-streaming-sim-extension.zip` and select the extracted folder containing `manifest.json`).
4. Click the **Smart Streaming Sim** toolbar icon to open `app/index.html` in a new tab.

### Option B: Run via Local Static Server
```sh
python3 -m http.server 8080 --bind 127.0.0.1 --directory extension
```
Open `http://127.0.0.1:8080/app/index.html`. Bundled clips and traces load via relative `fetch()` URLs, and `chrome.storage.local` persistence is gracefully skipped outside Chrome.

---

## Use

1. **Controls:** Choose a **Clip** (`news`, `football`, `animation`), **Network trace** (`mobile`, `home`, `evening`, or an uploaded CSV), **Policy A** / **Policy B** (`baseline`, `adaptive`), and **Device profile** (`phone`, `laptop`, `tv`), then click **Run** (changing any control also cancels active playback and reruns).
2. **Custom Trace Upload:** Upload any `time_s,kbps` CSV starting at `time_s = 0` with strictly increasing timestamps and non-negative `kbps` (supports temporary `0 kbps` outages with recovery; rejects empty/malformed/unrecoverable `0 kbps` traces cleanly).
3. **VMAF Quality CSV Import:** Import a `clip,level,vmaf` CSV (optional `segment` column, `level` as `0–4` or bitrate `300–6000`, `vmaf` in `0–100`). Results are labeled **`imported VMAF`** only when every segment × all 5 levels needed for that clip is present; otherwise results fall back to **`proxy`**.
4. **Summary & Preview:** View the 6 summary cards (**Data used**, **Mean quality**, **Startup delay**, **Stall count**, **Total stall time**, **Quality switches**, plus `B − A` difference) and side-by-side procedural quality/stall previews (*Illustration, not real video*).
5. **Playback Timeline:** Scrub the time slider or click **Play** / **Pause** at **1x**, **4x**, or **16x** across aligned **Bandwidth (kbps)**, **Buffer (s)**, and **Selected bitrate (kbps)** tracks with shaded stall periods.
6. **Compare View & CSV Export:** Inspect all `policy × clip × trace` runs in one table under the active device profile and export them via **Export Compare CSV**.

---

## How the Simulation Works

- **Media & Ladder:** Each clip is a sequence of `4 s` (`SECONDS = 4`) segments with 5 bitrate levels (`LEVELS = [300, 750, 1500, 3000, 6000]` decimal kbps; `1 kb = 1000 bits`, `1 MB = 8000 kb`).
- **Download Timing (`extension/engine/trace.js`):** Network traces define piecewise-constant bandwidth (`kbps`) from each timestamp onward (`bisectRight - 1`). Downloads execute back-to-back with no idle gap, integrating across trace boundaries and pausing without progress during `0 kbps` outages.
- **Buffer & Startup (`extension/engine/sim.js`):** Playback starts once buffered media reaches `min(8 s, clipDuration)` (`START_BUFFER = 8 s`). Startup waiting time is not counted as a stall. Once playing, buffer drains at `1 s/s` of elapsed download time, accumulating stall time if `elapsed > buffer`, then adds `4 s` upon segment arrival.
- **Policies (`extension/engine/policy.js`):**
  - `baseline`: `0.75 × arithmeticMean(last 3 throughput samples)`, jumping directly to the highest feasible rung (level `0` on cold start).
  - `adaptive`: `harmonicMean(last 3 throughput samples)` with buffer-dependent safety factors (`0.55` below `6 s`, `0.75` normal, `0.85` at `>= 12 s`), dropping to level `0` when buffer `<= 2 s`, holding `previous_level` through dips when buffer `>= 12 s`, and stepping up at most `1` level per segment.
- **Metrics (`extension/engine/score.js`):** Computes mean quality, total decimal MB, quality per MB, rebuffer ratio (`stall / (clip_seconds + stall)`), startup delay (`playback_start`), stall count, total stall time, and quality switches, using exact IEEE-754 half-to-even rounding (`roundHalfToEven`) for CSV exports.

---

## Assumptions

- **Segment duration & sequential fetch:** Fixed `4 s` segments downloaded sequentially one at a time with zero HTTP/RTT handshake overhead.
- **Piecewise-constant network:** Bandwidth changes instantaneously at each trace timestamp and holds the final rate indefinitely.
- **Device caps:** `Phone (<= 1500 kbps)`, `Laptop (<= 3000 kbps)`, and `TV (<= 6000 kbps)` are modeling assumptions, not measured hardware limits.
- **Proxy quality table:** Default `clips.json` scores (`0–100`) are precomputed proxy values per segment and bitrate level.

---

## Limitations

- **No real media decoding:** The preview canvas is an algorithmic illustration (`Illustration, not real video`), not decoded MP4/H.264 video or measured VMAF frames.
- **No transport-layer modeling:** Does not simulate TCP slow start, packet loss, DNS/TLS latency, CDN switching, or audio tracks.
- **VOD replay model:** Assumes finite segment arrays starting at `0 s` without live-edge latency, seeking, or parallel chunk requests.
- **Original Python reference (`*.py` at repo root):** Left unmodified per [AGENTS.md](file:///Users/raghvendra/Desktop/Desktop/Synapse/Synapse_AI_CodeRed/AGENTS.md); see [KNOWN_ISSUES.md](file:///Users/raghvendra/Desktop/Desktop/Synapse/Synapse_AI_CodeRed/KNOWN_ISSUES.md) for the reference Python bugs fixed in `extension/engine/`.

---

## Tests

Run the full Node test suite (`node:test`, zero dependencies):

```sh
node --test
```

Suite coverage (`44` tests across 4 files):
- [tests/parity.test.js](file:///Users/raghvendra/Desktop/Desktop/Synapse/Synapse_AI_CodeRed/tests/parity.test.js) — Byte-for-byte data parity and physical invariants across all `24` (`3 clips × 8 traces`) fixture combinations.
- [tests/regression.test.js](file:///Users/raghvendra/Desktop/Desktop/Synapse/Synapse_AI_CodeRed/tests/regression.test.js) — Exact boundary lookups, `0 kbps` outage pause/recovery, `0 kbps` end-of-trace errors, `1×` buffer drain, startup threshold, positive/negative `roundHalfToEven`, `10,000`-row traces, and invalid CSV inputs.
- [tests/features.test.js](file:///Users/raghvendra/Desktop/Desktop/Synapse/Synapse_AI_CodeRed/tests/features.test.js) — `adaptive` policy (`ADAPTIVE_CONFIG` rules), device profile caps, VMAF CSV import completeness (`"imported VMAF"` vs `"proxy"`), and Compare matrix + CSV export.
- [tests/extension.test.js](file:///Users/raghvendra/Desktop/Desktop/Synapse/Synapse_AI_CodeRed/tests/extension.test.js) — `manifest.json` MV3 checks, PNG icon dimensions (`16/48/128`), `background.js`, MV3 CSP compliance (no inline scripts/handlers/CDNs/`innerHTML`), ES module imports, relative fetch paths, and `engine/` purity.
