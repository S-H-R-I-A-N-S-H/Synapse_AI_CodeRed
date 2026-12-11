import { LEVELS, SECONDS, adaptive, baseline } from "../engine/policy.js";
import { computePlaybackStats, formatCompareCsv, samplePlaybackAt } from "../engine/score.js";
import {
  DEVICE_PROFILES,
  buildCompareMatrix,
  parseClips,
  parseQualityTableCsv,
  resolveClipQuality,
  simulate,
} from "../engine/sim.js";
import { createTrace, parseTrace } from "../engine/trace.js";

const SVG_NS = "http://www.w3.org/2000/svg";
const BUNDLED_TRACES = ["mobile", "home", "evening"];
const STORAGE_KEY = "smartStreamingSim.selection";
const PREVIEW_GRID_BY_LEVEL = [
  [20, 11],
  [36, 20],
  [64, 36],
  [128, 72],
  [320, 180],
];

const POLICIES = new Map([
  ["baseline", { id: "baseline", label: "Baseline (75%)", short: "Baseline", fn: baseline }],
  ["adaptive", { id: "adaptive", label: "Adaptive (Harmonic)", short: "Adaptive", fn: adaptive }],
]);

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
const clipPills = byId("clip-pills");
const policyAPills = byId("policy-a-pills");
const policyBPills = byId("policy-b-pills");
const devicePills = byId("device-pills");
const traceCards = byId("trace-cards");
const runBtn = byId("run-btn");
const injectDropBtn = byId("inject-drop-btn");
const clearDropBtn = byId("clear-drop-btn");

// Uploads & status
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

// Transport & timeline
const playBtn = byId("play-btn");
const pauseBtn = byId("pause-btn");
const prevEventBtn = byId("prev-event-btn");
const nextEventBtn = byId("next-event-btn");
const speedButtons = [...document.querySelectorAll(".btn-speed")];
const slider = byId("time-slider");
const readoutTime = byId("readout-time");
const readoutNet = byId("readout-net");
const readoutA = byId("readout-a");
const readoutB = byId("readout-b");

const brushModeBtn = byId("brush-mode-btn");
const legendA = byId("legend-a");
const legendB = byId("legend-b");
const chartFrame = byId("chart-frame");
const timelineCanvas = byId("timeline-canvas");
const timelineCtx = timelineCanvas.getContext("2d");
const timelineSvg = byId("timeline-svg");
const svgCurves = byId("svg-curves");
const svgPins = byId("svg-pins");
const svgBrush = byId("svg-brush");
const svgPlayhead = byId("svg-playhead");
const timelineTooltip = byId("timeline-tooltip");

// Summary & scatter
const qualitySourceBadge = byId("quality-source-badge");
const deviceBadge = byId("device-badge");
const summaryLabelA = byId("summary-label-a");
const summaryLabelB = byId("summary-label-b");
const summaryCardsEl = byId("summary-cards");
const colAHeader = byId("col-a");
const colBHeader = byId("col-b");
const summaryBody = byId("summary-body");
const scatterToggleBtn = byId("scatter-toggle-btn");
const scatterPanel = byId("scatter-panel");
const scatterSvg = byId("scatter-svg");
const scatterReadout = byId("scatter-readout");

// Compare matrix
const compareSubtitle = byId("compare-subtitle");
const filterPolicyEl = byId("filter-policy");
const filterClipEl = byId("filter-clip");
const filterTraceEl = byId("filter-trace");
const compareBody = byId("compare-body");
const sortButtons = [...document.querySelectorAll(".sort-btn")];
const exportCsvBtn = byId("export-csv-btn");

let clips = {};
const traces = new Map();
const paintedBaseMap = new Map();
let uploadedTraceCount = 0;
let importedQualityTable = null;
let importedQualityFilename = "";
let compareRows = [];
let matrixFilters = { policy: "all", clip: "all", trace: "all" };
let matrixSort = { key: "quality", dir: "desc" };

let currentView = null;
let timelineLayout = null;
let cursorS = 0;
let playbackSpeed = 1;
let isPlaying = false;
let rafId = null;
let lastFrameMs = null;
let odometerRafId = null;
let isPaintMode = false;
let dragKind = null; // "scrub" | "paint"
let paintStartT = 0;
let paintEndT = 0;

function svgEl(tag, attrs = {}) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    node.setAttribute(k, String(v));
  }
  return node;
}

function minInSeries(values, ceil, mapFn = (v) => v) {
  let min = ceil;
  for (let i = 0; i < values.length; i += 1) {
    const val = mapFn(values[i]);
    if (Number.isFinite(val) && val < min) {
      min = val;
    }
  }
  return min;
}

function maxInSeries(values, floor, mapFn = (v) => v) {
  let max = floor;
  for (let i = 0; i < values.length; i += 1) {
    const val = mapFn(values[i]);
    if (Number.isFinite(val) && val > max) {
      max = val;
    }
  }
  return max;
}

function formatSigned(value, decimals, suffix = "") {
  const rounded = value.toFixed(decimals);
  const prefix = value > 0 ? "+" : "";
  return `${prefix}${rounded}${suffix}`;
}

function setStatus(message, isError = false) {
  statusEl.textContent = message;
  statusEl.classList.toggle("error", isError);
}

function setUploadStatus(message, isError = false) {
  uploadStatus.textContent = message;
  uploadStatus.classList.toggle("error", isError);
}

function setVmafStatus(message, isError = false) {
  vmafStatus.textContent = message;
  vmafStatus.classList.toggle("error", isError);
}

function setRunDirty(dirty) {
  runBtn.classList.toggle("is-dirty", dirty);
}

function showEmptyState(message) {
  stopPlayback();
  currentView = null;
  resultsEl.hidden = true;
  emptyStateEl.hidden = false;
  emptyMessageEl.textContent = message;
}

async function fetchText(relativeUrl) {
  const response = await fetch(relativeUrl);
  if (!response.ok) {
    throw new Error(`Failed to load ${relativeUrl} (HTTP ${response.status}).`);
  }
  return response.text();
}

async function loadSavedSelection() {
  if (typeof chrome === "undefined" || !chrome.storage?.local) return null;
  try {
    const stored = await chrome.storage.local.get(STORAGE_KEY);
    return stored?.[STORAGE_KEY] ?? null;
  } catch {
    return null;
  }
}

async function saveSelection(selection) {
  if (typeof chrome === "undefined" || !chrome.storage?.local) return;
  try {
    await chrome.storage.local.set({ [STORAGE_KEY]: selection });
  } catch {
    // Ignore storage persistence errors.
  }
}

function populateSelect(select, items, defaultValue) {
  select.replaceChildren(...items.map(({ value, label }) => new Option(label, value)));
  if (items.some((item) => item.value === defaultValue)) {
    select.value = defaultValue;
  }
}

function renderPillGroup(container, select, items) {
  const nodes = items.map(({ value, label }) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "pill-btn";
    btn.dataset.value = value;
    btn.textContent = label;
    btn.setAttribute("aria-pressed", String(select.value === value));
    btn.addEventListener("click", () => {
      if (select.value === value) return;
      select.value = value;
      select.dispatchEvent(new Event("change"));
    });
    return btn;
  });
  container.replaceChildren(...nodes);
}

function syncPillSelection(container, activeValue) {
  for (const btn of container.querySelectorAll(".pill-btn")) {
    btn.setAttribute("aria-pressed", String(btn.dataset.value === activeValue));
  }
}

