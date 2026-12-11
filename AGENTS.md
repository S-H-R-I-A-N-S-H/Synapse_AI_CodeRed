# AGENTS.md — Repository Rules for Smart Streaming Sim (MV3 Extension)

These rules govern all work in this repository:

1. **Never edit `./reference` (or the original reference files at the repository root):** Do not modify `clips.py`, `desk.py`, `policy.py`, `record_trace.py`, `score.py`, `sim.py`, `trace.py`, `data/`, `web/`, `START-HERE.md`, `PS.md`, `README.md`, `DEVLOG.md`, or `IDEAS.md`.
2. **Plain JavaScript ES modules only:** Write extension and engine code in plain JavaScript ES modules (`.js` / `.mjs` with `import`/`export`).
3. **No frameworks, CDNs, or build step:** Do not introduce npm packages, bundlers, transpilers, CSS/JS frameworks, or external CDN links. Everything must run directly in Chrome Manifest V3 (and Node/browser test runner if needed) without compilation.
4. **No inline scripts or inline event handlers:** Extension HTML pages must comply with MV3 Content Security Policy — all scripts must be external `.js` module files and all event listeners must be attached via `addEventListener`.
5. **`engine/` has no DOM or `chrome.*` calls:** Keep simulation, trace parsing, clip parsing, policies, and scoring pure and environment-independent inside `engine/`. No `document`, `window`, `chrome.*`, or `fetch` inside `engine/`.
6. **Never invent data:** Always load bundled clip/trace data from actual files (`data/clips.json`, `data/traces/*.csv`, or user-supplied inputs). Never fabricate metrics, synthetic quality scores, or mock simulation outputs.
7. **Never weaken or skip a test to make it pass:** Every test must assert exact expected behavior (full-precision fixture parity or explicit spec criteria). Never delete assertions, widen tolerances to hide regressions, or skip failing tests.
