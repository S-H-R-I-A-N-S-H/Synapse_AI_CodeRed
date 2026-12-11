# Vihaan's notes (Original Reference Repo)

**16 Oct** — Made small segment tables so I don't have to send video files around.

**20 Oct** — News looked fine at the middle levels in the proxy table. Football still had room to improve.

**26 Oct** — Tried one fixed level for mobile. It looked all right until the first dip.

**2 Nov** — My hand calculation has fewer stalls than the slow replay. I don't know which download is eating the extra buffer.

**5 Nov** — A segment starting right when the bandwidth changes seems to get the old rate.

**9 Nov** — Startup is reporting the first download time even though I asked the player to wait for two segments.

**14 Nov** — The two columns still match. I wanted to see if the next segment's complexity could change the decision.

**18 Nov** - Put the network and playback tracks on the same clock. The football dip is easier to find now. Both policies still pick the same levels.

---

# Chrome MV3 Extension Port Log

### Ported from the Original Repo
- **Data (`extension/data/`):** Copied `data/clips.json` (`news`, `football`, `animation`, 150 segments × 4 s each) and `data/traces/{mobile,home,evening}.csv` byte-for-byte without altering values.
- **Simulation model (`extension/engine/`):** Ported `LEVELS = [300, 750, 1500, 3000, 6000]`, `SECONDS = 4`, `START_BUFFER = 8`, `Trace.finish` piecewise-constant transfer integration, `baseline` (75% of 3-sample arithmetic mean), and summary metrics (`quality`, `transferred_mb` in decimal MB = `kilobits / 8000`, `quality_per_mb`, `rebuffer_ratio`, `startup_s`) into pure ES modules (`trace.js`, `policy.js`, `score.js`, `sim.js`) with zero DOM/`chrome.*`/`fetch` dependencies.

### Fixed vs. Original Python Reference
- **1× buffer drain (`sim.js`):** Fixed Python `sim.py:53` (`spent = elapsed + elapsed`) to `spent = elapsed`.
- **Boundary lookups (`trace.js`):** Fixed Python `trace.py:13` (`bisect_left - 1`) to `bisectRight - 1` so bandwidth changes apply at their exact timestamp.
- **Zero-kbps outages (`trace.js`):** Allowed `0 kbps` outage rows (`rate >= 0`) with clean recovery, while throwing a clear error (no `Infinity` or infinite loop) if a download encounters trailing `0 kbps`.
- **Startup metric (`sim.js`, `score.js`):** `summary.startup_s` now reports `playback_start` (when `buffer >= target`) instead of segment 0 arrival.
- **Cross-language rounding (`score.js`):** Implemented `roundHalfToEven` via `DataView` + `BigInt` to match Python `round()` exact IEEE-754 half-to-even ties.

### Built New for the MV3 Extension
- **MV3 Shell (`extension/manifest.json`, `extension/background.js`, `extension/icons/`):** Configured Manifest V3 with `permissions: ["storage"]` only, no host permissions, `16/48/128` PNG icons, and service worker opening `app/index.html` via `chrome.tabs.create`.
- **Interactive Replay App (`extension/app/`):** Built a CSP-compliant responsive UI with a 3-track canvas timeline (shaded stall intervals, solid vs. dashed policy overlays), Play/Pause/`1x`/`4x`/`16x` time scrubber, pixelated quality + stall-spinner preview canvases (*Illustration, not real video*), 6 summary cards with `B − A` deltas, custom CSV trace upload, VMAF quality CSV import (`"imported VMAF"` vs. `"proxy"`), assumed device profile caps (`phone`, `laptop`, `tv`), and a full Compare matrix with CSV export.
- **Verification (`tests/`, `tools/`, `BUGS.md`):** Generated 24 reference fixtures (`tools/make_fixtures.py`), resolved browser stress-test bugs (`BUGS.md`: permanent `0 kbps` upload isolation, `400 px` grid overflow, animation cancellation on input changes, large-trace spread removal), and verified 44 passing tests in `node --test`.
