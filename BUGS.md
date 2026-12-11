# Bug Report (Strict Testing Audit)

## Summary
- **High:** 2 bugs (both fixed)
- **Medium:** 2 bugs (both fixed)
- **Low:** 1 bug (fixed)

---

## BUG-01 [HIGH] — Uploading a permanent `0 kbps` trace breaks all subsequent simulations (even after switching back to `mobile`)
- **Affected files:** [extension/app/app.js](file:///Users/raghvendra/Desktop/Desktop/Synapse/Synapse_AI_CodeRed/extension/app/app.js) (`handleTraceUpload`, `renderCompareView`)
- **Steps to reproduce:**
  1. Open `app/index.html`.
  2. Upload a CSV containing `time_s,kbps\n0,0\n` (`zero_kbps.csv`).
  3. Switch the **Network trace** dropdown back to `mobile` and click **Run**.
- **Actual behavior:** `handleTraceUpload` added `upload:1` into the shared `traces` map before checking whether simulations could complete. `runSimulation` then ran `buildCompareMatrix` over all entries in `traces`, throwing `Cannot complete download at 0s: bandwidth is 0 kbps through end of trace.` on every subsequent run until page reload.
- **Expected behavior:** Uploading an unrecoverable `0 kbps` trace must display a readable error in `#upload-status`, must not add the unusable trace to `traces` or `#trace-select`, and must leave existing valid simulations working.
- **Status:** **Fixed** — `handleTraceUpload` now validates that the uploaded trace can simulate the active clip before adding it to `traces` / `#trace-select` (and rolls back / preserves the prior selection cleanly on failure).

---

## BUG-02 [HIGH] — Horizontal page overflow and clipped panels/canvases at 400 px viewport width
- **Affected files:** [extension/app/app.css](file:///Users/raghvendra/Desktop/Desktop/Synapse/Synapse_AI_CodeRed/extension/app/app.css)
- **Steps to reproduce:**
  1. Open `app/index.html` and resize the viewport to `400×840` (or reload at `400 px` wide).
  2. Inspect `document.documentElement.scrollWidth` and panel/canvas widths.
- **Actual behavior:** `document.documentElement.scrollWidth` remained `~1240 px > 400 px`. Because CSS Grid children (`.panel`, `.results-stack`, `.table-wrap`, `.preview-card`, `.chart-frame`) defaulted to `min-width: auto`, the 12-column `#compare-table` (`white-space: nowrap`) expanded the entire page grid to `1240 px`, causing horizontal overflow and preventing `#timeline-canvas` and preview canvases from shrinking to `400 px`.
- **Expected behavior:** All panels, controls, cards, preview canvases, and `#timeline-canvas` fit within `400 px` (`scrollWidth <= innerWidth`), with `#compare-table` scrolling horizontally inside its `.table-wrap` container.
- **Status:** **Fixed** — Added `min-width: 0` across `.container`, `.results-stack`, `.panel`, `.upload-box`, `.preview-card`, `.chart-frame`, `.table-wrap`, `.readout-cell`, and clamped `minmax(min(..., 100%), 1fr)` on responsive grids.

---

## BUG-03 [MEDIUM] — Changing Clip, Network trace, or Policy A/B selects during playback does not cancel the active animation
- **Affected files:** [extension/app/app.js](file:///Users/raghvendra/Desktop/Desktop/Synapse/Synapse_AI_CodeRed/extension/app/app.js)
- **Steps to reproduce:**
  1. Click **Play** (at `4x` or `16x` speed).
  2. While playing, change **Clip** from `football` to `news` (or change **Network trace** / **Policy A** / **Policy B**) without clicking **Run**.
- **Actual behavior:** Only `#device-select` had a `change` listener; changing `#clip-select`, `#trace-select`, `#policy-a-select`, or `#policy-b-select` left the old `requestAnimationFrame` animation running on the previous clip/trace/policy while the controls displayed the new selection.
- **Expected behavior:** Switching any simulation input during playback must immediately cancel the active animation and synchronize results (or reset playback state).
- **Status:** **Fixed** — Attached `change` listeners on `#clip-select`, `#trace-select`, `#policy-a-select`, and `#policy-b-select` to call `runSimulation()` (which invokes `stopPlayback()`).

---

## BUG-04 [MEDIUM] — `Math.max(...trace.rates)` spread operator risks `RangeError` on very large traces
- **Affected files:** [extension/app/app.js](file:///Users/raghvendra/Desktop/Desktop/Synapse/Synapse_AI_CodeRed/extension/app/app.js) (`drawTimeline`)
- **Steps to reproduce:**
  1. Load a trace exceeding the JS engine argument spread limit (`> ~65,000` rows) in `drawTimeline()`.
- **Actual behavior:** `Math.max(1, ...trace.rates)` and `Math.max(1, ...allSteps.map(...))` spread large arrays onto the call stack.
- **Expected behavior:** Computing maximum rate/buffer should work in `O(n)` without spreading onto the call stack.
- **Status:** **Fixed** — Replaced spread calls with iterative `maxInSeries` helper.

---

## BUG-05 [LOW] — `URL.revokeObjectURL(url)` called synchronously on CSV export
- **Affected files:** [extension/app/app.js](file:///Users/raghvendra/Desktop/Desktop/Synapse/Synapse_AI_CodeRed/extension/app/app.js) (`handleExportCompareCsv`)
- **Steps to reproduce:**
  1. Click **Export Compare CSV**.
- **Actual behavior:** `URL.revokeObjectURL(url)` ran synchronously immediately after `anchor.click()`.
- **Expected behavior:** Defer `URL.revokeObjectURL` briefly (`setTimeout(..., 1000)`) so the browser has time to initiate the blob download.
- **Status:** **Fixed**.
