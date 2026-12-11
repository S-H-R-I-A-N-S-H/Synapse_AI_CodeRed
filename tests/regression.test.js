import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { LEVELS, baseline, chooseLevel } from "../extension/engine/policy.js";
import {
  computePlaybackStats,
  formatStepsCsv,
  roundHalfToEven,
  samplePlaybackAt,
  summarize,
} from "../extension/engine/score.js";
import { MAX_BUFFER, parseClips, simulate } from "../extension/engine/sim.js";
import { createTrace, parseTrace } from "../extension/engine/trace.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const clips = parseClips(fs.readFileSync(path.join(ROOT, "extension", "data", "clips.json"), "utf8"));

function makeClip(count, complexity = 0.5, quality = [40, 55, 70, 85, 95]) {
  return {
    name: "synthetic",
    segments: Array.from({ length: count }, () => ({ complexity, quality })),
  };
}

function assertClose(actual, expected, tol = 1e-9, label = "value") {
  assert.ok(
    Math.abs(actual - expected) <= tol,
    `${label}: expected ${expected}, got ${actual}`
  );
}

test("Regression: exact trace timestamp boundaries use the new rate immediately", () => {
  const trace = createTrace([
    [0, 1000],
    [10, 4000],
    [15, 500],
  ]);

  // Exact boundary lookup uses new rate from timestamp onward (bisectRight - 1).
  assert.equal(trace.rateAt(0), 1000);
  assert.equal(trace.rateAt(9.999999), 1000);
  assert.equal(trace.rateAt(10), 4000);
  assert.equal(trace.rateAt(15), 500);
  assert.equal(trace.rateAt(999), 500);

  // Download starting right at boundary t=10 uses 4000 kbps (1200 kb / 4000 = 0.3s).
  assertClose(trace.finish(10, 1200), 10.3, 1e-9, "start at boundary");

  // Download spanning multiple boundaries:
  // start=8, size=24000 kb:
  //   [8, 10] @ 1000 kbps = 2000 kb (left = 22000)
  //   [10, 15] @ 4000 kbps = 20000 kb (left = 2000)
  //   [15, ...] @ 500 kbps => 2000 / 500 = 4.0s => finishes at 19.0s
  assertClose(trace.finish(8, 24000), 19.0, 1e-9, "download spanning 3 intervals");
});

test("Regression: zero-kbps outages pause downloads and recover cleanly", () => {
  const csv = "time_s,kbps\n0,4000\n20,0\n32,4000\n";
  const trace = parseTrace(csv);

  // Segment starting before outage and crossing through 0 kbps interval:
  // start=18, 12000 kb: [18,20]@4000 = 8000 kb, [20,32]@0 = 0 kb, [32,33]@4000 = 4000 kb => 33.0s
  assertClose(trace.finish(18, 12000), 33.0, 1e-9, "crossing 0 kbps outage");

  // Segment starting inside 0 kbps interval waits until recovery at 32s:
  assertClose(trace.finish(25, 4000), 33.0, 1e-9, "starting inside 0 kbps outage");

  // Full simulation on temp_outage.csv succeeds without errors or NaNs.
  const outageCsv = fs.readFileSync(path.join(ROOT, "tests", "traces", "temp_outage.csv"), "utf8");
  const outageTrace = parseTrace(outageCsv);
  const res = simulate({ clip: clips.football, trace: outageTrace, policy: baseline });
  assert.equal(res.steps.length, 150);
  assert.ok(Number.isFinite(res.ended_at));
});

