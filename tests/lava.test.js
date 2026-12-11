import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { MAX_BUFFER, parseClips, simulate } from "../extension/engine/sim.js";
import { parseTrace } from "../extension/engine/trace.js";
import {
  LAVA_MODES,
  SEGMENT_SIZES_MB,
  bufferPenalty,
  concaveUtility,
  createLavaController,
  decideLavaLevel,
  estimateSafeBandwidth,
  explainStep,
  getLavaModeParams,
} from "../extension/engine/lava.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const clips = parseClips(fs.readFileSync(path.join(ROOT, "extension", "data", "clips.json"), "utf8"));
const traces = {
  mobile: parseTrace(fs.readFileSync(path.join(ROOT, "extension", "data", "traces", "mobile.csv"), "utf8")),
  home: parseTrace(fs.readFileSync(path.join(ROOT, "extension", "data", "traces", "home.csv"), "utf8")),
  evening: parseTrace(fs.readFileSync(path.join(ROOT, "extension", "data", "traces", "evening.csv"), "utf8")),
};

const PYTHON_PARITY_EXPECTATIONS = [
  { clip: "news", trace: "mobile", mode: "live", cap: null, quality: 78.506066666667, transferred_mb: 105.375, rebuffer_ratio: 0.023965226153, startup_s: 1.090909090909, ended_at: 615.823105193815 },
  { clip: "news", trace: "mobile", mode: "balanced", cap: null, quality: 76.118, transferred_mb: 88.425, rebuffer_ratio: 0.023965226153, startup_s: 1.090909090909, ended_at: 615.823105193815 },
  { clip: "news", trace: "mobile", mode: "saver", cap: null, quality: 62.187533333333, transferred_mb: 22.5, rebuffer_ratio: 0.0, startup_s: 1.090909090909, ended_at: 601.090909090909 },
  { clip: "news", trace: "mobile", mode: "balanced", cap: 80.0, quality: 74.2946, transferred_mb: 73.425, rebuffer_ratio: 0.0, startup_s: 1.090909090909, ended_at: 601.090909090909 },
  { clip: "news", trace: "home", mode: "live", cap: null, quality: 91.0232, transferred_mb: 222.3, rebuffer_ratio: 0.0, startup_s: 0.282352941176, ended_at: 600.282352941176 },
  { clip: "news", trace: "home", mode: "balanced", cap: null, quality: 89.437266666667, transferred_mb: 204.6, rebuffer_ratio: 0.0, startup_s: 0.282352941176, ended_at: 600.282352941176 },
  { clip: "news", trace: "home", mode: "saver", cap: null, quality: 62.187533333333, transferred_mb: 22.5, rebuffer_ratio: 0.0, startup_s: 0.282352941176, ended_at: 600.282352941176 },
  { clip: "news", trace: "home", mode: "balanced", cap: 80.0, quality: 75.5584, transferred_mb: 78.975, rebuffer_ratio: 0.0, startup_s: 0.282352941176, ended_at: 600.282352941176 },
  { clip: "news", trace: "evening", mode: "live", cap: null, quality: 80.574266666667, transferred_mb: 116.925, rebuffer_ratio: 0.0, startup_s: 0.571428571429, ended_at: 600.571428571429 },
  { clip: "news", trace: "evening", mode: "balanced", cap: null, quality: 77.946466666667, transferred_mb: 91.35, rebuffer_ratio: 0.0, startup_s: 0.571428571429, ended_at: 600.571428571429 },
  { clip: "news", trace: "evening", mode: "saver", cap: null, quality: 62.187533333333, transferred_mb: 22.5, rebuffer_ratio: 0.0, startup_s: 0.571428571429, ended_at: 600.571428571429 },
  { clip: "news", trace: "evening", mode: "balanced", cap: 80.0, quality: 75.146866666667, transferred_mb: 73.725, rebuffer_ratio: 0.0, startup_s: 0.571428571429, ended_at: 600.571428571429 },
  { clip: "football", trace: "mobile", mode: "live", cap: null, quality: 70.955866666667, transferred_mb: 157.65, rebuffer_ratio: 0.036244363364, startup_s: 1.090909090909, ended_at: 623.655361314561 },
  { clip: "football", trace: "mobile", mode: "balanced", cap: null, quality: 70.356666666667, transferred_mb: 153.75, rebuffer_ratio: 0.023965226153, startup_s: 1.090909090909, ended_at: 615.823105193815 },
  { clip: "football", trace: "mobile", mode: "saver", cap: null, quality: 58.808, transferred_mb: 88.425, rebuffer_ratio: 0.001736111111, startup_s: 1.090909090909, ended_at: 602.134387351779 },
  { clip: "football", trace: "mobile", mode: "balanced", cap: 80.0, quality: 56.873066666667, transferred_mb: 79.875, rebuffer_ratio: 0.0, startup_s: 1.090909090909, ended_at: 601.090909090909 },
  { clip: "football", trace: "home", mode: "live", cap: null, quality: 93.838266666667, transferred_mb: 444.9, rebuffer_ratio: 0.0, startup_s: 0.847058823529, ended_at: 600.847058823529 },
  { clip: "football", trace: "home", mode: "balanced", cap: null, quality: 92.1616, transferred_mb: 410.4, rebuffer_ratio: 0.0, startup_s: 0.847058823529, ended_at: 600.847058823529 },
  { clip: "football", trace: "home", mode: "saver", cap: null, quality: 66.728266666667, transferred_mb: 123.15, rebuffer_ratio: 0.0, startup_s: 0.494117647059, ended_at: 600.494117647059 },
  { clip: "football", trace: "home", mode: "balanced", cap: 80.0, quality: 57.093333333333, transferred_mb: 79.8, rebuffer_ratio: 0.0, startup_s: 0.847058823529, ended_at: 600.847058823529 },
  { clip: "football", trace: "evening", mode: "live", cap: null, quality: 67.499133333333, transferred_mb: 133.05, rebuffer_ratio: 0.0, startup_s: 0.571428571429, ended_at: 600.571428571429 },
  { clip: "football", trace: "evening", mode: "balanced", cap: null, quality: 67.578, transferred_mb: 133.275, rebuffer_ratio: 0.0, startup_s: 1.0, ended_at: 601.0 },
  { clip: "football", trace: "evening", mode: "saver", cap: null, quality: 60.620266666667, transferred_mb: 94.35, rebuffer_ratio: 0.0, startup_s: 0.571428571429, ended_at: 600.571428571429 },
  { clip: "football", trace: "evening", mode: "balanced", cap: 80.0, quality: 57.069, transferred_mb: 79.95, rebuffer_ratio: 0.0, startup_s: 1.0, ended_at: 601.0 },
  { clip: "animation", trace: "mobile", mode: "live", cap: null, quality: 75.689133333333, transferred_mb: 142.875, rebuffer_ratio: 0.023965226153, startup_s: 1.090909090909, ended_at: 615.823105193815 },
  { clip: "animation", trace: "mobile", mode: "balanced", cap: null, quality: 73.834466666667, transferred_mb: 129.75, rebuffer_ratio: 0.023965226153, startup_s: 1.090909090909, ended_at: 615.823105193815 },
  { clip: "animation", trace: "mobile", mode: "saver", cap: null, quality: 61.921533333333, transferred_mb: 63.675, rebuffer_ratio: 0.001736111111, startup_s: 1.090909090909, ended_at: 602.134387351779 },
  { clip: "animation", trace: "mobile", mode: "balanced", cap: 80.0, quality: 66.0326, transferred_mb: 79.35, rebuffer_ratio: 0.0, startup_s: 1.090909090909, ended_at: 601.090909090909 },
  { clip: "animation", trace: "home", mode: "live", cap: null, quality: 94.2318, transferred_mb: 416.025, rebuffer_ratio: 0.0, startup_s: 0.494117647059, ended_at: 600.494117647059 },
  { clip: "animation", trace: "home", mode: "balanced", cap: null, quality: 86.449266666667, transferred_mb: 219.9, rebuffer_ratio: 0.0, startup_s: 0.847058823529, ended_at: 600.847058823529 },
  { clip: "animation", trace: "home", mode: "saver", cap: null, quality: 71.736333333333, transferred_mb: 105.9, rebuffer_ratio: 0.0, startup_s: 0.282352941176, ended_at: 600.282352941176 },
  { clip: "animation", trace: "home", mode: "balanced", cap: 80.0, quality: 65.997466666667, transferred_mb: 79.725, rebuffer_ratio: 0.0, startup_s: 0.282352941176, ended_at: 600.282352941176 },
  { clip: "animation", trace: "evening", mode: "live", cap: null, quality: 73.410866666667, transferred_mb: 122.55, rebuffer_ratio: 0.0, startup_s: 0.571428571429, ended_at: 600.571428571429 },
  { clip: "animation", trace: "evening", mode: "balanced", cap: null, quality: 73.0442, transferred_mb: 119.175, rebuffer_ratio: 0.0, startup_s: 0.571428571429, ended_at: 600.571428571429 },
  { clip: "animation", trace: "evening", mode: "saver", cap: null, quality: 65.9448, transferred_mb: 78.9, rebuffer_ratio: 0.0, startup_s: 0.571428571429, ended_at: 600.571428571429 },
  { clip: "animation", trace: "evening", mode: "balanced", cap: 80.0, quality: 66.389466666667, transferred_mb: 79.8, rebuffer_ratio: 0.0, startup_s: 0.571428571429, ended_at: 600.571428571429 },
];

