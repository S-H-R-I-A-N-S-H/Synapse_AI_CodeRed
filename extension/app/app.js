import { LEVELS, SECONDS, adaptive, baseline } from "../engine/policy.js";
import { LAVA_MODES, SEGMENT_SIZES_MB, createLavaController, explainStep } from "../engine/lava.js";
import { computePlaybackStats, formatCompareCsv, roundHalfToEven, samplePlaybackAt } from "../engine/score.js";
import {
  DEVICE_PROFILES,
  MAX_BUFFER,
  buildCompareMatrix,
  parseClips,
  parseQualityTableCsv,
  resolveClipQuality,
  simulate,
} from "../engine/sim.js";
import { createTrace, parseTrace } from "../engine/trace.js";

const SVG_NS = "http://www.w3.org/2000/svg";
const BUNDLED_TRACES = ["mobile", "home", "evening"];
const SAMPLE_VIDEO_URL = "../data/training-ground.mp4";
const STORAGE_KEY = "smartStreamingSim.lavaSelection.v1";
const YOUTUBE_CAPTURE_KEY = "smartStreamingSim.youtubeCapture";
const PREVIEW_GRID_BY_LEVEL = [
  [40, 22],
  [72, 40],
  [128, 72],
  [224, 126],
  [320, 180],
];

const COLOR_A = "#fb7185"; // Reference (Policy A) - Coral Rose
const COLOR_B = "#22d3ee"; // LAVA / Candidate (Policy B) - Electric Cyan
const COLOR_NET = "#94a3b8";
const COLOR_STALL = "#ef4444";

const POLICIES = new Map([
  ["baseline", { id: "baseline", label: "Baseline (75%)", short: "Baseline", isLava: false, lavaMode: null, fn: baseline }],
  ["adaptive", { id: "adaptive", label: "Adaptive (Harmonic)", short: "Adaptive", isLava: false, lavaMode: null, fn: adaptive }],
  ["lava_balanced", { id: "lava_balanced", label: "LAVA · Balanced", short: "LAVA Balanced", isLava: true, lavaMode: "balanced" }],
  ["lava_live", { id: "lava_live", label: "LAVA · Live", short: "LAVA Live", isLava: true, lavaMode: "live" }],
  ["lava_saver", { id: "lava_saver", label: "LAVA · Saver", short: "LAVA Saver", isLava: true, lavaMode: "saver" }],
]);

const DEMO_PRESETS = {
  mobile_cliff: {
    label: "Mobile Cliff",
    clip: "animation",
    trace: "mobile",
    policyA: "baseline",
    policyB: "lava_balanced",
    device: "tv",
    dataCapMb: "",
  },
  data_cap: {
    label: "80 MB Budget Cap",
    clip: "football",
    trace: "home",
    policyA: "baseline",
    policyB: "lava_balanced",
    device: "tv",
    dataCapMb: "80",
  },
  live_sports: {
    label: "Live Sports Low-Stall",
    clip: "football",
    trace: "mobile",
    policyA: "baseline",
    policyB: "lava_live",
    device: "tv",
    dataCapMb: "",
  },
  saver_mode: {
    label: "Data Saver",
    clip: "news",
    trace: "evening",
    policyA: "baseline",
    policyB: "lava_saver",
    device: "tv",
    dataCapMb: "",
  },
};

const byId = (id) => document.getElementById(id);
const prefersReducedMotion = () =>
  typeof window !== "undefined" &&
  window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;

// Controls & sync selects
const form = byId("controls-form");
const clipSelect = byId("clip-select");
const traceSelect = byId("trace-select");
const policyASelect = byId("policy-a-select");
const policyBSelect = byId("policy-b-select");
const deviceSelect = byId("device-select");
const dataCapInput = byId("data-cap-input");
const capChips = [...document.querySelectorAll(".cap-chip")];
const presetButtons = [...document.querySelectorAll(".preset-pill")];
const clipPills = byId("clip-pills");
const policyAPills = byId("policy-a-pills");
const policyBPills = byId("policy-b-pills");
const devicePills = byId("device-pills");
const traceCards = byId("trace-cards");
const runBtn = byId("run-btn");
const injectDropBtn = byId("inject-drop-btn");
const clearDropBtn = byId("clear-drop-btn");

// Uploads & status
const videoDropzone = byId("video-dropzone");
const videoUpload = byId("video-upload");
const videoResetBtn = byId("video-reset-btn");
const videoStatus = byId("video-status");
const traceDropzone = byId("trace-dropzone");
const vmafDropzone = byId("vmaf-dropzone");
const traceUpload = byId("trace-upload");
const uploadStatus = byId("upload-status");
const vmafUpload = byId("vmaf-upload");
const vmafClearBtn = byId("vmaf-clear-btn");
const vmafStatus = byId("vmaf-status");
const statusEl = byId("status");
const emptyStateEl = byId("empty-state");
const emptyMessageEl = byId("empty-message");
const resultsEl = byId("results");
const youtubeSessionBanner = byId("youtube-session-banner");
const ytBannerText = byId("yt-banner-text");
const ytBannerClear = byId("yt-banner-clear");

const simVideoA = byId("sim-video-a");
const simVideoB = byId("sim-video-b");

// Top Scoreboard & Telemetry
const healthPill = byId("health-pill");
const qualitySourceBadge = byId("quality-source-badge");
const deviceBadge = byId("device-badge");
const summaryLabelA = byId("summary-label-a");
const summaryLabelB = byId("summary-label-b");
const capActiveBadge = byId("cap-active-badge");
const summaryCards = byId("summary-cards");
const summaryBody = byId("summary-body");
const colAHeader = byId("col-a");
const colBHeader = byId("col-b");
const teleSeg = byId("tele-seg");
const teleComplexity = byId("tele-complexity");
const teleCsafe = byId("tele-csafe");
const teleCv = byId("tele-cv");
const teleLambda = byId("tele-lambda");
const teleBudget = byId("tele-budget");
const teleBuffers = byId("tele-buffers");
const teleStalls = byId("tele-stalls");

// Preview & tanks
const modeWipeBtn = byId("mode-wipe-btn");
const modeDualBtn = byId("mode-dual-btn");
const deviceBezel = byId("device-bezel");
const bezelCapLabel = byId("bezel-cap-label");
const previewStage = byId("preview-stage");
const previewWrapA = byId("preview-wrap-a");
const previewWrapB = byId("preview-wrap-b");
const previewTitleA = byId("preview-title-a");
const previewTitleB = byId("preview-title-b");
const previewMetaA = byId("preview-meta-a");
const previewMetaB = byId("preview-meta-b");
const previewCanvasA = byId("preview-a");
const previewCanvasB = byId("preview-b");
const wipeSlider = byId("wipe-slider");
const tankAWave = byId("tank-a-wave");
const tankBWave = byId("tank-b-wave");
const tankAVal = byId("tank-a-val");
const tankBVal = byId("tank-b-val");
const offscreenPreview = document.createElement("canvas");
const offscreenCtx = offscreenPreview.getContext("2d");
const lastVideoFrameA = document.createElement("canvas");
const lastVideoFrameB = document.createElement("canvas");
lastVideoFrameA.width = 320;
lastVideoFrameA.height = 180;
lastVideoFrameB.width = 320;
lastVideoFrameB.height = 180;

// Transport & timeline
const playBtn = byId("play-btn");
const pauseBtn = byId("pause-btn");
const prevEventBtn = byId("prev-event-btn");
const nextEventBtn = byId("next-event-btn");
const jumpDiffBtn = byId("jump-diff-btn");
const speedButtons = [...document.querySelectorAll(".btn-speed")];
const timeSlider = byId("time-slider");
const readoutTime = byId("readout-time");
const readoutNet = byId("readout-net");
const readoutA = byId("readout-a");
const readoutB = byId("readout-b");
const legendA = byId("legend-a");
const legendB = byId("legend-b");
const brushModeBtn = byId("brush-mode-btn");
const chartFrame = byId("chart-frame");
const timelineCanvas = byId("timeline-canvas");
const timelineSvg = byId("timeline-svg");
const svgCurves = byId("svg-curves");
const svgPins = byId("svg-pins");
const svgBrush = byId("svg-brush");
const svgPlayhead = byId("svg-playhead");
const timelineTooltip = byId("timeline-tooltip");

// LAVA Brain & Explainer
const prevSegBtn = byId("prev-seg-btn");
const nextSegBtn = byId("next-seg-btn");
const brainSegLabel = byId("brain-seg-label");
const flowBwVal = byId("flow-bw-val");
const flowBwMeta = byId("flow-bw-meta");
const flowUtilVal = byId("flow-util-val");
const flowUtilMeta = byId("flow-util-meta");
const flowCostVal = byId("flow-cost-val");
const flowCostMeta = byId("flow-cost-meta");
const flowDecVal = byId("flow-dec-val");
const flowReasonBadge = byId("flow-reason-badge");
const explainerText = byId("explainer-text");
const rungScoresRow = byId("rung-scores-row");
const explainerCounterfactual = byId("explainer-counterfactual");
const analysisContent = byId("analysis-content");

// Scatter & Benchmark Matrix
const scatterToggleBtn = byId("scatter-toggle-btn");
const scatterPanel = byId("scatter-panel");
const scatterSvg = byId("scatter-svg");
const scatterReadout = byId("scatter-readout");
const compareSubtitle = byId("compare-subtitle");
const filterPolicyGroup = byId("filter-policy");
const filterClipGroup = byId("filter-clip");
const filterTraceGroup = byId("filter-trace");
const compareBody = byId("compare-body");
const sortButtons = [...document.querySelectorAll(".sort-btn")];
const exportCsvBtn = byId("export-csv-btn");

const state = {
  clips: {},
  traces: new Map(),
  customTraceName: null,
  qualityTable: null,
  qualityTableName: "",
  dropOverride: null,
  dropRange: null,
  brushMode: false,
  brushDragStartX: null,
  isDirty: false,
  previewMode: "wipe",
  playing: false,
  speed: 1,
  cursorS: 0,
  durationS: 0,
  rafId: null,
  lastFrameMs: 0,
  wavePhase: 0,
  timelineLayout: null,
  compareRows: [],
  matrixFilters: { policy: "all", clip: "all", trace: "all" },
  matrixSort: { key: "policyId", dir: "asc" },
  lastRun: null,
  animateCurves: false,
  videoUrl: SAMPLE_VIDEO_URL,
  sampleBlobUrl: null,
  videoObjectUrl: null,
  videoIsCustom: false,
  videoName: "training-ground.mp4",
  hasFrameA: false,
  hasFrameB: false,
};

function createSvgEl(tag, attrs = {}) {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [key, value] of Object.entries(attrs)) {
    el.setAttribute(key, String(value));
  }
  return el;
}

function setStatus(message, isError = false) {
  statusEl.textContent = message;
  statusEl.classList.toggle("is-error", isError);
}

function showEmptyState(message) {
  stopPlayback();
  resultsEl.hidden = true;
  emptyStateEl.hidden = false;
  emptyMessageEl.textContent = message;
}

function hideEmptyState() {
  emptyStateEl.hidden = true;
  resultsEl.hidden = false;
}

function markDirty(dirty = true) {
  state.isDirty = dirty;
  runBtn.classList.toggle("is-dirty", dirty);
}

function getParsedDataCapMb() {
  const raw = String(dataCapInput.value ?? "").trim();
  if (!raw) return null;
  const num = Number(raw);
  if (!Number.isFinite(num) || num <= 0) return null;
  return num;
}

function syncCapChipStates() {
  const val = String(dataCapInput.value ?? "").trim();
  for (const btn of capChips) {
    const match = (btn.dataset.cap ?? "") === val;
    btn.classList.toggle("is-active", match);
    btn.setAttribute("aria-pressed", String(match));
  }
}

