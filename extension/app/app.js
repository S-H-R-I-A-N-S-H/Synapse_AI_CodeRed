import { LEVELS, baseline, chooseLevel } from "../engine/policy.js";
import { parseClips, simulate } from "../engine/sim.js";
import { parseTrace } from "../engine/trace.js";

const BUNDLED_TRACES = ["mobile", "home", "evening"];
const STORAGE_KEY = "smartStreamingSim.selection";

const POLICIES = new Map([
  ["baseline", { label: "Baseline (Throughput 75%)", fn: baseline }],
  ["adaptive", { label: "Adaptive (Buffer + Complexity)", fn: chooseLevel }],
]);

const SUMMARY_ROWS = [
  { label: "Mean proxy quality (/ 100)", field: "quality", format: (v) => v.toFixed(2), delta: (d) => formatSigned(d, 2) },
  { label: "Data transferred (MB)", field: "transferred_mb", format: (v) => v.toFixed(2), delta: (d) => formatSigned(d, 2) },
  { label: "Quality per MB", field: "quality_per_mb", format: (v) => v.toFixed(3), delta: (d) => formatSigned(d, 3) },
  { label: "Time stalled (%)", field: "rebuffer_ratio", format: (v) => (v * 100).toFixed(2) + "%", delta: (d) => formatSigned(d * 100, 2) + "%" },
  { label: "Startup time (s)", field: "startup_s", format: (v) => v.toFixed(2), delta: (d) => formatSigned(d, 2) },
];

const byId = (id) => document.getElementById(id);

const form = byId("controls-form");
const clipSelect = byId("clip-select");
const traceSelect = byId("trace-select");
const policyASelect = byId("policy-a-select");
const policyBSelect = byId("policy-b-select");
const runBtn = byId("run-btn");
const statusEl = byId("status");
const resultsEl = byId("results");
const summaryBody = byId("summary-body");
const colAHeader = byId("col-a");
const colBHeader = byId("col-b");
const legendA = byId("legend-a");
const legendB = byId("legend-b");
const canvas = byId("timeline-canvas");
const ctx = canvas.getContext("2d");
const slider = byId("time-slider");
const readout = byId("time-readout");

let clips = {};
const traces = new Map();
let currentView = null;

function formatSigned(value, decimals) {
  const rounded = value.toFixed(decimals);
  return value > 0 ? `+${rounded}` : rounded;
}

