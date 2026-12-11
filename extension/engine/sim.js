/**
 * Pure playback simulator and clip parser.
 * Mirrors reference clips.py and sim.py.
 */
import { LEVELS, SECONDS, baseline } from "./policy.js";
import { summarize } from "./score.js";
import { createTrace } from "./trace.js";

export { LEVELS, SECONDS };

/** Target initial buffer in seconds (2 segments). */
export const START_BUFFER = 8;

function assertNumberInRange(value, lo, hi, name) {
  if (typeof value !== "number" || !Number.isFinite(value) || value < lo || value > hi) {
    throw new Error(`${name} must be between ${lo} and ${hi}.`);
  }
  return value;
}

function normalizeSegment(item) {
  if (!item || typeof item !== "object" || Array.isArray(item) || !Array.isArray(item.quality)) {
    throw new Error("Each segment needs complexity and a quality list.");
  }
  const complexity = assertNumberInRange(item.complexity, 0, 1, "complexity");
  if (item.quality.length !== LEVELS.length) {
    throw new Error("Quality needs five values in bitrate order.");
  }
  const quality = item.quality.map((value) => assertNumberInRange(value, 0, 100, "quality"));
  for (let i = 1; i < quality.length; i += 1) {
    if (quality[i] < quality[i - 1]) {
      throw new Error("Quality needs five values in bitrate order.");
    }
  }
  return Object.freeze({
    complexity,
    quality: Object.freeze(quality),
  });
}

/**
 * Parse and validate a clips JSON string (mirrors reference clips.py:read_clips).
 * @param {string} jsonText
 * @returns {Record<string, { name: string, segments: readonly { complexity: number, quality: readonly number[] }[] }>}
 */
export function parseClips(jsonText) {
  if (typeof jsonText !== "string") {
    throw new Error("Clip JSON input must be a string.");
  }
  const clean = jsonText.replace(/^\uFEFF/, "");
  const raw = clean.trim() ? JSON.parse(clean) : {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error("Clip file needs named clips.");
  }
  const clips = {};
  for (const [name, rows] of Object.entries(raw)) {
    if (!name.trim() || !Array.isArray(rows)) {
      throw new Error("Every clip needs a name and a segment list.");
    }
    clips[name] = Object.freeze({
      name,
      segments: Object.freeze(rows.map(normalizeSegment)),
    });
  }
  return clips;
}

function normalizeClip(clip) {
  if (Array.isArray(clip)) {
    return { name: "clip", segments: clip.map(normalizeSegment) };
  }
  if (!clip || typeof clip !== "object" || !Array.isArray(clip.segments)) {
    throw new Error("Clip must be an object with a segments array.");
  }
  return {
    name: typeof clip.name === "string" && clip.name.trim() ? clip.name : "clip",
    segments: clip.segments.map(normalizeSegment),
  };
}

/**
 * Run a segment-by-segment playback simulation.
 * Matches reference sim.py:36-65 and score.py:17-25.
 *
 * @param {{
 *   clip: { name?: string, segments: readonly { complexity: number, quality: readonly number[] }[] },
 *   trace: import("./trace.js").Trace | { times: number[], rates: number[] } | Array<[number, number]>,
 *   policy?: (state: any) => number,
 *   options?: { startBuffer?: number },
 * }} params
 * @returns {{
 *   steps: Array<{
 *     index: number,
 *     level: number,
 *     quality: number,
 *     kilobits: number,
 *     started_at: number,
 *     finished_at: number,
 *     buffer_s: number,
 *     stall_s: number,
 *   }>,
 *   summary: ReturnType<typeof summarize>,
 *   startup: number,
 *   playback_start: number,
 *   ended_at: number,
 * }}
 */
export function simulate({ clip, trace, policy = baseline, options = {} } = {}) {
  const normalizedClip = normalizeClip(clip);
  if (!trace) {
    throw new Error("Trace is required for simulation.");
  }
  const traceObj = createTrace(trace);
  if (typeof policy !== "function") {
    throw new Error("Policy must be a chooseLevel(state) function.");
  }
  const startBuffer = options?.startBuffer ?? START_BUFFER;
  if (typeof startBuffer !== "number" || !Number.isFinite(startBuffer) || startBuffer < 0) {
    throw new Error("options.startBuffer must be a finite non-negative number.");
  }

  let now = 0.0;
  let buffer = 0.0;
  let startup = 0.0;
  let playbackStart = 0.0;
  let playing = false;
  const steps = [];
  const recent = [];
  const target = Math.min(startBuffer, normalizedClip.segments.length * SECONDS);

  for (let index = 0; index < normalizedClip.segments.length; index += 1) {
    const segment = normalizedClip.segments[index];
    const state = Object.freeze({
      segment_index: index,
      complexity: segment.complexity,
      quality: segment.quality,
      buffer_s: buffer,
      recent_kbps: Object.freeze(recent.slice(-3)),
      previous_level: steps.length > 0 ? steps[steps.length - 1].level : null,
    });

    const level = policy(state);
    if (!Number.isInteger(level) || level < 0 || level >= LEVELS.length) {
      throw new Error("Policy must return a valid level index.");
    }

    const size = LEVELS[level] * SECONDS;
    const arrival = traceObj.finish(now, size);
    const elapsed = arrival - now;
    if (!(elapsed > 0) || !Number.isFinite(elapsed)) {
      throw new Error(`Invalid download elapsed time (${elapsed}s) for segment ${index}.`);
    }
    recent.push(size / elapsed);

    let stall = 0.0;
    if (playing) {
      // 1x real-time playback drains 1 second of buffer per elapsed second.
      const spent = elapsed;
      stall = Math.max(0.0, spent - buffer);
      buffer = Math.max(0.0, buffer - spent);
    }
    buffer += SECONDS;

    if (!playing && buffer >= target) {
      playing = true;
      playbackStart = arrival;
    }
    startup = playbackStart;

    steps.push({
      index,
      level,
      quality: segment.quality[level],
      kilobits: size,
      started_at: now,
      finished_at: arrival,
      buffer_s: buffer,
      stall_s: stall,
    });
    now = arrival;
  }

  const endedAt = now + buffer;
  const summary = summarize({ steps, playback_start: playbackStart, startup: playbackStart });
  return {
    steps,
    summary,
    startup: playbackStart,
    playback_start: playbackStart,
    ended_at: endedAt,
  };
}
