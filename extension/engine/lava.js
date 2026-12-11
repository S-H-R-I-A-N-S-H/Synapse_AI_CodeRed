/**
 * LAVA OTT (Lyapunov-Aware Value-Adaptive) ABR Engine.
 * Pure ES module with zero UI/browser/network/extension host API dependencies.
 * Exact port of reference LAVA algorithm (policy.py).
 */
import { LEVELS, SECONDS } from "./policy.js";
import { roundHalfToEven } from "./score.js";

/** Segment sizes in decimal MB (bitrate_kbps * SECONDS / 8000). */
export const SEGMENT_SIZES_MB = Object.freeze(LEVELS.map((bitrate) => (bitrate * SECONDS) / 8000.0));

const LOG_ONE_PLUS_BETA = Math.log(1.0 + 4.0);

/**
 * Calibrated LAVA viewer modes.
 * @type {Readonly<Record<string, {
 *   name: string,
 *   b_target: number,
 *   b_crit: number,
 *   v_lyap: number,
 *   w_stall: number,
 *   w_drain: number,
 *   kappa_cv: number,
 *   eta_mode: number,
 *   w_up: number,
 *   w_down: number,
 *   hysteresis: number,
 *   alpha_c: number,
 *   i_cold: number,
 * }>>}
 */
export const LAVA_MODES = Object.freeze({
  live: Object.freeze({
    name: "live",
    b_target: 8.0,
    b_crit: 4.0,
    v_lyap: 1.2,
    w_stall: 3.5,
    w_drain: 0.40,
    kappa_cv: 0.65,
    eta_mode: 0.015,
    w_up: 0.045,
    w_down: 0.030,
    hysteresis: 0.015,
    alpha_c: 0.35,
    i_cold: 2,
  }),
  balanced: Object.freeze({
    name: "balanced",
    b_target: 10.0,
    b_crit: 3.5,
    v_lyap: 1.5,
    w_stall: 2.5,
    w_drain: 0.30,
    kappa_cv: 0.50,
    eta_mode: 0.035,
    w_up: 0.045,
    w_down: 0.025,
    hysteresis: 0.015,
    alpha_c: 0.55,
    i_cold: 2,
  }),
  saver: Object.freeze({
    name: "saver",
    b_target: 10.0,
    b_crit: 3.5,
    v_lyap: 1.5,
    w_stall: 2.2,
    w_drain: 0.25,
    kappa_cv: 0.55,
    eta_mode: 0.160,
    w_up: 0.055,
    w_down: 0.020,
    hysteresis: 0.020,
    alpha_c: 0.50,
    i_cold: 1,
  }),
});

/**
 * Return calibrated LAVA parameters for a viewer mode.
 * @param {string} mode
 */
export function getLavaModeParams(mode) {
  if (typeof mode !== "string" || !Object.prototype.hasOwnProperty.call(LAVA_MODES, mode)) {
    const valid = Object.keys(LAVA_MODES).join(", ");
    throw new Error(`Unknown mode '${mode}'; choose ${valid}.`);
  }
  return LAVA_MODES[mode];
}

/**
 * Estimate conservative safe bandwidth (kbps), coefficient of variation, and cliff state.
 * @param {readonly number[]} recentKbps
 * @param {ReturnType<typeof getLavaModeParams>} params
 * @returns {{ c_safe_kbps: number, cv: number, cliff_active: boolean }}
 */
