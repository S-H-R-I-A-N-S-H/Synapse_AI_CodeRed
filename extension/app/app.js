import { LEVELS, adaptive, baseline } from "../engine/policy.js";
import { computePlaybackStats, formatCompareCsv, samplePlaybackAt } from "../engine/score.js";
import {
  DEVICE_PROFILES,
  buildCompareMatrix,
  parseClips,
  parseQualityTableCsv,
  resolveClipQuality,
  simulate,
} from "../engine/sim.js";
import { parseTrace } from "../engine/trace.js";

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
  ["baseline", { id: "baseline", label: "Baseline (Throughput 75%)", short: "Baseline", fn: baseline }],
  ["adaptive", { id: "adaptive", label: "Adaptive (Harmonic + Buffer)", short: "Adaptive", fn: adaptive }],
]);

const byId = (id) => document.getElementById(id);

const form = byId("controls-form");
const clipSelect = byId("clip-select");
const traceSelect = byId("trace-select");
const policyASelect = byId("policy-a-select");
const policyBSelect = byId("policy-b-select");
const deviceSelect = byId("device-select");
const runBtn = byId("run-btn");

const traceUpload = byId("trace-upload");
const uploadStatus = byId("upload-status");
const vmafUpload = byId("vmaf-upload");
const vmafClearBtn = byId("vmaf-clear-btn");
const vmafStatus = byId("vmaf-status");
const statusEl = byId("status");
const emptyStateEl = byId("empty-state");
const emptyMessageEl = byId("empty-message");
const resultsEl = byId("results");

const qualitySourceBadge = byId("quality-source-badge");
const deviceBadge = byId("device-badge");
const summaryLabelA = byId("summary-label-a");
const summaryLabelB = byId("summary-label-b");
const summaryCardsEl = byId("summary-cards");
const colAHeader = byId("col-a");
const colBHeader = byId("col-b");
const summaryBody = byId("summary-body");

const previewTitleA = byId("preview-title-a");
const previewTitleB = byId("preview-title-b");
const previewMetaA = byId("preview-meta-a");
const previewMetaB = byId("preview-meta-b");
const previewCanvasA = byId("preview-a");
const previewCanvasB = byId("preview-b");
const offscreenPreview = document.createElement("canvas");
const offscreenCtx = offscreenPreview.getContext("2d");

const legendA = byId("legend-a");
const legendB = byId("legend-b");
const timelineCanvas = byId("timeline-canvas");
const timelineCtx = timelineCanvas.getContext("2d");
const playBtn = byId("play-btn");
const pauseBtn = byId("pause-btn");
const speedButtons = [...document.querySelectorAll(".btn-speed")];
const slider = byId("time-slider");
const readoutTime = byId("readout-time");
const readoutNet = byId("readout-net");
const readoutA = byId("readout-a");
const readoutB = byId("readout-b");

const compareSubtitle = byId("compare-subtitle");
const compareBody = byId("compare-body");
const exportCsvBtn = byId("export-csv-btn");

let clips = {};
const traces = new Map();
let uploadedTraceCount = 0;
let importedQualityTable = null;
let importedQualityFilename = "";
let compareRows = [];
let currentView = null;
let cursorS = 0;
let playbackSpeed = 1;
let isPlaying = false;
let rafId = null;
let lastFrameMs = null;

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
  if (typeof chrome === "undefined" || !chrome.storage?.local) {
    return null;
  }
  try {
    const stored = await chrome.storage.local.get(STORAGE_KEY);
    return stored?.[STORAGE_KEY] ?? null;
  } catch {
    return null;
  }
}

async function saveSelection(selection) {
  if (typeof chrome === "undefined" || !chrome.storage?.local) {
    return;
  }
  try {
    await chrome.storage.local.set({ [STORAGE_KEY]: selection });
  } catch {
    // Ignore storage persistence errors so simulation output still renders.
  }
}

