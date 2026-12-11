import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { ADAPTIVE_CONFIG, LEVELS, adaptive, baseline, harmonicMean } from "../extension/engine/policy.js";
import { formatCompareCsv } from "../extension/engine/score.js";
import {
  DEVICE_PROFILES,
  buildCompareMatrix,
  parseClips,
  parseQualityTableCsv,
  resolveClipQuality,
  simulate,
} from "../extension/engine/sim.js";
import { createTrace, parseTrace } from "../extension/engine/trace.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const clips = parseClips(fs.readFileSync(path.join(ROOT, "extension", "data", "clips.json"), "utf8"));
const bundledTraces = {
  mobile: parseTrace(fs.readFileSync(path.join(ROOT, "extension", "data", "traces", "mobile.csv"), "utf8")),
  home: parseTrace(fs.readFileSync(path.join(ROOT, "extension", "data", "traces", "home.csv"), "utf8")),
  evening: parseTrace(fs.readFileSync(path.join(ROOT, "extension", "data", "traces", "evening.csv"), "utf8")),
};

test("adaptive policy uses ADAPTIVE_CONFIG thresholds, harmonic mean, buffer rules, step-up cap, and hold", () => {
  assert.equal(Object.isFrozen(ADAPTIVE_CONFIG), true);

  // Harmonic mean vs arithmetic mean on [1000, 8000, 8000]:
  // Harmonic = 3 / (1/1000 + 1/8000 + 1/8000) = 2400 kbps (0.75 * 2400 = 1800 -> level 2 = 1500 kbps)
  // Arithmetic = 5666.7 kbps (0.75 * 5666.7 = 4250 -> level 3 = 3000 kbps)
  assert.ok(Math.abs(harmonicMean([1000, 8000, 8000]) - 2400) < 1e-9);
  const dipInWindow = {
    segment_index: 5,
    complexity: 0.5,
    quality: [40, 50, 60, 70, 80],
    buffer_s: 8,
    recent_kbps: [1000, 8000, 8000],
    previous_level: 2,
  };
  assert.equal(baseline(dipInWindow), 3);
  assert.equal(adaptive(dipInWindow), 2);

  // Window size strictly uses last 3 samples (ignores earlier spikes/dips).
  const longHistory = {
    segment_index: 6,
    complexity: 0.5,
    quality: [40, 50, 60, 70, 80],
    buffer_s: 8,
    recent_kbps: [100, 8000, 8000, 8000], // last 3 are all 8000 -> 0.75 * 8000 = 6000 -> level 4
    previous_level: 3,
  };
  assert.equal(adaptive(longHistory), 4);

  // Critical buffer forces lowest level (0).
  assert.equal(
    adaptive({
      segment_index: 3,
      complexity: 0.5,
      quality: [40, 50, 60, 70, 80],
      buffer_s: ADAPTIVE_CONFIG.criticalBufferS,
      recent_kbps: [10000, 10000, 10000],
      previous_level: 4,
    }),
    0
  );

  // Low buffer (< lowBufferS) applies stricter safetyFactor (0.55 vs 0.75):
  // 0.55 * 4000 = 2200 -> level 2 (1500), whereas normal 0.75 * 4000 = 3000 -> level 3.
  assert.equal(
    adaptive({
      segment_index: 4,
      complexity: 0.5,
      quality: [40, 50, 60, 70, 80],
      buffer_s: 4,
      recent_kbps: [4000, 4000, 4000],
      previous_level: 3,
    }),
    2
  );
  assert.equal(
    adaptive({
      segment_index: 4,
      complexity: 0.5,
      quality: [40, 50, 60, 70, 80],
      buffer_s: 8,
      recent_kbps: [4000, 4000, 4000],
      previous_level: 3,
    }),
    3
  );

  // Step up at most 1 level per segment.
  assert.equal(
    adaptive({
      segment_index: 1,
      complexity: 0.5,
      quality: [40, 50, 60, 70, 80],
      buffer_s: 12,
      recent_kbps: [10000],
      previous_level: 0,
    }),
    1
  );

  // Hold quality through brief dips when buffer is healthy (>= healthyBufferS).
  assert.equal(
    adaptive({
      segment_index: 10,
      complexity: 0.5,
      quality: [40, 50, 60, 70, 80],
      buffer_s: ADAPTIVE_CONFIG.healthyBufferS,
      recent_kbps: [1000, 1000, 1000],
      previous_level: 3,
    }),
    3
  );

  // Custom config object overrides thresholds cleanly.
  const customCfg = { ...ADAPTIVE_CONFIG, criticalBufferS: 5, maxStepUp: 2 };
  assert.equal(
    adaptive(
      {
        segment_index: 2,
        complexity: 0.5,
        quality: [40, 50, 60, 70, 80],
        buffer_s: 5,
        recent_kbps: [9000, 9000, 9000],
        previous_level: 2,
      },
      customCfg
    ),
    0
  );
});