function syncPresetStates() {
  const curCap = String(dataCapInput.value ?? "").trim();
  for (const btn of presetButtons) {
    const preset = DEMO_PRESETS[btn.dataset.preset];
    if (!preset) continue;
    const active =
      clipSelect.value === preset.clip &&
      traceSelect.value === preset.trace &&
      policyASelect.value === preset.policyA &&
      policyBSelect.value === preset.policyB &&
      deviceSelect.value === preset.device &&
      curCap === preset.dataCapMb;
    btn.classList.toggle("is-active", active);
    btn.setAttribute("aria-pressed", String(active));
  }
}

function getEffectiveTrace() {
  const baseName = traceSelect.value;
  const baseTrace = state.traces.get(baseName);
  if (!baseTrace) return null;
  if (state.dropOverride && state.dropOverride.baseName === baseName) {
    return state.dropOverride.trace;
  }
  return baseTrace;
}

function computeDropModifiedTrace(baseTrace, startS, endS, targetKbps = 420) {
  const lo = Math.max(0, Math.min(startS, endS));
  const hi = Math.max(lo + 2, Math.max(startS, endS));
  const points = new Map();

  for (let i = 0; i < baseTrace.times.length; i += 1) {
    const t = baseTrace.times[i];
    const r = baseTrace.rates[i];
    if (t >= lo && t < hi) {
      points.set(t, Math.min(r, targetKbps));
    } else {
      points.set(t, r);
    }
  }
  if (!points.has(lo)) {
    points.set(lo, Math.min(baseTrace.rateAt(lo), targetKbps));
  }
  if (!points.has(hi)) {
    points.set(hi, baseTrace.rateAt(hi));
  }

  const sortedTimes = [...points.keys()].sort((a, b) => a - b);
  return createTrace(sortedTimes.map((t) => [t, points.get(t)]));
}

function applyTunnelDrop(startS, endS) {
  const baseName = traceSelect.value;
  const baseTrace = state.traces.get(baseName);
  if (!baseTrace) return;
  const lo = Math.max(0, roundHalfToEven(Math.min(startS, endS), 1));
  const hi = Math.max(lo + 4, roundHalfToEven(Math.max(startS, endS), 1));
  state.dropOverride = {
    baseName,
    trace: computeDropModifiedTrace(baseTrace, lo, hi, 420),
  };
  state.dropRange = { startS: lo, endS: hi };
  clearDropBtn.hidden = false;
  injectDropBtn.setAttribute("aria-pressed", "true");
  setStatus(`Injected 420 kbps tunnel drop (${lo.toFixed(0)}s – ${hi.toFixed(0)}s) into '${baseName}'.`);
  renderTraceCards();
  runSimulation(true);
}

function clearTunnelDrop() {
  state.dropOverride = null;
  state.dropRange = null;
  clearDropBtn.hidden = true;
  injectDropBtn.setAttribute("aria-pressed", "false");
  renderTraceCards();
}

function saveSelection() {
  const payload = {
    clip: clipSelect.value,
    trace: traceSelect.value,
    policyA: policyASelect.value,
    policyB: policyBSelect.value,
    device: deviceSelect.value,
    dataCapMb: String(dataCapInput.value ?? "").trim(),
  };
  try {
    if (typeof chrome !== "undefined" && chrome.storage?.local) {
      chrome.storage.local.set({ [STORAGE_KEY]: payload });
    } else if (typeof localStorage !== "undefined") {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
    }
  } catch {
    // Ignore optional persistence errors.
  }
}

async function loadSavedSelection() {
  try {
    if (typeof chrome !== "undefined" && chrome.storage?.local) {
      return await new Promise((resolve) => {
        chrome.storage.local.get([STORAGE_KEY], (res) => resolve(res?.[STORAGE_KEY] ?? null));
      });
    }
    if (typeof localStorage !== "undefined") {
      const raw = localStorage.getItem(STORAGE_KEY);
      return raw ? JSON.parse(raw) : null;
    }
  } catch {
    return null;
  }
  return null;
}

function renderPillGroup(container, options, currentValue, activeClass, onPick) {
  container.replaceChildren();
  for (const opt of options) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "pill";
    if (opt.value === currentValue) {
      btn.classList.add("is-active");
      if (activeClass) btn.classList.add(activeClass);
    }
    btn.textContent = opt.label;
    btn.setAttribute("aria-pressed", String(opt.value === currentValue));
    btn.addEventListener("click", () => onPick(opt.value));
    container.appendChild(btn);
  }
}

function buildTraceSparkline(trace, isActive) {
  const svg = createSvgEl("svg", {
    class: "trace-sparkline",
    viewBox: "0 0 120 28",
    preserveAspectRatio: "none",
    "aria-hidden": "true",
  });
  const totalT = Math.max(40, trace.times[trace.times.length - 1] + 20);
  const sampleCount = 30;
  const rates = [];
  for (let i = 0; i <= sampleCount; i += 1) {
    rates.push(trace.rateAt((i / sampleCount) * totalT));
  }
  const maxR = Math.max(1000, ...rates);
  let pts = "";
  for (let i = 0; i < rates.length; i += 1) {
    const x = (i / (rates.length - 1)) * 120;
    const y = 26 - (rates[i] / maxR) * 22;
    pts += `${i === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)} `;
  }
  svg.appendChild(
    createSvgEl("path", {
      d: pts.trim(),
      fill: "none",
      stroke: isActive ? COLOR_B : "#64748b",
      "stroke-width": isActive ? "2" : "1.5",
      "stroke-linejoin": "round",
    })
  );
  return svg;
}

function renderTraceCards() {
  traceCards.replaceChildren();
  for (const [name, baseTrace] of state.traces.entries()) {
    const active = traceSelect.value === name;
    const trace = active && state.dropOverride?.baseName === name ? state.dropOverride.trace : baseTrace;
    const rates = trace.rates;
    const minKbps = Math.min(...rates);
    const maxKbps = Math.max(...rates);

    const card = document.createElement("button");
    card.type = "button";
    card.className = "trace-card";
    if (active) card.classList.add("is-active");
    card.setAttribute("aria-pressed", String(active));

    const head = document.createElement("div");
    head.className = "trace-card-head";
    const title = document.createElement("span");
    title.textContent = active && state.dropOverride ? `${name} (drop)` : name;
    const stats = document.createElement("span");
    stats.className = "trace-card-stats";
    stats.textContent = `${Math.round(minKbps)}–${Math.round(maxKbps)} kbps`;
    head.append(title, stats);

    card.append(head, buildTraceSparkline(trace, active));
    card.addEventListener("click", () => {
      traceSelect.value = name;
      traceSelect.dispatchEvent(new Event("change"));
    });
    traceCards.appendChild(card);
  }
}

function syncControlsUI() {
  const clipOpts = Object.keys(state.clips).map((name) => ({ value: name, label: name }));
  const polOpts = [...POLICIES.values()].map((p) => ({ value: p.id, label: p.short }));
  const devOpts = Object.values(DEVICE_PROFILES).map((d) => ({ value: d.id, label: d.label }));

  renderPillGroup(clipPills, clipOpts, clipSelect.value, "", (val) => {
    clipSelect.value = val;
    clipSelect.dispatchEvent(new Event("change"));
  });
  renderPillGroup(policyAPills, polOpts, policyASelect.value, "is-active-a", (val) => {
    policyASelect.value = val;
    policyASelect.dispatchEvent(new Event("change"));
  });
  renderPillGroup(policyBPills, polOpts, policyBSelect.value, "", (val) => {
    policyBSelect.value = val;
    policyBSelect.dispatchEvent(new Event("change"));
  });
  renderPillGroup(devicePills, devOpts, deviceSelect.value, "", (val) => {
    deviceSelect.value = val;
    deviceSelect.dispatchEvent(new Event("change"));
  });

  syncCapChipStates();
  syncPresetStates();
  renderTraceCards();
}

function populateSelects() {
  clipSelect.replaceChildren();
  for (const name of Object.keys(state.clips)) {
    const opt = document.createElement("option");
    opt.value = name;
    opt.textContent = `${name} (${state.clips[name].segments.length} segs)`;
    clipSelect.appendChild(opt);
  }

  traceSelect.replaceChildren();
  for (const name of state.traces.keys()) {
    const opt = document.createElement("option");
    opt.value = name;
    opt.textContent = name;
    traceSelect.appendChild(opt);
  }

  for (const select of [policyASelect, policyBSelect]) {
    select.replaceChildren();
    for (const policy of POLICIES.values()) {
      const opt = document.createElement("option");
      opt.value = policy.id;
      opt.textContent = policy.label;
      select.appendChild(opt);
    }
  }

  deviceSelect.replaceChildren();
  for (const profile of Object.values(DEVICE_PROFILES)) {
    const opt = document.createElement("option");
    opt.value = profile.id;
    opt.textContent = profile.label;
    deviceSelect.appendChild(opt);
  }
}

function instantiatePolicy(policySpec, clip, deviceProfile, dataCapMb) {
  if (!policySpec.isLava) {
    return { fn: policySpec.fn, controller: null };
  }
  const controller = createLavaController({
    mode: policySpec.lavaMode,
    dataCapMb,
    totalSegments: clip.segments.length,
    deviceMaxLevel: deviceProfile.maxLevel,
  });
  return { fn: controller, controller };
}

function formatNumber(val, decimals = 2) {
  if (typeof val !== "number" || !Number.isFinite(val)) return "—";
  return roundHalfToEven(val, decimals).toFixed(decimals);
}

function formatDelta(val, decimals = 2, suffix = "") {
  if (typeof val !== "number" || !Number.isFinite(val)) return "—";
  const rounded = roundHalfToEven(val, decimals);
  const sign = rounded > 0 ? "+" : "";
  return `${sign}${rounded.toFixed(decimals)}${suffix}`;
}

function classifyDelta(delta, higherIsBetter) {
  if (Math.abs(delta) < 1e-6) return "delta-neutral";
  const good = higherIsBetter ? delta > 0 : delta < 0;
  return good ? "delta-good" : "delta-bad";
}

function renderSummaryCards(metrics) {
  summaryCards.replaceChildren();
  const specs = [
    {
      label: `Mean Quality (${metrics.qualitySource})`,
      a: metrics.sumA.quality,
      b: metrics.sumB.quality,
      dec: 2,
      unit: "",
      higherBetter: true,
    },
    {
      label: "Data Used",
      a: metrics.sumA.transferred_mb,
      b: metrics.sumB.transferred_mb,
      dec: 2,
      unit: " MB",
      higherBetter: false,
    },
    {
      label: "Quality / MB",
      a: metrics.sumA.quality_per_mb,
      b: metrics.sumB.quality_per_mb,
      dec: 3,
      unit: "",
      higherBetter: true,
    },
    {
      label: "Startup Delay",
      a: metrics.sumA.startup_s,
      b: metrics.sumB.startup_s,
      dec: 2,
      unit: " s",
      higherBetter: false,
    },
    {
      label: "Stall Count",
      a: metrics.statsA.stall_count,
      b: metrics.statsB.stall_count,
      dec: 0,
      unit: "",
      higherBetter: false,
    },
    {
      label: "Total Stall Time",
      a: metrics.statsA.total_stall_s,
      b: metrics.statsB.total_stall_s,
      dec: 2,
      unit: " s",
      higherBetter: false,
    },
    {
      label: "Quality Switches",
      a: metrics.statsA.quality_switches,
      b: metrics.statsB.quality_switches,
      dec: 0,
      unit: "",
      higherBetter: false,
    },
  ];

  for (const spec of specs) {
    const card = document.createElement("article");
    card.className = "kpi-card";

    const top = document.createElement("div");
    top.className = "kpi-top";
    const lbl = document.createElement("span");
    lbl.className = "kpi-label";
    lbl.textContent = spec.label;

    const deltaVal = spec.b - spec.a;
    const pill = document.createElement("span");
    pill.className = `delta-pill ${classifyDelta(deltaVal, spec.higherBetter)}`;
    pill.textContent = formatDelta(deltaVal, spec.dec, spec.unit);
    top.append(lbl, pill);

    const vals = document.createElement("div");
    vals.className = "kpi-values";
    const valA = document.createElement("span");
    valA.className = "kpi-val-a col-a";
    valA.textContent = `A ${formatNumber(spec.a, spec.dec)}${spec.unit}`;
    const valB = document.createElement("span");
    valB.className = "kpi-val-b col-b";
    valB.textContent = `B ${formatNumber(spec.b, spec.dec)}${spec.unit}`;
    vals.append(valA, valB);

    const maxVal = Math.max(1e-6, Math.abs(spec.a), Math.abs(spec.b));
    const bars = document.createElement("div");
    bars.className = "kpi-bars";
    for (const [val, cls] of [
      [spec.a, "kpi-bar-fill-a"],
      [spec.b, "kpi-bar-fill-b"],
    ]) {
      const track = document.createElement("div");
      track.className = "kpi-bar-track";
      const fill = document.createElement("div");
      fill.className = cls;
      fill.style.width = `${Math.min(100, Math.max(4, (Math.abs(val) / maxVal) * 100)).toFixed(1)}%`;
      track.appendChild(fill);
      bars.appendChild(track);
    }

    card.append(top, vals, bars);
    summaryCards.appendChild(card);
  }
}