function buildSparklineSvg(trace) {
  const svg = svgEl("svg", { class: "sparkline-svg", viewBox: "0 0 140 28", "aria-hidden": "true" });
  const maxRate = maxInSeries(trace.rates, 1);
  const maxTime = Math.max(trace.times[trace.times.length - 1] || 1, 10);
  const span = maxTime * 1.1;
  const pts = [];
  for (let i = 0; i < trace.times.length; i += 1) {
    const t0 = trace.times[i];
    const t1 = i + 1 < trace.times.length ? trace.times[i + 1] : span;
    const r = trace.rates[i];
    const x0 = ((t0 / span) * 140).toFixed(1);
    const x1 = ((Math.min(span, t1) / span) * 140).toFixed(1);
    const y = (26 - (r / maxRate) * 22).toFixed(1);
    pts.push(`${pts.length === 0 ? "M" : "L"}${x0},${y}`, `L${x1},${y}`);
  }
  svg.append(
    svgEl("path", {
      d: pts.join(" "),
      fill: "none",
      stroke: "#fbbf24",
      "stroke-width": "1.75",
      "stroke-linejoin": "round",
    })
  );
  return svg;
}

function renderTraceCards() {
  const cards = [];
  for (const [key, trace] of traces.entries()) {
    const minRate = minInSeries(trace.rates, Infinity);
    const maxRate = maxInSeries(trace.rates, 0);
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "trace-card";
    btn.dataset.value = key;
    btn.setAttribute("aria-pressed", String(traceSelect.value === key));

    const head = document.createElement("div");
    head.className = "trace-card-head";
    const nameEl = document.createElement("span");
    const opt = [...traceSelect.options].find((o) => o.value === key);
    nameEl.textContent = opt ? opt.textContent : key;
    const rangeEl = document.createElement("span");
    rangeEl.className = "trace-card-range";
    rangeEl.textContent = `${Math.round(minRate)}–${Math.round(maxRate)}k`;
    head.append(nameEl, rangeEl);

    btn.append(head, buildSparklineSvg(trace));
    btn.addEventListener("click", () => {
      if (traceSelect.value === key) return;
      traceSelect.value = key;
      traceSelect.dispatchEvent(new Event("change"));
    });
    cards.push(btn);
  }
  traceCards.replaceChildren(...cards);
}

function syncAllControlUis() {
  syncPillSelection(clipPills, clipSelect.value);
  syncPillSelection(policyAPills, policyASelect.value);
  syncPillSelection(policyBPills, policyBSelect.value);
  syncPillSelection(devicePills, deviceSelect.value);
  for (const card of traceCards.querySelectorAll(".trace-card")) {
    card.setAttribute("aria-pressed", String(card.dataset.value === traceSelect.value));
  }
  const hasPainted = traceSelect.value.startsWith("painted:");
  clearDropBtn.hidden = !hasPainted;
}

function injectBandwidthDrop(baseTrace, startS, endS, dropKbps = 300) {
  const s = Math.max(0.5, Number(startS.toFixed(1)));
  const e = Math.max(s + 1, Number(endS.toFixed(1)));
  const rows = [];
  for (let i = 0; i < baseTrace.times.length; i += 1) {
    const t = baseTrace.times[i];
    if (t < s || t > e) {
      rows.push([t, baseTrace.rates[i]]);
    }
  }
  rows.push([s, dropKbps]);
  rows.push([e, baseTrace.rateAt(e)]);
  rows.sort((a, b) => a[0] - b[0]);
  // Deduplicate exact timestamps safely (keeping strictly increasing times).
  const clean = [];
  for (const [t, r] of rows) {
    if (clean.length > 0 && clean[clean.length - 1][0] === t) {
      clean[clean.length - 1][1] = r;
    } else {
      clean.push([t, r]);
    }
  }
  if (clean[0][0] !== 0) {
    clean.unshift([0, baseTrace.rates[0]]);
  }
  return createTrace(clean);
}

function applyPaintedDrop(startS, endS, dropKbps = 300) {
  const currentKey = traceSelect.value;
  const baseKey = paintedBaseMap.get(currentKey) ?? currentKey;
  const baseTrace = traces.get(baseKey);
  if (!baseTrace) return;

  try {
    const modified = injectBandwidthDrop(baseTrace, startS, endS, dropKbps);
    for (const clip of Object.values(clips)) {
      if (clip.segments.length > 0) {
        simulate({ clip, trace: modified, policy: baseline });
      }
    }
    const paintedKey = `painted:${baseKey}`;
    paintedBaseMap.set(paintedKey, baseKey);
    traces.set(paintedKey, modified);
    const existingOpt = [...traceSelect.options].find((o) => o.value === paintedKey);
    const label = `${baseKey} + drop (${Math.round(startS)}-${Math.round(endS)}s)`;
    if (existingOpt) {
      existingOpt.textContent = label;
    } else {
      traceSelect.add(new Option(label, paintedKey));
    }
    traceSelect.value = paintedKey;
    renderTraceCards();
    setRunDirty(true);
    runSimulation();
  } catch (error) {
    setStatus(`Could not inject drop: ${error.message}`, true);
  }
}

function handleClearDrop() {
  const currentKey = traceSelect.value;
  if (!currentKey.startsWith("painted:")) return;
  const baseKey = paintedBaseMap.get(currentKey) ?? "mobile";
  traces.delete(currentKey);
  paintedBaseMap.delete(currentKey);
  const opt = [...traceSelect.options].find((o) => o.value === currentKey);
  if (opt) opt.remove();
  traceSelect.value = baseKey;
  renderTraceCards();
  runSimulation();
}

function stopPlayback() {
  if (rafId !== null) {
    cancelAnimationFrame(rafId);
    rafId = null;
  }
  lastFrameMs = null;
  isPlaying = false;
  playBtn.disabled = !currentView;
  pauseBtn.disabled = true;
}

function startPlayback() {
  if (!currentView) return;
  if (cursorS >= currentView.duration) {
    cursorS = 0;
    slider.value = "0";
  }
  if (rafId !== null) cancelAnimationFrame(rafId);
  isPlaying = true;
  lastFrameMs = null;
  playBtn.disabled = true;
  pauseBtn.disabled = false;
  rafId = requestAnimationFrame(tickPlayback);
}

function tickPlayback(nowMs) {
  if (!isPlaying || !currentView) {
    rafId = null;
    return;
  }
  if (lastFrameMs !== null) {
    const dt = Math.min(0.1, Math.max(0, (nowMs - lastFrameMs) / 1000));
    cursorS = Math.min(currentView.duration, cursorS + dt * playbackSpeed);
    slider.value = cursorS.toFixed(2);
    renderAtCursor(nowMs);
    if (cursorS >= currentView.duration) {
      stopPlayback();
      return;
    }
  } else {
    renderAtCursor(nowMs);
  }
  lastFrameMs = nowMs;
  rafId = requestAnimationFrame(tickPlayback);
}

function collectEvents(runA, runB) {
  const events = [];
  const collectFor = (policyTag, run) => {
    for (let i = 0; i < run.steps.length; i += 1) {
      const s = run.steps[i];
      if (s.stall_s > 0) {
        events.push({
          time: s.finished_at - s.stall_s,
          endTime: s.finished_at,
          kind: "stall",
          policy: policyTag,
          label: `${policyTag} stall (${s.stall_s.toFixed(1)}s)`,
        });
      }
      if (i > 0 && s.level !== run.steps[i - 1].level) {
        events.push({
          time: s.started_at,
          endTime: s.started_at,
          kind: "switch",
          policy: policyTag,
          label: `${policyTag} ${LEVELS[run.steps[i - 1].level]}→${LEVELS[s.level]} kbps`,
        });
      }
    }
  };
  collectFor("A", runA);
  collectFor("B", runB);
  events.sort((a, b) => a.time - b.time);
  return events;
}

function jumpToEvent(direction) {
  if (!currentView || currentView.events.length === 0) return;
  const eps = 0.06;
  let target = null;
  if (direction > 0) {
    target = currentView.events.find((ev) => ev.time > cursorS + eps) ?? currentView.events[0];
  } else {
    for (let i = currentView.events.length - 1; i >= 0; i -= 1) {
      if (currentView.events[i].time < cursorS - eps) {
        target = currentView.events[i];
        break;
      }
    }
    if (!target) target = currentView.events[currentView.events.length - 1];
  }
  if (target) {
    cursorS = Math.min(currentView.duration, Math.max(0, target.time));
    slider.value = cursorS.toFixed(2);
    renderAtCursor();
  }
}

