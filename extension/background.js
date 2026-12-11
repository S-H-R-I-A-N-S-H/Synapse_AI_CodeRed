import { LEVELS, baseline } from "./engine/policy.js";
import { createLavaController, decideLavaLevel, explainStep } from "./engine/lava.js";
import { computePlaybackStats } from "./engine/score.js";
import { MAX_BUFFER, parseClips, simulate } from "./engine/sim.js";
import { createTrace, parseTrace } from "./engine/trace.js";

const YOUTUBE_CAPTURE_KEY = "smartStreamingSim.youtubeCapture";
const BUNDLED_TRACES = ["mobile", "home", "evening"];

let bundledCachePromise = null;

if (typeof chrome !== "undefined" && chrome.action?.onClicked) {
  chrome.action.onClicked.addListener(() => {
    chrome.tabs.create({ url: chrome.runtime.getURL("app/index.html") });
  });
}

async function loadBundledAssets() {
  if (!bundledCachePromise) {
    bundledCachePromise = (async () => {
      const [clipsRes, ...traceResList] = await Promise.all([
        fetch(chrome.runtime.getURL("data/clips.json")),
        ...BUNDLED_TRACES.map((name) => fetch(chrome.runtime.getURL(`data/traces/${name}.csv`))),
      ]);
      if (!clipsRes.ok) {
        throw new Error(`Failed to load clips.json (HTTP ${clipsRes.status})`);
      }
      const clips = parseClips(await clipsRes.text());
      const traces = new Map();
      for (let i = 0; i < BUNDLED_TRACES.length; i += 1) {
        const res = traceResList[i];
        if (!res.ok) {
          throw new Error(`Failed to load traces/${BUNDLED_TRACES[i]}.csv (HTTP ${res.status})`);
        }
        traces.set(BUNDLED_TRACES[i], parseTrace(await res.text()));
      }
      return { clips, traces };
    })().catch((err) => {
      bundledCachePromise = null;
      throw err;
    });
  }
  return bundledCachePromise;
}

function withSimulatedDrop(baseTrace, startS = 18, endS = 44, dropKbps = 450) {
  const points = new Map();
  for (let i = 0; i < baseTrace.times.length; i += 1) {
    const t = baseTrace.times[i];
    const r = baseTrace.rates[i];
    points.set(t, t >= startS && t < endS ? Math.min(r, dropKbps) : r);
  }
  if (!points.has(startS)) points.set(startS, Math.min(baseTrace.rateAt(startS), dropKbps));
  if (!points.has(endS)) points.set(endS, baseTrace.rateAt(endS));
  const sortedTimes = [...points.keys()].sort((a, b) => a - b);
  return createTrace(sortedTimes.map((t) => [t, points.get(t)]));
}

export async function runYoutubeSimulationRequest(message) {
  const { clips, traces } = await loadBundledAssets();
  const clipName = typeof message.clipName === "string" && clips[message.clipName]
    ? message.clipName
    : (clips.football ? "football" : Object.keys(clips)[0]);
  const clip = clips[clipName];
  if (!clip) {
    throw new Error("No clip data available.");
  }

  let traceName = typeof message.traceName === "string" ? message.traceName : "mobile";
  let trace = traces.get(traceName) ?? null;

  if (!trace && typeof message.customTraceCsv === "string" && message.customTraceCsv.trim()) {
    trace = parseTrace(message.customTraceCsv);
    traceName = "youtube-live";
  }
  if (!trace) {
    trace = traces.get("mobile");
    traceName = "mobile";
  }
  if (message.injectDrop) {
    trace = withSimulatedDrop(trace);
  }

  const mode = ["live", "balanced", "saver"].includes(message.mode) ? message.mode : "balanced";
  const rawCap = message.dataCapMb;
  const dataCapMb = typeof rawCap === "number" && Number.isFinite(rawCap) && rawCap > 0 ? rawCap : null;

  const lavaCtrl = createLavaController({
    mode,
    dataCapMb,
    totalSegments: clip.segments.length,
  });

  const runA = simulate({
    clip,
    trace,
    policy: baseline,
    options: { maxBuffer: MAX_BUFFER },
  });
  const runB = simulate({
    clip,
    trace,
    policy: lavaCtrl,
    options: { maxBuffer: MAX_BUFFER },
  });

  const statsA = computePlaybackStats(runA);
  const statsB = computePlaybackStats(runB);
  const explanationsB = lavaCtrl.explainAll();
  const durationS = Math.max(runA.ended_at, runB.ended_at, clip.segments.length * 4);

  const sampleCount = 120;
  const netCurve = [];
  for (let i = 0; i <= sampleCount; i += 1) {
    const t = (i / sampleCount) * durationS;
    netCurve.push({ t, kbps: trace.rateAt(t) });
  }

  return {
    ok: true,
    clipName,
    traceName: message.injectDrop ? `${traceName} (drop)` : traceName,
    mode,
    dataCapMb,
    durationS,
    netCurve,
    runA: {
      steps: runA.steps,
      playback_start: runA.playback_start,
      ended_at: runA.ended_at,
      summary: runA.summary,
      stats: statsA,
    },
    runB: {
      steps: runB.steps,
      playback_start: runB.playback_start,
      ended_at: runB.ended_at,
      summary: runB.summary,
      stats: statsB,
    },
    explanationsB,
  };
}