function renderSummaryTable(metrics) {
  summaryBody.replaceChildren();
  const rows = [
    ["Data used (MB)", formatNumber(metrics.sumA.transferred_mb, 2), formatNumber(metrics.sumB.transferred_mb, 2), formatDelta(metrics.sumB.transferred_mb - metrics.sumA.transferred_mb, 2, " MB")],
    [`Mean quality (${metrics.qualitySource})`, formatNumber(metrics.sumA.quality, 2), formatNumber(metrics.sumB.quality, 2), formatDelta(metrics.sumB.quality - metrics.sumA.quality, 2)],
    ["Quality / MB", formatNumber(metrics.sumA.quality_per_mb, 3), formatNumber(metrics.sumB.quality_per_mb, 3), formatDelta(metrics.sumB.quality_per_mb - metrics.sumA.quality_per_mb, 3)],
    ["Startup delay (s)", formatNumber(metrics.sumA.startup_s, 2), formatNumber(metrics.sumB.startup_s, 2), formatDelta(metrics.sumB.startup_s - metrics.sumA.startup_s, 2, " s")],
    ["Stall count", String(metrics.statsA.stall_count), String(metrics.statsB.stall_count), formatDelta(metrics.statsB.stall_count - metrics.statsA.stall_count, 0)],
    ["Total stall time (s)", formatNumber(metrics.statsA.total_stall_s, 2), formatNumber(metrics.statsB.total_stall_s, 2), formatDelta(metrics.statsB.total_stall_s - metrics.statsA.total_stall_s, 2, " s")],
    ["Rebuffer ratio", `${formatNumber(metrics.sumA.rebuffer_ratio * 100, 2)}%`, `${formatNumber(metrics.sumB.rebuffer_ratio * 100, 2)}%`, `${formatDelta((metrics.sumB.rebuffer_ratio - metrics.sumA.rebuffer_ratio) * 100, 2)}%`],
    ["Quality switches", String(metrics.statsA.quality_switches), String(metrics.statsB.quality_switches), formatDelta(metrics.statsB.quality_switches - metrics.statsA.quality_switches, 0)],
  ];

  for (const [label, vA, vB, vDelta] of rows) {
    const tr = document.createElement("tr");
    const tdL = document.createElement("th");
    tdL.scope = "row";
    tdL.textContent = label;
    const tdA = document.createElement("td");
    tdA.className = "col-a";
    tdA.textContent = vA;
    const tdB = document.createElement("td");
    tdB.className = "col-b";
    tdB.textContent = vB;
    const tdD = document.createElement("td");
    tdD.textContent = vDelta;
    tr.append(tdL, tdA, tdB, tdD);
    summaryBody.appendChild(tr);
  }
}

function renderScatterPlot(run) {
  scatterSvg.replaceChildren();
  const W = 640;
  const H = 240;
  const padL = 56;
  const padR = 24;
  const padT = 22;
  const padB = 38;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const matrixSubset = state.compareRows.filter((r) => r.clip === run.clip.name && r.trace === run.traceName);
  const allPoints = matrixSubset.map((r) => ({
    label: `${r.policyLabel} (${r.clip}/${r.trace})`,
    x: r.transferredMb,
    y: r.quality,
    color: r.policyId === run.policyB.id ? COLOR_B : r.policyId === run.policyA.id ? COLOR_A : "#64748b",
    radius: r.policyId === run.policyA.id || r.policyId === run.policyB.id ? 6.5 : 4.5,
  }));

  allPoints.push({
    label: `Run B: ${run.policyB.short}`,
    x: run.runB.summary.transferred_mb,
    y: run.runB.summary.quality,
    color: COLOR_B,
    radius: 7.5,
  });

  const maxX = Math.max(50, ...allPoints.map((p) => p.x)) * 1.1;
  const minY = Math.max(0, Math.min(...allPoints.map((p) => p.y)) - 8);
  const maxY = Math.min(100, Math.max(85, ...allPoints.map((p) => p.y)) + 5);
  const mapX = (x) => padL + (x / maxX) * plotW;
  const mapY = (y) => padT + plotH - ((y - minY) / Math.max(1, maxY - minY)) * plotH;

  scatterSvg.appendChild(
    createSvgEl("rect", { x: padL, y: padT, width: plotW, height: plotH, fill: "rgba(15,23,42,0.5)", stroke: "rgba(148,163,184,0.22)" })
  );

  for (let t = 0; t <= 4; t += 1) {
    const yVal = minY + ((maxY - minY) * t) / 4;
    const y = mapY(yVal);
    scatterSvg.appendChild(createSvgEl("line", { x1: padL, x2: padL + plotW, y1: y, y2: y, stroke: "rgba(148,163,184,0.12)" }));
    const label = createSvgEl("text", { x: padL - 8, y: y + 4, "text-anchor": "end", fill: "#94a3b8", "font-size": 10 });
    label.textContent = yVal.toFixed(0);
    scatterSvg.appendChild(label);
  }

  const xLabel = createSvgEl("text", { x: padL + plotW / 2, y: H - 8, "text-anchor": "middle", fill: "#cbd5e1", "font-size": 11 });
  xLabel.textContent = `Data Used (MB) · max ${Math.round(maxX)} MB`;
  const yLabel = createSvgEl("text", { x: 16, y: padT + plotH / 2, "text-anchor": "middle", fill: "#cbd5e1", "font-size": 11, transform: `rotate(-90 16 ${padT + plotH / 2})` });
  yLabel.textContent = "Mean Quality";
  scatterSvg.append(xLabel, yLabel);

  for (const p of allPoints) {
    const c = createSvgEl("circle", {
      cx: mapX(p.x).toFixed(1),
      cy: mapY(p.y).toFixed(1),
      r: p.radius,
      fill: p.color,
      "fill-opacity": 0.88,
      stroke: "#020617",
      "stroke-width": 1.5,
    });
    c.addEventListener("mouseenter", () => {
      scatterReadout.textContent = `${p.label}: Quality ${p.y.toFixed(2)}, Data ${p.x.toFixed(2)} MB`;
    });
    scatterSvg.appendChild(c);
  }
}

function sampleCursor(runObj, trace, cursorS) {
  const raw = samplePlaybackAt(runObj, cursorS);
  const step = raw.playingStep ?? raw.activeStep ?? raw.lastStep ?? runObj?.steps?.[0] ?? null;
  const level = step ? step.level : 0;
  return {
    phase: raw.phase,
    buffer_s: raw.bufferS,
    playback_time_s: raw.playbackTimeS,
    in_stall: raw.isStalling,
    in_startup: raw.phase === "buffering",
    level,
    bitrate_kbps: step ? LEVELS[level] : null,
    quality: step ? step.quality : null,
    net_kbps: trace ? trace.rateAt(cursorS) : 0,
  };
}

function activeSegmentIndexAt(run, cursorS) {
  const refSteps = run.runB.steps;
  if (!refSteps.length) return 0;
  for (let i = 0; i < refSteps.length; i += 1) {
    if (cursorS <= refSteps[i].finished_at) return i;
  }
  return refSteps.length - 1;
}

function seekToSegment(segIdx) {
  if (!state.lastRun) return;
  const run = state.lastRun;
  const clamped = Math.max(0, Math.min(run.clip.segments.length - 1, segIdx));
  const step = run.runB.steps[clamped] ?? run.runA.steps[clamped];
  if (step) {
    stopPlayback();
    updateCursor(Math.min(state.durationS, step.started_at + 0.05));
  }
}