function animateOdometers(targets) {
  if (odometerRafId !== null) cancelAnimationFrame(odometerRafId);
  if (prefersReducedMotion()) {
    for (const { el, format, to } of targets) {
      el.textContent = format(to);
    }
    return;
  }
  const startMs = performance.now();
  const durMs = 360;
  function frame(nowMs) {
    const p = Math.min(1, (nowMs - startMs) / durMs);
    const eased = 1 - (1 - p) ** 3;
    for (const { el, format, to } of targets) {
      el.textContent = format(to * eased);
    }
    if (p < 1) {
      odometerRafId = requestAnimationFrame(frame);
    } else {
      odometerRafId = null;
    }
  }
  odometerRafId = requestAnimationFrame(frame);
}

function renderSummary(runA, runB, policyA, policyB, deviceProfile, qualitySource) {
  const statsA = computePlaybackStats(runA);
  const statsB = computePlaybackStats(runB);

  qualitySourceBadge.textContent = qualitySource;
  deviceBadge.textContent = deviceProfile.label;
  bezelCapLabel.textContent = deviceProfile.label;
  deviceBezel.dataset.device = deviceProfile.id;

  summaryLabelA.textContent = `A: ${policyA.label}`;
  summaryLabelB.textContent = `B: ${policyB.label}`;
  colAHeader.textContent = `A: ${policyA.short}`;
  colBHeader.textContent = `B: ${policyB.short}`;
  legendA.textContent = `A: ${policyA.short}`;
  legendB.textContent = `B: ${policyB.short}`;
  previewTitleA.textContent = `A: ${policyA.short}`;
  previewTitleB.textContent = `B: ${policyB.short}`;

  const qualityLabel = qualitySource === "imported VMAF"
    ? "Mean quality (imported VMAF)"
    : "Mean quality (proxy)";

  const cardsSpec = [
    {
      title: "Data used",
      a: runA.summary.transferred_mb,
      b: runB.summary.transferred_mb,
      fmt: (v) => `${v.toFixed(2)} MB`,
      delta: (d) => formatSigned(d, 2, " MB"),
      higherBetter: false,
    },
    {
      title: qualityLabel,
      a: runA.summary.quality,
      b: runB.summary.quality,
      fmt: (v) => `${v.toFixed(2)} / 100`,
      delta: (d) => formatSigned(d, 2),
      higherBetter: true,
    },
    {
      title: "Startup delay",
      a: runA.summary.startup_s,
      b: runB.summary.startup_s,
      fmt: (v) => `${v.toFixed(2)} s`,
      delta: (d) => formatSigned(d, 2, " s"),
      higherBetter: false,
    },
    {
      title: "Stall count",
      a: statsA.stall_count,
      b: statsB.stall_count,
      fmt: (v) => String(Math.round(v)),
      delta: (d) => formatSigned(d, 0),
      higherBetter: false,
    },
    {
      title: "Total stall time",
      a: statsA.total_stall_s,
      b: statsB.total_stall_s,
      fmt: (v) => `${v.toFixed(2)} s`,
      delta: (d) => formatSigned(d, 2, " s"),
      higherBetter: false,
    },
    {
      title: "Quality switches",
      a: statsA.quality_switches,
      b: statsB.quality_switches,
      fmt: (v) => String(Math.round(v)),
      delta: (d) => formatSigned(d, 0),
      higherBetter: false,
    },
  ];

  const odoTargets = [];
  const cardNodes = cardsSpec.map((spec) => {
    const card = document.createElement("article");
    card.className = "metric-card spotlight-card";

    const title = document.createElement("div");
    title.className = "metric-card-title";
    title.textContent = spec.title;

    const pair = document.createElement("div");
    pair.className = "metric-pair";
    const valA = document.createElement("span");
    valA.className = "metric-val col-a";
    const valB = document.createElement("span");
    valB.className = "metric-val col-b";
    odoTargets.push(
      { el: valA, format: (v) => `A ${spec.fmt(v)}`, to: spec.a },
      { el: valB, format: (v) => `B ${spec.fmt(v)}`, to: spec.b }
    );
    pair.append(valA, valB);

    const maxVal = Math.max(1e-6, spec.a, spec.b);
    const bars = document.createElement("div");
    bars.className = "prop-bars";
    for (const [cls, val] of [["prop-fill-a", spec.a], ["prop-fill-b", spec.b]]) {
      const track = document.createElement("div");
      track.className = "prop-track";
      const fill = document.createElement("div");
      fill.className = `prop-fill ${cls}`;
      fill.style.width = `${Math.min(100, (val / maxVal) * 100).toFixed(1)}%`;
      track.append(fill);
      bars.append(track);
    }

    const diff = spec.b - spec.a;
    const deltaRow = document.createElement("div");
    deltaRow.className = "metric-delta";
    const deltaLabel = document.createElement("span");
    deltaLabel.textContent = "B − A";
    const deltaBadge = document.createElement("strong");
    let badgeClass = "is-neutral";
    if (Math.abs(diff) > 1e-6) {
      const improved = spec.higherBetter ? diff > 0 : diff < 0;
      badgeClass = improved ? "is-win" : "is-loss";
    }
    deltaBadge.className = `delta-badge ${badgeClass}`;
    deltaBadge.textContent = spec.delta(diff);
    deltaRow.append(deltaLabel, deltaBadge);

    card.append(title, pair, bars, deltaRow);
    return card;
  });

  summaryCardsEl.replaceChildren(...cardNodes);
  animateOdometers(odoTargets);

  const tableSpec = [
    ...cardsSpec,
    {
      title: "Quality per MB",
      a: runA.summary.quality_per_mb,
      b: runB.summary.quality_per_mb,
      fmt: (v) => v.toFixed(3),
      delta: (d) => formatSigned(d, 3),
    },
    {
      title: "Time stalled (%)",
      a: runA.summary.rebuffer_ratio * 100,
      b: runB.summary.rebuffer_ratio * 100,
      fmt: (v) => `${v.toFixed(2)}%`,
      delta: (d) => formatSigned(d, 2, "%"),
    },
  ];

  const rows = tableSpec.map((spec) => {
    const tr = document.createElement("tr");
    const th = document.createElement("th");
    th.scope = "row";
    th.textContent = spec.title;
    const tdA = document.createElement("td");
    tdA.textContent = spec.fmt(spec.a);
    const tdB = document.createElement("td");
    tdB.textContent = spec.fmt(spec.b);
    const tdD = document.createElement("td");
    tdD.textContent = spec.delta(spec.b - spec.a);
    tr.append(th, tdA, tdB, tdD);
    return tr;
  });
  summaryBody.replaceChildren(...rows);
}