test("LAVA unit rules: cold start bounds, cliff downshift, complexity differentiation, data cap pacing", () => {
  assert.deepEqual(SEGMENT_SIZES_MB, [0.15, 0.375, 0.75, 1.5, 3.0]);

  const coldState = {
    segment_index: 0,
    complexity: 0.5,
    quality: [45, 58, 72, 85, 95],
    buffer_s: 0,
    recent_kbps: [],
    previous_level: null,
  };
  for (const mode of Object.keys(LAVA_MODES)) {
    const { selected_level: level, context } = decideLavaLevel(coldState, mode);
    assert.ok(level <= LAVA_MODES[mode].i_cold);
    assert.equal(context.cold_start_capped, true);
  }

  // Sudden 80% drop triggers cliff_active and conservative safe throughput
  const params = getLavaModeParams("balanced");
  const cliff = estimateSafeBandwidth([6000, 6000, 1200], params);
  assert.equal(cliff.cliff_active, true);
  assert.ok(cliff.c_safe_kbps < 1200);

  // Action vs calm complexity: utility increases with complexity
  assert.ok(concaveUtility(80, 0.9, params.alpha_c) > concaveUtility(80, 0.1, params.alpha_c));

  // Stall risk barrier increases sharply for unsafe rungs
  const safePen = bufferPenalty(0, 2.0, 2000, params);
  const riskyPen = bufferPenalty(4, 2.0, 2000, params);
  assert.ok(riskyPen.stall_penalty > safePen.stall_penalty * 5);

  // Tight data cap stays within budget even on high-speed home trace
  const cap = 60.0;
  const ctrl = createLavaController({
    mode: "balanced",
    dataCapMb: cap,
    totalSegments: clips.football.segments.length,
  });
  const play = simulate({
    clip: clips.football,
    trace: traces.home,
    policy: ctrl,
    options: { maxBuffer: MAX_BUFFER },
  });
  assert.ok(play.summary.transferred_mb <= cap + 1e-6);
  assert.equal(ctrl.explainAll().length, clips.football.segments.length);
});