export function estimateSafeBandwidth(recentKbps, params) {
  const recent = Array.isArray(recentKbps) ? recentKbps : [];
  const n = recent.length;
  if (n === 0) {
    return { c_safe_kbps: 1.25 * LEVELS[params.i_cold], cv: 0.50, cliff_active: false };
  }
  if (n === 1) {
    const x0 = Math.max(50.0, Number(recent[0]));
    return { c_safe_kbps: 0.78 * x0, cv: 0.35, cliff_active: false };
  }

  const samples = recent.slice(-3).map((rate) => Math.max(50.0, Number(rate)));
  const weights = samples.map((_, idx) => 1.5 ** idx);
  let weightSum = 0;
  let weightedInvSum = 0;
  let sampleSum = 0;
  for (let i = 0; i < samples.length; i += 1) {
    weightSum += weights[i];
    weightedInvSum += weights[i] / samples[i];
    sampleSum += samples[i];
  }
  let hRec = weightSum / weightedInvSum;
  const meanX = sampleSum / samples.length;
  let sqDiffSum = 0;
  for (let i = 0; i < samples.length; i += 1) {
    const d = samples[i] - meanX;
    sqDiffSum += d * d;
  }
  const varX = sqDiffSum / samples.length;
  const cv = Math.sqrt(varX) / Math.max(meanX, 1e-6);

  let priorSum = 0;
  for (let i = 0; i < samples.length - 1; i += 1) {
    priorSum += samples[i];
  }
  const priorMean = priorSum / (samples.length - 1);
  const cliffActive = samples[samples.length - 1] < 0.65 * priorMean;
  let phiCliff = 1.0;
  if (cliffActive) {
    hRec = Math.min(hRec, 0.85 * samples[samples.length - 1] + 0.15 * hRec);
    phiCliff = 0.90;
  }

  const lcb = Math.max(0.50, 1.0 - params.kappa_cv * Math.min(cv, 1.0));
  const cSafe = hRec * lcb * phiCliff;
  return { c_safe_kbps: cSafe, cv, cliff_active: cliffActive };
}

/**
 * Compute diminishing-returns perceptual utility scaled by scene complexity.
 * @param {number} qualityVal
 * @param {number} complexity
 * @param {number} alphaC
 * @returns {number}
 */
export function concaveUtility(qualityVal, complexity, alphaC) {
  const qNorm = Math.max(0.0, Math.min(100.0, Number(qualityVal))) / 100.0;
  const uConc = Math.log(1.0 + 4.0 * qNorm) / LOG_ONE_PLUS_BETA;
  const cClamped = Math.max(0.0, Math.min(1.0, Number(complexity)));
  return uConc * (1.0 - 0.40 * alphaC + alphaC * cClamped);
}

/**
 * Compute hybrid Lyapunov queue pressure plus quadratic critical-floor barrier.
 * @param {number} level
 * @param {number} bufferS
 * @param {number} cSafeKbps
 * @param {ReturnType<typeof getLavaModeParams>} params
 * @returns {{ stall_penalty: number, projected_post_dl_buffer_s: number }}
 */
export function bufferPenalty(level, bufferS, cSafeKbps, params) {
  const dHat = SECONDS * (LEVELS[level] / Math.max(cSafeKbps, 1.0));
  const bNext = bufferS - dHat;
  const stall = Math.max(0.0, dHat - bufferS);
  const gT = Math.max(0.0, (params.b_target - bufferS) / params.b_target);
  const crit = Math.max(0.0, (params.b_crit - bNext) / params.b_crit);
  const delta = Math.max(0.0, dHat / SECONDS - 1.0);

  const pBuf =
    params.w_stall * (0.35 * crit * crit + stall / SECONDS) +
    (gT / params.v_lyap) * (dHat / SECONDS) * params.w_drain +
    delta * (0.15 + 0.65 * gT);
  return { stall_penalty: pBuf, projected_post_dl_buffer_s: bNext };
}

/**
 * Compute JND-normalized switching friction with emergency downshift waiver.
 * @param {number} level
 * @param {number | null | undefined} prevLevel
 * @param {readonly number[]} quality
 * @param {number} bufferS
 * @param {number} cSafeKbps
 * @param {ReturnType<typeof getLavaModeParams>} params
 * @returns {number}
 */
export function smoothnessPenalty(level, prevLevel, quality, bufferS, cSafeKbps, params) {
  if (prevLevel === null || prevLevel === undefined || level === prevLevel) {
    return 0.0;
  }
  const mStep =
    0.5 * (Math.abs(quality[level] - quality[prevLevel]) / 25.0) +
    0.5 * Math.abs(level - prevLevel);
  if (level > prevLevel) {
    return params.w_up * mStep + params.hysteresis;
  }

  const dHatPrev = SECONDS * (LEVELS[prevLevel] / Math.max(cSafeKbps, 1.0));
  const bNextPrev = bufferS - dHatPrev;
  const epsEmerg = bNextPrev > params.b_crit ? 1.0 : Math.max(0.0, bNextPrev / params.b_crit);
  return params.w_down * mStep * epsEmerg;
}

/**
 * Score a single candidate bitrate rung in LAVA's additive QoE currency.
 * @param {number} level
 * @param {any} state
 * @param {ReturnType<typeof getLavaModeParams>} params
 * @param {number} cSafeKbps
 * @param {number} lamMb
 */