function updateLavaBrainUI(run, sampleA, sampleB) {
  const segIdx = activeSegmentIndexAt(run, state.cursorS);
  const segCount = run.clip.segments.length;
  brainSegLabel.textContent = `Seg ${segIdx + 1} / ${segCount}`;

  // Choose primary LAVA explanation track (prefer Policy B if LAVA, else Policy A)
  const primaryExps = run.explanationsB ?? run.explanationsA;
  const primaryHistory = run.lavaCtrlB?.history ?? run.lavaCtrlA?.history ?? null;
  const activeStep = (run.explanationsB ? run.runB : run.runA).steps[segIdx];
  const segment = run.clip.segments[segIdx];

  // Telemetry strip always updates
  const compVal = segment ? segment.complexity : 0;
  const compLabel = compVal >= 0.65 ? "High Action" : compVal >= 0.35 ? "Moderate Motion" : "Calm Scene";
  teleSeg.textContent = `Seg ${segIdx + 1} / ${segCount} (${(segIdx * SECONDS).toFixed(0)}s)`;
  teleComplexity.textContent = `Complexity ${compVal.toFixed(2)} (${compLabel})`;
  teleBuffers.textContent = `A ${formatNumber(sampleA.buffer_s, 1)}s | B ${formatNumber(sampleB.buffer_s, 1)}s`;
  teleStalls.textContent = `Stalls: A ${run.statsA.stall_count} | B ${run.statsB.stall_count}`;

  const inStall = sampleA.in_stall || sampleB.in_stall;
  const inStartup = sampleA.in_startup || sampleB.in_startup;
  healthPill.className = "health-pill " + (inStall ? "health-stall" : inStartup ? "health-startup" : "health-healthy");
  healthPill.textContent = inStall ? "REBUFFERING" : inStartup ? "STARTUP BUFFERING" : state.cursorS >= state.durationS - 0.05 ? "COMPLETE" : "STREAM HEALTHY";

  if (!primaryExps || !primaryExps[segIdx] || !primaryHistory?.[segIdx]) {
    teleCsafe.textContent = `${Math.round(sampleB.net_kbps)} kbps (raw)`;
    teleCv.textContent = "Select a LAVA policy to view CV";
    teleLambda.textContent = "N/A";
    teleBudget.textContent = run.dataCapMb ? `Cap ${run.dataCapMb} MB (LAVA only)` : "Uncapped session";

    flowBwVal.textContent = `${Math.round(sampleB.net_kbps)} kbps`;
    flowBwMeta.textContent = "Heuristic throughput policy active";
    flowUtilVal.textContent = `Q ${formatNumber(activeStep?.quality ?? 0, 1)}`;
    flowUtilMeta.textContent = `Complexity ${compVal.toFixed(2)}`;
    flowCostVal.textContent = `Buf ${formatNumber(sampleB.buffer_s, 1)} s`;
    flowCostMeta.textContent = "Non-Lyapunov heuristic policy";
    flowDecVal.textContent = `${activeStep?.bitrate_kbps ?? LEVELS[activeStep?.level ?? 0]} kbps`;
    flowReasonBadge.textContent = "HEURISTIC";
    explainerText.textContent = "Select LAVA · Balanced, LAVA · Live, or LAVA · Saver in Policy A or B to inspect Lyapunov QoE scores, scene complexity weighting, and counterfactual reasons.";
    rungScoresRow.replaceChildren();
    explainerCounterfactual.replaceChildren();
    const cfLbl = document.createElement("span");
    cfLbl.className = "cf-label";
    cfLbl.textContent = "Counterfactual Comparison";
    const cfMsg = document.createElement("p");
    cfMsg.className = "cf-empty";
    cfMsg.textContent = "Available whenever LAVA Balanced, Live, or Saver is selected.";
    explainerCounterfactual.append(cfLbl, cfMsg);
    return;
  }

  const exp = primaryExps[segIdx];
  const rec = primaryHistory[segIdx];
  const f = exp.factors;
  const sb = exp.score_breakdown;

  teleCsafe.textContent = `${f.c_safe_kbps.toFixed(0)} kbps`;
  teleCv.textContent = rec.context.cliff_active ? `CV ${f.cv.toFixed(2)} · CLIFF GUARD` : `CV ${f.cv.toFixed(2)} (${f.mode})`;
  teleLambda.textContent = `λ = ${f.lam_mb.toFixed(3)}`;
  if (run.dataCapMb) {
    const usedSoFar = primaryHistory
      .slice(0, segIdx + 1)
      .reduce((acc, h) => acc + SEGMENT_SIZES_MB[h.context.selected_level], 0);
    const rem = Math.max(0, run.dataCapMb - usedSoFar);
    teleBudget.textContent = `${usedSoFar.toFixed(1)} / ${run.dataCapMb.toFixed(0)} MB (${rem.toFixed(1)} left)`;
  } else {
    teleBudget.textContent = "Uncapped · Base η efficiency active";
  }

  flowBwVal.textContent = `${f.c_safe_kbps.toFixed(0)} kbps`;
  flowBwMeta.textContent = rec.context.cliff_active ? `Cliff detected · CV ${f.cv.toFixed(2)}` : `CV ${f.cv.toFixed(2)} stability margin`;
  flowUtilVal.textContent = `+${sb.utility.toFixed(3)} QoE`;
  flowUtilMeta.textContent = `Complexity ${f.complexity.toFixed(2)} (${compLabel})`;
  flowCostVal.textContent = `−${(sb.stall_penalty + sb.data_cost + sb.smoothness_penalty).toFixed(3)}`;
  flowCostMeta.textContent = `Buf ${f.buffer_s.toFixed(1)}s → ${f.projected_post_dl_buffer_s.toFixed(1)}s · λ ${f.lam_mb.toFixed(2)}`;
  flowDecVal.textContent = `${exp.selected_bitrate_kbps} kbps`;
  flowReasonBadge.textContent = exp.reason_code;

  explainerText.textContent = exp.plain_english;

  rungScoresRow.replaceChildren();
  for (let lvl = 0; lvl < LEVELS.length; lvl += 1) {
    const scoreObj = rec.context.scores[lvl];
    const feasible = rec.context.feasible_levels.includes(lvl);
    const chip = document.createElement("span");
    chip.className = "rung-chip";
    if (lvl === exp.selected_level) chip.classList.add("is-winner");
    if (!feasible) chip.classList.add("is-infeasible");
    chip.textContent = `${LEVELS[lvl]}k: ${scoreObj.total.toFixed(2)}`;
    rungScoresRow.appendChild(chip);
  }

  explainerCounterfactual.replaceChildren();
  const cfTitle = document.createElement("span");
  cfTitle.className = "cf-label";
  cfTitle.textContent = `Net Score Total = ${sb.total.toFixed(3)}`;
  explainerCounterfactual.appendChild(cfTitle);

  if (!exp.counterfactual) {
    const p = document.createElement("p");
    p.className = "cf-empty";
    p.textContent = "Highest ladder bitrate chosen — no higher counterfactual rung exists.";
    explainerCounterfactual.appendChild(p);
  } else {
    const cf = exp.counterfactual;
    const summaryLine = document.createElement("p");
    summaryLine.className = "cf-empty";
    summaryLine.textContent = `Beat ${cf.vs_bitrate_kbps} kbps by margin ${cf.margin >= 0 ? "+" : ""}${cf.margin.toFixed(3)} (${cf.delta_raw_quality_pts >= 0 ? "+" : ""}${cf.delta_raw_quality_pts.toFixed(1)} raw pts, ${cf.delta_mb >= 0 ? "+" : ""}${cf.delta_mb.toFixed(2)} MB).`;
    const grid = document.createElement("div");
    grid.className = "cf-grid";
    for (const [lbl, val] of [
      ["Buffer adv", cf.advantage_from_buffer],
      ["Data adv", cf.advantage_from_data],
      ["Smooth adv", cf.advantage_from_smoothness],
      ["Util forgone", -cf.utility_forgone],
    ]) {
      const pill = document.createElement("span");
      pill.className = "cf-pill";
      pill.textContent = `${lbl}: ${val >= 0 ? "+" : ""}${val.toFixed(3)}`;
      grid.appendChild(pill);
    }
    explainerCounterfactual.append(summaryLine, grid);
  }
}

function renderAutomatedInsights(run) {
  analysisContent.replaceChildren();
  const qDiff = run.runB.summary.quality - run.runA.summary.quality;
  const mbA = Math.max(1e-6, run.runA.summary.transferred_mb);
  const mbSavedPct = ((run.runA.summary.transferred_mb - run.runB.summary.transferred_mb) / mbA) * 100;
  const stallDiff = run.statsA.total_stall_s - run.statsB.total_stall_s;

  const insights = [
    {
      title: "Quality vs. Data Trade-Off",
      body: `${run.policyB.short} delivered ${qDiff >= 0 ? "+" : ""}${qDiff.toFixed(2)} mean quality while ${mbSavedPct >= 0 ? `saving ${mbSavedPct.toFixed(1)}% data` : `using ${Math.abs(mbSavedPct).toFixed(1)}% more data`} compared to ${run.policyA.short}.`,
    },
    {
      title: "Continuity & Rebuffering",
      body: `${run.policyB.short} had ${run.statsB.stall_count} stalls (${run.statsB.total_stall_s.toFixed(2)}s) vs. ${run.policyA.short} ${run.statsA.stall_count} stalls (${run.statsA.total_stall_s.toFixed(2)}s) — net ${stallDiff >= 0 ? `${stallDiff.toFixed(2)}s saved` : `${Math.abs(stallDiff).toFixed(2)}s extra stall`}.`,
    },
  ];

  for (const ins of insights) {
    const card = document.createElement("article");
    card.className = "insight-card";
    const t = document.createElement("span");
    t.className = "insight-title";
    t.textContent = ins.title;
    const b = document.createElement("p");
    b.className = "insight-body";
    b.textContent = ins.body;
    card.append(t, b);
    analysisContent.appendChild(card);
  }

  const primaryExps = run.explanationsB ?? run.explanationsA;
  const driverCard = document.createElement("article");
  driverCard.className = "insight-card";
  const dTitle = document.createElement("span");
  dTitle.className = "insight-title";
  dTitle.textContent = "LAVA Decision Drivers Across Segments";
  driverCard.appendChild(dTitle);

  if (!primaryExps) {
    const b = document.createElement("p");
    b.className = "insight-body";
    b.textContent = "Activate any LAVA mode in Policy A or B to aggregate per-segment decision reasons.";
    driverCard.appendChild(b);
  } else {
    const counts = new Map();
    for (const e of primaryExps) {
      counts.set(e.reason_code, (counts.get(e.reason_code) ?? 0) + 1);
    }
    const sorted = [...counts.entries()].sort((a, b) => b[1] - a[1]);
    const b = document.createElement("p");
    b.className = "insight-body";
    b.textContent = `Top driver: ${sorted[0]?.[0] ?? "—"} (${sorted[0]?.[1] ?? 0}/${primaryExps.length} segments).`;
    const chips = document.createElement("div");
    chips.className = "reason-chips";
    for (const [code, cnt] of sorted) {
      const chip = document.createElement("span");
      chip.className = "reason-chip";
      chip.textContent = `${code}: ${cnt}`;
      chips.appendChild(chip);
    }
    driverCard.append(b, chips);
  }
  analysisContent.appendChild(driverCard);
}

function syncVideoElement(videoEl, sample) {
  if (!videoEl || !Number.isFinite(videoEl.duration) || videoEl.duration <= 0) return;
  const targetTime = Math.max(0, sample.playback_time_s) % videoEl.duration;

  if (state.playing && !sample.in_stall && !sample.in_startup && sample.phase !== "ended") {
    const rate = Math.max(0.5, Math.min(8, state.speed));
    if (videoEl.playbackRate !== rate) {
      try {
        videoEl.playbackRate = rate;
      } catch {
        // Ignore playbackRate range errors in restricted engines.
      }
    }
    if (!videoEl.seeking && Math.abs(videoEl.currentTime - targetTime) > Math.max(0.45, state.speed * 0.16)) {
      try {
        videoEl.currentTime = targetTime;
      } catch {
        // Ignore seek errors while media is initializing.
      }
    }
    if (videoEl.paused) {
      videoEl.play()?.catch?.(() => {});
    }
  } else {
    if (!videoEl.paused) {
      videoEl.pause();
    }
    if (!videoEl.seeking && Math.abs(videoEl.currentTime - targetTime) > 0.08) {
      try {
        videoEl.currentTime = targetTime;
      } catch {
        // Ignore seek errors while media is initializing.
      }
    }
  }
}

function drawPreviewFrame(canvas, videoEl, lastFrameCanvas, hasCachedFlagKey, sample, accentColor, labelText) {
  const ctx = canvas.getContext("2d");
  const w = canvas.width;
  const h = canvas.height;
  const [gw, gh] = PREVIEW_GRID_BY_LEVEL[sample.level ?? 0] ?? PREVIEW_GRID_BY_LEVEL[0];

  offscreenPreview.width = gw;
  offscreenPreview.height = gh;

  const hasLiveFrame = Boolean(videoEl && videoEl.readyState >= 2 && videoEl.videoWidth > 0 && videoEl.videoHeight > 0);
  if (hasLiveFrame) {
    const cacheCtx = lastFrameCanvas.getContext("2d");
    cacheCtx.drawImage(videoEl, 0, 0, lastFrameCanvas.width, lastFrameCanvas.height);
    state[hasCachedFlagKey] = true;
    offscreenCtx.drawImage(videoEl, 0, 0, gw, gh);
  } else if (state[hasCachedFlagKey]) {
    offscreenCtx.drawImage(lastFrameCanvas, 0, 0, gw, gh);
  } else {
    const t = state.cursorS * 0.45;
    const grad = offscreenCtx.createLinearGradient(0, 0, gw, gh);
    grad.addColorStop(0, "#0b1936");
    grad.addColorStop(0.55, "#152b54");
    grad.addColorStop(1, "#091326");
    offscreenCtx.fillStyle = grad;
    offscreenCtx.fillRect(0, 0, gw, gh);

    const cx = (Math.sin(t) * 0.35 + 0.5) * gw;
    const cy = (Math.cos(t * 0.8) * 0.25 + 0.45) * gh;
    offscreenCtx.fillStyle = accentColor;
    offscreenCtx.beginPath();
    offscreenCtx.arc(cx, cy, Math.max(2, gh * 0.16), 0, Math.PI * 2);
    offscreenCtx.fill();
  }

  ctx.clearRect(0, 0, w, h);
  ctx.imageSmoothingEnabled = (sample.level ?? 0) >= 3;
  ctx.drawImage(offscreenPreview, 0, 0, gw, gh, 0, 0, w, h);

  ctx.fillStyle = "rgba(2, 6, 23, 0.72)";
  ctx.fillRect(6, h - 24, Math.min(w - 12, labelText.length * 7.4 + 14), 18);
  ctx.fillStyle = "#ffffff";
  ctx.font = "bold 11px ui-monospace, monospace";
  ctx.fillText(labelText, 12, h - 11);

  if (sample.in_stall || sample.in_startup) {
    ctx.fillStyle = sample.in_stall ? "rgba(127, 29, 29, 0.52)" : "rgba(15, 23, 42, 0.56)";
    ctx.fillRect(0, 0, w, h);
    const angle = (performance.now() * 0.008) % (Math.PI * 2);
    ctx.strokeStyle = sample.in_stall ? "#fca5a5" : "#fde68a";
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(w / 2, h / 2 - 6, 14, angle, angle + Math.PI * 1.35);
    ctx.stroke();

    ctx.fillStyle = "#ffffff";
    ctx.font = "bold 12px ui-sans-serif, system-ui, sans-serif";
    ctx.textAlign = "center";
    ctx.fillText(sample.in_stall ? "STALL · REBUFFERING" : "STARTUP BUFFERING", w / 2, h / 2 + 24);
    ctx.textAlign = "start";
  }
}