function populateSelect(select, items, defaultValue) {
  select.replaceChildren(
    ...items.map(({ value, label }) => new Option(label, value))
  );
  if (items.some((item) => item.value === defaultValue)) {
    select.value = defaultValue;
  }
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
  if (rafId !== null) {
    cancelAnimationFrame(rafId);
  }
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

function renderSummary(runA, runB, policyA, policyB, deviceProfile, qualitySource) {
  const statsA = computePlaybackStats(runA);
  const statsB = computePlaybackStats(runB);

  qualitySourceBadge.textContent = qualitySource;
  deviceBadge.textContent = deviceProfile.label;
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
    },
    {
      title: qualityLabel,
      a: runA.summary.quality,
      b: runB.summary.quality,
      fmt: (v) => `${v.toFixed(2)} / 100`,
      delta: (d) => formatSigned(d, 2),
    },
    {
      title: "Startup delay",
      a: runA.summary.startup_s,
      b: runB.summary.startup_s,
      fmt: (v) => `${v.toFixed(2)} s`,
      delta: (d) => formatSigned(d, 2, " s"),
    },
    {
      title: "Stall count",
      a: statsA.stall_count,
      b: statsB.stall_count,
      fmt: (v) => String(v),
      delta: (d) => formatSigned(d, 0),
    },
    {
      title: "Total stall time",
      a: statsA.total_stall_s,
      b: statsB.total_stall_s,
      fmt: (v) => `${v.toFixed(2)} s`,
      delta: (d) => formatSigned(d, 2, " s"),
    },
    {
      title: "Quality switches",
      a: statsA.quality_switches,
      b: statsB.quality_switches,
      fmt: (v) => String(v),
      delta: (d) => formatSigned(d, 0),
    },
  ];

  const cardNodes = cardsSpec.map((spec) => {
    const card = document.createElement("article");
    card.className = "metric-card";

    const title = document.createElement("div");
    title.className = "metric-card-title";
    title.textContent = spec.title;

    const pair = document.createElement("div");
    pair.className = "metric-pair";

    const valA = document.createElement("span");
    valA.className = "metric-val col-a";
    valA.textContent = `A ${spec.fmt(spec.a)}`;

    const valB = document.createElement("span");
    valB.className = "metric-val col-b";
    valB.textContent = `B ${spec.fmt(spec.b)}`;
    pair.append(valA, valB);

    const deltaRow = document.createElement("div");
    deltaRow.className = "metric-delta";
    const deltaLabel = document.createElement("span");
    deltaLabel.textContent = "B − A";
    const deltaVal = document.createElement("strong");
    deltaVal.textContent = spec.delta(spec.b - spec.a);
    deltaRow.append(deltaLabel, deltaVal);

    card.append(title, pair, deltaRow);
    return card;
  });
  summaryCardsEl.replaceChildren(...cardNodes);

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