test("Regression: 1x buffer consumption and stall accounting over time", () => {
  // Steady 10,000 kbps with 6,000 kbps max rung (2.4s/seg < 4s/seg) must NEVER stall.
  const fastTrace = parseTrace(fs.readFileSync(path.join(ROOT, "tests", "traces", "steady_fast.csv"), "utf8"));
  const fastRun = simulate({ clip: clips.football, trace: fastTrace, policy: baseline });
  assert.equal(fastRun.summary.rebuffer_ratio, 0);
  for (const step of fastRun.steps) {
    assert.equal(step.stall_s, 0);
  }

  // Analytic hand calculation: 4 segments @ level 0 (1200 kb) over trace:
  // [0, 300] (takes 4s/seg), [8, 240] (takes 5s/seg)
  // Seg 0: [0, 4] -> playing=false -> buf=4, stall=0
  // Seg 1: [4, 8] -> playing=true now -> buf=8, stall=0, playback_start=8
  // Seg 2: [8, 13] (5s @ 240 kbps) -> playing=true -> spent=5, buf=8-5+4=7, stall=0
  // Seg 3: [13, 28] if rate drops to 80 kbps (15s) -> spent=15, buf=7 -> stall=8, buf=0+4=4
  const trace = createTrace([
    [0, 300],
    [8, 240],
    [13, 80],
  ]);
  const run = simulate({ clip: makeClip(4), trace, policy: () => 0 });
  assertClose(run.steps[2].finished_at, 13.0);
  assertClose(run.steps[2].buffer_s, 7.0);
  assertClose(run.steps[2].stall_s, 0.0);

  assertClose(run.steps[3].finished_at, 28.0);
  assertClose(run.steps[3].stall_s, 8.0);
  assertClose(run.steps[3].buffer_s, 4.0);
});

test("Regression: startup threshold and playback_start determine summary.startup_s", () => {
  // 4-segment clip with default START_BUFFER=8s (2 segments), 1200 kb @ 600 kbps = 2s/seg.
  const run = simulate({
    clip: makeClip(4),
    trace: createTrace([[0, 600]]),
    policy: () => 0,
  });
  assertClose(run.steps[0].finished_at, 2.0);
  assertClose(run.steps[1].finished_at, 4.0);
  assertClose(run.playback_start, 4.0);
  assertClose(run.summary.startup_s, 4.0, 1e-9, "startup_s must equal playback_start (2nd seg)");

  // 1-segment clip: target = min(8, 4) = 4s -> starts on seg 0.
  const shortRun = simulate({
    clip: makeClip(1),
    trace: createTrace([[0, 600]]),
    policy: () => 0,
  });
  assertClose(shortRun.playback_start, 2.0);
  assertClose(shortRun.summary.startup_s, 2.0);

  // Custom startBuffer = 12s (3 segments).
  const customRun = simulate({
    clip: makeClip(4),
    trace: createTrace([[0, 600]]),
    policy: () => 0,
    options: { startBuffer: 12 },
  });
  assertClose(customRun.playback_start, 6.0);
  assertClose(customRun.summary.startup_s, 6.0);

  // Startup wait is NOT counted as stall even when download takes > 4s per segment.
  const slowRun = simulate({
    clip: makeClip(3),
    trace: createTrace([[0, 240]]), // 5s per 1200kb segment
    policy: () => 0,
  });
  assert.equal(slowRun.steps[0].stall_s, 0);
  assert.equal(slowRun.steps[1].stall_s, 0);
  assertClose(slowRun.summary.startup_s, 10.0);
  assertClose(slowRun.steps[2].stall_s, 0); // buffer=8 before seg 2, spent=5 -> stall=0, buffer=7
});

test("Regression: candidate chooseLevel is genuinely distinct from baseline", () => {
  const mobileTrace = parseTrace(fs.readFileSync(path.join(ROOT, "extension", "data", "traces", "mobile.csv"), "utf8"));
  for (const clipName of ["news", "football", "animation"]) {
    const base = simulate({ clip: clips[clipName], trace: mobileTrace, policy: baseline });
    const cand = simulate({ clip: clips[clipName], trace: mobileTrace, policy: chooseLevel });
    const differingSteps = base.steps.filter((s, i) => s.level !== cand.steps[i].level).length;
    assert.ok(differingSteps > 0, `Expected chooseLevel to differ from baseline on ${clipName}`);
  }

  // Unit policy checks:
  // 1. Critical low buffer (< 2s) forces lowest rung (0), whereas baseline picks higher rung.
  const lowBufState = {
    segment_index: 5,
    complexity: 0.7,
    quality: [40, 50, 65, 82, 94],
    buffer_s: 1.5,
    recent_kbps: [4500, 4500, 4500],
    previous_level: 3,
  };
  assert.equal(baseline(lowBufState), 3);
  assert.equal(chooseLevel(lowBufState), 0);

  // 2. Healthy buffer (>= 12s) uses 0.85 safety factor vs baseline 0.75.
  const healthyState = {
    segment_index: 10,
    complexity: 0.85,
    quality: [34, 44, 59, 80, 93],
    buffer_s: 16,
    recent_kbps: [7100, 7100, 7100], // 0.75 * 7100 = 5325 (baseline=3), 0.85 * 7100 = 6035 (adaptive=4)
    previous_level: 3,
  };
  assert.equal(baseline(healthyState), 3);
  assert.equal(chooseLevel(healthyState), 4);
});