function updateBufferTank(waveEl, valEl, bufferS) {
  const safeBuf = Number.isFinite(bufferS) ? Math.max(0, bufferS) : 0;
  valEl.textContent = `${safeBuf.toFixed(2)} s`;
  const fillPct = Math.min(1, safeBuf / MAX_BUFFER);
  const topY = 26 - fillPct * 22;
  const amp = prefersReducedMotion() ? 0 : 1.5;
  const dy1 = Math.sin(state.wavePhase) * amp;
  const dy2 = Math.cos(state.wavePhase) * amp;
  waveEl.setAttribute(
    "d",
    `M0,28 L0,${(topY + dy1).toFixed(1)} Q50,${(topY - dy2).toFixed(1)} 100,${(topY + dy1).toFixed(1)} T200,${(topY - dy1).toFixed(1)} L200,28 Z`
  );
}

function drawTimelineChart(run) {
  const rect = chartFrame.getBoundingClientRect();
  const width = Math.max(320, Math.floor(rect.width));
  const height = Math.max(400, Math.floor(rect.height));
  const dpr = Math.min(2, window.devicePixelRatio || 1);

  timelineCanvas.width = Math.floor(width * dpr);
  timelineCanvas.height = Math.floor(height * dpr);
  const ctx = timelineCanvas.getContext("2d");
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, width, height);

  timelineSvg.setAttribute("viewBox", `0 0 ${width} ${height}`);
  svgCurves.replaceChildren();
  svgPins.replaceChildren();
  svgBrush.replaceChildren();

  const padL = 56;
  const padR = 16;
  const plotW = Math.max(120, width - padL - padR);
  const gap = 22;
  const trackH = Math.floor((height - 44 - gap * 2) / 3);
  const trackStarts = [18, 18 + trackH + gap, 18 + (trackH + gap) * 2];
  const duration = Math.max(1, run.durationS);
  const xForT = (t) => padL + (Math.max(0, Math.min(duration, t)) / duration) * plotW;

  const netRates = [];
  const sampleCount = 180;
  for (let i = 0; i <= sampleCount; i += 1) {
    netRates.push({ t: (i / sampleCount) * duration, kbps: run.trace.rateAt((i / sampleCount) * duration) });
  }
  const maxNet = Math.max(6500, ...netRates.map((p) => p.kbps)) * 1.06;
  const maxBuf = Math.max(
    16,
    Math.ceil(
      Math.max(
        12,
        ...run.runA.steps.map((s) => s.buffer_s),
        ...run.runB.steps.map((s) => s.buffer_s)
      ) / 4
    ) * 4
  );
  const maxRate = 6500;
  const topPad = 22;
  const usableH = Math.max(30, trackH - topPad - 4);
  const yForVal = (y0, maxV, val) =>
    y0 + topPad + usableH - (Math.min(maxV, Math.max(0, val)) / maxV) * usableH;

  const tracks = [
    { title: "Network Bandwidth (kbps)", y0: trackStarts[0], max: maxNet },
    { title: `Buffer Depth (s · cap ${MAX_BUFFER.toFixed(0)}s)`, y0: trackStarts[1], max: maxBuf },
    { title: "Selected Bitrate (kbps)", y0: trackStarts[2], max: maxRate },
  ];

  // Draw grids & stall spans on canvas
  for (const tr of tracks) {
    ctx.fillStyle = "rgba(12, 21, 38, 0.72)";
    ctx.fillRect(padL, tr.y0, plotW, trackH);
    ctx.strokeStyle = "rgba(148, 163, 184, 0.14)";
    ctx.lineWidth = 1;
    ctx.strokeRect(padL, tr.y0, plotW, trackH);

    ctx.fillStyle = "#cbd5e1";
    ctx.font = "600 11px ui-sans-serif, system-ui, sans-serif";
    ctx.fillText(tr.title, padL + 8, tr.y0 + 14);

    for (const frac of [0.25, 0.5, 0.75, 1.0]) {
      const gy = yForVal(tr.y0, tr.max, tr.max * frac);
      ctx.beginPath();
      ctx.moveTo(padL, gy);
      ctx.lineTo(padL + plotW, gy);
      ctx.strokeStyle = "rgba(148, 163, 184, 0.08)";
      ctx.stroke();

      ctx.fillStyle = "#64748b";
      ctx.font = "10px ui-monospace, monospace";
      ctx.fillText(String(Math.round(tr.max * frac)), 8, gy + 3);
    }

    // Shade stalls
    for (const [steps, fillCol] of [
      [run.runA.steps, "rgba(251, 113, 133, 0.18)"],
      [run.runB.steps, "rgba(239, 68, 68, 0.24)"],
    ]) {
      for (const s of steps) {
        if (s.stall_s > 0) {
          const sx = xForT(s.finished_at - s.stall_s);
          const sw = Math.max(2, xForT(s.finished_at) - sx);
          ctx.fillStyle = fillCol;
          ctx.fillRect(sx, tr.y0 + topPad, sw, usableH + 4);
        }
      }
    }
  }

  // Time axis labels
  ctx.fillStyle = "#94a3b8";
  ctx.font = "10px ui-monospace, monospace";
  const lastY = trackStarts[2] + trackH + 14;
  for (let i = 0; i <= 5; i += 1) {
    const tVal = (duration * i) / 5;
    const x = xForT(tVal);
    ctx.fillText(`${tVal.toFixed(0)}s`, i === 5 ? x - 24 : x - 8, lastY);
  }

  // Track 0: Network curve
  let netD = "";
  for (let i = 0; i < netRates.length; i += 1) {
    const x = xForT(netRates[i].t);
    const y = yForVal(trackStarts[0], maxNet, netRates[i].kbps);
    netD += `${i === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)} `;
  }
  svgCurves.appendChild(
    createSvgEl("path", {
      d: netD.trim(),
      fill: "none",
      stroke: COLOR_NET,
      "stroke-width": 1.8,
      "stroke-dasharray": "4 3",
    })
  );

  // Track 1: Buffer curves & Track 2: Bitrate step curves
  const buildSeries = (steps, yValFn, y0, maxV, stepped = false) => {
    let d = "";
    for (let i = 0; i < steps.length; i += 1) {
      const s = steps[i];
      const val = yValFn(s);
      const y = yForVal(y0, maxV, val);
      const x1 = xForT(s.started_at);
      const x2 = xForT(s.finished_at);
      if (stepped) {
        d += `${i === 0 ? "M" : "L"}${x1.toFixed(1)},${y.toFixed(1)} L${x2.toFixed(1)},${y.toFixed(1)} `;
      } else {
        d += `${i === 0 ? "M" : "L"}${x2.toFixed(1)},${y.toFixed(1)} `;
      }
    }
    return d.trim();
  };

  for (const [steps, color, dash] of [
    [run.runA.steps, COLOR_A, "6 3"],
    [run.runB.steps, COLOR_B, "none"],
  ]) {
    svgCurves.appendChild(
      createSvgEl("path", {
        d: buildSeries(steps, (s) => s.buffer_s, trackStarts[1], maxBuf, false),
        fill: "none",
        stroke: color,
        "stroke-width": 2,
        "stroke-dasharray": dash === "none" ? "" : dash,
      })
    );
    svgCurves.appendChild(
      createSvgEl("path", {
        d: buildSeries(steps, (s) => LEVELS[s.level], trackStarts[2], maxRate, true),
        fill: "none",
        stroke: color,
        "stroke-width": 2.2,
        "stroke-dasharray": dash === "none" ? "" : dash,
      })
    );
  }

  // Clickable Event Pins for stalls & switches (positioned cleanly below header row)
  const pins = [];
  for (const [steps, polLabel, col] of [
    [run.runA.steps, "A", COLOR_A],
    [run.runB.steps, "B", COLOR_B],
  ]) {
    let prev = null;
    for (const s of steps) {
      if (s.stall_s > 0) {
        pins.push({ time: s.finished_at, type: "stall", title: `${polLabel} Stall (${s.stall_s.toFixed(1)}s)`, col: COLOR_STALL });
      } else if (prev !== null && s.level !== prev) {
        pins.push({ time: s.started_at, type: "switch", title: `${polLabel} Switch → ${LEVELS[s.level]}k`, col });
      }
      prev = s.level;
    }
  }
  const deduped = pins
    .sort((a, b) => a.time - b.time)
    .filter((pin, idx, arr) => idx === 0 || pin.type === "stall" || pin.time - arr[idx - 1].time > 8);

  for (const pin of deduped.slice(0, 60)) {
    const px = xForT(pin.time);
    const py = pin.type === "stall" ? trackStarts[1] + trackH - 8 : trackStarts[2] + topPad + 6;
    const dot = createSvgEl("circle", {
      cx: px.toFixed(1),
      cy: py,
      r: pin.type === "stall" ? 4.5 : 3.2,
      fill: pin.col,
      stroke: "#020617",
      "stroke-width": 1.2,
      style: "cursor:pointer",
    });
    const title = createSvgEl("title");
    title.textContent = `${pin.title} @ ${pin.time.toFixed(1)}s`;
    dot.appendChild(title);
    dot.addEventListener("click", (ev) => {
      ev.stopPropagation();
      stopPlayback();
      updateCursor(pin.time);
    });
    svgPins.appendChild(dot);
  }

  state.timelineLayout = { width, height, padL, plotW, duration, trackStarts, trackH };
  drawPlayhead();
}

function drawPlayhead() {
  if (!state.timelineLayout) return;
  svgPlayhead.replaceChildren();
  const { padL, plotW, duration, trackStarts, trackH } = state.timelineLayout;
  const x = padL + (Math.max(0, Math.min(duration, state.cursorS)) / Math.max(1, duration)) * plotW;
  const yTop = trackStarts[0];
  const yBot = trackStarts[2] + trackH;

  svgPlayhead.appendChild(
    createSvgEl("line", {
      x1: x.toFixed(1),
      x2: x.toFixed(1),
      y1: yTop,
      y2: yBot,
      stroke: "#ffffff",
      "stroke-width": 1.5,
      "stroke-opacity": 0.9,
    })
  );
  svgPlayhead.appendChild(
    createSvgEl("circle", {
      cx: x.toFixed(1),
      cy: yTop + 6,
      r: 4,
      fill: COLOR_B,
      stroke: "#ffffff",
      "stroke-width": 1.5,
    })
  );
}