test("LAVA validation rejects invalid mode, cap, totalSegments, or deviceMaxLevel", () => {
  assert.throws(() => getLavaModeParams("ultra"), /Unknown mode/);
  assert.throws(() => createLavaController({ dataCapMb: -5, totalSegments: 10 }), /positive finite/);
  assert.throws(() => createLavaController({ dataCapMb: 50 }), /totalSegments/);
  assert.throws(() => createLavaController({ deviceMaxLevel: 9 }), /deviceMaxLevel/);
});

test("LAVA matches Python reference across all 36 clip x trace x mode/cap combinations (MAX_BUFFER=12)", () => {
  for (const exp of PYTHON_PARITY_EXPECTATIONS) {
    const clip = clips[exp.clip];
    const trace = traces[exp.trace];
    const ctrl = createLavaController({
      mode: exp.mode,
      dataCapMb: exp.cap,
      totalSegments: clip.segments.length,
    });
    const run = simulate({
      clip,
      trace,
      policy: ctrl,
      options: { maxBuffer: MAX_BUFFER },
    });

    assert.ok(Math.abs(run.summary.quality - exp.quality) < 1e-10, `${exp.clip}/${exp.trace}/${exp.mode} quality`);
    assert.ok(Math.abs(run.summary.transferred_mb - exp.transferred_mb) < 1e-10, `${exp.clip}/${exp.trace}/${exp.mode} mb`);
    assert.ok(Math.abs(run.summary.rebuffer_ratio - exp.rebuffer_ratio) < 1e-10, `${exp.clip}/${exp.trace}/${exp.mode} rebuffer`);
    assert.ok(Math.abs(run.summary.startup_s - exp.startup_s) < 1e-10, `${exp.clip}/${exp.trace}/${exp.mode} startup`);
    assert.ok(Math.abs(run.ended_at - exp.ended_at) < 1e-10, `${exp.clip}/${exp.trace}/${exp.mode} ended_at`);
  }
});