test("Regression: positive and negative roundHalfToEven edge cases match Python round()", () => {
  // Positive and negative ties to even
  assert.equal(roundHalfToEven(2.5), 2);
  assert.equal(roundHalfToEven(3.5), 4);
  assert.equal(roundHalfToEven(-2.5), -2);
  assert.equal(roundHalfToEven(-3.5), -4);
  assert.equal(roundHalfToEven(0.5), 0);
  assert.equal(roundHalfToEven(-0.5), 0);
  assert.ok(!Object.is(roundHalfToEven(-0.1), -0), "never return -0");
  assert.ok(!Object.is(roundHalfToEven(-0.5), -0), "never return -0");

  // Just above/below half
  assert.equal(roundHalfToEven(2.5000000000001), 3);
  assert.equal(roundHalfToEven(-2.5000000000001), -3);

  // Decimal rounding matching Python exact IEEE-754 half-to-even
  assert.equal(roundHalfToEven(0.1234565, 6), 0.123456);
  assert.equal(roundHalfToEven(0.1234575, 6), 0.123457);
  assert.equal(roundHalfToEven(-0.1234565, 6), -0.123456);
  assert.equal(roundHalfToEven(-0.1234575, 6), -0.123457);
  assert.equal(roundHalfToEven(12.345, 2), 12.35);
  assert.equal(roundHalfToEven(-12.345, 2), -12.35);

  // Negative decimal precision
  assert.equal(roundHalfToEven(25, -1), 20);
  assert.equal(roundHalfToEven(35, -1), 40);
  assert.equal(roundHalfToEven(-25, -1), -20);
  assert.equal(roundHalfToEven(-35, -1), -40);

  const csv = formatStepsCsv("clip", [
    {
      name: "baseline",
      steps: [
        {
          index: 0,
          level: 0,
          quality: 50,
          kilobits: 1200,
          started_at: 0,
          finished_at: 0.1234565,
          buffer_s: 4,
          stall_s: 0.1234575,
        },
      ],
    },
  ]);
  assert.match(csv, /,0\.123456,4,0\.123457$/m);
});

test("Regression: bad inputs fail clearly and trace ending at 0 kbps never loops forever", () => {
  assert.throws(() => parseTrace(""), /empty/i);
  assert.throws(() => parseTrace("   \n"), /empty/i);
  assert.throws(() => parseTrace("time_s,kbps\n"), /no data rows/i);
  assert.throws(() => parseTrace("a,b\n0,1000\n"), /time_s and kbps/i);
  assert.throws(() => parseTrace("time_s,kbps\n-1,1000\n"), /start at zero/i);
  assert.throws(() => parseTrace("time_s,kbps\n2,1000\n"), /start at zero/i);
  assert.throws(() => parseTrace("time_s,kbps\n0,1000\n10,1000\n5,1000\n"), /strictly increase/i);
  assert.throws(() => parseTrace("time_s,kbps\n0,1000\n0,2000\n"), /strictly increase/i);
  assert.throws(() => parseTrace("time_s,kbps\n0,abc\n"), /numeric/i);
  assert.throws(() => parseTrace("time_s,kbps\n0,\n"), /numeric/i);
  assert.throws(() => parseTrace("time_s,kbps\n0,NaN\n"), /numeric/i);
  assert.throws(() => parseTrace("time_s,kbps\n0,Infinity\n"), /numeric/i);
  assert.throws(() => parseTrace("time_s,kbps\n0,-50\n"), /non-negative kbps/i);

  // Traces ending at 0 kbps throw cleanly during download without infinite loop
  for (const badTrace of [
    createTrace([[0, 0]]),
    createTrace([[0, 2000], [5, 0]]),
    createTrace([[0, 2000], [5, 0], [10, 0]]),
  ]) {
    assert.throws(
      () => simulate({ clip: clips.football, trace: badTrace, policy: baseline }),
      /0 kbps/i
    );
  }

  assert.deepEqual(summarize([]), {
    quality: 0,
    transferred_mb: 0,
    quality_per_mb: 0,
    rebuffer_ratio: 0,
    startup_s: 0,
  });
});

