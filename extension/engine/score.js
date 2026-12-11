/**
 * Summary metric calculations and formatting helpers.
 */
import { LEVELS, SECONDS } from "./policy.js";

/**
 * Round a finite number to `decimals` decimal places using exact IEEE-754
 * round-half-to-even (matches Python's built-in `round()`, unlike `Math.round()`).
 * @param {number} value
 * @param {number} [decimals=0]
 * @returns {number}
 */
export function roundHalfToEven(value, decimals = 0) {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new Error("Value to round must be finite.");
  }
  if (!Number.isInteger(decimals)) {
    throw new Error("decimals must be an integer.");
  }
  if (value === 0) {
    return 0;
  }
  const sign = value < 0 ? -1 : 1;
  const abs = Math.abs(value);

  const view = new DataView(new ArrayBuffer(8));
  view.setFloat64(0, abs);
  const bits = view.getBigUint64(0);
  const expBits = Number((bits >> 52n) & 0x7ffn);
  const frac = bits & ((1n << 52n) - 1n);
  const mant = expBits === 0 ? frac : (1n << 52n) | frac;
  const shift = expBits === 0 ? -1074 : expBits - 1023 - 52;

  let num = mant;
  let den = 1n;
  if (decimals >= 0) {
    num *= 10n ** BigInt(decimals);
  } else {
    den *= 10n ** BigInt(-decimals);
  }
  if (shift >= 0) {
    num <<= BigInt(shift);
  } else {
    den <<= BigInt(-shift);
  }

  const quotient = num / den;
  const twiceRemainder = (num % den) * 2n;
  let roundedAbs = quotient;
  if (twiceRemainder > den || (twiceRemainder === den && (quotient & 1n) === 1n)) {
    roundedAbs += 1n;
  }

  const scaled = Number(roundedAbs);
  const result = decimals >= 0
    ? (sign * scaled) / 10 ** decimals
    : sign * scaled * 10 ** -decimals;
  return result === 0 ? 0 : result;
}

/**
 * Compute full-precision summary metrics from a simulation run or step list.
 * Startup reports `playback_start` (when buffer reaches target), not segment 0 alone.
 *
 * @param {{ steps: readonly any[], playback_start?: number, startup?: number } | readonly any[]} playOrSteps
 * @returns {{
 *   quality: number,
 *   transferred_mb: number,
 *   quality_per_mb: number,
 *   rebuffer_ratio: number,
 *   startup_s: number,
 * }}
 */
export function summarize(playOrSteps) {
  const isArray = Array.isArray(playOrSteps);
  const steps = isArray ? playOrSteps : playOrSteps?.steps;
  if (!Array.isArray(steps) || steps.length === 0) {
    return {
      quality: 0,
      transferred_mb: 0,
      quality_per_mb: 0,
      rebuffer_ratio: 0,
      startup_s: 0,
    };
  }

  let qualitySum = 0;
  let kilobitsSum = 0;
  let stallSum = 0;
  for (let i = 0; i < steps.length; i += 1) {
    const step = steps[i];
    qualitySum += step.quality;
    kilobitsSum += step.kilobits;
    stallSum += step.stall_s;
  }

  const quality = qualitySum / steps.length;
  const transferredMb = kilobitsSum / 8000;
  const clipSeconds = steps.length * SECONDS;
  const startupS = isArray
    ? steps[0].finished_at
    : (playOrSteps.playback_start ?? playOrSteps.startup ?? steps[0].finished_at);

  return {
    quality,
    transferred_mb: transferredMb,
    quality_per_mb: quality / transferredMb,
    rebuffer_ratio: stallSum / (clipSeconds + stallSum),
    startup_s: startupS,
  };
}

/**
 * Compute extra replay metrics for summary cards: stall count, total stall time, quality switches.
 * @param {{ steps: readonly any[] } | readonly any[]} playOrSteps
 * @returns {{ stall_count: number, total_stall_s: number, quality_switches: number }}
 */
export function computePlaybackStats(playOrSteps) {
  const steps = Array.isArray(playOrSteps) ? playOrSteps : playOrSteps?.steps;
  if (!Array.isArray(steps) || steps.length === 0) {
    return { stall_count: 0, total_stall_s: 0, quality_switches: 0 };
  }
  let stallCount = 0;
  let totalStallS = 0;
  let qualitySwitches = 0;
  for (let i = 0; i < steps.length; i += 1) {
    if (steps[i].stall_s > 0) {
      stallCount += 1;
      totalStallS += steps[i].stall_s;
    }
    if (i > 0 && steps[i].level !== steps[i - 1].level) {
      qualitySwitches += 1;
    }
  }
  return {
    stall_count: stallCount,
    total_stall_s: totalStallS,
    quality_switches: qualitySwitches,
  };
}

