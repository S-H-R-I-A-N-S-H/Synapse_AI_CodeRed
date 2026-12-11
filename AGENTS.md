# AGENTS.md — Shared Instructions, Track Rules & Live Task Board

> **MANDATORY FIRST STEP:** Every AI agent (across teammates' Antigravity sessions) **MUST read `AGENTS.md` and `SOURCE.md` completely before starting any task.**

This file is the single source of truth for how AI agents work in this repository across both tracks (**Python/Web LAVA Simulator & Dashboard** and **Chrome MV3 Extension**), how teammates avoid conflicts, how work is verified, and what is currently **In Progress**, **Next**, and **Done**.

---

## 1. Multi-Agent & Team Coordination Protocol

We use a **shared repository with feature branches per teammate/task** (`<teammate>/<short-task-name>`) plus **explicit task claiming** here:

1. **Read First:** Read `AGENTS.md` and `SOURCE.md` to understand current state, rules, and architecture.
2. **Claim Before Editing:** Check `## 7. Live Task Board` below. Never pick up a task already marked **In Progress** by another agent/teammate. Move your chosen task to **In Progress** with your `[teammate/agent]` tag and branch name before writing code.
3. **Stay Scoped:** Only modify files needed for your claimed task. Keep changes small, modular, and easy to review.
4. **Handoff After Every Task:** Before marking any task done:
   - **Check for errors:** Run all tests, simulations, and runtime/console checks to verify there are zero syntax, runtime, test, or UI errors. Fix any issues found before proceeding.
   - Move the task from **In Progress** to **Completed** with a short note on what changed and how it was verified.
   - Add any newly discovered follow-up work or bugs to **Next Tasks**.
   - Check `git status` and commit your changes whenever all tests and verification checks pass, or immediately after user approval for changes that do not require testing (e.g., docs or specs).

---

## 2. Tech Stack & Core Guardrails (Python / Web LAVA Track)

- **Backend / Simulation:** Python 3.10+ (standard library only; no external `pip` dependencies currently).
- **Frontend:** Vanilla HTML, CSS, and JavaScript served by `desk.py` from `web/`.
- **Do Not Invent APIs or Packages:** Never assume a library, helper, or endpoint exists. Verify every import and file path in the repo first. If adding any dependency, confirm with the user first.
- **Preserve Simulation Contracts:**
  - `policy.py` must expose `choose_level(state: State) -> int` returning a valid index `0 <= level < len(LEVELS)` (`LEVELS = (300, 750, 1500, 3000, 6000)` kbps).
  - Keep `baseline(state)` intact so baseline-vs-candidate comparisons remain valid.

---

## 3. Chrome MV3 Extension Rules (`extension/` & `tests/*.test.js` Track)

These rules govern all work on the Chrome Manifest V3 extension (`extension/`):

1. **Do not modify root reference files when working on the MV3 extension:** Leave `./reference` and root simulation/dashboard files (`clips.py`, `desk.py`, `policy.py`, `record_trace.py`, `score.py`, `sim.py`, `trace.py`, `data/`, `web/`, `START-HERE.md`, `PS.md`, `DEVLOG.md`, `IDEAS.md`) untouched from MV3-extension-only tasks.
2. **Plain JavaScript ES modules only:** Write extension and engine code in plain JavaScript ES modules (`.js` / `.mjs` with `import`/`export`).
3. **No frameworks, CDNs, or build step:** Do not introduce npm packages, bundlers, transpilers, CSS/JS frameworks, or external CDN links. Everything must run directly in Chrome Manifest V3 (and Node test runner) without compilation.
4. **No inline scripts or inline event handlers:** Extension HTML pages must comply with MV3 Content Security Policy — all scripts must be external `.js` module files and all event listeners must be attached via `addEventListener`.
5. **`extension/engine/` has no DOM or `chrome.*` calls:** Keep simulation, trace parsing, clip parsing, policies, and scoring pure and environment-independent inside `extension/engine/`. No `document`, `window`, `chrome.*`, or `fetch` inside `extension/engine/`.
6. **Never invent data:** Always load bundled clip/trace data from actual files (`extension/data/clips.json`, `extension/data/traces/*.csv`, or user-supplied inputs). Never fabricate metrics, synthetic quality scores, or mock simulation outputs.
7. **Never weaken or skip a test to make it pass:** Every test must assert exact expected behavior (full-precision fixture parity or explicit spec criteria). Never delete assertions, widen tolerances to hide regressions, or skip failing tests.

---

## 4. Anti-Hallucination & Verification Rules

Never claim a task is complete based on reading code alone—**execute and observe real outputs**:

- **After editing Python simulation/policy code (`policy.py`, `sim.py`, `score.py`, `clips.py`, `trace.py`):**
  - Run `python3 sim.py --clip all --trace data/traces/mobile.csv`
  - Also test against `data/traces/home.csv` and `data/traces/evening.csv` (or custom traces) to check edge cases.
  - Confirm `choose_level(state)` never raises `ValueError` or crashes on empty `recent_kbps` or low buffer.
- **After editing `desk.py` or `web/` (`index.html`, `desk.css`, `replay.js`, `player.js`):**
  - Run `python3 desk.py` and verify the live app at `http://127.0.0.1:8000/`.
  - Check browser console for JS/network errors and verify `/replay` responses with real clips/traces.
  - Verify responsive layout (desktop + mobile widths) and interactive controls (time slider, clip/trace selectors, video playback).
- **After editing `extension/` or JS tests (`tests/*.test.js`):**
  - Run `node --test` and verify all tests pass with zero failures or skipped assertions.
- **Mandatory Post-Task Error Check (Every Task):**
  - After finishing *any* task (code, docs, or UI), actively check for errors before reporting completion or committing:
    - Run Python unit tests (`python3 -m unittest discover -s tests`) and Node extension tests (`node --test`).
    - Run `python3 sim.py --clip all --trace data/traces/mobile.csv` to confirm zero crashes or exceptions.
    - For `desk.py` / `web/` changes, check server logs, `/replay` HTTP responses, and browser console for JS/CSS/network errors.
  - Never ignore warnings, tracebacks, or failed assertions—fix all errors before marking the task **Completed**.
- **Repository Hygiene & Commits:**
  - Run `git status` before committing. Never commit secrets, credentials, `.env` files, temporary CSVs (`replay.csv`), or `__pycache__` artifacts.
  - Commit changes with a clear, descriptive message whenever all tests and verification checks pass, and commit immediately after user approval for changes that do not require testing (e.g., documentation or spec updates).

---

## 5. UI & Anti-Generic Design Rules (for `web/` work)

When improving or adding viewer-facing controls or charts in `web/`:

- **No Generic AI Templates:** Avoid cookie-cutter card grids, default gray-blue gradients, or unstyled browser defaults. Match and elevate the existing Replay Desk visual language.
- **Purposeful Hierarchy & Clarity:** Every control, chart, and metric must help explain *why* the policy chose a bitrate, how buffer/stalls evolved, or what trade-off occurred. Never display fake or hardcoded simulation numbers.
- **Accessibility (WCAG 2.1 AA):**
  - Maintain >= 4.5:1 text contrast.
  - Use semantic HTML (`<main>`, `<nav>`, `<button>`, `<label>`) and `aria-label` attributes on icon/slider controls.
  - Ensure keyboard navigation works for all interactive controls.

---

## 6. Questions & Ambiguity Rule

- Do **not** guess product decisions (such as the final Smart Streaming optimization objective or UI direction). If a requirement is undecided or ambiguous, ask the user before implementing.

---

## 7. Live Task Board

> **Agents:** Update this board when starting a task and immediately after finishing a task.

### In Progress
- *(None)*

### Next Tasks
- *(None — Ready for hackathon demo & presentation)*

### Completed
- [x] **StreamIQ Frontend UI/UX Refactoring & Functional Integrity (`web/`)**: Rebuilt `web/index.html`, `web/desk.css`, and `web/replay.js` around `Configure → Simulate → Compare → Inspect → Understand → Analyze` (sticky 5-item header, 2-column simulation workspace with deduplicated video demo & upload, 6-metric Performance Summary with real deltas & trade-offs, full-width Timeline with cyan LAVA vs red Baseline curves & synchronized Segment Inspector, and grouped Advanced Analysis + collapsible Technical Diagnostics). Verified with `sim.py`, `node --test` (51/51), Python `unittest` (35 passed, 1 skipped), and live browser QA at `1440×900`, `900×900`, and `390×844` (0 console/network errors, `scrollWidth <= innerWidth`).
- [x] **YouTube Simultaneous Real-Time Simulation Window + Dual Mode (`extension/`, `tests/extension.test.js`)**: Preserved 100% standalone offline simulation while upgrading `extension/content/youtube_monitor.js` + `extension/background.js` into a draggable, collapsible floating LAVA OTT Simulation Window on YouTube (`#lava-ott-yt-monitor`), running live side-by-side `Baseline` vs. `LAVA OTT` canvases sampled directly from the active YouTube `<video>` frames synced to its playback clock, with real-time mini-chart, scenario selector (`4G Mobile Cliff`, `Evening Congestion`, `Home Fiber`, `Live Browser Link`), `Drop` shock, `80MB Cap`, `reason_code` explainer, and `Open Full Studio` bridge; re-built `smart-streaming-sim-extension.zip` and verified with `node --test` (49/49 passing), Python unit tests (17/17 passing), and `sim.py`.
- [x] **MV3 Extension Video Simulation Upgrade & Wait-Gap Bugfix (`extension/`, `tests/`)**: Replaced the primary CSV upload clutter in `extension/app/index.html` with **Upload Video for Simulation** (custom MP4/WebM/MOV/OGG upload + bundled `extension/data/training-ground.mp4` fetched via in-memory Blob URL for instant seek/pause/stall sync across `#sim-video-a` & `#sim-video-b`, with optional CSV imports collapsed under `Advanced`), fixed `samplePlaybackAt` wait-gap buffer accounting in `extension/engine/score.js` during `MAX_BUFFER = 12.0s` pacing waits, fixed `createTrace` pair formatting in `computeDropModifiedTrace`, added regression coverage in `tests/regression.test.js` & `tests/extension.test.js`, re-built `smart-streaming-sim-extension.zip`, and verified in headless browser (`0` console/network errors).
- [x] **MV3 Extension LAVA OTT Port & UI/UX Redesign (`extension/`, `tests/lava.test.js`, `tests/extension.test.js`)**: Ported full LAVA OTT engine (`live`, `balanced`, `saver`, online Lagrangian `dataCapMb` pacing, reserve feasibility mask, counterfactual `explainStep`, and `MAX_BUFFER = 12.0`) to `extension/engine/lava.js` + `extension/engine/sim.js`, redesigned `extension/app/` into LAVA OTT deep-navy glassmorphic studio with Demo Presets, Data Cap control, Live Telemetry HUD, interactive 4-node "How LAVA Chooses Each Segment" flowchart & counterfactual explainer, automated insights, and 45-row Compare Matrix; re-built `smart-streaming-sim-extension.zip` and verified with `node --test` (48/48 passing), Python unit tests (17/17 passing), and headless browser testing across `1440x900` & `400px` viewports (0 console/network errors).
- [x] **Chrome MV3 Extension Track (`extension/`, `tests/*.test.js`, `SPEC.md`)**: Built client-side Manifest V3 Chrome extension with pure ES-module simulator (`extension/engine/`), custom trace & VMAF CSV imports, Compare view & CSV export, and 44 passing Node tests (`node --test`).
- [x] **UI Track (Phases 1 & 2)**: Fixed inspector stall/buffer labels, wired LAVA `mode` + `data_cap_mb` + 1-click demo presets, added 3-view timeline chart (`Bitrate & Network`, `Buffer Depth`, `Cumulative Stalls`), added Play/Prev/Next/Jump-to-Diff scrubber controls, per-segment LAVA explainer, and live "How LAVA Chooses Each Segment" visual flowchart in `web/` (`index.html`, `desk.css`, `replay.js`, `player.js`).
- [x] **Task 5 — Benchmark Suite & Trade-Off Report**: Added `benchmark.py` and verified Baseline vs. LAVA (`live`, `balanced`, `saver`, capped) across `news`, `football`, `animation` × `home.csv`, `mobile.csv`, `evening.csv` plus synthetic 80% cliff and high-jitter traces (`~0.03–0.05 ms/seg` decision latency).
- [x] **Task 4 — Explainability & Telemetry Contract (for UI Teammate)**: Implemented `explain_step()` in `policy.py` (8 `reason_code`s, `plain_english`, `factors`, `score_breakdown`, `counterfactual`) and wired `mode`, `data_cap_mb`, and `explanations` into `desk.py` `/replay`. Verified with 17/17 unit tests and live `/replay` HTTP 200/400 checks.
- [x] **Task 3 — Viewer Modes & Data-Budget Pacing**: Added `LAVAController` and `make_policy(mode, data_cap_mb, total_segments)` in `policy.py` with online Lagrangian dual $\lambda_t$ pacing and hard reserve feasibility mask. Verified with 15/15 unit tests (`tests/test_policy.py`, `tests/test_sim_and_trace.py`) and `sim.py`.
- [x] **Task 2 — Multi-Objective Smart ABR Core (`policy.py`)**: Implemented LAVA core engine (`ModeParams`, `estimate_safe_bandwidth`, `concave_utility`, `buffer_penalty`, `smoothness_penalty`, `decide_level`, `choose_level`). Verified with 11/11 unit tests (`tests/test_policy.py`, `tests/test_sim_and_trace.py`) and `sim.py` across `home.csv`, `mobile.csv`, and `evening.csv`.
- [x] **Task 1 — Simulator Bug Fixes & Regression Tests**: Fixed 1× buffer drain (`sim.py`), target-buffer `startup` timing (`sim.py`), and `bisect_right` edge-rate lookup (`trace.py`). Verified with 5 unit tests in `tests/test_sim_and_trace.py` and `sim.py` across `home.csv`, `mobile.csv`, and `evening.csv`.
- [x] **Confirm architecture decisions**: Approved fixing all 3 starter bugs with tests first; `choose_level(state)` defaults to Balanced Multi-Objective; `mode`/`data_cap_mb` passed via optional config/wrapper for `desk.py`; `/replay` API will expose structured per-segment JSON (`reason_code`, `plain_english`, `factors`, `score_breakdown`).
- [x] **Interview & align on project direction**: Confirmed Multi-Objective Smart ABR (live continuity + content/complexity awareness + data-budget pacing + explainable telemetry) and team split (algorithm/telemetry vs. UI). Updated `AGENTS.md` and `SOURCE.md`.
- [x] **Initialize project documentation (`AGENTS.md` & `SOURCE.md`)**: Created shared agent instructions, verification rules, live task board, and project bible from codebase inspection and team workflow.