function updateCursor(newCursorS) {
  if (!state.lastRun) return;
  const run = state.lastRun;
  state.cursorS = Math.max(0, Math.min(state.durationS, newCursorS));
  timeSlider.value = state.cursorS.toFixed(2);

  const sampleA = sampleCursor(run.runA, run.trace, state.cursorS);
  const sampleB = sampleCursor(run.runB, run.trace, state.cursorS);

  readoutTime.textContent = `${state.cursorS.toFixed(2)} s`;
  readoutNet.textContent = `${Math.round(sampleA.net_kbps)} kbps`;

  const stateTagA = sampleA.in_stall ? "STALL" : sampleA.in_startup ? "STARTUP" : "PLAYING";
  const stateTagB = sampleB.in_stall ? "STALL" : sampleB.in_startup ? "STARTUP" : "PLAYING";
  readoutA.textContent = `${sampleA.bitrate_kbps ?? "—"} kbps · ${formatNumber(sampleA.buffer_s, 1)}s (${stateTagA})`;
  readoutB.textContent = `${sampleB.bitrate_kbps ?? "—"} kbps · ${formatNumber(sampleB.buffer_s, 1)}s (${stateTagB})`;

  previewMetaA.textContent = `${sampleA.bitrate_kbps ?? "—"} kbps · Q ${formatNumber(sampleA.quality, 1)}`;
  previewMetaB.textContent = `${sampleB.bitrate_kbps ?? "—"} kbps · Q ${formatNumber(sampleB.quality, 1)}`;
  previewWrapA.classList.toggle("is-stalled", sampleA.in_stall);
  previewWrapB.classList.toggle("is-stalled", sampleB.in_stall);

  syncVideoElement(simVideoA, sampleA);
  syncVideoElement(simVideoB, sampleB);
  drawPreviewFrame(previewCanvasA, simVideoA, lastVideoFrameA, "hasFrameA", sampleA, COLOR_A, `${run.policyA.short} · ${sampleA.bitrate_kbps ?? "—"}k`);
  drawPreviewFrame(previewCanvasB, simVideoB, lastVideoFrameB, "hasFrameB", sampleB, COLOR_B, `${run.policyB.short} · ${sampleB.bitrate_kbps ?? "—"}k`);
  updateBufferTank(tankAWave, tankAVal, sampleA.buffer_s);
  updateBufferTank(tankBWave, tankBVal, sampleB.buffer_s);

  updateLavaBrainUI(run, sampleA, sampleB);
  drawPlayhead();
}

function stopPlayback() {
  state.playing = false;
  if (state.rafId !== null) {
    cancelAnimationFrame(state.rafId);
    state.rafId = null;
  }
  simVideoA?.pause?.();
  simVideoB?.pause?.();
  playBtn.disabled = false;
  pauseBtn.disabled = true;
}

function startPlayback() {
  if (!state.lastRun || state.playing) return;
  if (state.cursorS >= state.durationS - 0.01) {
    updateCursor(0);
  }
  state.playing = true;
  state.lastFrameMs = performance.now();
  playBtn.disabled = true;
  pauseBtn.disabled = false;

  const tick = (nowMs) => {
    if (!state.playing) return;
    const dt = Math.min(0.25, Math.max(0, (nowMs - state.lastFrameMs) / 1000));
    state.lastFrameMs = nowMs;
    state.wavePhase += dt * 4.2;
    const nextT = state.cursorS + dt * state.speed;
    if (nextT >= state.durationS) {
      updateCursor(state.durationS);
      stopPlayback();
      return;
    }
    updateCursor(nextT);
    state.rafId = requestAnimationFrame(tick);
  };
  state.rafId = requestAnimationFrame(tick);
}

function getSortedFilteredCompareRows() {
  const { policy, clip, trace } = state.matrixFilters;
  const rows = state.compareRows.filter(
    (r) =>
      (policy === "all" || r.policyId === policy) &&
      (clip === "all" || r.clip === clip) &&
      (trace === "all" || r.trace === trace)
  );
  const { key, dir } = state.matrixSort;
  const mult = dir === "asc" ? 1 : -1;
  rows.sort((a, b) => {
    const va = a[key];
    const vb = b[key];
    if (typeof va === "string" && typeof vb === "string") {
      return va.localeCompare(vb) * mult;
    }
    return (Number(va) - Number(vb)) * mult;
  });
  return rows;
}

function renderCompareFilters() {
  const renderSet = (container, key, options) => {
    container.replaceChildren();
    for (const [val, label] of options) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "pill";
      if (state.matrixFilters[key] === val) btn.classList.add("is-active");
      btn.textContent = label;
      btn.addEventListener("click", () => {
        state.matrixFilters[key] = val;
        renderCompareFilters();
        renderCompareTable();
      });
      container.appendChild(btn);
    }
  };

  renderSet(filterPolicyGroup, "policy", [
    ["all", "All"],
    ...[...POLICIES.values()].map((p) => [p.id, p.short]),
  ]);
  renderSet(filterClipGroup, "clip", [
    ["all", "All"],
    ...Object.keys(state.clips).map((c) => [c, c]),
  ]);
  renderSet(filterTraceGroup, "trace", [
    ["all", "All"],
    ...[...state.traces.keys()].map((t) => [t, t]),
  ]);
}

function renderCompareTable() {
  compareBody.replaceChildren();
  const rows = getSortedFilteredCompareRows();
  const activeClip = clipSelect.value;
  const activeTrace = traceSelect.value;
  const activeA = policyASelect.value;
  const activeB = policyBSelect.value;

  for (const r of rows) {
    const tr = document.createElement("tr");
    tr.className = "is-clickable";
    if (r.clip === activeClip && r.trace === activeTrace && (r.policyId === activeA || r.policyId === activeB)) {
      tr.classList.add("is-selected-pair");
    }

    const addCell = (txt) => {
      const td = document.createElement("td");
      td.textContent = txt;
      tr.appendChild(td);
      return td;
    };

    addCell(r.policyLabel);
    addCell(r.clip);
    addCell(r.trace);
    addCell(r.qualitySource);

    // Mean quality micro-bar
    const qTd = document.createElement("td");
    const qWrap = document.createElement("span");
    qWrap.className = "micro-bar-wrap";
    const qTxt = document.createElement("span");
    qTxt.textContent = formatNumber(r.quality, 2);
    const qBar = document.createElement("span");
    qBar.className = "micro-bar";
    const qFill = document.createElement("span");
    qFill.className = "micro-bar-fill";
    qFill.style.width = `${Math.min(100, Math.max(2, r.quality)).toFixed(0)}%`;
    qBar.appendChild(qFill);
    qWrap.append(qTxt, qBar);
    qTd.appendChild(qWrap);
    tr.appendChild(qTd);

    addCell(formatNumber(r.transferredMb, 2));
    addCell(formatNumber(r.qualityPerMb, 3));
    addCell(formatNumber(r.startupS, 2));
    addCell(String(r.stallCount));
    addCell(formatNumber(r.totalStallS, 2));

    // Stalled (%) micro-bar
    const sTd = document.createElement("td");
    const sWrap = document.createElement("span");
    sWrap.className = "micro-bar-wrap";
    const sPct = r.rebufferRatio * 100;
    const sTxt = document.createElement("span");
    sTxt.textContent = `${formatNumber(sPct, 2)}%`;
    const sBar = document.createElement("span");
    sBar.className = "micro-bar";
    const sFill = document.createElement("span");
    sFill.className = "micro-bar-fill micro-bar-stall";
    sFill.style.width = `${Math.min(100, sPct * 5).toFixed(0)}%`;
    sBar.appendChild(sFill);
    sWrap.append(sTxt, sBar);
    sTd.appendChild(sWrap);
    tr.appendChild(sTd);

    addCell(String(r.qualitySwitches));

    tr.addEventListener("click", () => {
      clipSelect.value = r.clip;
      if (state.traces.has(r.trace)) traceSelect.value = r.trace;
      policyBSelect.value = r.policyId;
      syncControlsUI();
      runSimulation(true);
    });

    compareBody.appendChild(tr);
  }
}

function updateCompareMatrix(deviceProfile, dataCapMb) {
  const activeTraces = new Map();
  for (const [name, tr] of state.traces.entries()) {
    activeTraces.set(
      name,
      state.dropOverride && state.dropOverride.baseName === name ? state.dropOverride.trace : tr
    );
  }

  const matrixPolicies = [...POLICIES.values()].map((spec) => ({
    id: spec.id,
    label: spec.label,
    fn: spec.fn,
    createPolicy: spec.isLava
      ? ({ clip, deviceProfile: dev }) =>
          createLavaController({
            mode: spec.lavaMode,
            dataCapMb,
            totalSegments: clip.segments.length,
            deviceMaxLevel: dev.maxLevel,
          })
      : undefined,
  }));

  state.compareRows = buildCompareMatrix({
    clips: state.clips,
    traces: activeTraces,
    policies: matrixPolicies,
    deviceProfile,
    qualityTable: state.qualityTable,
    maxBuffer: MAX_BUFFER,
  });

  const capStr = dataCapMb ? ` · Data Cap ${dataCapMb.toFixed(0)} MB` : "";
  compareSubtitle.textContent = `${state.compareRows.length} simulations (${deviceProfile.label}, MAX_BUFFER ${MAX_BUFFER.toFixed(0)}s${capStr}) · Click any row to load into Studio`;
  renderCompareFilters();
  renderCompareTable();
}

function runSimulation(animateCurves = true) {
  stopPlayback();

  const clipName = clipSelect.value;
  const traceName = traceSelect.value;
  const rawClip = state.clips[clipName];
  const trace = getEffectiveTrace();
  const policyA = POLICIES.get(policyASelect.value);
  const policyB = POLICIES.get(policyBSelect.value);
  const deviceProfile = DEVICE_PROFILES[deviceSelect.value] ?? DEVICE_PROFILES.tv;
  const dataCapMb = getParsedDataCapMb();

  if (!rawClip || !trace || !policyA || !policyB) {
    showEmptyState("Select a valid clip, network trace, and two policies to run the simulation.");
    return;
  }

  const { clip: effectiveClip, qualitySource } = resolveClipQuality(rawClip, state.qualityTable);

  try {
    const instA = instantiatePolicy(policyA, effectiveClip, deviceProfile, dataCapMb);
    const instB = instantiatePolicy(policyB, effectiveClip, deviceProfile, dataCapMb);

    const runA = simulate({
      clip: effectiveClip,
      trace,
      policy: instA.fn,
      options: { maxLevel: deviceProfile.maxLevel, maxBuffer: MAX_BUFFER },
    });
    const runB = simulate({
      clip: effectiveClip,
      trace,
      policy: instB.fn,
      options: { maxLevel: deviceProfile.maxLevel, maxBuffer: MAX_BUFFER },
    });

    const statsA = computePlaybackStats(runA);
    const statsB = computePlaybackStats(runB);
    const explanationsA = instA.controller ? instA.controller.explainAll() : null;
    const explanationsB = instB.controller ? instB.controller.explainAll() : null;

    const durationS = Math.max(runA.ended_at, runB.ended_at, effectiveClip.segments.length * SECONDS);
    state.durationS = durationS;
    state.animateCurves = animateCurves;
    state.lastRun = {
      clip: effectiveClip,
      traceName,
      trace,
      policyA,
      policyB,
      deviceProfile,
      dataCapMb,
      qualitySource,
      runA,
      runB,
      statsA,
      statsB,
      sumA: runA.summary,
      sumB: runB.summary,
      lavaCtrlA: instA.controller,
      lavaCtrlB: instB.controller,
      explanationsA,
      explanationsB,
      durationS,
    };

    // Update labels & badges
    qualitySourceBadge.textContent = qualitySource === "imported VMAF" ? "imported VMAF" : "proxy";
    deviceBadge.textContent = deviceProfile.label;
    summaryLabelA.textContent = `A: ${policyA.short}`;
    summaryLabelB.textContent = `B: ${policyB.short}`;
    if (dataCapMb) {
      capActiveBadge.hidden = false;
      capActiveBadge.textContent = `LAVA Cap: ${dataCapMb.toFixed(0)} MB`;
    } else {
      capActiveBadge.hidden = true;
    }

    colAHeader.textContent = `A: ${policyA.short}`;
    colBHeader.textContent = `B: ${policyB.short}`;
    previewTitleA.textContent = `A: ${policyA.short}`;
    previewTitleB.textContent = `B: ${policyB.short}`;
    legendA.textContent = policyA.short;
    legendB.textContent = policyB.short;
    deviceBezel.dataset.device = deviceProfile.id;
    bezelCapLabel.textContent = `${deviceProfile.id.toUpperCase()} · ${LEVELS[deviceProfile.maxLevel]} kbps cap`;

    timeSlider.min = "0";
    timeSlider.max = durationS.toFixed(2);
    timeSlider.value = "0";

    hideEmptyState();
    renderSummaryCards(state.lastRun);
    renderSummaryTable(state.lastRun);
    renderAutomatedInsights(state.lastRun);
    updateCompareMatrix(deviceProfile, dataCapMb);
    renderScatterPlot(state.lastRun);
    drawTimelineChart(state.lastRun);
    updateCursor(0);
    markDirty(false);
    saveSelection();

    const dropNote = state.dropOverride ? " (tunnel drop active)" : "";
    const capNote = dataCapMb ? `, cap ${dataCapMb} MB` : "";
    setStatus(
      `Ready: ${clipName} × ${traceName}${dropNote} (${policyA.short} vs ${policyB.short}, ${deviceProfile.id}${capNote}) · quality: ${qualitySource}.`
    );
  } catch (err) {
    showEmptyState(`Simulation error: ${err?.message ?? String(err)}`);
    setStatus(`Simulation failed: ${err?.message ?? String(err)}`, true);
  }
}

