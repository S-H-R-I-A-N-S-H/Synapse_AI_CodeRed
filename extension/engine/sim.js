/**
 * Pure playback simulator, device profiles, clip parser, and VMAF table import.
 */
import { LEVELS, SECONDS, baseline } from "./policy.js";
import { computePlaybackStats, summarize } from "./score.js";
import { createTrace } from "./trace.js";

export { LEVELS, SECONDS };

/** Target initial buffer in seconds (2 segments). */
export const START_BUFFER = 8;

/** Maximum buffer depth before pacing waits (seconds), matching reference sim.py. */
export const MAX_BUFFER = 12.0;

/** Assumed device bitrate caps (modeling assumptions, not measured device limits). */
export const DEVICE_PROFILES = Object.freeze({
  phone: Object.freeze({ id: "phone", label: "Phone (cap 1500 kbps)", maxLevel: 2 }),
  laptop: Object.freeze({ id: "laptop", label: "Laptop (cap 3000 kbps)", maxLevel: 3 }),
  tv: Object.freeze({ id: "tv", label: "TV (cap 6000 kbps)", maxLevel: 4 }),
});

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

function parseQualityCsvRow(line, lineNumber) {
  const fields = [];
  let current = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          current += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        current += ch;
      }
    } else if (ch === '"') {
      if (current.length > 0) {
        throw new Error(`Malformed CSV quote on quality line ${lineNumber}.`);
      }
      inQuotes = true;
    } else if (ch === ",") {
      fields.push(current);
      current = "";
    } else {
      current += ch;
    }
  }
  if (inQuotes) {
    throw new Error(`Unterminated CSV quote on quality line ${lineNumber}.`);
  }
  fields.push(current);
  return fields;
}

function resolveLevelIndex(rawLevel, lineNumber) {
  if (typeof rawLevel !== "string" || rawLevel.trim() === "") {
    throw new Error(`Quality line ${lineNumber} needs a valid level (0-4 or bitrate kbps).`);
  }
  const num = Number(rawLevel);
  if (!Number.isInteger(num)) {
    throw new Error(`Quality line ${lineNumber} needs an integer level (0-4 or bitrate kbps).`);
  }
  if (num >= 0 && num < LEVELS.length) {
    return num;
  }
  const bitrateIdx = LEVELS.indexOf(num);
  if (bitrateIdx !== -1) {
    return bitrateIdx;
  }
  throw new Error(`Quality line ${lineNumber} has unknown level "${rawLevel}".`);
}

/**
 * Parse an imported VMAF quality CSV (`clip,level,vmaf` with optional `segment` column).
 * Returns a map: `clipName -> Map<segmentIndex, Map<levelIndex, vmafScore>>` (or sequential arrays
 * keyed by `hasExplicitSegment`).
 *
 * @param {string} csvText
 */