function renderScatterPlot() {
  if (scatterPanel.hidden || compareRows.length === 0) return;
  const W = 640;
  const H = 240;
  const padL = 48;
  const padR = 20;
  const padT = 18;
  const padB = 34;

  const maxMb = maxInSeries(compareRows, 10, (r) => r.transferredMb) * 1.08;
  const minQ = Math.max(0, minInSeries(compareRows, 100, (r) => r.quality) - 5);
  const maxQ = 100;

  const sx = (mb) => padL + ((W - padL - padR) * mb) / maxMb;
  const sy = (q) => padT + ((H - padT - padB) * (maxQ - q)) / Math.max(1, maxQ - minQ);

  const nodes = [];
  nodes.push(
    svgEl("rect", {
      x: padL,
      y: padT,
      width: W - padL - padR,
      height: H - padT - padB,
      fill: "none",
      stroke: "rgba(148,163,184,0.24)",
    })
  );

  for (let i = 0; i <= 4; i += 1) {
    const q = minQ + ((maxQ - minQ) * i) / 4;
    const y = sy(q);
    nodes.push(
      svgEl("line", { x1: padL, x2: W - padR, y1: y, y2: y, stroke: "rgba(148,163,184,0.12)" })
    );
    const lbl = svgEl("text", { x: padL - 6, y: y + 4, "text-anchor": "end", fill: "#94a3b8", "font-size": 10 });
    lbl.textContent = q.toFixed(0);
    nodes.push(lbl);
  }

  const xLabel = svgEl("text", { x: (padL + W - padR) / 2, y: H - 6, "text-anchor": "middle", fill: "#94a3b8", "font-size": 11 });
  xLabel.textContent = "Data Used (MB) →";
  nodes.push(xLabel);

  for (const row of compareRows) {
    const cx = sx(row.transferredMb);
    const cy = sy(row.quality);
    const isActive =
      currentView &&
      row.clip === currentView.clipKey &&
      row.trace === currentView.traceKey;
    const color = row.policyId === "baseline" ? "#38bdf8" : "#34d399";
    const circle = svgEl("circle", {
      cx,
      cy,
      r: isActive ? 6.5 : 4.2,
      fill: color,
      "fill-opacity": isActive ? "0.95" : "0.6",
      stroke: isActive ? "#f1f5f9" : "none",
      "stroke-width": isActive ? "1.5" : "0",
    });
    circle.addEventListener("mouseenter", () => {
      scatterReadout.textContent =
        `${row.policyId} · ${row.clip} × ${row.trace}: Q=${row.quality.toFixed(2)}, ${row.transferredMb.toFixed(2)} MB (${row.qualityPerMb.toFixed(3)} Q/MB, ${row.totalStallS.toFixed(1)}s stall)`;
    });
    nodes.push(circle);
  }

  scatterSvg.replaceChildren(...nodes);
}

function renderMatrixFilters() {
  const mkFilter = (container, key, options) => {
    const btns = options.map((val) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "pill-btn";
      btn.textContent = val === "all" ? "All" : val;
      btn.setAttribute("aria-pressed", String(matrixFilters[key] === val));
      btn.addEventListener("click", () => {
        matrixFilters[key] = val;
        renderCompareTableOnly();
      });
      return btn;
    });
    container.replaceChildren(...btns);
  };

  mkFilter(filterPolicyEl, "policy", ["all", ...POLICIES.keys()]);
  mkFilter(filterClipEl, "clip", ["all", ...Object.keys(clips)]);
  mkFilter(filterTraceEl, "trace", ["all", ...traces.keys()]);
}

function renderCompareTableOnly() {
  renderMatrixFilters();

  const filtered = compareRows.filter((row) => {
    if (matrixFilters.policy !== "all" && row.policyId !== matrixFilters.policy) return false;
    if (matrixFilters.clip !== "all" && row.clip !== matrixFilters.clip) return false;
    if (matrixFilters.trace !== "all" && row.trace !== matrixFilters.trace) return false;
    return true;
  });

  const { key, dir } = matrixSort;
  const mult = dir === "asc" ? 1 : -1;
  filtered.sort((a, b) => {
    const av = a[key];
    const bv = b[key];
    if (typeof av === "string") return av.localeCompare(bv) * mult;
    return (av - bv) * mult;
  });

  for (const btn of sortButtons) {
    btn.dataset.active = String(btn.dataset.sort === key);
  }

  const trNodes = filtered.map((row, idx) => {
    const tr = document.createElement("tr");
    tr.className = "compare-row";
    tr.style.setProperty("--row-i", String(Math.min(idx, 20)));
    tr.title = "Click to load this run into the simulator stage";
    tr.addEventListener("click", () => {
      clipSelect.value = row.clip;
      if ([...traceSelect.options].some((o) => o.value === row.trace)) {
        traceSelect.value = row.trace;
      }
      if (row.policyId === "baseline") {
        policyASelect.value = "baseline";
      } else {
        policyBSelect.value = row.policyId;
      }
      runSimulation();
      window.scrollTo({ top: 0, behavior: prefersReducedMotion() ? "auto" : "smooth" });
    });

    const addCell = (text) => {
      const td = document.createElement("td");
      td.textContent = text;
      tr.append(td);
    };

    const addMicroCell = (text, pct, fillClass) => {
      const td = document.createElement("td");
      const wrap = document.createElement("div");
      wrap.className = "micro-cell";
      const valSpan = document.createElement("span");
      valSpan.textContent = text;
      const bar = document.createElement("div");
      bar.className = "micro-bar";
      const fill = document.createElement("div");
      fill.className = `micro-fill ${fillClass}`;
      fill.style.width = `${Math.min(100, Math.max(0, pct)).toFixed(1)}%`;
      bar.append(fill);
      wrap.append(valSpan, bar);
      td.append(wrap);
      tr.append(td);
    };

    addCell(row.policyId);
    addCell(row.clip);
    addCell(row.trace);
    addCell(row.qualitySource);
    addMicroCell(row.quality.toFixed(2), row.quality, "micro-fill-q");
    addCell(row.transferredMb.toFixed(2));
    addCell(row.qualityPerMb.toFixed(3));
    addCell(row.startupS.toFixed(2));
    addCell(String(row.stallCount));
    addCell(row.totalStallS.toFixed(2));
    addMicroCell(`${(row.rebufferRatio * 100).toFixed(2)}%`, row.rebufferRatio * 100, "micro-fill-s");
    addCell(String(row.qualitySwitches));

    return tr;
  });

  compareBody.replaceChildren(...trNodes);
}

function renderCompareView(deviceProfile) {
  compareRows = buildCompareMatrix({
    clips,
    traces,
    policies: [...POLICIES.values()],
    deviceProfile,
    qualityTable: importedQualityTable,
  });

  compareSubtitle.textContent =
    `${compareRows.length} runs · device: ${deviceProfile.label} (assumed cap) · click any row to load`;
  renderCompareTableOnly();
  renderScatterPlot();
}

function buildBufferSeries(run) {
  const steps = run.steps;
  if (steps.length === 0) return [];
  const points = [[0, 0]];
  let playing = false;
  let prevBuffer = 0;

  for (let i = 0; i < steps.length; i += 1) {
    const step = steps[i];
    if (playing) {
      const elapsed = step.finished_at - step.started_at;
      if (elapsed > prevBuffer) {
        points.push([step.started_at + prevBuffer, 0], [step.finished_at, 0]);
      } else {
        points.push([step.finished_at, prevBuffer - elapsed]);
      }
    } else {
      points.push([step.finished_at, prevBuffer]);
    }
    points.push([step.finished_at, step.buffer_s]);
    prevBuffer = step.buffer_s;
    if (!playing && step.finished_at >= run.playback_start) {
      playing = true;
    }
  }
  points.push([run.ended_at, 0]);
  return points;
}

function buildPathD(points, xFn, yFn) {
  if (points.length === 0) return "";
  const parts = [];
  for (let i = 0; i < points.length; i += 1) {
    const px = xFn(points[i][0]).toFixed(2);
    const py = yFn(points[i][1]).toFixed(2);
    parts.push(`${i === 0 ? "M" : "L"}${px},${py}`);
  }
  return parts.join(" ");
}