function setStatus(message, isError = false) {
  statusEl.textContent = message;
  statusEl.classList.toggle("error", isError);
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

function renderSummary(runA, runB, labelA, labelB) {
  colAHeader.textContent = `A: ${labelA}`;
  colBHeader.textContent = `B: ${labelB}`;
  legendA.textContent = `A: ${labelA}`;
  legendB.textContent = `B: ${labelB}`;

  const rows = SUMMARY_ROWS.map(({ label, field, format, delta }) => {
    const tr = document.createElement("tr");
    const th = document.createElement("th");
    th.scope = "row";
    th.textContent = label;

    const valA = runA.summary[field];
    const valB = runB.summary[field];

    const tdA = document.createElement("td");
    tdA.textContent = format(valA);

    const tdB = document.createElement("td");
    tdB.textContent = format(valB);

    const tdDelta = document.createElement("td");
    tdDelta.textContent = delta(valB - valA);

    tr.append(th, tdA, tdB, tdDelta);
    return tr;
  });

  summaryBody.replaceChildren(...rows);
}

function drawTimeline() {
  if (!currentView) return;
  const { trace, runA, runB, duration } = currentView;

  const width = canvas.clientWidth;
  const height = canvas.clientHeight;
  if (width <= 0 || height <= 0) return;

  const dpr = window.devicePixelRatio || 1;
  canvas.width = Math.round(width * dpr);
  canvas.height = Math.round(height * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, width, height);
  ctx.font = "12px ui-monospace, monospace";

  const left = 52;
  const right = width - 12;
  const x = (time) => left + ((right - left) * time) / duration;

  const allSteps = [...runA.steps, ...runB.steps];
  const networkMax = Math.max(1, ...trace.rates);
  const bufferMax = Math.max(1, ...allSteps.map((s) => s.buffer_s));
  const rateMax = Math.max(...LEVELS);

  const tracks = [
    ["Bandwidth (kbps)", networkMax.toFixed(0), networkMax],
    ["Buffer at segment arrival (s)", bufferMax.toFixed(0), bufferMax],
    ["Selected bitrate (kbps)", String(rateMax), rateMax],
  ];
  const trackTop = (row) => 20 + row * 96;
  const y = (row, value) => trackTop(row) + 62 * (1 - value / tracks[row][2]);

  tracks.forEach(([label, peak], row) => {
    ctx.fillStyle = "#dae3e7";
    ctx.fillText(label, left, trackTop(row) - 6);
    ctx.fillText(peak, 0, trackTop(row) + 10);
    ctx.fillText("0", 0, y(row, 0));
    ctx.strokeStyle = "#354653";
    ctx.strokeRect(left, trackTop(row), right - left, 62);
  });

  function drawPolyline(points, row, color, dashed = false) {
    if (points.length === 0) return;
    ctx.beginPath();
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.75;
    ctx.setLineDash(dashed ? [5, 4] : []);
    points.forEach(([t, v], idx) => {
      const px = x(t);
      const py = y(row, v);
      if (idx === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    });
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.lineWidth = 1;
  }

  const netPairs = trace.times
    .map((t, idx) => [t, trace.rates[idx]])
    .filter(([t]) => t <= duration);
  const netStepPoints = netPairs.flatMap(([t, r], idx) => [
    [t, r],
    [netPairs[idx + 1]?.[0] ?? duration, r],
  ]);
  drawPolyline(netStepPoints, 0, "#e0bd74");

  const series = [
    { run: runA, color: "#81bcf5", dashed: false, stallOffset: 1 },
    { run: runB, color: "#b9e482", dashed: true, stallOffset: 6 },
  ];

  for (const { run, color, dashed, stallOffset } of series) {
    drawPolyline(
      [[0, 0], ...run.steps.map((s) => [s.finished_at, s.buffer_s])],
      1,
      color,
      dashed
    );
    drawPolyline(
      run.steps.flatMap((s) => {
        const rate = LEVELS[s.level];
        return [[s.started_at, rate], [s.finished_at, rate]];
      }),
      2,
      color,
      dashed
    );
    ctx.fillStyle = "#ff9785";
    for (const s of run.steps) {
      if (s.stall_s > 0) {
        ctx.fillRect(x(s.finished_at), y(1, 0) + stallOffset, 2, 4);
      }
    }
  }

  const cursor = Number(slider.value);
  ctx.strokeStyle = "#e8e9e1";
  ctx.beginPath();
  ctx.moveTo(x(cursor), trackTop(0));
  ctx.lineTo(x(cursor), y(2, 0));
  ctx.stroke();

  ctx.fillStyle = "#dae3e7";
  ctx.fillText("0 s", left, 304);
  ctx.textAlign = "right";
  ctx.fillText(`${duration.toFixed(0)} s`, right, 304);
  ctx.textAlign = "start";

  const rate = trace.rateAt(cursor);
  const describe = (tag, run) => {
    const active = run.steps.find((s) => s.finished_at > cursor);
    const last = run.steps.findLast((s) => s.finished_at <= cursor);
    const levelText = active ? `${LEVELS[active.level]} kbps` : "downloads complete";
    const stallText = last?.stall_s > 0 ? `, ${last.stall_s.toFixed(1)} s stall` : "";
    return `${tag}: ${levelText}, buffer ${(last?.buffer_s ?? 0).toFixed(1)} s${stallText}`;
  };

  readout.textContent = `${cursor.toFixed(1)} s · ${rate} kbps network · ${describe("A", runA)} · ${describe("B", runB)}`;
}

function runSimulation() {
  const clipKey = clipSelect.value;
  const traceKey = traceSelect.value;
  const policyAKey = policyASelect.value;
  const policyBKey = policyBSelect.value;

  const clip = clips[clipKey];
  const trace = traces.get(traceKey);
  const policyA = POLICIES.get(policyAKey);
  const policyB = POLICIES.get(policyBKey);

  if (!clip || !trace || !policyA || !policyB) {
    setStatus("Select a valid clip, network trace, and both policies.", true);
    resultsEl.hidden = true;
    return;
  }

  runBtn.disabled = true;
  try {
    const runA = simulate({ clip, trace, policy: policyA.fn });
    const runB = simulate({ clip, trace, policy: policyB.fn });

    renderSummary(runA, runB, policyA.label, policyB.label);

    const duration = Math.max(1, Math.ceil(Math.max(runA.ended_at, runB.ended_at)));
    currentView = { trace, runA, runB, duration };
    slider.max = String(duration);
    slider.value = "0";
    resultsEl.hidden = false;

    setStatus(
      `Simulated ${runA.steps.length} segments of "${clipKey}" on "${traceKey}".`
    );
    drawTimeline();
    saveSelection({ clip: clipKey, trace: traceKey, policyA: policyAKey, policyB: policyBKey });
  } catch (error) {
    currentView = null;
    resultsEl.hidden = true;
    setStatus(`Simulation failed: ${error.message}`, true);
  } finally {
    runBtn.disabled = false;
  }
}

async function init() {
  runBtn.disabled = true;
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

    runBtn.disabled = false;
    runSimulation();
  } catch (error) {
    setStatus(`Could not initialize simulator: ${error.message}`, true);
  }
}

form.addEventListener("submit", (event) => {
  event.preventDefault();
  runSimulation();
});

slider.addEventListener("input", drawTimeline);
new ResizeObserver(drawTimeline).observe(canvas);

init();