function jumpToNextEvent(direction) {
  if (!state.lastRun) return;
  const run = state.lastRun;
  const times = [];
  for (const steps of [run.runA.steps, run.runB.steps]) {
    let prev = null;
    for (const s of steps) {
      if (s.stall_s > 0) times.push(s.finished_at);
      else if (prev !== null && s.level !== prev) times.push(s.started_at);
      prev = s.level;
    }
  }
  const unique = [...new Set(times.map((t) => Number(t.toFixed(2))))].sort((a, b) => a - b);
  if (unique.length === 0) return;

  stopPlayback();
  if (direction > 0) {
    const next = unique.find((t) => t > state.cursorS + 0.15) ?? unique[0];
    updateCursor(next);
  } else {
    const prevList = unique.filter((t) => t < state.cursorS - 0.15);
    updateCursor(prevList.length ? prevList[prevList.length - 1] : unique[unique.length - 1]);
  }
}

function jumpToKeyDifference() {
  if (!state.lastRun) return;
  const run = state.lastRun;
  let bestIdx = 0;
  let bestScore = -1;
  for (let i = 0; i < run.clip.segments.length; i += 1) {
    const sa = run.runA.steps[i];
    const sb = run.runB.steps[i];
    if (!sa || !sb) continue;
    const stallDelta = Math.abs(sa.stall_s - sb.stall_s) * 20;
    const levelDelta = Math.abs(sa.level - sb.level) * 5;
    const score = stallDelta + levelDelta;
    if (score > bestScore) {
      bestScore = score;
      bestIdx = i;
    }
  }
  seekToSegment(bestIdx);
}

function handleTraceCsvFile(file) {
  if (!file) return;
  if (file.size === 0) {
    uploadStatus.textContent = "Trace error: uploaded file is empty.";
    uploadStatus.classList.add("is-error");
    return;
  }
  const reader = new FileReader();
  reader.onload = () => {
    try {
      const text = String(reader.result ?? "");
      const trace = parseTrace(text);
      const name = file.name.replace(/\.csv$/i, "").trim() || "custom-trace";
      if (state.customTraceName && state.customTraceName !== name) {
        state.traces.delete(state.customTraceName);
      }
      state.customTraceName = name;
      state.traces.set(name, trace);
      populateSelects();
      traceSelect.value = name;
      clearTunnelDrop();
      syncControlsUI();
      uploadStatus.textContent = `Loaded custom trace '${name}' (${trace.times.length} rows).`;
      uploadStatus.classList.remove("is-error");
      runSimulation(true);
    } catch (err) {
      uploadStatus.textContent = `Trace error: ${err?.message ?? String(err)}`;
      uploadStatus.classList.add("is-error");
    }
  };
  reader.onerror = () => {
    uploadStatus.textContent = "Trace error: could not read file.";
    uploadStatus.classList.add("is-error");
  };
  reader.readAsText(file);
}

function setSimulationVideo(srcUrl, displayName, isCustom, objectUrlToTrack = null) {
  if (state.videoObjectUrl && state.videoObjectUrl !== objectUrlToTrack) {
    URL.revokeObjectURL(state.videoObjectUrl);
  }
  state.videoObjectUrl = objectUrlToTrack;
  state.videoUrl = srcUrl;
  state.videoIsCustom = isCustom;
  state.videoName = displayName;
  state.hasFrameA = false;
  state.hasFrameB = false;
  videoResetBtn.hidden = !isCustom;
  videoStatus.classList.remove("is-error");
  videoStatus.textContent = isCustom
    ? `Loaded custom video '${displayName}' — synced to Policy A & B.`
    : `Video source: bundled sample (${displayName})`;

  for (const vid of [simVideoA, simVideoB]) {
    if (!vid) continue;
    vid.pause();
    vid.src = srcUrl;
    vid.load();
  }
}

async function initBundledSampleVideo() {
  try {
    const res = await fetch(SAMPLE_VIDEO_URL);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const blob = await res.blob();
    state.sampleBlobUrl = URL.createObjectURL(blob);
    if (!state.videoIsCustom) {
      setSimulationVideo(state.sampleBlobUrl, "training-ground.mp4", false, null);
    }
  } catch {
    if (!state.videoIsCustom) {
      setSimulationVideo(SAMPLE_VIDEO_URL, "training-ground.mp4", false, null);
    }
  }
}

function restoreBundledVideo(errorMsg = null) {
  videoUpload.value = "";
  setSimulationVideo(state.sampleBlobUrl || SAMPLE_VIDEO_URL, "training-ground.mp4", false, null);
  if (errorMsg) {
    videoStatus.textContent = errorMsg;
    videoStatus.classList.add("is-error");
  }
  if (state.lastRun) updateCursor(state.cursorS);
}

function handleVideoFile(file) {
  if (!file) return;
  if (file.size === 0) {
    videoStatus.textContent = "Video error: uploaded file is empty.";
    videoStatus.classList.add("is-error");
    return;
  }
  const hasVideoExt = /\.(mp4|webm|ogg|mov|m4v)$/i.test(file.name || "");
  if (file.type && !file.type.startsWith("video/") && !hasVideoExt) {
    videoStatus.textContent = "Video error: choose a valid video file (MP4, WebM, MOV, or OGG).";
    videoStatus.classList.add("is-error");
    return;
  }
  const objectUrl = URL.createObjectURL(file);
  setSimulationVideo(objectUrl, file.name, true, objectUrl);
}

function handleVmafCsvFile(file) {
  if (!file) return;
  if (file.size === 0) {
    vmafStatus.textContent = "Quality error: uploaded VMAF CSV is empty.";
    vmafStatus.classList.add("is-error");
    return;
  }
  const reader = new FileReader();
  reader.onload = () => {
    try {
      const text = String(reader.result ?? "");
      const table = parseQualityTableCsv(text);
      state.qualityTable = table;
      state.qualityTableName = file.name;
      vmafClearBtn.hidden = false;
      vmafStatus.textContent = `Loaded VMAF table '${file.name}' (${table.size} rows).`;
      vmafStatus.classList.remove("is-error");
      runSimulation(true);
    } catch (err) {
      vmafStatus.textContent = `Quality error: ${err?.message ?? String(err)}`;
      vmafStatus.classList.add("is-error");
    }
  };
  reader.onerror = () => {
    vmafStatus.textContent = "Quality error: could not read VMAF file.";
    vmafStatus.classList.add("is-error");
  };
  reader.readAsText(file);
}

function setupDropzone(zoneEl, onFile) {
  zoneEl.addEventListener("dragover", (ev) => {
    ev.preventDefault();
    zoneEl.classList.add("is-dragover");
  });
  zoneEl.addEventListener("dragleave", () => {
    zoneEl.classList.remove("is-dragover");
  });
  zoneEl.addEventListener("drop", (ev) => {
    ev.preventDefault();
    zoneEl.classList.remove("is-dragover");
    const file = ev.dataTransfer?.files?.[0];
    if (file) onFile(file);
  });
}