export function parseQualityTableCsv(csvText) {
  if (typeof csvText !== "string") {
    throw new Error("Quality CSV input must be a string.");
  }
  const clean = csvText.replace(/^\uFEFF/, "");
  if (clean.trim() === "") {
    throw new Error("Quality CSV is empty.");
  }
  const rawLines = clean.split(/\r?\n/);
  if (rawLines.length > 0 && rawLines[rawLines.length - 1] === "") {
    rawLines.pop();
  }
  if (rawLines.length < 2) {
    throw new Error("Quality CSV needs a header and at least one data row.");
  }

  const header = parseQualityCsvRow(rawLines[0], 1).map((h) => h.trim().toLowerCase());
  const clipIdx = header.indexOf("clip");
  const levelIdx = header.indexOf("level");
  const vmafIdx = header.indexOf("vmaf");
  const segIdx = header.indexOf("segment");
  if (clipIdx === -1 || levelIdx === -1 || vmafIdx === -1) {
    throw new Error("Quality CSV needs clip, level, and vmaf columns.");
  }

  const hasSegmentCol = segIdx !== -1;
  const minCols = Math.max(clipIdx, levelIdx, vmafIdx, segIdx) + 1;
  const entries = new Map();
  let minExplicitSeg = Infinity;

  const parsedRows = [];
  for (let i = 1; i < rawLines.length; i += 1) {
    const lineNum = i + 1;
    const cols = parseQualityCsvRow(rawLines[i], lineNum);
    if (cols.length < minCols) {
      throw new Error(`Quality line ${lineNum} is missing required columns.`);
    }
    const clipName = cols[clipIdx].trim();
    if (!clipName) {
      throw new Error(`Quality line ${lineNum} needs a non-empty clip name.`);
    }
    const level = resolveLevelIndex(cols[levelIdx], lineNum);
    const rawVmaf = cols[vmafIdx];
    if (rawVmaf.trim() === "") {
      throw new Error(`Quality line ${lineNum} needs a numeric vmaf value.`);
    }
    const vmaf = Number(rawVmaf);
    if (!Number.isFinite(vmaf) || vmaf < 0 || vmaf > 100) {
      throw new Error(`Quality line ${lineNum} vmaf must be between 0 and 100.`);
    }

    let segment = null;
    if (hasSegmentCol) {
      const rawSeg = cols[segIdx];
      if (rawSeg.trim() === "") {
        throw new Error(`Quality line ${lineNum} needs an integer segment index.`);
      }
      const segNum = Number(rawSeg);
      if (!Number.isInteger(segNum) || segNum < 0) {
        throw new Error(`Quality line ${lineNum} segment must be a non-negative integer.`);
      }
      minExplicitSeg = Math.min(minExplicitSeg, segNum);
      segment = segNum;
    }

    parsedRows.push({ clipName, segment, level, vmaf, lineNum });
  }

  // Detect 1-based vs 0-based segment column uniformly.
  const oneBased = hasSegmentCol && minExplicitSeg === 1;
  const seqCounters = new Map();

  for (const row of parsedRows) {
    let segIndex = row.segment;
    if (hasSegmentCol) {
      segIndex = oneBased ? row.segment - 1 : row.segment;
    } else {
      const seqKey = `${row.clipName}\0${row.level}`;
      segIndex = seqCounters.get(seqKey) ?? 0;
      seqCounters.set(seqKey, segIndex + 1);
    }

    if (!entries.has(row.clipName)) {
      entries.set(row.clipName, new Map());
    }
    const clipMap = entries.get(row.clipName);
    if (!clipMap.has(segIndex)) {
      clipMap.set(segIndex, new Map());
    }
    const segMap = clipMap.get(segIndex);
    if (segMap.has(row.level)) {
      throw new Error(
        `Duplicate quality entry on line ${row.lineNum} for clip "${row.clipName}" segment ${segIndex} level ${row.level}.`
      );
    }
    segMap.set(row.level, row.vmaf);
  }

  return entries;
}

/**
 * Apply an imported VMAF table to a clip if and only if EVERY (segment, level)
 * value needed for that clip is present. Otherwise returns the original proxy clip.
 *
 * @param {{ name: string, segments: readonly { complexity: number, quality: readonly number[] }[] }} clip
 * @param {Map<string, Map<number, Map<number, number>>> | null} qualityTable
 * @returns {{ clip: typeof clip, qualitySource: "imported VMAF" | "proxy" }}
 */