function drawTimeline(animateSweep = false) {
  if (!currentView) return;
  const { trace, runA, runB, duration, events } = currentView;

  const width = timelineCanvas.clientWidth;
  const height = timelineCanvas.clientHeight;
  if (width <= 0 || height <= 0) return;

  const dpr = window.devicePixelRatio || 1;
  timelineCanvas.width = Math.round(width * dpr);
  timelineCanvas.height = Math.round(height * dpr);
  timelineCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
  timelineCtx.clearRect(0, 0, width, height);
  timelineCtx.font = "11px ui-monospace, monospace";

  const left = 52;
  const right = width - 14;
  const trackHeight = Math.max(54, Math.floor((height - 114) / 3));
  const rowGap = trackHeight + 35;
  const trackTop = (row) => 22 + row * rowGap;
  const x = (t) => left + ((right - left) * Math.min(duration, Math.max(0, t))) / duration;
  const timeAtX = (px) => Math.min(duration, Math.max(0, ((px - left) / Math.max(1, right - left)) * duration));

  const networkMax = maxInSeries(trace.rates, 1);
  const bufferMax = Math.max(
    maxInSeries(runA.steps, 1, (s) => s.buffer_s),
    maxInSeries(runB.steps, 1, (s) => s.buffer_s)
  );
  const rateMax = maxInSeries(LEVELS, 1);

  const tracks = [
    ["Bandwidth (kbps)", networkMax.toFixed(0), networkMax],
    ["Buffer (s)", bufferMax.toFixed(0), bufferMax],
    ["Selected bitrate (kbps)", String(rateMax), rateMax],
  ];
  const y = (row, val) => trackTop(row) + trackHeight * (1 - val / tracks[row][2]);

  timelineLayout = { width, height, left, right, trackTop, trackHeight, x, y, timeAtX, duration };

  // Canvas: shaded stall intervals + gridlines + axis labels
  for (const run of [runA, runB]) {
    timelineCtx.fillStyle = "rgba(251, 113, 133, 0.16)";
    for (const s of run.steps) {
      if (s.stall_s <= 0) continue;
      const x0 = x(s.finished_at - s.stall_s);
      const w = Math.max(2, x(s.finished_at) - x0);
      for (const row of [1, 2]) {
        timelineCtx.fillRect(x0, trackTop(row), w, trackHeight);
      }
    }
  }

  tracks.forEach(([label, peak], row) => {
    const top = trackTop(row);
    timelineCtx.fillStyle = "rgba(148, 163, 184, 0.12)";
    timelineCtx.fillRect(left, top + trackHeight * 0.5, right - left, 1);
    timelineCtx.fillStyle = "#cbd5e1";
    timelineCtx.fillText(label, left, top - 6);
    timelineCtx.fillStyle = "#94a3b8";
    timelineCtx.fillText(peak, 2, top + 10);
    timelineCtx.fillText("0", 2, y(row, 0));
    timelineCtx.strokeStyle = "rgba(148, 163, 184, 0.25)";
    timelineCtx.strokeRect(left, top, right - left, trackHeight);
  });

  const axisY = trackTop(2) + trackHeight + 17;
  timelineCtx.fillStyle = "#94a3b8";
  timelineCtx.fillText("0 s", left, axisY);
  timelineCtx.textAlign = "center";
  timelineCtx.fillText(`${(duration / 2).toFixed(0)} s`, (left + right) / 2, axisY);
  timelineCtx.textAlign = "right";
  timelineCtx.fillText(`${duration.toFixed(0)} s`, right, axisY);
  timelineCtx.textAlign = "start";

  // SVG overlay curves + pins + playhead
  timelineSvg.setAttribute("viewBox", `0 0 ${width} ${height}`);

  const netPairs = trace.times
    .map((t, idx) => [t, trace.rates[idx]])
    .filter(([t]) => t <= duration);
  const netPoints = netPairs.flatMap(([t, r], idx) => [
    [t, r],
    [netPairs[idx + 1]?.[0] ?? duration, r],
  ]);

  const bitratePoints = (run) =>
    run.steps.flatMap((s) => {
      const rate = LEVELS[s.level];
      return [[s.started_at, rate], [s.finished_at, rate]];
    });

  const curveSpecs = [
    { d: buildPathD(netPoints, x, (v) => y(0, v)), stroke: "#fbbf24", dash: "" },
    { d: buildPathD(buildBufferSeries(runA), x, (v) => y(1, v)), stroke: "#38bdf8", dash: "" },
    { d: buildPathD(buildBufferSeries(runB), x, (v) => y(1, v)), stroke: "#34d399", dash: "6 4" },
    { d: buildPathD(bitratePoints(runA), x, (v) => y(2, v)), stroke: "#38bdf8", dash: "" },
    { d: buildPathD(bitratePoints(runB), x, (v) => y(2, v)), stroke: "#34d399", dash: "6 4" },
  ];

  const pathNodes = curveSpecs.map((spec) => {
    const p = svgEl("path", {
      d: spec.d,
      fill: "none",
      stroke: spec.stroke,
      "stroke-width": "1.9",
      "stroke-linejoin": "round",
      ...(spec.dash ? { "stroke-dasharray": spec.dash } : {}),
    });
    return p;
  });
  svgCurves.replaceChildren(...pathNodes);

  if (animateSweep && !prefersReducedMotion()) {
    for (const p of pathNodes) {
      if (p.hasAttribute("stroke-dasharray")) continue;
      const len = p.getTotalLength?.() ?? 0;
      if (len > 0) {
        p.style.strokeDasharray = `${len}`;
        p.style.strokeDashoffset = `${len}`;
        p.animate([{ strokeDashoffset: len }, { strokeDashoffset: 0 }], {
          duration: 520,
          easing: "cubic-bezier(0.22, 1, 0.36, 1)",
          fill: "forwards",
        });
      }
    }
  }

  // Event pins (stalls & switches)
  const pinNodes = [];
  for (const ev of events) {
    const px = x(ev.time);
    const isStall = ev.kind === "stall";
    const py = isStall ? trackTop(1) + trackHeight - 5 : trackTop(2) + 6;
    const color = isStall ? "#fb7185" : ev.policy === "A" ? "#38bdf8" : "#34d399";
    const g = svgEl("g", { class: "event-pin" });
    if (isStall) {
      g.append(
        svgEl("circle", {
          cx: px,
          cy: py,
          r: 4.5,
          fill: "none",
          stroke: "#fb7185",
          "stroke-width": 1.2,
          class: "radar-ring",
        })
      );
    }
    const dot = svgEl("circle", { cx: px, cy: py, r: isStall ? 3.5 : 2.5, fill: color });
    const title = svgEl("title");
    title.textContent = `${ev.time.toFixed(1)}s · ${ev.label}`;
    g.append(dot, title);
    g.addEventListener("click", (event) => {
      event.stopPropagation();
      cursorS = ev.time;
      slider.value = cursorS.toFixed(2);
      renderAtCursor();
    });
    pinNodes.push(g);
  }
  svgPins.replaceChildren(...pinNodes);

  updateSvgPlayhead();
}

function updateSvgPlayhead() {
  if (!timelineLayout || !currentView) return;
  const { x, y, trackTop, trackHeight } = timelineLayout;
  const cx = x(cursorS);
  const topY = trackTop(0);
  const botY = y(2, 0);

  const line = svgEl("line", {
    x1: cx,
    x2: cx,
    y1: topY,
    y2: botY,
    stroke: "#f1f5f9",
    "stroke-width": 1.4,
  });
  const beaconPulse = svgEl("circle", {
    cx,
    cy: topY,
    r: 4,
    fill: "none",
    stroke: "#38bdf8",
    "stroke-width": 1.4,
    class: "radar-ring",
  });
  const beacon = svgEl("circle", { cx, cy: topY, r: 3.5, fill: "#38bdf8" });
  const handle = svgEl("rect", {
    x: cx - 3,
    y: trackTop(1) + trackHeight / 2 - 8,
    width: 6,
    height: 16,
    rx: 2,
    fill: "#f1f5f9",
  });

  svgPlayhead.replaceChildren(line, beaconPulse, beacon, handle);
}

function updateBufferTank(waveEl, valEl, bufferS) {
  const maxTankS = 24;
  const fillFrac = Math.min(1, Math.max(0, bufferS / maxTankS));
  const topY = (26 - fillFrac * 22).toFixed(1);
  const amp = fillFrac > 0.02 ? 2.5 : 0;
  waveEl.setAttribute(
    "d",
    `M0,28 L0,${topY} Q25,${(Number(topY) - amp).toFixed(1)} 50,${topY} T100,${topY} T150,${topY} T200,${topY} L200,28 Z`
  );
  valEl.textContent = `${bufferS.toFixed(2)} s`;
}