function renderCompareView(deviceProfile) {
  compareRows = buildCompareMatrix({
    clips,
    traces,
    policies: [...POLICIES.values()],
    deviceProfile,
    qualityTable: importedQualityTable,
  });

  compareSubtitle.textContent =
    `${compareRows.length} runs · device: ${deviceProfile.label} (assumed cap)`;

  const trNodes = compareRows.map((row) => {
    const tr = document.createElement("tr");
    const cells = [
      row.policyId,
      row.clip,
      row.trace,
      row.qualitySource,
      row.quality.toFixed(2),
      row.transferredMb.toFixed(2),
      row.qualityPerMb.toFixed(3),
      row.startupS.toFixed(2),
      String(row.stallCount),
      row.totalStallS.toFixed(2),
      `${(row.rebufferRatio * 100).toFixed(2)}%`,
      String(row.qualitySwitches),
    ];
    for (const val of cells) {
      const td = document.createElement("td");
      td.textContent = val;
      tr.append(td);
    }
    return tr;
  });

  compareBody.replaceChildren(...trNodes);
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
        const zeroAt = step.started_at + prevBuffer;
        points.push([zeroAt, 0], [step.finished_at, 0]);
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

function drawTimeline() {
  if (!currentView) return;
  const { trace, runA, runB, duration } = currentView;

  const width = timelineCanvas.clientWidth;
  const height = timelineCanvas.clientHeight;
  if (width <= 0 || height <= 0) return;

  const dpr = window.devicePixelRatio || 1;
  timelineCanvas.width = Math.round(width * dpr);
  timelineCanvas.height = Math.round(height * dpr);
  timelineCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
  timelineCtx.clearRect(0, 0, width, height);
  timelineCtx.font = "12px ui-monospace, monospace";

  const left = 54;
  const right = width - 14;
  const trackHeight = Math.max(50, Math.floor((height - 108) / 3));
  const rowGap = trackHeight + 34;
  const trackTop = (row) => 20 + row * rowGap;
  const x = (t) => left + ((right - left) * Math.min(duration, Math.max(0, t))) / duration;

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

  const stallSeries = [
    { run: runA, fill: "rgba(255, 151, 133, 0.22)", tickColor: "#81bcf5", tickYOffset: 6 },
    { run: runB, fill: "rgba(255, 151, 133, 0.22)", tickColor: "#b9e482", tickYOffset: 3 },
  ];
  for (const { run, fill, tickColor, tickYOffset } of stallSeries) {
    for (const s of run.steps) {
      if (s.stall_s <= 0) continue;
      const x0 = x(s.finished_at - s.stall_s);
      const x1 = x(s.finished_at);
      const w = Math.max(2, x1 - x0);
      timelineCtx.fillStyle = fill;
      for (const row of [1, 2]) {
        timelineCtx.fillRect(x0, trackTop(row), w, trackHeight);
      }
      timelineCtx.fillStyle = tickColor;
      timelineCtx.fillRect(x0, trackTop(1) + trackHeight - tickYOffset, w, 3);
    }
  }

  tracks.forEach(([label, peak], row) => {
    timelineCtx.fillStyle = "#dae3e7";
    timelineCtx.fillText(label, left, trackTop(row) - 6);
    timelineCtx.fillText(peak, 0, trackTop(row) + 10);
    timelineCtx.fillText("0", 0, y(row, 0));
    timelineCtx.strokeStyle = "#354653";
    timelineCtx.strokeRect(left, trackTop(row), right - left, trackHeight);
  });

  function drawPolyline(points, row, color, dashed = false) {
    if (points.length === 0) return;
    timelineCtx.beginPath();
    timelineCtx.strokeStyle = color;
    timelineCtx.lineWidth = 1.8;
    timelineCtx.setLineDash(dashed ? [6, 4] : []);
    for (let i = 0; i < points.length; i += 1) {
      const px = x(points[i][0]);
      const py = y(row, points[i][1]);
      if (i === 0) timelineCtx.moveTo(px, py);
      else timelineCtx.lineTo(px, py);
    }
    timelineCtx.stroke();
    timelineCtx.setLineDash([]);
    timelineCtx.lineWidth = 1;
  }

  const netPairs = trace.times
    .map((t, idx) => [t, trace.rates[idx]])
    .filter(([t]) => t <= duration);
  const netPoints = netPairs.flatMap(([t, r], idx) => [
    [t, r],
    [netPairs[idx + 1]?.[0] ?? duration, r],
  ]);
  drawPolyline(netPoints, 0, "#e0bd74");

  drawPolyline(buildBufferSeries(runA), 1, "#81bcf5", false);
  drawPolyline(buildBufferSeries(runB), 1, "#b9e482", true);

  const bitratePoints = (run) =>
    run.steps.flatMap((s) => {
      const rate = LEVELS[s.level];
      return [[s.started_at, rate], [s.finished_at, rate]];
    });
  drawPolyline(bitratePoints(runA), 2, "#81bcf5", false);
  drawPolyline(bitratePoints(runB), 2, "#b9e482", true);

  const cx = x(cursorS);
  timelineCtx.strokeStyle = "#f3f5f2";
  timelineCtx.lineWidth = 1.25;
  timelineCtx.beginPath();
  timelineCtx.moveTo(cx, trackTop(0));
  timelineCtx.lineTo(cx, y(2, 0));
  timelineCtx.stroke();
  timelineCtx.lineWidth = 1;

  const axisY = trackTop(2) + trackHeight + 16;
  timelineCtx.fillStyle = "#dae3e7";
  timelineCtx.fillText("0 s", left, axisY);
  timelineCtx.textAlign = "center";
  timelineCtx.fillText(`${(duration / 2).toFixed(0)} s`, (left + right) / 2, axisY);
  timelineCtx.textAlign = "right";
  timelineCtx.fillText(`${duration.toFixed(0)} s`, right, axisY);
  timelineCtx.textAlign = "start";
}

function drawPreview(canvasEl, metaEl, sample, wallMs) {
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
  const [gw, gh] = PREVIEW_GRID_BY_LEVEL[level] ?? PREVIEW_GRID_BY_LEVEL[0];
  offscreenPreview.width = gw;
  offscreenPreview.height = gh;

  const t = sample.playbackTimeS;
  offscreenCtx.fillStyle = "#183324";
  offscreenCtx.fillRect(0, 0, gw, gh);

  offscreenCtx.fillStyle = "#142230";
  offscreenCtx.fillRect(0, 0, gw, Math.max(2, Math.floor(gh * 0.28)));

  offscreenCtx.fillStyle = "#204731";
  for (let i = 0; i < 6; i += 2) {
    const sx = Math.floor((i * gw) / 6);
    offscreenCtx.fillRect(sx, Math.floor(gh * 0.28), Math.ceil(gw / 6), gh);
  }
  offscreenCtx.fillStyle = "#c7e0cf";
  offscreenCtx.fillRect(Math.floor(gw * 0.5), Math.floor(gh * 0.28), Math.max(1, Math.floor(gw * 0.02)), gh);

  const ballX = gw * (0.5 + 0.34 * Math.sin(t * 1.15));
  const ballY = gh * (0.62 + 0.18 * Math.cos(t * 2.1));
  const p1X = gw * (0.35 + 0.18 * Math.sin(t * 0.9));
  const p1Y = gh * (0.58 + 0.1 * Math.cos(t * 1.3));
  const p2X = gw * (0.65 - 0.16 * Math.sin(t * 0.85));
  const p2Y = gh * (0.64 - 0.1 * Math.sin(t * 1.4));

  const playerW = Math.max(1, Math.round(gw * 0.045));
  const playerH = Math.max(2, Math.round(gh * 0.14));
  offscreenCtx.fillStyle = "#81bcf5";
  offscreenCtx.fillRect(Math.round(p1X - playerW / 2), Math.round(p1Y - playerH / 2), playerW, playerH);
  offscreenCtx.fillStyle = "#ff9785";
  offscreenCtx.fillRect(Math.round(p2X - playerW / 2), Math.round(p2Y - playerH / 2), playerW, playerH);

  const ballR = Math.max(1, Math.round(gw * 0.028));
  offscreenCtx.fillStyle = "#f3f5f2";
  offscreenCtx.fillRect(Math.round(ballX - ballR), Math.round(ballY - ballR), ballR * 2, ballR * 2);

  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(offscreenPreview, 0, 0, width, height);
  ctx.imageSmoothingEnabled = true;

  if (sample.isStalling || sample.phase === "buffering") {
    ctx.fillStyle = "rgba(10, 17, 23, 0.62)";
    ctx.fillRect(0, 0, width, height);

    const cx = width / 2;
    const cy = height / 2 - 8;
    const radius = Math.min(width, height) * 0.13;
    const angle = ((wallMs || performance.now()) / 1000) * 5;

    ctx.strokeStyle = "rgba(243, 245, 242, 0.22)";
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.stroke();

    ctx.strokeStyle = sample.isStalling ? "#ff9785" : "#81bcf5";
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.arc(cx, cy, radius, angle, angle + Math.PI * 1.35);
    ctx.stroke();
    ctx.lineCap = "butt";
    ctx.lineWidth = 1;

    ctx.fillStyle = "#f3f5f2";
    ctx.font = "600 13px system-ui, sans-serif";
    ctx.textAlign = "center";
    ctx.fillText(
      sample.isStalling ? "Stalled · waiting for segment" : "Buffering · initial startup",
      cx,
      cy + radius + 22
    );
    ctx.textAlign = "start";
  } else if (sample.phase === "ended") {
    ctx.fillStyle = "rgba(10, 17, 23, 0.45)";
    ctx.fillRect(0, height - 30, width, 30);
    ctx.fillStyle = "#f3f5f2";
    ctx.font = "600 12px ui-monospace, monospace";
    ctx.fillText("Playback complete", 10, height - 10);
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
    const dl = sample.activeStep ? `${LEVELS[sample.activeStep.level]} kbps dl` : "dl done";
    const status = sample.isStalling
      ? "STALLED"
      : sample.phase === "buffering"
        ? "STARTUP"
        : sample.phase === "ended"
          ? "ENDED"
          : `${LEVELS[sample.playingStep.level]} kbps play`;
    return `${status} · buf ${sample.bufferS.toFixed(2)} s · ${dl}`;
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
  drawTimeline();
  drawPreview(previewCanvasA, previewMetaA, sampleA, wallMs);
  drawPreview(previewCanvasB, previewMetaB, sampleB, wallMs);
  updateCursorReadout(sampleA, sampleB);
}

function runSimulation() {
  stopPlayback();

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
      if (qualitySource === "imported VMAF") {
        setVmafStatus(`Quality scores: imported VMAF (${importedQualityFilename}) for "${clipKey}".`);
      } else {
        setVmafStatus(
          `Quality scores: proxy ("${importedQualityFilename}" incomplete for "${clipKey}"; fell back to proxy).`
        );
      }
    } else {
      setVmafStatus("Quality scores: proxy");
    }

    const simOpts = { maxLevel: deviceProfile.maxLevel };
    const runA = simulate({ clip: effectiveClip, trace, policy: policyA.fn, options: simOpts });
    const runB = simulate({ clip: effectiveClip, trace, policy: policyB.fn, options: simOpts });

    const duration = Math.max(1, Math.ceil(Math.max(runA.ended_at, runB.ended_at)));
    currentView = { clipKey, traceKey, trace, runA, runB, duration };
    cursorS = 0;
    slider.max = String(duration);
    slider.value = "0";

    emptyStateEl.hidden = true;
    resultsEl.hidden = false;
    playBtn.disabled = false;
    pauseBtn.disabled = true;

    renderSummary(runA, runB, policyA, policyB, deviceProfile, qualitySource);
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

async function handleTraceUpload(event) {
  const file = event.target.files?.[0];
  if (!file) return;

  stopPlayback();
  try {
    const text = await file.text();
    const parsed = parseTrace(text);
    // Validate that the trace can actually complete simulation before committing to traces.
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
    setUploadStatus(`Loaded "${file.name}" (${parsed.times.length} samples).`);
    runSimulation();
  } catch (error) {
    setUploadStatus(`Invalid CSV "${file.name}": ${error.message}`, true);
  } finally {
    traceUpload.value = "";
  }
}

async function handleVmafUpload(event) {
  const file = event.target.files?.[0];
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
  } finally {
    vmafUpload.value = "";
  }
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

    populateSelect(
      clipSelect,
      Object.keys(clips).map((name) => ({ value: name, label: name })),
      saved?.clip ?? "football"
    );
    populateSelect(
      traceSelect,
      BUNDLED_TRACES.map((name) => ({ value: name, label: name })),
      saved?.trace ?? "mobile"
    );
    const policyOptions = [...POLICIES.entries()].map(([value, { label }]) => ({
      value,
      label,
    }));
    populateSelect(policyASelect, policyOptions, saved?.policyA ?? "baseline");
    populateSelect(policyBSelect, policyOptions, saved?.policyB ?? "adaptive");
    populateSelect(
      deviceSelect,
      Object.values(DEVICE_PROFILES).map(({ id, label }) => ({ value: id, label })),
      saved?.device ?? "tv"
    );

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
traceUpload.addEventListener("change", handleTraceUpload);
vmafUpload.addEventListener("change", handleVmafUpload);
vmafClearBtn.addEventListener("click", handleClearVmaf);
exportCsvBtn.addEventListener("click", handleExportCompareCsv);

playBtn.addEventListener("click", startPlayback);
pauseBtn.addEventListener("click", stopPlayback);

for (const btn of speedButtons) {
  btn.addEventListener("click", () => {
    const speed = Number(btn.dataset.speed);
    if (!Number.isFinite(speed) || speed <= 0) return;
    playbackSpeed = speed;
    for (const other of speedButtons) {
      other.setAttribute("aria-pressed", String(other === btn));
    }
  });
}

slider.addEventListener("input", () => {
  if (!currentView) return;
  cursorS = Number(slider.value);
  renderAtCursor();
});

const resizeObserver = new ResizeObserver(() => renderAtCursor());
resizeObserver.observe(timelineCanvas);
resizeObserver.observe(previewCanvasA);
resizeObserver.observe(previewCanvasB);
window.addEventListener("resize", () => renderAtCursor());

init();