export function scoreRung(level, state, params, cSafeKbps, lamMb) {
  const utility = concaveUtility(state.quality[level], state.complexity, params.alpha_c);
  const { stall_penalty: pBuf, projected_post_dl_buffer_s: bNext } = bufferPenalty(
    level,
    state.buffer_s,
    cSafeKbps,
    params
  );
  const dataCost = (params.eta_mode + lamMb) * SEGMENT_SIZES_MB[level];
  const pSmooth = smoothnessPenalty(
    level,
    state.previous_level,
    state.quality,
    state.buffer_s,
    cSafeKbps,
    params
  );
  const total = utility - pBuf - dataCost - pSmooth;
  return {
    level,
    utility,
    stall_penalty: pBuf,
    data_cost: dataCost,
    smoothness_penalty: pSmooth,
    total,
    projected_post_dl_buffer_s: bNext,
  };
}

/**
 * Select optimal feasible bitrate rung and return full scoring context.
 * @param {any} state
 * @param {string} [mode="balanced"]
 * @param {number} [lamMb=0]
 * @param {number} [maxAllowedLevel=4]
 * @returns {{ selected_level: number, context: any }}
 */
export function decideLavaLevel(
  state,
  mode = "balanced",
  lamMb = 0.0,
  maxAllowedLevel = LEVELS.length - 1
) {
  const params = getLavaModeParams(mode);
  const { c_safe_kbps: cSafeKbps, cv, cliff_active: cliffActive } = estimateSafeBandwidth(
    state?.recent_kbps,
    params
  );

  const coldStartCapped = !Array.isArray(state?.recent_kbps) || state.recent_kbps.length === 0;
  let upperBound = Math.min(maxAllowedLevel, coldStartCapped ? params.i_cold : LEVELS.length - 1);
  upperBound = Math.max(0, upperBound);

  const feasibleLevels = [];
  for (let i = 0; i <= upperBound; i += 1) {
    feasibleLevels.push(i);
  }

  const scores = {};
  for (let idx = 0; idx < LEVELS.length; idx += 1) {
    scores[idx] = scoreRung(idx, state, params, cSafeKbps, lamMb);
  }

  let bestLevel = feasibleLevels[0];
  let bestTotal = scores[bestLevel].total;
  for (let i = 1; i < feasibleLevels.length; i += 1) {
    const idx = feasibleLevels[i];
    if (scores[idx].total > bestTotal) {
      bestTotal = scores[idx].total;
      bestLevel = idx;
    }
  }

  return {
    selected_level: bestLevel,
    context: {
      selected_level: bestLevel,
      c_safe_kbps: cSafeKbps,
      cv,
      cliff_active: cliffActive,
      cold_start_capped: coldStartCapped,
      feasible_levels: Object.freeze(feasibleLevels),
      scores,
    },
  };
}

function classifyReason(record, cfLevel, advBuf, advData, advSmooth, deltaU, deltaRawQ) {
  const ctx = record.context;
  if (!ctx.feasible_levels.includes(cfLevel)) {
    if (cfLevel > record.budget_max_level) {
      return "DATA_BUDGET_CAP_MASK";
    }
    return "COLD_START_GUARD";
  }

  if (advBuf >= advData && advBuf >= advSmooth && advBuf > 0.0) {
    if (ctx.cv > 0.30 || ctx.cliff_active) {
      return "VOLATILITY_HEADROOM";
    }
    return "STALL_RISK_GUARD";
  }

  if (record.lam_mb > 0.0 && advData >= advSmooth && advData > 0.0) {
    return "DATA_BUDGET_PACING";
  }

  if (advData + advSmooth > Math.abs(deltaU) && advBuf <= 0.02 && deltaRawQ <= 5.0) {
    return "MARGINAL_UTILITY_CAP";
  }

  if (advSmooth >= advData && advSmooth > 0.0) {
    return "SMOOTHNESS_HOLD";
  }

  return "MARGINAL_UTILITY_CAP";
}