function drawPreview(canvasEl, wrapEl, metaEl, sample, wallMs) {
  const width = canvasEl.clientWidth || 320;
  const height = canvasEl.clientHeight || 180;
  const dpr = window.devicePixelRatio || 1;
  const targetW = Math.max(1, Math.round(width * dpr));
  const targetH = Math.max(1, Math.round(height * dpr));
  if (canvasEl.width !== targetW || canvasEl.height !== targetH) {
    canvasEl.width = targetW;
    canvasEl.height = targetH;
  }

  const ctx = canvasEl.getContext("2d");
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, width, height);

  const level = sample.playingStep?.level ?? 0;
  wrapEl.classList.toggle("is-low-bitrate", level <= 1);
  wrapEl.classList.toggle("is-stalled", sample.isStalling);

  const [gw, gh] = PREVIEW_GRID_BY_LEVEL[level] ?? PREVIEW_GRID_BY_LEVEL[0];
  offscreenPreview.width = gw;
  offscreenPreview.height = gh;

  const t = sample.playbackTimeS;
  offscreenCtx.fillStyle = "#163524";
  offscreenCtx.fillRect(0, 0, gw, gh);

  offscreenCtx.fillStyle = "#0f1c2b";
  offscreenCtx.fillRect(0, 0, gw, Math.max(2, Math.floor(gh * 0.28)));

  offscreenCtx.fillStyle = "#1e4b32";
  for (let i = 0; i < 6; i += 2) {
    const sx = Math.floor((i * gw) / 6);
    offscreenCtx.fillRect(sx, Math.floor(gh * 0.28), Math.ceil(gw / 6), gh);
  }
  offscreenCtx.fillStyle = "#cbd5e1";
  offscreenCtx.fillRect(Math.floor(gw * 0.5), Math.floor(gh * 0.28), Math.max(1, Math.floor(gw * 0.02)), gh);

  const ballX = gw * (0.5 + 0.34 * Math.sin(t * 1.15));
  const ballY = gh * (0.62 + 0.18 * Math.cos(t * 2.1));
  const p1X = gw * (0.35 + 0.18 * Math.sin(t * 0.9));
  const p1Y = gh * (0.58 + 0.1 * Math.cos(t * 1.3));
  const p2X = gw * (0.65 - 0.16 * Math.sin(t * 0.85));
  const p2Y = gh * (0.64 - 0.1 * Math.sin(t * 1.4));

  const playerW = Math.max(1, Math.round(gw * 0.045));
  const playerH = Math.max(2, Math.round(gh * 0.14));
  offscreenCtx.fillStyle = "#38bdf8";
  offscreenCtx.fillRect(Math.round(p1X - playerW / 2), Math.round(p1Y - playerH / 2), playerW, playerH);
  offscreenCtx.fillStyle = "#fb7185";
  offscreenCtx.fillRect(Math.round(p2X - playerW / 2), Math.round(p2Y - playerH / 2), playerW, playerH);

  const ballR = Math.max(1, Math.round(gw * 0.028));
  offscreenCtx.fillStyle = "#f1f5f9";
  offscreenCtx.fillRect(Math.round(ballX - ballR), Math.round(ballY - ballR), ballR * 2, ballR * 2);

  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(offscreenPreview, 0, 0, width, height);
  ctx.imageSmoothingEnabled = true;

  if (sample.isStalling || sample.phase === "buffering") {
    ctx.fillStyle = "rgba(7, 11, 16, 0.56)";
    ctx.fillRect(0, 0, width, height);

    const cx = width / 2;
    const cy = height / 2 - 6;
    const radius = Math.min(width, height) * 0.12;
    const angle = ((wallMs || performance.now()) / 1000) * 5;

    ctx.strokeStyle = "rgba(241, 245, 249, 0.22)";
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.stroke();

    ctx.strokeStyle = sample.isStalling ? "#fb7185" : "#38bdf8";
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.arc(cx, cy, radius, angle, angle + Math.PI * 1.35);
    ctx.stroke();
    ctx.lineCap = "butt";
    ctx.lineWidth = 1;

    ctx.fillStyle = "#f1f5f9";
    ctx.font = "600 12px system-ui, sans-serif";
    ctx.textAlign = "center";
    ctx.fillText(
      sample.isStalling ? "SIGNAL STALL · REBUFFERING" : "BUFFERING · INITIAL STARTUP",
      cx,
      cy + radius + 20
    );
    ctx.textAlign = "start";
  } else if (sample.phase === "ended") {
    ctx.fillStyle = "rgba(7, 11, 16, 0.5)";
    ctx.fillRect(0, height - 26, width, 26);
    ctx.fillStyle = "#f1f5f9";
    ctx.font = "600 11px ui-monospace, monospace";
    ctx.fillText("Playback complete", 10, height - 9);
  }

  const kbps = LEVELS[level];
  const stateLabel =
    sample.phase === "stalled"
      ? "STALL"
      : sample.phase === "buffering"
        ? "BUFFER"
        : sample.phase === "ended"
          ? "ENDED"
          : `${kbps} kbps`;
  metaEl.textContent = `${kbps} kbps · ${stateLabel}`;
}

function updateCursorReadout(sampleA, sampleB) {
  const { trace } = currentView;
  const netRate = trace.rateAt(cursorS);

  const fmtSample = (sample) => {
    const dl = sample.activeStep ? `${LEVELS[sample.activeStep.level]}k dl` : "dl done";
    const status = sample.isStalling
      ? "STALLED"
      : sample.phase === "buffering"
        ? "STARTUP"
        : sample.phase === "ended"
          ? "ENDED"
          : `${LEVELS[sample.playingStep.level]}k play`;
    return `${status} · buf ${sample.bufferS.toFixed(2)}s · ${dl}`;
  };

  readoutTime.textContent = `${cursorS.toFixed(2)} s`;
  readoutNet.textContent = `${netRate.toFixed(0)} kbps`;
  readoutA.textContent = fmtSample(sampleA);
  readoutB.textContent = fmtSample(sampleB);
}

function renderAtCursor(wallMs = performance.now()) {
  if (!currentView) return;
  const sampleA = samplePlaybackAt(currentView.runA, cursorS);
  const sampleB = samplePlaybackAt(currentView.runB, cursorS);

  updateSvgPlayhead();
  updateBufferTank(tankAWave, tankAVal, sampleA.bufferS);
  updateBufferTank(tankBWave, tankBVal, sampleB.bufferS);
  drawPreview(previewCanvasA, previewWrapA, previewMetaA, sampleA, wallMs);
  drawPreview(previewCanvasB, previewWrapB, previewMetaB, sampleB, wallMs);
  updateCursorReadout(sampleA, sampleB);
}