test("Regression: computePlaybackStats and samplePlaybackAt report stalls, switches, and cursor buffer", () => {
  const trace = createTrace([
    [0, 300],
    [8, 240],
    [13, 80],
    [28, 3000],
  ]);
  const run = simulate({
    clip: makeClip(5),
    trace,
    policy: (state) => (state.segment_index === 4 ? 2 : 0),
  });
  const stats = computePlaybackStats(run);
  assert.equal(stats.stall_count, 1);
  assertClose(stats.total_stall_s, 8.0);
  assert.equal(stats.quality_switches, 1);

  // During startup buffering before playback_start (8s): not stalling
  const startupSample = samplePlaybackAt(run, 2.0);
  assert.equal(startupSample.phase, "buffering");
  assert.equal(startupSample.isStalling, false);
  assertClose(startupSample.bufferS, 0);

  // Inside stall interval [13 + 7, 28] => at t=22s, buffer=0 and isStalling=true
  const stallSample = samplePlaybackAt(run, 22.0);
  assert.equal(stallSample.phase, "stalled");
  assert.equal(stallSample.isStalling, true);
  assertClose(stallSample.bufferS, 0);

  // After playback ends
  const endSample = samplePlaybackAt(run, run.ended_at + 5);
  assert.equal(endSample.phase, "ended");
  assert.equal(endSample.isStalling, false);
  assertClose(endSample.bufferS, 0);
});

test("Regression: 10,000-row CSV trace parses and simulates without stack overflow or NaN", () => {
  const rows = ["time_s,kbps"];
  for (let i = 0; i < 10000; i += 1) {
    rows.push(`${i},${2000 + (i % 7) * 500}`);
  }
  const trace = parseTrace(rows.join("\n"));
  assert.equal(trace.times.length, 10000);
  const res = simulate({ clip: clips.football, trace, policy: baseline });
  assert.equal(res.steps.length, 150);
  assert.ok(Number.isFinite(res.ended_at));
  assert.ok(Number.isFinite(res.summary.quality_per_mb));
});

test("Regression: samplePlaybackAt reports accurate buffer during MAX_BUFFER pacing wait gaps", () => {
  const fastTrace = createTrace([[0, 12000]]);
  const run = simulate({
    clip: makeClip(10),
    trace: fastTrace,
    policy: () => 0,
    options: { maxBuffer: MAX_BUFFER },
  });
  const waitGapStep = run.steps.find((s, i) => i > 0 && s.started_at > run.steps[i - 1].finished_at + 0.2);
  assert.ok(waitGapStep, "Expected a MAX_BUFFER wait gap between segments on a fast trace");
  const prevStep = run.steps[waitGapStep.index - 1];
  const midGapTime = (prevStep.finished_at + waitGapStep.started_at) / 2;
  const sample = samplePlaybackAt(run, midGapTime);
  assert.equal(sample.phase, "playing");
  assert.equal(sample.isStalling, false);
  assert.ok(sample.bufferS >= MAX_BUFFER && sample.bufferS <= MAX_BUFFER + 4.0, `Expected bounded bufferS in [12, 16], got ${sample.bufferS}`);
});
