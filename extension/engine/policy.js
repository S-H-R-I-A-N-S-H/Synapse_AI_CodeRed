/**
 * Streaming bitrate ladder, segment duration, and ABR policies.
 */

/** Available bitrate levels in decimal kbps. */
export const LEVELS = Object.freeze([300, 750, 1500, 3000, 6000]);

/** Fixed segment playback duration in seconds. */
export const SECONDS = 4;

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
 * Buffer-, trend-, and complexity-aware adaptive streaming policy.
 * - Guards continuity during low buffer or falling throughput.
 * - Invests headroom on high-complexity / high-gain segments when buffer is healthy.
 * - Conserves data on low-complexity segments with diminishing marginal quality gains.
 *
 * @param {Parameters<typeof baseline>[0]} state
 * @returns {number}
 */
export function chooseLevel(state) {
  if (!state || !Array.isArray(state.recent_kbps) || state.recent_kbps.length === 0) {
    return 0;
  }

  const estimates = state.recent_kbps.slice(-3);
  let total = 0;
  for (let i = 0; i < estimates.length; i += 1) {
    total += estimates[i];
  }
  const meanKbps = total / estimates.length;
  const latestKbps = estimates[estimates.length - 1];
  const prevKbps = estimates.length >= 2 ? estimates[estimates.length - 2] : latestKbps;

  // React faster when bandwidth is dropping; avoid overreacting to single spikes.
  const effectiveKbps = latestKbps < prevKbps ? Math.min(meanKbps, latestKbps) : meanKbps;

  const buffer = state.buffer_s ?? 0;
  let safetyFactor = 0.72;
  if (buffer < 2) {
    return 0;
  } else if (buffer < 4) {
    safetyFactor = 0.55;
  } else if (buffer < 8) {
    safetyFactor = 0.68;
  } else if (buffer >= 16) {
    safetyFactor = 0.85;
  } else if (buffer >= 12) {
    safetyFactor = 0.80;
  }

  let level = highestFeasibleLevel(safetyFactor * effectiveKbps);

  // Smooth step-ups when buffer cushion is modest.
  if (state.previous_level !== null && state.previous_level !== undefined) {
    const maxStepUp = buffer >= 12 ? 2 : 1;
    level = Math.min(level, state.previous_level + maxStepUp);
  }

  const quality = state.quality;
  const complexity = state.complexity ?? 0.5;

  // Spend extra headroom on high-motion/high-gain segments when buffer is healthy.
  if (
    Array.isArray(quality) &&
    level + 1 < LEVELS.length &&
    buffer >= 12 &&
    complexity >= 0.6 &&
    quality[level + 1] - quality[level] >= 8 &&
    LEVELS[level + 1] <= 0.92 * effectiveKbps
  ) {
    level += 1;
  }

  // Save data on low-complexity segments where stepping up adds little proxy quality.
  if (
    Array.isArray(quality) &&
    level > 2 &&
    complexity <= 0.25 &&
    quality[level] - quality[level - 1] < 5
  ) {
    level -= 1;
  }

  return Math.max(0, Math.min(LEVELS.length - 1, level));
}