test("device profiles cap maximum selectable level in simulate()", () => {
  const fastTrace = createTrace([[0, 10000]]);
  const phoneRun = simulate({
    clip: clips.football,
    trace: fastTrace,
    policy: baseline,
    options: { maxLevel: DEVICE_PROFILES.phone.maxLevel },
  });
  const laptopRun = simulate({
    clip: clips.football,
    trace: fastTrace,
    policy: baseline,
    options: { maxLevel: DEVICE_PROFILES.laptop.maxLevel },
  });
  const tvRun = simulate({
    clip: clips.football,
    trace: fastTrace,
    policy: baseline,
    options: { maxLevel: DEVICE_PROFILES.tv.maxLevel },
  });

  assert.ok(phoneRun.steps.every((s) => s.level <= 2));
  assert.ok(laptopRun.steps.every((s) => s.level <= 3));
  assert.equal(Math.max(...tvRun.steps.map((s) => s.level)), 4);
  assert.ok(phoneRun.summary.transferred_mb < laptopRun.summary.transferred_mb);
  assert.ok(laptopRun.summary.transferred_mb < tvRun.summary.transferred_mb);
  assert.throws(
    () => simulate({ clip: clips.football, trace: fastTrace, options: { maxLevel: 9 } }),
    /maxLevel/
  );
});

test("VMAF CSV import labels 'imported VMAF' only when every segment x level is present, else 'proxy'", () => {
  // Build complete 150x5 table for football (using clip,level,vmaf without segment column)
  const completeRows = ["clip,level,vmaf"];
  for (let seg = 0; seg < clips.football.segments.length; seg += 1) {
    for (let lvl = 0; lvl < LEVELS.length; lvl += 1) {
      completeRows.push(`football,${lvl},${20 + lvl * 18}`);
    }
  }
  const completeTable = parseQualityTableCsv(completeRows.join("\n"));

  const fbResolved = resolveClipQuality(clips.football, completeTable);
  assert.equal(fbResolved.qualitySource, "imported VMAF");
  assert.deepEqual([...fbResolved.clip.segments[0].quality], [20, 38, 56, 74, 92]);

  // News was not in CSV -> must stay "proxy"
  const newsResolved = resolveClipQuality(clips.news, completeTable);
  assert.equal(newsResolved.qualitySource, "proxy");
  assert.equal(newsResolved.clip, clips.news);

  // Incomplete table (missing final row) -> must fall back to "proxy"
  const incompleteTable = parseQualityTableCsv(completeRows.slice(0, -1).join("\n"));
  const partialResolved = resolveClipQuality(clips.football, incompleteTable);
  assert.equal(partialResolved.qualitySource, "proxy");
  assert.equal(partialResolved.clip, clips.football);

  // Explicit 1-based segment column & bitrate level notation also supported
  const explicitRows = ["clip,segment,level,vmaf"];
  for (let seg = 1; seg <= clips.news.segments.length; seg += 1) {
    for (const bitrate of LEVELS) {
      explicitRows.push(`news,${seg},${bitrate},${bitrate === 6000 ? 99 : 60}`);
    }
  }
  const explicitTable = parseQualityTableCsv(explicitRows.join("\n"));
  const explicitResolved = resolveClipQuality(clips.news, explicitTable);
  assert.equal(explicitResolved.qualitySource, "imported VMAF");
  assert.equal(explicitResolved.clip.segments[149].quality[4], 99);

  // Invalid quality CSV errors
  assert.throws(() => parseQualityTableCsv(""), /empty/i);
  assert.throws(() => parseQualityTableCsv("clip,vmaf\nnews,50\n"), /clip, level, and vmaf/i);
  assert.throws(() => parseQualityTableCsv("clip,level,vmaf\nnews,0,105\n"), /0 and 100/i);
  assert.throws(() => parseQualityTableCsv("clip,level,vmaf\nnews,999,50\n"), /unknown level/i);
  assert.throws(
    () => parseQualityTableCsv("clip,segment,level,vmaf\nnews,1,0,50\nnews,1,0,60\n"),
    /Duplicate/i
  );
});

test("buildCompareMatrix and formatCompareCsv cover every policy x clip x trace", () => {
  const policies = [
    { id: "baseline", label: "Baseline", fn: baseline },
    { id: "adaptive", label: "Adaptive", fn: adaptive },
  ];
  const rows = buildCompareMatrix({
    clips,
    traces: bundledTraces,
    policies,
    deviceProfile: DEVICE_PROFILES.laptop,
  });

  // 2 policies x 3 clips x 3 traces = 18 rows
  assert.equal(rows.length, 18);
  for (const row of rows) {
    assert.equal(row.deviceId, "laptop");
    assert.equal(row.qualitySource, "proxy");
    assert.ok(Number.isFinite(row.quality));
    assert.ok(Number.isFinite(row.transferredMb));
    assert.ok(Number.isFinite(row.qualityPerMb));
    assert.ok(Number.isFinite(row.startupS));
    assert.ok(Number.isInteger(row.stallCount));
    assert.ok(Number.isInteger(row.qualitySwitches));
  }

  const csv = formatCompareCsv(rows);
  const lines = csv.trim().split("\n");
  assert.equal(lines.length, 19);
  assert.match(lines[0], /^policy,clip,trace,device,quality_source,mean_quality,data_used_mb/);
});
