/**
 * Streaming bitrate ladder, segment duration, and ABR policies.
 */

/** Available bitrate levels in decimal kbps. */
export const LEVELS = Object.freeze([300, 750, 1500, 3000, 6000]);

/** Fixed segment playback duration in seconds. */
export const SECONDS = 4;

/** Thresholds and tuning parameters for the `adaptive` policy. */
export const ADAPTIVE_CONFIG = Object.freeze({
  windowSize: 3,
  criticalBufferS: 2,
  lowBufferS: 6,
  healthyBufferS: 12,
  lowSafetyFactor: 0.55,
  normalSafetyFactor: 0.75,
  healthySafetyFactor: 0.85,
  maxStepUp: 1,
});

function highestFeasibleLevel(budgetKbps) {
  let chosen = 0;
  for (let index = 0; index < LEVELS.length; index += 1) {
    if (LEVELS[index] <= budgetKbps) {
      chosen = index;
    }
  }
  return chosen;
}

/**
 * Compute harmonic mean of positive numbers. Returns 0 if empty or non-positive.
 * @param {readonly number[]} values
 * @returns {number}
 */
export function harmonicMean(values) {
  if (!Array.isArray(values) || values.length === 0) {
    return 0;
  }
  let reciprocalSum = 0;
  for (let i = 0; i < values.length; i += 1) {
    const v = values[i];
    if (typeof v !== "number" || !Number.isFinite(v) || v <= 0) {
      return 0;
    }
    reciprocalSum += 1 / v;
  }
  return values.length / reciprocalSum;
}

/**
 * Baseline throughput-based policy (exact port of reference policy.py:16-22).
 * Uses 75% of the arithmetic mean of up to the last 3 throughput samples.
 *
 * @param {{
 *   segment_index: number,
 *   complexity: number,
 *   quality: readonly number[],
 *   buffer_s: number,
 *   recent_kbps: readonly number[],
 *   previous_level: number | null,
 * }} state
 * @returns {number}
 */
export function baseline(state) {
  if (!state || !Array.isArray(state.recent_kbps) || state.recent_kbps.length === 0) {
    return 0;
  }
  const estimates = state.recent_kbps.slice(-3);
  let total = 0;
  for (let i = 0; i < estimates.length; i += 1) {
    total += estimates[i];
  }
  const budget = (0.75 * total) / estimates.length;
  return highestFeasibleLevel(budget);
}

/**
 * Adaptive ABR policy using only past measurements:
 * - Harmonic mean of the last 3 measured segment throughputs.
 * - Lowest level when buffer is critical (<= criticalBufferS).
 * - Stricter safety factor when buffer is low (< lowBufferS).
 * - Holds previous level through brief dips when buffer is healthy (>= healthyBufferS).
 * - Steps up at most one level per segment.
 *
 * @param {Parameters<typeof baseline>[0]} state
 * @param {typeof ADAPTIVE_CONFIG} [config=ADAPTIVE_CONFIG]
 * @returns {number}
 */
export function adaptive(state, config = ADAPTIVE_CONFIG) {
  if (!state || !Array.isArray(state.recent_kbps) || state.recent_kbps.length === 0) {
    return 0;
  }

  const buffer = typeof state.buffer_s === "number" && Number.isFinite(state.buffer_s)
    ? state.buffer_s
    : 0;

  if (buffer <= config.criticalBufferS) {
    return 0;
  }

  const estimates = state.recent_kbps.slice(-config.windowSize);
  const hMean = harmonicMean(estimates);

  let safetyFactor = config.normalSafetyFactor;
  if (buffer < config.lowBufferS) {
    safetyFactor = config.lowSafetyFactor;
  } else if (buffer >= config.healthyBufferS) {
    safetyFactor = config.healthySafetyFactor;
  }

  let level = highestFeasibleLevel(safetyFactor * hMean);

  const prev = state.previous_level;
  if (prev !== null && prev !== undefined) {
    // Hold quality through brief throughput dips when buffer cushion is healthy.
    if (buffer >= config.healthyBufferS && level < prev) {
      level = prev;
    }
    // Step up at most one level per segment.
    level = Math.min(level, prev + config.maxStepUp);
  }

  return Math.max(0, Math.min(LEVELS.length - 1, level));
}

/**
 * Candidate policy entrypoint (delegates to adaptive).
 * @param {Parameters<typeof baseline>[0]} state
 * @returns {number}
 */
export function chooseLevel(state) {
  return adaptive(state);
}