function formatPlainEnglish(reasonCode, selKbps, cfKbps, deltaRawQ, deltaMb, record) {
  const buf = roundHalfToEven(record.state.buffer_s, 1).toFixed(1);
  if (reasonCode === "OPTIMAL_QUALITY") {
    return `Selected maximum ${selKbps} kbps: network speed, ${buf}s buffer, and budget support top quality.`;
  }
  if (reasonCode === "COLD_START_GUARD") {
    return `Started conservatively at ${selKbps} kbps (holding below ${cfKbps} kbps) until network speed is measured.`;
  }
  if (reasonCode === "DATA_BUDGET_CAP_MASK") {
    return `Capped at ${selKbps} kbps instead of ${cfKbps} kbps to reserve enough data for remaining segments.`;
  }
  if (reasonCode === "DATA_BUDGET_PACING") {
    const savedMb = roundHalfToEven(Math.abs(deltaMb), 2).toFixed(2);
    return `Chose ${selKbps} kbps over ${cfKbps} kbps to save ${savedMb} MB now so high-action scenes stay sharp later.`;
  }
  if (reasonCode === "VOLATILITY_HEADROOM") {
    return `Chose ${selKbps} kbps instead of ${cfKbps} kbps because network speed fluctuated abruptly; keeping a safety margin.`;
  }
  if (reasonCode === "STALL_RISK_GUARD") {
    return `Chose ${selKbps} kbps instead of ${cfKbps} kbps to protect the ${buf}s buffer and prevent rebuffering.`;
  }
  if (reasonCode === "SMOOTHNESS_HOLD") {
    return `Held ${selKbps} kbps instead of switching to ${cfKbps} kbps to avoid distracting quality jumps.`;
  }
  const qStr = roundHalfToEven(deltaRawQ, 1).toFixed(1);
  const mbStr = roundHalfToEven(Math.abs(deltaMb), 2).toFixed(2);
  return `Kept ${selKbps} kbps instead of ${cfKbps} kbps: this scene only gains +${qStr} quality points for ${mbStr} MB extra data.`;
}

/**
 * Build exact counterfactual explainability JSON for a single segment decision.
 * @param {any} record
 * @param {string} [mode="balanced"]
 */
export function explainStep(record, mode = "balanced") {
  const ctx = record.context;
  const state = record.state;
  const sel = ctx.selected_level;
  const selKbps = LEVELS[sel];
  const sSel = ctx.scores[sel];

  const prev = state.previous_level;
  let cfLevel = null;
  if (prev !== null && prev !== undefined && sel < prev) {
    cfLevel = prev;
  } else if (sel < LEVELS.length - 1) {
    cfLevel = sel + 1;
  }

  let reasonCode;
  let plainEnglish;
  let counterfactual;

  if (cfLevel === null) {
    reasonCode = "OPTIMAL_QUALITY";
    plainEnglish = formatPlainEnglish(reasonCode, selKbps, null, 0.0, 0.0, record);
    counterfactual = null;
  } else {
    const sCf = ctx.scores[cfLevel];
    const margin = sSel.total - sCf.total;
    const deltaU = sSel.utility - sCf.utility;
    const advBuf = sCf.stall_penalty - sSel.stall_penalty;
    const advData = sCf.data_cost - sSel.data_cost;
    const advSmooth = sCf.smoothness_penalty - sSel.smoothness_penalty;
    const deltaRawQ = state.quality[cfLevel] - state.quality[sel];
    const deltaMb = SEGMENT_SIZES_MB[cfLevel] - SEGMENT_SIZES_MB[sel];

    reasonCode = classifyReason(record, cfLevel, advBuf, advData, advSmooth, deltaU, deltaRawQ);
    plainEnglish = formatPlainEnglish(reasonCode, selKbps, LEVELS[cfLevel], deltaRawQ, deltaMb, record);
    counterfactual = {
      vs_bitrate_kbps: LEVELS[cfLevel],
      margin: roundHalfToEven(margin, 3),
      delta_raw_quality_pts: roundHalfToEven(deltaRawQ, 2),
      delta_mb: roundHalfToEven(deltaMb, 3),
      advantage_from_buffer: roundHalfToEven(advBuf, 3),
      advantage_from_data: roundHalfToEven(advData, 3),
      advantage_from_smoothness: roundHalfToEven(advSmooth, 3),
      utility_forgone: roundHalfToEven(Math.abs(deltaU), 3),
    };
  }

  return {
    selected_level: sel,
    selected_bitrate_kbps: selKbps,
    reason_code: reasonCode,
    plain_english: plainEnglish,
    factors: {
      c_safe_kbps: roundHalfToEven(ctx.c_safe_kbps, 1),
      cv: roundHalfToEven(ctx.cv, 3),
      buffer_s: roundHalfToEven(state.buffer_s, 2),
      projected_post_dl_buffer_s: roundHalfToEven(sSel.projected_post_dl_buffer_s, 2),
      complexity: roundHalfToEven(state.complexity, 3),
      lam_mb: roundHalfToEven(record.lam_mb, 3),
      mode,
    },
    score_breakdown: {
      utility: roundHalfToEven(sSel.utility, 3),
      stall_penalty: roundHalfToEven(sSel.stall_penalty, 3),
      data_cost: roundHalfToEven(sSel.data_cost, 3),
      smoothness_penalty: roundHalfToEven(sSel.smoothness_penalty, 3),
      total: roundHalfToEven(sSel.total, 3),
    },
    counterfactual,
  };
}