function runSimulation() {
  stopPlayback();
  setRunDirty(false);

  const clipKey = clipSelect.value;
  const traceKey = traceSelect.value;
  const policyAKey = policyASelect.value;
  const policyBKey = policyBSelect.value;
  const deviceKey = deviceSelect.value;

  const rawClip = clips[clipKey];
  const trace = traces.get(traceKey);
  const policyA = POLICIES.get(policyAKey);
  const policyB = POLICIES.get(policyBKey);
  const deviceProfile = DEVICE_PROFILES[deviceKey];

  syncAllControlUis();

  if (!rawClip || !trace || !policyA || !policyB || !deviceProfile) {
    showEmptyState("Select a valid clip, network trace, device profile, and policies.");
    setStatus("Select a valid clip, network trace, device profile, and policies.", true);
    return;
  }

  if (rawClip.segments.length === 0) {
    showEmptyState(`Clip "${clipKey}" has 0 segments to simulate.`);
    setStatus(`Clip "${clipKey}" has no segments.`, true);
    return;
  }

  runBtn.disabled = true;
  try {
    const { clip: effectiveClip, qualitySource } = resolveClipQuality(rawClip, importedQualityTable);
    if (importedQualityTable) {
      setVmafStatus(
        qualitySource === "imported VMAF"
          ? `Quality scores: imported VMAF (${importedQualityFilename}) for "${clipKey}".`
          : `Quality scores: proxy ("${importedQualityFilename}" incomplete for "${clipKey}"; fell back to proxy).`
      );
    } else {
      setVmafStatus("Quality scores: proxy");
    }

    const simOpts = { maxLevel: deviceProfile.maxLevel };
    const runA = simulate({ clip: effectiveClip, trace, policy: policyA.fn, options: simOpts });
    const runB = simulate({ clip: effectiveClip, trace, policy: policyB.fn, options: simOpts });

    const duration = Math.max(1, Math.ceil(Math.max(runA.ended_at, runB.ended_at)));
    const events = collectEvents(runA, runB);
    currentView = { clipKey, traceKey, trace, runA, runB, duration, events };
    cursorS = 0;
    slider.max = String(duration);
    slider.value = "0";

    emptyStateEl.hidden = true;
    resultsEl.hidden = false;
    playBtn.disabled = false;
    pauseBtn.disabled = true;

    renderSummary(runA, runB, policyA, policyB, deviceProfile, qualitySource);
    drawTimeline(true);
    renderAtCursor();
    renderCompareView(deviceProfile);

    setStatus(
      `Simulated ${runA.steps.length} segments of "${clipKey}" on "${traceKey}" (${deviceProfile.label}, ${qualitySource}).`
    );
    saveSelection({
      clip: clipKey,
      trace: traceKey,
      policyA: policyAKey,
      policyB: policyBKey,
      device: deviceKey,
    });
  } catch (error) {
    showEmptyState(`Simulation error: ${error.message}`);
    setStatus(`Simulation failed: ${error.message}`, true);
  } finally {
    runBtn.disabled = false;
  }
}

async function processTraceFile(file) {
  if (!file) return;
  stopPlayback();
  try {
    const text = await file.text();
    const parsed = parseTrace(text);
    for (const clip of Object.values(clips)) {
      if (clip.segments.length > 0) {
        simulate({ clip, trace: parsed, policy: baseline });
      }
    }
    uploadedTraceCount += 1;
    const key = `upload:${uploadedTraceCount}`;
    const displayName = `Uploaded: ${file.name}`;
    traces.set(key, parsed);
    traceSelect.add(new Option(displayName, key));
    traceSelect.value = key;
    renderTraceCards();
    setUploadStatus(`Loaded "${file.name}" (${parsed.times.length} samples).`);
    runSimulation();
  } catch (error) {
    setUploadStatus(`Invalid CSV "${file.name}": ${error.message}`, true);
  }
}

async function processVmafFile(file) {
  if (!file) return;
  stopPlayback();
  try {
    const text = await file.text();
    const parsedTable = parseQualityTableCsv(text);
    importedQualityTable = parsedTable;
    importedQualityFilename = file.name;
    vmafClearBtn.hidden = false;
    setVmafStatus(`Imported quality table "${file.name}".`);
    runSimulation();
  } catch (error) {
    setVmafStatus(`Invalid quality CSV "${file.name}": ${error.message}`, true);
  }
}

function wireDropzone(dropzone, fileHandler) {
  dropzone.addEventListener("dragover", (event) => {
    event.preventDefault();
    dropzone.classList.add("is-dragover");
  });
  dropzone.addEventListener("dragleave", () => {
    dropzone.classList.remove("is-dragover");
  });
  dropzone.addEventListener("drop", (event) => {
    event.preventDefault();
    dropzone.classList.remove("is-dragover");
    const file = event.dataTransfer?.files?.[0];
    if (file) fileHandler(file);
  });
}

function handleClearVmaf() {
  importedQualityTable = null;
  importedQualityFilename = "";
  vmafClearBtn.hidden = true;
  setVmafStatus("Quality scores: proxy");
  runSimulation();
}

