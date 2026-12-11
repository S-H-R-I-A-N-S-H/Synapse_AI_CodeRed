# Known Issues & Correctness Audit

Per `AGENTS.md` Rule 1, the original Python reference files (`sim.py`, `trace.py`, `score.py`, `policy.py`, `clips.py`, `desk.py`, `record_trace.py`) and `tests/fixtures/*.json` are kept immutable. Below is the audit classification of all six documented issues and how `extension/engine/` addresses them:

| # | Issue | Source | Classification | Python Reference State (Immutable) | JavaScript `extension/engine/` State |
|---|---|---|---|---|---|
| 1 | 2× buffer drain rate (`spent = elapsed + elapsed`) | `sim.py:53` | **Genuine implementation bug** | Still drains 2× (`elapsed + elapsed`) | **Fixed:** drains 1× (`spent = elapsed`) |
| 2 | Off-by-one boundary lookup (`bisect_left - 1`) | `trace.py:12-13` | **Genuine implementation bug** | Still uses `bisect_left - 1` | **Fixed:** uses `bisectRight - 1` (matches `README.md:13-14` & `web/replay.js:99`) |
| 3 | `0 kbps` outage handling & recovery | `trace.py:45-46`, `trace.py:15-29` | **Limitation (`read_trace`) + Bug (`finish`)** | `read_trace` rejects `<= 0`; `finish` hits `ZeroDivisionError` on `temp_outage` | **Fixed:** `parseTrace`/`createTrace` allow `0 kbps` outages (`rate >= 0`) with clean recovery; throws clear error if download stalls at trailing `0 kbps` |
| 4 | `startup_s` reports 1st segment instead of `playback_start` | `sim.py:57-58`, `score.py:25` | **Genuine implementation bug** | Still reports segment 0 completion time | **Fixed:** `summary.startup_s` reports `playback_start` (`buffer >= target`) |
| 5 | Candidate `choose_level` delegates to `baseline` | `policy.py:25-26` | **Intentional starter placeholder** | Intentionally identical to `baseline` | **Enhanced:** `chooseLevel(state)` is now a distinct buffer-, trend-, and complexity-aware policy while `baseline(state)` stays exact |
| 6 | `round()` vs `Math.round()` | `score.py:56-57` | **JS/Python compatibility difference** | Uses IEEE-754 half-to-even `round()` | **Matched:** `roundHalfToEven` implements exact IEEE-754 half-to-even rounding via `DataView` + `BigInt` |

## Remaining Known Issues
1. **Python reference scripts (`sim.py`, `trace.py`, `score.py`, `policy.py`, `desk.py`)** still contain Issues #1–#5 because `AGENTS.md` forbids editing the reference files; therefore, Python and JS intentionally diverge on runs affected by those fixes (`buffer_s`, `stall_s`, `rebuffer_ratio`, `startup_s`, boundary-crossing traces, `temp_outage`, and candidate `chooseLevel`).
2. **Frozen fixtures (`tests/fixtures/*.json`)** still hold the unmodified Python reference outputs and are preserved unchanged; [tests/parity.test.js](file:///Users/raghvendra/Desktop/Desktop/Synapse/Synapse_AI_CodeRed/tests/parity.test.js) checks exact parity on unaffected fields and physical invariants, while [tests/regression.test.js](file:///Users/raghvendra/Desktop/Desktop/Synapse/Synapse_AI_CodeRed/tests/regression.test.js) verifies all corrected behaviors.
3. **`web/replay.js` vs Python `desk.py`:** `desk.py` serves the buggy Python outputs to `web/replay.js` (e.g. `"Reported startup (s)"`).
4. **Static clip proxy tables (`data/clips.json`):** Quality scores remain precomputed proxy values (`0..100`), not measured VMAF scores.