/**
 * Stateful LAVA session controller supporting viewer modes, MB data-cap pacing,
 * optional device maxLevel ceiling, and per-segment counterfactual explanations.
 *
 * @param {{
 *   mode?: string,
 *   dataCapMb?: number | null,
 *   totalSegments?: number | null,
 *   deviceMaxLevel?: number,
 * }} [config]
 */
export function createLavaController({
  mode = "balanced",
  dataCapMb = null,
  totalSegments = null,
  deviceMaxLevel = LEVELS.length - 1,
} = {}) {
  const params = getLavaModeParams(mode);
  const resolvedMode = params.name;

  if (!Number.isInteger(deviceMaxLevel) || deviceMaxLevel < 0 || deviceMaxLevel >= LEVELS.length) {
    throw new Error("deviceMaxLevel must be an integer between 0 and 4.");
  }

  let capMb = null;
  let totSegs = totalSegments ?? null;
  let remainingMb = null;
  let lamMb = 0.0;

  if (dataCapMb !== null && dataCapMb !== undefined) {
    if (typeof dataCapMb !== "number" || !Number.isFinite(dataCapMb) || dataCapMb <= 0) {
      throw new Error("dataCapMb must be a positive finite number.");
    }
    if (totSegs === null || totSegs === undefined || !Number.isInteger(totSegs) || totSegs < 1) {
      throw new Error("totalSegments >= 1 is required when dataCapMb is set.");
    }
    capMb = Number(dataCapMb);
    remainingMb = Number(dataCapMb);
    const avgAllowance = remainingMb / totSegs;
    lamMb = Math.max(0.0, 0.25 * (1.0 - avgAllowance / 1.5));
  }

  const history = [];

  function budgetMaxLevel(segmentIndex) {
    if (remainingMb === null || totSegs === null) {
      return LEVELS.length - 1;
    }
    const nRem = Math.max(1, totSegs - segmentIndex);
    const maxSegMb = Math.max(
      SEGMENT_SIZES_MB[0],
      remainingMb - (nRem - 1) * SEGMENT_SIZES_MB[0]
    );
    let allowed = 0;
    for (let idx = 0; idx < SEGMENT_SIZES_MB.length; idx += 1) {
      if (SEGMENT_SIZES_MB[idx] <= maxSegMb + 1e-9) {
        allowed = idx;
      }
    }
    return allowed;
  }

  function policy(state) {
    const budgetMax = budgetMaxLevel(state.segment_index);
    const maxAllowed = Math.min(deviceMaxLevel, budgetMax);
    const { selected_level: level, context: ctx } = decideLavaLevel(
      state,
      resolvedMode,
      lamMb,
      maxAllowed
    );

    history.push({
      state,
      context: ctx,
      lam_mb: lamMb,
      budget_max_level: maxAllowed,
    });

    if (remainingMb !== null && totSegs !== null) {
      const chosenMb = SEGMENT_SIZES_MB[level];
      const nRem = Math.max(1, totSegs - state.segment_index);
      if (nRem > 1) {
        const bBarRem = Math.max(
          SEGMENT_SIZES_MB[0],
          (remainingMb - chosenMb) / (nRem - 1)
        );
        const grad = (chosenMb - bBarRem) / Math.max(bBarRem, 0.15);
        lamMb = Math.min(5.0, Math.max(0.0, lamMb + 0.12 * grad));
      }
      remainingMb = Math.max(0.0, remainingMb - chosenMb);
    }

    return level;
  }

  policy.mode = resolvedMode;
  policy.params = params;
  policy.dataCapMb = capMb;
  policy.totalSegments = totSegs;
  policy.history = history;
  policy.getRemainingMb = () => remainingMb;
  policy.getLamMb = () => lamMb;
  policy.explainAll = () => history.map((rec) => explainStep(rec, resolvedMode));

  return policy;
}