function handleExportCompareCsv() {
  if (!compareRows.length) return;
  const csv = formatCompareCsv(compareRows);
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = `smart-streaming-compare-${deviceSelect.value}.csv`;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function setupTimelineInteractions() {
  const getCoords = (event) => {
    const rect = timelineSvg.getBoundingClientRect();
    return {
      x: event.clientX - rect.left,
      y: event.clientY - rect.top,
    };
  };

  timelineSvg.addEventListener("pointerdown", (event) => {
    if (!timelineLayout || !currentView) return;
    const { x, y } = getCoords(event);
    const t = timelineLayout.timeAtX(x);
    const inBandwidthTrack =
      y >= timelineLayout.trackTop(0) &&
      y <= timelineLayout.trackTop(0) + timelineLayout.trackHeight;

    if ((isPaintMode || event.shiftKey) && inBandwidthTrack) {
      dragKind = "paint";
      paintStartT = t;
      paintEndT = t;
    } else {
      dragKind = "scrub";
      cursorS = t;
      slider.value = cursorS.toFixed(2);
      renderAtCursor();
    }
    timelineSvg.setPointerCapture?.(event.pointerId);
  });

  timelineSvg.addEventListener("pointermove", (event) => {
    if (!timelineLayout || !currentView) return;
    const { x, y } = getCoords(event);
    const t = timelineLayout.timeAtX(x);

    if (dragKind === "scrub") {
      cursorS = t;
      slider.value = cursorS.toFixed(2);
      renderAtCursor();
    } else if (dragKind === "paint") {
      paintEndT = t;
      const x0 = timelineLayout.x(Math.min(paintStartT, paintEndT));
      const x1 = timelineLayout.x(Math.max(paintStartT, paintEndT));
      svgBrush.replaceChildren(
        svgEl("rect", {
          x: x0,
          y: timelineLayout.trackTop(0),
          width: Math.max(2, x1 - x0),
          height: timelineLayout.trackHeight,
          fill: "rgba(251, 113, 133, 0.25)",
          stroke: "#fb7185",
          "stroke-dasharray": "4 2",
        })
      );
    }

    // Hover tooltip
    const sA = samplePlaybackAt(currentView.runA, t);
    const sB = samplePlaybackAt(currentView.runB, t);
    const net = currentView.trace.rateAt(t);
    timelineTooltip.textContent =
      `t=${t.toFixed(1)}s | Net ${net.toFixed(0)}k\nA: ${LEVELS[sA.playingStep?.level ?? 0]}k · buf ${sA.bufferS.toFixed(1)}s${sA.isStalling ? " [STALL]" : ""}\nB: ${LEVELS[sB.playingStep?.level ?? 0]}k · buf ${sB.bufferS.toFixed(1)}s${sB.isStalling ? " [STALL]" : ""}`;
    timelineTooltip.style.whiteSpace = "pre";
    timelineTooltip.style.left = `${Math.min(timelineLayout.width - 248, Math.max(8, x + 12))}px`;
    timelineTooltip.style.top = `${Math.max(8, y - 48)}px`;
    timelineTooltip.hidden = false;
  });

  timelineSvg.addEventListener("pointerup", () => {
    if (dragKind === "paint") {
      svgBrush.replaceChildren();
      const s = Math.min(paintStartT, paintEndT);
      const e = Math.max(paintStartT, paintEndT);
      if (e - s >= 1) {
        applyPaintedDrop(s, e, 300);
      }
      isPaintMode = false;
      brushModeBtn.setAttribute("aria-pressed", "false");
      timelineSvg.classList.remove("is-paint-mode");
    }
    dragKind = null;
  });

  timelineSvg.addEventListener("pointerleave", () => {
    timelineTooltip.hidden = true;
  });
}

function setupSpotlightTracker() {
  if (prefersReducedMotion()) return;
  let pending = false;
  let lastEvent = null;
  document.addEventListener("pointermove", (event) => {
    lastEvent = event;
    if (pending) return;
    pending = true;
    requestAnimationFrame(() => {
      pending = false;
      if (!lastEvent) return;
      for (const el of document.querySelectorAll(".spotlight-card")) {
        const rect = el.getBoundingClientRect();
        if (
          lastEvent.clientX >= rect.left - 80 &&
          lastEvent.clientX <= rect.right + 80 &&
          lastEvent.clientY >= rect.top - 80 &&
          lastEvent.clientY <= rect.bottom + 80
        ) {
          el.style.setProperty("--mouse-x", `${lastEvent.clientX - rect.left}px`);
          el.style.setProperty("--mouse-y", `${lastEvent.clientY - rect.top}px`);
        }
      }
    });
  });
}

function setSpeed(speed) {
  playbackSpeed = speed;
  for (const btn of speedButtons) {
    btn.setAttribute("aria-pressed", String(Number(btn.dataset.speed) === speed));
  }
}

async function init() {
  runBtn.disabled = true;
  playBtn.disabled = true;
  pauseBtn.disabled = true;

  try {
    const [clipsJson, ...traceTexts] = await Promise.all([
      fetchText("../data/clips.json"),
      ...BUNDLED_TRACES.map((name) => fetchText(`../data/traces/${name}.csv`)),
    ]);

    clips = parseClips(clipsJson);
    BUNDLED_TRACES.forEach((name, index) => {
      traces.set(name, parseTrace(traceTexts[index]));
    });

    const saved = await loadSavedSelection();

    const clipItems = Object.keys(clips).map((name) => ({ value: name, label: name }));
    populateSelect(clipSelect, clipItems, saved?.clip ?? "football");
    renderPillGroup(clipPills, clipSelect, clipItems);

    populateSelect(
      traceSelect,
      BUNDLED_TRACES.map((name) => ({ value: name, label: name })),
      saved?.trace ?? "mobile"
    );
    renderTraceCards();

    const policyItems = [...POLICIES.entries()].map(([value, { short }]) => ({ value, label: short }));
    populateSelect(policyASelect, policyItems, saved?.policyA ?? "baseline");
    renderPillGroup(policyAPills, policyASelect, policyItems);

    populateSelect(policyBSelect, policyItems, saved?.policyB ?? "adaptive");
    renderPillGroup(policyBPills, policyBSelect, policyItems);

    const deviceItems = Object.values(DEVICE_PROFILES).map(({ id }) => ({
      value: id,
      label: id.toUpperCase(),
    }));
    populateSelect(deviceSelect, deviceItems, saved?.device ?? "tv");
    renderPillGroup(devicePills, deviceSelect, deviceItems);

    runBtn.disabled = false;
    runSimulation();
  } catch (error) {
    showEmptyState(`Could not load simulator data: ${error.message}`);
    setStatus(`Could not initialize simulator: ${error.message}`, true);
  }
}

form.addEventListener("submit", (event) => {
  event.preventDefault();
  runSimulation();
});

clipSelect.addEventListener("change", runSimulation);
traceSelect.addEventListener("change", runSimulation);
policyASelect.addEventListener("change", runSimulation);
policyBSelect.addEventListener("change", runSimulation);
deviceSelect.addEventListener("change", runSimulation);

traceUpload.addEventListener("change", (event) => {
  processTraceFile(event.target.files?.[0]);
  traceUpload.value = "";
});
vmafUpload.addEventListener("change", (event) => {
  processVmafFile(event.target.files?.[0]);
  vmafUpload.value = "";
});
wireDropzone(traceDropzone, processTraceFile);
wireDropzone(vmafDropzone, processVmafFile);
vmafClearBtn.addEventListener("click", handleClearVmaf);

injectDropBtn.addEventListener("click", () => {
  const dur = currentView?.duration ?? 120;
  const start = Math.min(40, Math.max(8, Math.round(dur * 0.25)));
  applyPaintedDrop(start, start + 16, 300);
});
clearDropBtn.addEventListener("click", handleClearDrop);

brushModeBtn.addEventListener("click", () => {
  isPaintMode = !isPaintMode;
  brushModeBtn.setAttribute("aria-pressed", String(isPaintMode));
  timelineSvg.classList.toggle("is-paint-mode", isPaintMode);
});

modeWipeBtn.addEventListener("click", () => {
  previewStage.classList.add("mode-wipe");
  previewStage.classList.remove("mode-dual");
  modeWipeBtn.setAttribute("aria-pressed", "true");
  modeDualBtn.setAttribute("aria-pressed", "false");
  renderAtCursor();
});

modeDualBtn.addEventListener("click", () => {
  previewStage.classList.remove("mode-wipe");
  previewStage.classList.add("mode-dual");
  modeDualBtn.setAttribute("aria-pressed", "true");
  modeWipeBtn.setAttribute("aria-pressed", "false");
  renderAtCursor();
});

wipeSlider.addEventListener("input", () => {
  previewStage.style.setProperty("--wipe-pct", `${wipeSlider.value}%`);
});

playBtn.addEventListener("click", startPlayback);
pauseBtn.addEventListener("click", stopPlayback);
prevEventBtn.addEventListener("click", () => jumpToEvent(-1));
nextEventBtn.addEventListener("click", () => jumpToEvent(1));

for (const btn of speedButtons) {
  btn.addEventListener("click", () => {
    const speed = Number(btn.dataset.speed);
    if (Number.isFinite(speed) && speed > 0) setSpeed(speed);
  });
}

slider.addEventListener("input", () => {
  if (!currentView) return;
  cursorS = Number(slider.value);
  renderAtCursor();
});

scatterToggleBtn.addEventListener("click", () => {
  const show = scatterPanel.hidden;
  scatterPanel.hidden = !show;
  scatterToggleBtn.setAttribute("aria-expanded", String(show));
  scatterToggleBtn.textContent = show ? "Hide Quality vs. Data Scatter" : "Show Quality vs. Data Scatter";
  if (show) renderScatterPlot();
});

for (const btn of sortButtons) {
  btn.addEventListener("click", () => {
    const key = btn.dataset.sort;
    if (matrixSort.key === key) {
      matrixSort.dir = matrixSort.dir === "asc" ? "desc" : "asc";
    } else {
      matrixSort.key = key;
      matrixSort.dir = typeof compareRows[0]?.[key] === "string" ? "asc" : "desc";
    }
    renderCompareTableOnly();
  });
}

exportCsvBtn.addEventListener("click", handleExportCompareCsv);

document.addEventListener("keydown", (event) => {
  const tag = event.target?.tagName;
  if (tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA" || tag === "BUTTON") return;
  if (!currentView) return;

  if (event.code === "Space") {
    event.preventDefault();
    if (isPlaying) stopPlayback();
    else startPlayback();
  } else if (event.code === "ArrowRight") {
    event.preventDefault();
    cursorS = Math.min(currentView.duration, cursorS + SECONDS);
    slider.value = cursorS.toFixed(2);
    renderAtCursor();
  } else if (event.code === "ArrowLeft") {
    event.preventDefault();
    cursorS = Math.max(0, cursorS - SECONDS);
    slider.value = cursorS.toFixed(2);
    renderAtCursor();
  } else if (event.key === "1") {
    setSpeed(1);
  } else if (event.key === "2") {
    setSpeed(4);
  } else if (event.key === "3") {
    setSpeed(16);
  }
});

const resizeObserver = new ResizeObserver(() => {
  drawTimeline(false);
  renderAtCursor();
});
resizeObserver.observe(chartFrame);
resizeObserver.observe(previewCanvasA);
resizeObserver.observe(previewCanvasB);
window.addEventListener("resize", () => {
  drawTimeline(false);
  renderAtCursor();
});

setupTimelineInteractions();
setupSpotlightTracker();
init();