function wireEvents() {
  form.addEventListener("submit", (ev) => {
    ev.preventDefault();
    runSimulation(true);
  });

  // Explicit change listeners on all 5 synced selects (also cancels & reruns cleanly)
  clipSelect.addEventListener("change", () => {
    stopPlayback();
    syncControlsUI();
    runSimulation(true);
  });
  traceSelect.addEventListener("change", () => {
    stopPlayback();
    if (state.dropOverride && state.dropOverride.baseName !== traceSelect.value) {
      clearTunnelDrop();
    }
    syncControlsUI();
    runSimulation(true);
  });
  policyASelect.addEventListener("change", () => {
    stopPlayback();
    syncControlsUI();
    runSimulation(true);
  });
  policyBSelect.addEventListener("change", () => {
    stopPlayback();
    syncControlsUI();
    runSimulation(true);
  });
  deviceSelect.addEventListener("change", () => {
    stopPlayback();
    syncControlsUI();
    runSimulation(true);
  });

  dataCapInput.addEventListener("change", () => {
    syncCapChipStates();
    syncPresetStates();
    runSimulation(true);
  });
  dataCapInput.addEventListener("input", () => {
    syncCapChipStates();
    syncPresetStates();
    markDirty(true);
  });

  for (const btn of capChips) {
    btn.addEventListener("click", () => {
      dataCapInput.value = btn.dataset.cap ?? "";
      syncCapChipStates();
      syncPresetStates();
      runSimulation(true);
    });
  }

  for (const btn of presetButtons) {
    btn.addEventListener("click", () => {
      const preset = DEMO_PRESETS[btn.dataset.preset];
      if (!preset) return;
      stopPlayback();
      clearTunnelDrop();
      if (state.clips[preset.clip]) clipSelect.value = preset.clip;
      if (state.traces.has(preset.trace)) traceSelect.value = preset.trace;
      policyASelect.value = preset.policyA;
      policyBSelect.value = preset.policyB;
      deviceSelect.value = preset.device;
      dataCapInput.value = preset.dataCapMb;
      syncControlsUI();
      runSimulation(true);
    });
  }

  injectDropBtn.addEventListener("click", () => {
    const dur = Math.max(80, state.durationS || 120);
    const startS = Math.round(dur * 0.25);
    applyTunnelDrop(startS, startS + 40);
  });

  clearDropBtn.addEventListener("click", () => {
    clearTunnelDrop();
    runSimulation(true);
  });

  videoUpload.addEventListener("change", () => {
    handleVideoFile(videoUpload.files?.[0]);
  });
  videoResetBtn.addEventListener("click", () => {
    restoreBundledVideo();
  });
  setupDropzone(videoDropzone, handleVideoFile);

  for (const vid of [simVideoA, simVideoB]) {
    if (!vid) continue;
    const refreshFrame = () => {
      if (state.lastRun && !state.playing) {
        updateCursor(state.cursorS);
      }
    };
    vid.addEventListener("loadeddata", refreshFrame);
    vid.addEventListener("seeked", refreshFrame);
    vid.addEventListener("error", () => {
      if (state.videoIsCustom) {
        restoreBundledVideo(`Video error: browser could not decode '${state.videoName}'. Restored bundled sample.`);
      }
    });
  }

  traceUpload.addEventListener("change", () => {
    handleTraceCsvFile(traceUpload.files?.[0]);
  });
  vmafUpload.addEventListener("change", () => {
    handleVmafCsvFile(vmafUpload.files?.[0]);
  });
  vmafClearBtn.addEventListener("click", () => {
    state.qualityTable = null;
    state.qualityTableName = "";
    vmafUpload.value = "";
    vmafClearBtn.hidden = true;
    vmafStatus.textContent = "Quality scores: proxy";
    vmafStatus.classList.remove("is-error");
    runSimulation(true);
  });

  setupDropzone(traceDropzone, handleTraceCsvFile);
  setupDropzone(vmafDropzone, handleVmafCsvFile);

  // Preview Wipe / Dual
  const setPreviewMode = (mode) => {
    state.previewMode = mode;
    previewStage.classList.toggle("mode-wipe", mode === "wipe");
    previewStage.classList.toggle("mode-dual", mode === "dual");
    modeWipeBtn.setAttribute("aria-pressed", String(mode === "wipe"));
    modeDualBtn.setAttribute("aria-pressed", String(mode === "dual"));
  };
  modeWipeBtn.addEventListener("click", () => setPreviewMode("wipe"));
  modeDualBtn.addEventListener("click", () => setPreviewMode("dual"));
  wipeSlider.addEventListener("input", () => {
    previewStage.style.setProperty("--wipe-pct", `${wipeSlider.value}%`);
  });

  // Playback Transport
  playBtn.addEventListener("click", startPlayback);
  pauseBtn.addEventListener("click", stopPlayback);
  prevEventBtn.addEventListener("click", () => jumpToNextEvent(-1));
  nextEventBtn.addEventListener("click", () => jumpToNextEvent(1));
  jumpDiffBtn.addEventListener("click", jumpToKeyDifference);

  for (const btn of speedButtons) {
    btn.addEventListener("click", () => {
      state.speed = Number(btn.dataset.speed) || 1;
      for (const b of speedButtons) {
        b.setAttribute("aria-pressed", String(b === btn));
      }
    });
  }

  timeSlider.addEventListener("input", () => {
    stopPlayback();
    updateCursor(Number(timeSlider.value) || 0);
  });

  prevSegBtn.addEventListener("click", () => {
    if (!state.lastRun) return;
    seekToSegment(activeSegmentIndexAt(state.lastRun, state.cursorS) - 1);
  });
  nextSegBtn.addEventListener("click", () => {
    if (!state.lastRun) return;
    seekToSegment(activeSegmentIndexAt(state.lastRun, state.cursorS) + 1);
  });

  // Scatter toggle
  scatterToggleBtn.addEventListener("click", () => {
    const show = scatterPanel.hidden;
    scatterPanel.hidden = !show;
    scatterToggleBtn.setAttribute("aria-expanded", String(show));
    scatterToggleBtn.textContent = show ? "Hide Quality vs. Data Scatter" : "Show Quality vs. Data Scatter";
  });

  // Compare Matrix Sorting & Export
  for (const btn of sortButtons) {
    btn.addEventListener("click", () => {
      const key = btn.dataset.sort;
      if (state.matrixSort.key === key) {
        state.matrixSort.dir = state.matrixSort.dir === "asc" ? "desc" : "asc";
      } else {
        state.matrixSort = { key, dir: "asc" };
      }
      renderCompareTable();
    });
  }

  exportCsvBtn.addEventListener("click", () => {
    const csvText = formatCompareCsv(getSortedFilteredCompareRows());
    const blob = new Blob([csvText], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `lava-compare-${deviceSelect.value}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });

  // Interactive Timeline Scrubbing & Bandwidth Drop Brush
  brushModeBtn.addEventListener("click", () => {
    state.brushMode = !state.brushMode;
    brushModeBtn.setAttribute("aria-pressed", String(state.brushMode));
  });

  const timeFromPointer = (ev) => {
    if (!state.timelineLayout) return 0;
    const rect = timelineSvg.getBoundingClientRect();
    const x = ev.clientX - rect.left;
    const { padL, plotW, duration } = state.timelineLayout;
    const frac = Math.max(0, Math.min(1, (x - padL) / Math.max(1, plotW)));
    return frac * duration;
  };

  timelineSvg.addEventListener("pointerdown", (ev) => {
    if (!state.lastRun) return;
    timelineSvg.setPointerCapture?.(ev.pointerId);
    const t = timeFromPointer(ev);
    if (state.brushMode) {
      state.brushDragStartX = t;
      return;
    }
    stopPlayback();
    updateCursor(t);
  });

  timelineSvg.addEventListener("pointermove", (ev) => {
    if (!state.lastRun || !state.timelineLayout) return;
    const t = timeFromPointer(ev);
    if (state.brushMode && state.brushDragStartX !== null) {
      const { padL, plotW, duration, trackStarts, trackH } = state.timelineLayout;
      const x1 = padL + (Math.min(state.brushDragStartX, t) / Math.max(1, duration)) * plotW;
      const x2 = padL + (Math.max(state.brushDragStartX, t) / Math.max(1, duration)) * plotW;
      svgBrush.replaceChildren(
        createSvgEl("rect", {
          x: x1.toFixed(1),
          y: trackStarts[0],
          width: Math.max(4, x2 - x1).toFixed(1),
          height: trackH,
          fill: "rgba(239, 68, 68, 0.25)",
          stroke: "#ef4444",
          "stroke-dasharray": "4 3",
        })
      );
      return;
    }

    if (ev.buttons === 1 && !state.brushMode) {
      updateCursor(t);
    }

    const sA = sampleCursor(state.lastRun.runA, state.lastRun.trace, t);
    const sB = sampleCursor(state.lastRun.runB, state.lastRun.trace, t);
    timelineTooltip.hidden = false;
    timelineTooltip.replaceChildren();
    for (const txt of [
      `Time: ${t.toFixed(1)} s · Net: ${Math.round(sA.net_kbps)} kbps`,
      `A (${state.lastRun.policyA.short}): ${sA.bitrate_kbps ?? "—"}k · Buf ${formatNumber(sA.buffer_s, 1)}s`,
      `B (${state.lastRun.policyB.short}): ${sB.bitrate_kbps ?? "—"}k · Buf ${formatNumber(sB.buffer_s, 1)}s`,
    ]) {
      const span = document.createElement("span");
      span.className = "tooltip-line";
      span.textContent = txt;
      timelineTooltip.appendChild(span);
    }
    const rect = chartFrame.getBoundingClientRect();
    const tipX = Math.min(rect.width - 210, Math.max(12, ev.clientX - rect.left + 12));
    const tipY = Math.max(12, ev.clientY - rect.top - 58);
    timelineTooltip.style.left = `${tipX}px`;
    timelineTooltip.style.top = `${tipY}px`;
  });

  timelineSvg.addEventListener("pointerup", (ev) => {
    if (state.brushMode && state.brushDragStartX !== null) {
      const endT = timeFromPointer(ev);
      const startT = state.brushDragStartX;
      state.brushDragStartX = null;
      state.brushMode = false;
      brushModeBtn.setAttribute("aria-pressed", "false");
      svgBrush.replaceChildren();
      applyTunnelDrop(startT, endT);
    }
  });

  timelineSvg.addEventListener("pointerleave", () => {
    timelineTooltip.hidden = true;
  });

  // Keyboard shortcuts
  document.addEventListener("keydown", (ev) => {
    const tag = ev.target?.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
    if (ev.code === "Space") {
      ev.preventDefault();
      if (state.playing) stopPlayback();
      else startPlayback();
    } else if (ev.code === "ArrowRight") {
      ev.preventDefault();
      if (state.lastRun) seekToSegment(activeSegmentIndexAt(state.lastRun, state.cursorS) + 1);
    } else if (ev.code === "ArrowLeft") {
      ev.preventDefault();
      if (state.lastRun) seekToSegment(activeSegmentIndexAt(state.lastRun, state.cursorS) - 1);
    } else if (ev.key === "1" || ev.key === "2" || ev.key === "3") {
      const map = { "1": 1, "2": 4, "3": 16 };
      state.speed = map[ev.key];
      for (const b of speedButtons) {
        b.setAttribute("aria-pressed", String(Number(b.dataset.speed) === state.speed));
      }
    }
  });

  ytBannerClear?.addEventListener("click", () => {
    youtubeSessionBanner.hidden = true;
    try {
      if (typeof chrome !== "undefined" && chrome.storage?.local) {
        chrome.storage.local.remove([YOUTUBE_CAPTURE_KEY]);
      }
    } catch {
      // Ignore optional storage cleanup errors.
    }
  });

  // Spotlight radial border tracking
  let pointerPending = false;
  document.addEventListener("pointermove", (ev) => {
    if (pointerPending || prefersReducedMotion()) return;
    pointerPending = true;
    requestAnimationFrame(() => {
      document.documentElement.style.setProperty("--mouse-x", `${ev.clientX}px`);
      document.documentElement.style.setProperty("--mouse-y", `${ev.clientY}px`);
      pointerPending = false;
    });
  });

  // Redraw timeline cleanly on window resize
  let resizeTimer = null;
  window.addEventListener("resize", () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      if (state.lastRun) drawTimelineChart(state.lastRun);
    }, 80);
  });
}

async function loadYoutubeCapture() {
  try {
    if (typeof chrome === "undefined" || !chrome.storage?.local) return;
    const capture = await new Promise((resolve) => {
      chrome.storage.local.get([YOUTUBE_CAPTURE_KEY], (res) => resolve(res?.[YOUTUBE_CAPTURE_KEY] ?? null));
    });
    if (!capture || typeof capture !== "object") return;

    const params = typeof window !== "undefined" ? new URLSearchParams(window.location.search) : null;
    const launchedFromYt = params?.get("source") === "youtube";
    if (!launchedFromYt) return;

    const modeMap = { balanced: "lava_balanced", live: "lava_live", saver: "lava_saver" };
    if (capture.mode && modeMap[capture.mode] && POLICIES.has(modeMap[capture.mode])) {
      policyBSelect.value = modeMap[capture.mode];
    }

    let traceLoadedMsg = "using selected trace profile";
    if (typeof capture.traceCsv === "string" && capture.traceCsv.trim()) {
      try {
        const ytTrace = parseTrace(capture.traceCsv);
        const traceName = "youtube-live";
        state.traces.set(traceName, ytTrace);
        populateSelects();
        traceSelect.value = traceName;
        traceLoadedMsg = `loaded ${ytTrace.times.length} captured link samples`;
      } catch {
        // Keep existing trace if captured CSV had <2 valid intervals.
      }
    }

    ytBannerText.textContent = `${capture.title || "YouTube Video"} (${capture.resolution || "unknown"} · ${Number(capture.bufferS || 0).toFixed(1)}s buf · ${traceLoadedMsg}). Note: copyright stream stays on YouTube; preview uses local/bundled video.`;
    youtubeSessionBanner.hidden = false;
  } catch {
    // Ignore storage lookup errors when running outside extension context.
  }
}

async function init() {
  try {
    const [clipsRes, ...traceResList] = await Promise.all([
      fetch("../data/clips.json"),
      ...BUNDLED_TRACES.map((name) => fetch(`../data/traces/${name}.csv`)),
    ]);

    if (!clipsRes.ok) {
      throw new Error(`Failed to fetch clips.json (HTTP ${clipsRes.status})`);
    }
    const clipsText = await clipsRes.text();
    state.clips = parseClips(clipsText);

    for (let i = 0; i < BUNDLED_TRACES.length; i += 1) {
      const name = BUNDLED_TRACES[i];
      const res = traceResList[i];
      if (!res.ok) {
        throw new Error(`Failed to fetch traces/${name}.csv (HTTP ${res.status})`);
      }
      state.traces.set(name, parseTrace(await res.text()));
    }

    populateSelects();

    const saved = await loadSavedSelection();
    clipSelect.value = saved?.clip && state.clips[saved.clip] ? saved.clip : Object.keys(state.clips).includes("animation") ? "animation" : Object.keys(state.clips)[0];
    traceSelect.value = saved?.trace && state.traces.has(saved.trace) ? saved.trace : "mobile";
    policyASelect.value = saved?.policyA && POLICIES.has(saved.policyA) ? saved.policyA : "baseline";
    policyBSelect.value = saved?.policyB && POLICIES.has(saved.policyB) ? saved.policyB : "lava_balanced";
    deviceSelect.value = saved?.device && DEVICE_PROFILES[saved.device] ? saved.device : "tv";
    if (saved?.dataCapMb && Number(saved.dataCapMb) > 0) {
      dataCapInput.value = saved.dataCapMb;
    }

    syncControlsUI();
    wireEvents();
    await loadYoutubeCapture();
    syncControlsUI();
    runSimulation(true);
    initBundledSampleVideo();
  } catch (err) {
    showEmptyState(`Initialization error: ${err?.message ?? String(err)}`);
    setStatus(`Failed to initialize simulator: ${err?.message ?? String(err)}`, true);
  }
}

init();