function sanitizeState(raw) {
  const recent = Array.isArray(raw?.recent_kbps)
    ? raw.recent_kbps.filter((v) => typeof v === "number" && Number.isFinite(v) && v > 0).slice(-3)
    : [];
  const bufferS = typeof raw?.buffer_s === "number" && Number.isFinite(raw.buffer_s) && raw.buffer_s >= 0
    ? raw.buffer_s
    : 0;
  const prev = Number.isInteger(raw?.previous_level) && raw.previous_level >= 0 && raw.previous_level < LEVELS.length
    ? raw.previous_level
    : null;
  const complexity = typeof raw?.complexity === "number" && Number.isFinite(raw.complexity)
    ? Math.max(0, Math.min(1, raw.complexity))
    : 0.5;
  const quality = Array.isArray(raw?.quality) && raw.quality.length === LEVELS.length
    ? raw.quality.map((v) => (typeof v === "number" && Number.isFinite(v) ? Math.max(0, Math.min(100, v)) : 60))
    : [45, 60, 74, 86, 95];

  return {
    segment_index: Number.isInteger(raw?.segment_index) && raw.segment_index >= 0 ? raw.segment_index : 0,
    complexity,
    quality,
    buffer_s: bufferS,
    recent_kbps: recent,
    previous_level: prev,
  };
}

if (typeof chrome !== "undefined" && chrome.runtime?.onMessage) {
  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (!message || typeof message !== "object") return false;
    if (sender?.id && sender.id !== chrome.runtime.id) return false;

    if (message.type === "EVALUATE_LAVA") {
      try {
        const mode = typeof message.mode === "string" ? message.mode : "balanced";
        const simState = sanitizeState(message.state);
        const { selected_level: lavaLevel, context } = decideLavaLevel(simState, mode);
        const baseLevel = baseline(simState);
        const explanation = explainStep(
          {
            state: simState,
            context,
            lam_mb: 0,
            budget_max_level: LEVELS.length - 1,
          },
          mode
        );

        sendResponse({
          ok: true,
          lavaLevel,
          lavaBitrateKbps: LEVELS[lavaLevel],
          baselineLevel: baseLevel,
          baselineBitrateKbps: LEVELS[baseLevel],
          reasonCode: explanation.reason_code,
          plainEnglish: explanation.plain_english,
          cSafeKbps: explanation.factors.c_safe_kbps,
        });
      } catch (err) {
        sendResponse({ ok: false, error: err?.message ?? String(err) });
      }
      return false;
    }

    if (message.type === "RUN_YT_SIMULATION") {
      runYoutubeSimulationRequest(message)
        .then((result) => sendResponse(result))
        .catch((err) => sendResponse({ ok: false, error: err?.message ?? String(err) }));
      return true;
    }

    if (message.type === "OPEN_SIMULATOR_FROM_YOUTUBE") {
      const capture = message.capture && typeof message.capture === "object" ? message.capture : null;
      const openTab = () => {
        chrome.tabs.create({ url: chrome.runtime.getURL("app/index.html?source=youtube") });
        sendResponse({ ok: true });
      };

      if (capture && chrome.storage?.local) {
        chrome.storage.local.set({ [YOUTUBE_CAPTURE_KEY]: capture }, openTab);
        return true;
      }
      openTab();
      return false;
    }

    return false;
  });
}