export function resolveClipQuality(clip, qualityTable) {
  if (!qualityTable || !(qualityTable instanceof Map) || clip.segments.length === 0) {
    return { clip, qualitySource: "proxy" };
  }
  const clipMap = qualityTable.get(clip.name);
  if (!clipMap) {
    return { clip, qualitySource: "proxy" };
  }

  const nextSegments = [];
  for (let segIdx = 0; segIdx < clip.segments.length; segIdx += 1) {
    const segMap = clipMap.get(segIdx);
    if (!segMap) {
      return { clip, qualitySource: "proxy" };
    }
    const vmafLevels = [];
    for (let lvl = 0; lvl < LEVELS.length; lvl += 1) {
      const val = segMap.get(lvl);
      if (typeof val !== "number" || !Number.isFinite(val)) {
        return { clip, qualitySource: "proxy" };
      }
      vmafLevels.push(val);
    }
    nextSegments.push(
      Object.freeze({
        complexity: clip.segments[segIdx].complexity,
        quality: Object.freeze(vmafLevels),
      })
    );
  }

  return {
    clip: Object.freeze({
      name: clip.name,
      segments: Object.freeze(nextSegments),
    }),
    qualitySource: "imported VMAF",
  };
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
 *
 * @param {{
 *   clip: { name?: string, segments: readonly { complexity: number, quality: readonly number[] }[] },
 *   trace: import("./trace.js").Trace | { times: number[], rates: number[] } | Array<[number, number]>,
 *   policy?: (state: any) => number,
 *   options?: { startBuffer?: number, maxLevel?: number },
 * }} params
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
  const maxLevel = options?.maxLevel ?? LEVELS.length - 1;
  if (!Number.isInteger(maxLevel) || maxLevel < 0 || maxLevel >= LEVELS.length) {
    throw new Error("options.maxLevel must be an integer between 0 and 4.");
  }
  const maxBuffer = options?.maxBuffer ?? null;
  if (maxBuffer !== null && (typeof maxBuffer !== "number" || !Number.isFinite(maxBuffer) || maxBuffer <= 0)) {
    throw new Error("options.maxBuffer must be null or a positive finite number.");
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
    if (maxBuffer !== null && playing && buffer > maxBuffer) {
      const wait = buffer - maxBuffer;
      now += wait;
      buffer = maxBuffer;
    }
    const segment = normalizedClip.segments[index];
    const state = Object.freeze({
      segment_index: index,
      complexity: segment.complexity,
      quality: segment.quality,
      buffer_s: buffer,
      recent_kbps: Object.freeze(recent.slice(-3)),
      previous_level: steps.length > 0 ? steps[steps.length - 1].level : null,
    });

    const rawLevel = policy(state);
    if (!Number.isInteger(rawLevel) || rawLevel < 0 || rawLevel >= LEVELS.length) {
      throw new Error("Policy must return a valid level index.");
    }
    const level = Math.min(rawLevel, maxLevel);

    const size = LEVELS[level] * SECONDS;
    const arrival = traceObj.finish(now, size);
    const elapsed = arrival - now;
    if (!(elapsed > 0) || !Number.isFinite(elapsed)) {
      throw new Error(`Invalid download elapsed time (${elapsed}s) for segment ${index}.`);
    }
    recent.push(size / elapsed);

    let stall = 0.0;
    if (playing) {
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

/**
 * Run every policy x clip x trace combination for the Compare view and CSV export.
 *
 * @param {{
 *   clips: Record<string, any>,
 *   traces: Map<string, any> | Record<string, any>,
 *   policies: readonly { id: string, label: string, fn: (state: any) => number }[],
 *   deviceProfile?: { id: string, label?: string, maxLevel: number },
 *   qualityTable?: Map<string, any> | null,
 * }} params
 */
export function buildCompareMatrix({
  clips,
  traces,
  policies,
  deviceProfile = DEVICE_PROFILES.tv,
  qualityTable = null,
  maxBuffer = null,
}) {
  const clipEntries = Object.values(clips ?? {});
  const traceEntries = traces instanceof Map ? [...traces.entries()] : Object.entries(traces ?? {});
  const rows = [];

  for (const rawClip of clipEntries) {
    const { clip: effectiveClip, qualitySource } = resolveClipQuality(rawClip, qualityTable);
    for (const [traceName, trace] of traceEntries) {
      for (const policy of policies) {
        const policyFn = typeof policy.createPolicy === "function"
          ? policy.createPolicy({ clip: effectiveClip, deviceProfile })
          : policy.fn;
        const run = simulate({
          clip: effectiveClip,
          trace,
          policy: policyFn,
          options: {
            maxLevel: deviceProfile.maxLevel,
            maxBuffer,
          },
        });
        const stats = computePlaybackStats(run);
        rows.push({
          policyId: policy.id,
          policyLabel: policy.label,
          clip: effectiveClip.name,
          trace: traceName,
          deviceId: deviceProfile.id,
          qualitySource,
          quality: run.summary.quality,
          transferredMb: run.summary.transferred_mb,
          qualityPerMb: run.summary.quality_per_mb,
          startupS: run.summary.startup_s,
          stallCount: stats.stall_count,
          totalStallS: stats.total_stall_s,
          rebufferRatio: run.summary.rebuffer_ratio,
          qualitySwitches: stats.quality_switches,
        });
      }
    }
  }
  return rows;
}