/**
 * Sample playback state (buffer, stall, active download, playing segment) at cursor time `t`.
 * @param {{ steps: readonly any[], playback_start: number, ended_at: number }} run
 * @param {number} time
 */
export function samplePlaybackAt(run, time) {
  const steps = run?.steps ?? [];
  if (steps.length === 0) {
    return {
      phase: "empty",
      bufferS: 0,
      isStalling: false,
      activeStep: null,
      lastStep: null,
      playingStep: null,
      playbackTimeS: 0,
    };
  }

  const t = Math.max(0, Number.isFinite(time) ? time : 0);
  const activeStep = steps.find((s) => s.started_at <= t && t < s.finished_at) ?? null;
  let lastStep = null;
  for (let i = steps.length - 1; i >= 0; i -= 1) {
    if (steps[i].finished_at <= t) {
      lastStep = steps[i];
      break;
    }
  }

  let bufferS = 0;
  let isStalling = false;
  let phase = "playing";

  if (t < run.playback_start) {
    bufferS = lastStep ? lastStep.buffer_s : 0;
    phase = "buffering";
  } else if (t >= run.ended_at) {
    bufferS = 0;
    phase = "ended";
  } else if (activeStep) {
    const bufAtStart = activeStep.index === 0 ? 0 : steps[activeStep.index - 1].buffer_s;
    const dt = t - activeStep.started_at;
    if (dt <= bufAtStart) {
      bufferS = bufAtStart - dt;
    } else {
      bufferS = 0;
      isStalling = true;
      phase = "stalled";
    }
  } else {
    const refStep = lastStep ?? steps[steps.length - 1];
    bufferS = Math.max(0, refStep.buffer_s - (t - refStep.finished_at));
  }

  const downloadedS = lastStep ? (lastStep.index + 1) * SECONDS : 0;
  const playbackTimeS = phase === "ended"
    ? steps.length * SECONDS
    : Math.max(0, downloadedS - bufferS);
  const playIdx = Math.min(steps.length - 1, Math.floor(playbackTimeS / SECONDS));
  const playingStep = phase === "buffering" ? (activeStep ?? steps[0]) : steps[playIdx];

  return {
    phase,
    bufferS,
    isStalling,
    activeStep,
    lastStep,
    playingStep,
    playbackTimeS,
  };
}

/**
 * Format simulation steps to CSV with 6-decimal banker's rounding.
 * @param {string} clipName
 * @param {Array<{ name: string, steps: readonly any[] }>} policyRuns
 * @returns {string}
 */
export function formatStepsCsv(clipName, policyRuns) {
  const lines = [
    "clip,policy,segment,bitrate_kbps,proxy_quality,start_s,arrival_s,buffer_s,stall_s",
  ];
  for (const { name, steps } of policyRuns) {
    for (const step of steps) {
      lines.push(
        [
          clipName,
          name,
          step.index + 1,
          LEVELS[step.level],
          step.quality,
          roundHalfToEven(step.started_at, 6),
          roundHalfToEven(step.finished_at, 6),
          roundHalfToEven(step.buffer_s, 6),
          roundHalfToEven(step.stall_s, 6),
        ].join(",")
      );
    }
  }
  return lines.join("\n") + "\n";
}

function escapeCsvCell(value) {
  const str = String(value);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

/**
 * Format Compare matrix rows (every policy x clip x trace) to CSV.
 * @param {readonly {
 *   policyId: string,
 *   policyLabel: string,
 *   clip: string,
 *   trace: string,
 *   deviceId: string,
 *   qualitySource: string,
 *   quality: number,
 *   transferredMb: number,
 *   qualityPerMb: number,
 *   startupS: number,
 *   stallCount: number,
 *   totalStallS: number,
 *   rebufferRatio: number,
 *   qualitySwitches: number,
 * }[]} rows
 * @returns {string}
 */
export function formatCompareCsv(rows) {
  const header = [
    "policy",
    "clip",
    "trace",
    "device",
    "quality_source",
    "mean_quality",
    "data_used_mb",
    "quality_per_mb",
    "startup_delay_s",
    "stall_count",
    "total_stall_s",
    "rebuffer_pct",
    "quality_switches",
  ];
  const lines = [header.join(",")];
  for (const row of rows) {
    lines.push(
      [
        row.policyId,
        row.clip,
        row.trace,
        row.deviceId,
        row.qualitySource,
        roundHalfToEven(row.quality, 4),
        roundHalfToEven(row.transferredMb, 4),
        roundHalfToEven(row.qualityPerMb, 4),
        roundHalfToEven(row.startupS, 4),
        row.stallCount,
        roundHalfToEven(row.totalStallS, 4),
        roundHalfToEven(row.rebufferRatio * 100, 4),
        row.qualitySwitches,
      ]
        .map(escapeCsvCell)
        .join(",")
    );
  }
  return lines.join("\n") + "\n";
}