test("LAVA explainStep outputs exact counterfactual schemas, reason codes, and rounded values", () => {
  const ctrl = createLavaController({
    mode: "balanced",
    dataCapMb: 80.0,
    totalSegments: clips.news.segments.length,
  });
  simulate({
    clip: clips.news,
    trace: traces.mobile,
    policy: ctrl,
    options: { maxBuffer: MAX_BUFFER },
  });
  const exps = ctrl.explainAll();
  assert.deepEqual(exps[0], {
    selected_level: 0,
    selected_bitrate_kbps: 300,
    reason_code: "VOLATILITY_HEADROOM",
    plain_english: "Chose 300 kbps instead of 750 kbps because network speed fluctuated abruptly; keeping a safety margin.",
    factors: {
      c_safe_kbps: 1875.0,
      cv: 0.5,
      buffer_s: 0.0,
      projected_post_dl_buffer_s: -0.64,
      complexity: 0.042,
      lam_mb: 0.161,
      mode: "balanced",
    },
    score_breakdown: {
      utility: 0.675,
      stall_penalty: 1.656,
      data_cost: 0.029,
      smoothness_penalty: 0.0,
      total: -1.011,
    },
    counterfactual: {
      vs_bitrate_kbps: 750,
      margin: 1.28,
      delta_raw_quality_pts: 9.2,
      delta_mb: 0.225,
      advantage_from_buffer: 1.282,
      advantage_from_data: 0.044,
      advantage_from_smoothness: 0.0,
      utility_forgone: 0.045,
    },
  });

  assert.equal(exps[5].reason_code, "DATA_BUDGET_PACING");
  assert.equal(
    exps[5].plain_english,
    "Chose 1500 kbps over 3000 kbps to save 0.75 MB now so high-action scenes stay sharp later."
  );

  // Verify OPTIMAL_QUALITY counterfactual=null when max level selected on fast home trace
  const fastCtrl = createLavaController({
    mode: "live",
    totalSegments: clips.football.segments.length,
  });
  simulate({
    clip: clips.football,
    trace: traces.home,
    policy: fastCtrl,
    options: { maxBuffer: MAX_BUFFER },
  });
  const fastExps = fastCtrl.explainAll();
  const optimalSeg = fastExps.find((e) => e.reason_code === "OPTIMAL_QUALITY");
  assert.ok(optimalSeg, "Expected at least one OPTIMAL_QUALITY decision on football/home");
  assert.equal(optimalSeg.selected_level, 4);
  assert.equal(optimalSeg.counterfactual, null);
  // Check standalone explainStep matches explainAll
  assert.deepEqual(explainStep(fastCtrl.history[0], "live"), fastExps[0]);
});
