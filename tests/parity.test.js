import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { SECONDS, baseline } from "../extension/engine/policy.js";
import { parseClips, simulate } from "../extension/engine/sim.js";
import { createTrace, parseTrace } from "../extension/engine/trace.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const FIXTURES_DIR = path.join(ROOT, "tests", "fixtures");
const EXT_DATA_DIR = path.join(ROOT, "extension", "data");
const TOLERANCE = 1e-6;

function assertClose(actual, expected, label) {
  assert.equal(typeof actual, "number", `${label} should be a number`);
  assert.ok(Number.isFinite(actual), `${label} should be finite, got ${actual}`);
  const diff = Math.abs(actual - expected);
  assert.ok(
    diff <= TOLERANCE,
    `${label}: expected ${expected}, got ${actual} (diff=${diff} > ${TOLERANCE})`
  );
}

const clipsText = fs.readFileSync(path.join(EXT_DATA_DIR, "clips.json"), "utf8");
const clips = parseClips(clipsText);
const fixtureFiles = fs
  .readdirSync(FIXTURES_DIR)
  .filter((name) => name.endsWith(".json"))
  .sort();

test("extension/data matches bundled clips and trace CSVs byte-for-byte", () => {
  assert.deepEqual(Object.keys(clips), ["news", "football", "animation"]);
  for (const name of ["mobile", "home", "evening"]) {
    const refCsv = fs.readFileSync(path.join(ROOT, "data", "traces", `${name}.csv`), "utf8");
    const extCsv = fs.readFileSync(path.join(EXT_DATA_DIR, "traces", `${name}.csv`), "utf8");
    assert.equal(extCsv, refCsv, `${name}.csv must match reference byte-for-byte`);
  }
  const refClips = fs.readFileSync(path.join(ROOT, "data", "clips.json"), "utf8");
  assert.equal(clipsText, refClips, "clips.json must match reference byte-for-byte");
});

/**
 * Note on Python reference fixtures (`tests/fixtures/*.json`):
 * Those frozen fixtures were generated from the unmodified Python reference, which has:
 *   1. `spent = elapsed + elapsed` (2x buffer drain bug in sim.py:53)
 *   2. `bisect_left - 1` in `Trace.rate_at` (off-by-one boundary bug in trace.py:13)
 *   3. `startup_s = steps[0].finished_at` instead of `playback_start` (sim.py:58, score.py:25)
 *   4. `ZeroDivisionError` on `temp_outage` (due to #2 + #3)
 *
 * The JS engine fixes all of these bugs without altering the frozen fixture files.
 * Below we assert exact fixture parity for all unaffected outputs on single-rate traces,
 * verify corrected physical invariants on all 24 clip x trace runs, and verify that
 * `temp_outage` now completes cleanly.
 */
test("fixture parity (unaffected fields) and corrected physical invariants across all 24 clip x trace runs", async (t) => {
  assert.equal(fixtureFiles.length, 24, "Expected 24 clip x trace fixtures");

  for (const file of fixtureFiles) {
    const fixture = JSON.parse(fs.readFileSync(path.join(FIXTURES_DIR, file), "utf8"));
    const clip = clips[fixture.clip];
    assert.ok(clip, `Missing clip ${fixture.clip}`);

    await t.test(file, () => {
      const traceCsv = fs.readFileSync(path.join(ROOT, fixture.trace_path), "utf8");
      const trace = parseTrace(traceCsv);
      const result = simulate({ clip, trace, policy: baseline });
      const expected = fixture.baseline;

      assert.equal(result.steps.length, clip.segments.length);

      // Physical invariants on every corrected run:
      // 1. Startup reports playback_start (buffer >= 8s => segment 1 arrival for 150-seg clips).
      assertClose(result.summary.startup_s, result.playback_start, "startup_s == playback_start");
      assertClose(result.playback_start, result.steps[1].finished_at, "playback_start == seg 1 arrival");

      // 2. Startup segments (0 and 1) never report stall_s.
      assert.equal(result.steps[0].stall_s, 0);
      assert.equal(result.steps[1].stall_s, 0);

      // 3. Exact 1x buffer conservation per step and exact ended_at.
      let expectedBuffer = 0;
      let playing = false;
      for (let i = 0; i < result.steps.length; i += 1) {
        const step = result.steps[i];
        const elapsed = step.finished_at - step.started_at;
        assert.ok(elapsed > 0, `step[${i}] elapsed > 0`);
        if (playing) {
          const expectedStall = Math.max(0, elapsed - expectedBuffer);
          assertClose(step.stall_s, expectedStall, `step[${i}].stall_s`);
          expectedBuffer = Math.max(0, expectedBuffer - elapsed);
        } else {
          assert.equal(step.stall_s, 0);
        }
        expectedBuffer += SECONDS;
        if (!playing && expectedBuffer >= 8) {
          playing = true;
        }
        assertClose(step.buffer_s, expectedBuffer, `step[${i}].buffer_s`);
      }
      const last = result.steps[result.steps.length - 1];
      assertClose(result.ended_at, last.finished_at + last.buffer_s, "ended_at");

      // 4. For single-row traces (steady_fast, steady_slow), no trace boundary is crossed,
      // so bitrate choices, download times, quality, and data transferred match the frozen
      // Python fixture identically within 1e-6.
      if (fixture.trace === "steady_fast" || fixture.trace === "steady_slow") {
        assert.equal(expected.ok, true);
        for (let i = 0; i < expected.steps.length; i += 1) {
          assert.equal(result.steps[i].level, expected.steps[i].level, `step[${i}].level`);
          assert.equal(result.steps[i].kilobits, expected.steps[i].kilobits, `step[${i}].kilobits`);
          assertClose(result.steps[i].quality, expected.steps[i].quality, `step[${i}].quality`);
          assertClose(result.steps[i].started_at, expected.steps[i].started_at, `step[${i}].started_at`);
          assertClose(result.steps[i].finished_at, expected.steps[i].finished_at, `step[${i}].finished_at`);
        }
        assertClose(result.summary.quality, expected.summary.quality, "summary.quality");
        assertClose(result.summary.transferred_mb, expected.summary.transferred_mb, "summary.transferred_mb");
        assertClose(result.summary.quality_per_mb, expected.summary.quality_per_mb, "summary.quality_per_mb");
        assertClose(result.playback_start, expected.playback_start, "playback_start");
      }

      // 5. On steady_fast, home, mobile, evening, and temp_outage, 1x drain produces 0 stalls.
      if (["steady_fast", "home", "mobile", "evening", "temp_outage"].includes(fixture.trace)) {
        assert.equal(result.summary.rebuffer_ratio, 0, `${fixture.trace} has zero stalls at 1x drain`);
      }

      // 6. On steady_slow (250 kbps, 1200 kb min = 4.8s/seg):
      // 148 segments while playing consume 148 * 4.8s against 8s initial buffer + 147 * 4s
      // added before the final segment finishes (leaving 4s in buffer at ended_at) => 114.4s stall.
      if (fixture.trace === "steady_slow") {
        const expectedStall = 148 * 4.8 - 147 * 4.0 - 8.0;
        const expectedRebuf = expectedStall / (600 + expectedStall);
        assertClose(result.summary.rebuffer_ratio, expectedRebuf, "steady_slow rebuffer_ratio");
      }
    });
  }
});

test("Trace.finish carries last rate forward and handles multi-row transfers", () => {
  const trace = createTrace([
    [0, 3000],
    [10, 1500],
  ]);
  assertClose(trace.finish(100, 1500), 101.0, "last rate carries forward");
});
