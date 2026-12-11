(() => {
  if (window.__lavaYtMonitorMounted) return;
  window.__lavaYtMonitorMounted = true;

  const HOST_ID = "lava-ott-yt-monitor";
  const LEVELS = [300, 750, 1500, 3000, 6000];
  const SECONDS = 4;
  const GRID_BY_LEVEL = [
    [36, 20],
    [64, 36],
    [112, 63],
    [192, 108],
    [280, 158],
  ];

  const STYLES = `
    :host {
      all: initial;
      position: fixed;
      right: 16px;
      bottom: 68px;
      z-index: 2147483000;
      font-family: ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
    }
    *, *::before, *::after {
      box-sizing: border-box;
    }
    [hidden] {
      display: none !important;
    }
    .hud {
      width: 430px;
      max-width: calc(100vw - 24px);
      background: rgba(7, 13, 27, 0.94);
      color: #f1f5f9;
      border: 1px solid rgba(34, 211, 238, 0.45);
      border-radius: 13px;
      box-shadow: 0 18px 46px rgba(2, 6, 23, 0.78);
      backdrop-filter: blur(14px);
      overflow: hidden;
      font-size: 12px;
      line-height: 1.38;
    }
    .hud.is-collapsed {
      width: 280px;
    }
    .hud.is-collapsed .body {
      display: none;
    }
    .head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      padding: 8px 11px;
      background: linear-gradient(135deg, rgba(14, 34, 58, 0.92), rgba(15, 23, 42, 0.92));
      border-bottom: 1px solid rgba(148, 163, 184, 0.18);
      cursor: grab;
      user-select: none;
      touch-action: none;
    }
    .head:active {
      cursor: grabbing;
    }
    .brand {
      display: flex;
      align-items: center;
      gap: 6px;
      font-weight: 800;
      letter-spacing: 0.06em;
      color: #22d3ee;
    }
    .pill {
      padding: 1px 6px;
      border-radius: 999px;
      font-size: 9px;
      font-weight: 800;
      background: rgba(34, 211, 238, 0.16);
      border: 1px solid rgba(34, 211, 238, 0.4);
      color: #a5f3fc;
    }
    .head-actions {
      display: inline-flex;
      gap: 5px;
    }
    .btn-mini {
      appearance: none;
      border: 1px solid rgba(148, 163, 184, 0.3);
      background: rgba(15, 23, 42, 0.9);
      color: #e2e8f0;
      border-radius: 6px;
      padding: 3px 7px;
      font-size: 11px;
      font-weight: 600;
      cursor: pointer;
    }
    .btn-mini:hover {
      border-color: rgba(34, 211, 238, 0.65);
      color: #ffffff;
    }
    .btn-mini[aria-pressed="true"] {
      background: rgba(239, 68, 68, 0.22);
      border-color: rgba(239, 68, 68, 0.72);
      color: #fecdd3;
    }
    .btn-cyan[aria-pressed="true"] {
      background: rgba(34, 211, 238, 0.22);
      border-color: rgba(34, 211, 238, 0.72);
      color: #a5f3fc;
    }
    .body {
      padding: 10px;
      display: flex;
      flex-direction: column;
      gap: 8px;
    }
    .top-meta {
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 8px;
    }
    .title {
      font-weight: 700;
      color: #f8fafc;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      min-width: 0;
      flex: 1;
    }
    .yt-stat {
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 10px;
      color: #94a3b8;
      white-space: nowrap;
    }
    .controls-row {
      display: grid;
      grid-template-columns: 1fr 1fr auto auto;
      gap: 5px;
      align-items: center;
    }
    select {
      background: #0b1426;
      color: #f1f5f9;
      border: 1px solid rgba(148, 163, 184, 0.28);
      border-radius: 7px;
      padding: 4px 6px;
      font-size: 11px;
      min-width: 0;
    }
    .preview-grid {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 7px;
    }
    .sim-pane {
      background: #020617;
      border: 1px solid rgba(148, 163, 184, 0.22);
      border-radius: 8px;
      overflow: hidden;
      display: flex;
      flex-direction: column;
    }
    .sim-pane-a {
      border-color: rgba(251, 113, 133, 0.42);
    }
    .sim-pane-b {
      border-color: rgba(34, 211, 238, 0.48);
    }
    .pane-cap {
      display: flex;
      justify-content: space-between;
      align-items: center;
      padding: 3px 6px;
      font-size: 10px;
      font-weight: 700;
      background: rgba(10, 18, 36, 0.9);
      font-variant-numeric: tabular-nums;
    }
    .col-a { color: #fb7185; }
    .col-b { color: #22d3ee; }
    .sim-canvas {
      width: 100%;
      aspect-ratio: 16 / 9;
      display: block;
      background: #030712;
    }
    .pane-foot {
      padding: 3px 6px;
      font-size: 10px;
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      color: #cbd5e1;
      background: rgba(7, 13, 27, 0.92);
      display: flex;
      justify-content: space-between;
    }
    .chart-canvas {
      width: 100%;
      height: 76px;
      display: block;
      border-radius: 8px;
      border: 1px solid rgba(148, 163, 184, 0.16);
      background: rgba(6, 11, 22, 0.92);
    }
    .stats-row {
      display: grid;
      grid-template-columns: repeat(3, 1fr);
      gap: 6px;
    }
    .stat-box {
      padding: 4px 7px;
      border-radius: 7px;
      background: rgba(15, 23, 42, 0.78);
      border: 1px solid rgba(148, 163, 184, 0.14);
      font-variant-numeric: tabular-nums;
    }
    .stat-lbl {
      display: block;
      font-size: 9px;
      text-transform: uppercase;
      color: #94a3b8;
      letter-spacing: 0.04em;
    }
    .stat-val {
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 11px;
      font-weight: 700;
      color: #f8fafc;
    }
    .reason-box {
      padding: 6px 8px;
      border-radius: 8px;
      background: rgba(14, 165, 233, 0.11);
      border: 1px solid rgba(34, 211, 238, 0.34);
    }
    .reason-head {
      display: flex;
      justify-content: space-between;
      align-items: center;
      font-size: 10px;
      font-weight: 800;
      color: #67e8f9;
      margin-bottom: 2px;
    }
    .reason-text {
      font-size: 11px;
      color: #e2e8f0;
    }
    .foot-bar {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 6px;
    }
    .open-btn {
      appearance: none;
      border: 1px solid rgba(34, 211, 238, 0.7);
      background: linear-gradient(135deg, #06b6d4, #0284c7);
      color: #ffffff;
      border-radius: 7px;
      padding: 5px 10px;
      font-size: 11px;
      font-weight: 700;
      cursor: pointer;
    }
    .open-btn:hover {
      filter: brightness(1.08);
    }
    .foot-note {
      font-size: 10px;
      color: #94a3b8;
    }
  `;

  // Pure in-tab cursor sampler matching engine/score.js:samplePlaybackAt
  function samplePlayback(run, tInput) {
    const steps = run?.steps ?? [];
    if (!steps.length) {
      return {
        phase: "empty",
        bufferS: 0,
        isStalling: false,
        playingStep: null,
        playbackTimeS: 0,
      };
    }
    const t = Math.max(0, Number.isFinite(tInput) ? tInput : 0);
    const activeStep = steps.find((s) => s.started_at <= t && t < s.finished_at) ?? null;
    let lastStep = null;
    for (let i = steps.length - 1; i >= 0; i -= 1) {
      if (steps[i].finished_at <= t) {
        lastStep = steps[i];
        break;
      }
    }

    let bufferS = 0;
    let isStalling = false;
    let phase = "playing";

    if (t < run.playback_start) {
      bufferS = lastStep ? lastStep.buffer_s : 0;
      phase = "buffering";
    } else if (t >= run.ended_at) {
      bufferS = 0;
      phase = "ended";
    } else if (activeStep) {
      const bufAtStart = activeStep.index === 0 ? 0 : steps[activeStep.index - 1].buffer_s;
      const dt = t - activeStep.started_at;
      if (dt <= bufAtStart) {
        bufferS = bufAtStart - dt;
      } else {
        bufferS = 0;
        isStalling = true;
        phase = "stalled";
      }
    } else {
      const refStep = lastStep ?? steps[steps.length - 1];
      bufferS = Math.max(0, refStep.buffer_s - (t - refStep.finished_at));
    }

    const downloadedS = lastStep ? (lastStep.index + 1) * SECONDS : 0;
    const playbackTimeS = phase === "ended" ? steps.length * SECONDS : Math.max(0, downloadedS - bufferS);
    const playIdx = Math.min(steps.length - 1, Math.floor(playbackTimeS / SECONDS));
    const playingStep = phase === "buffering" ? (activeStep ?? steps[0]) : steps[playIdx];

    return { phase, bufferS, isStalling, activeStep, lastStep, playingStep, playbackTimeS };
  }

  let hostEl = null;
  let shadow = null;
  let hudEl = null;
  let titleEl = null;
  let ytStatEl = null;
  let traceSelectEl = null;
  let modeSelectEl = null;
  let dropBtnEl = null;
  let capBtnEl = null;
  let canvasA = null;
  let canvasB = null;
  let capAEl = null;
  let capBEl = null;
  let footAEl = null;
  let footBEl = null;
  let chartCanvas = null;
  let statQEl = null;
  let statDataEl = null;
  let statStallEl = null;
  let reasonCodeEl = null;
  let reasonClockEl = null;
  let reasonTextEl = null;
  let footNoteEl = null;
  let toggleBtnEl = null;

  const offscreen = document.createElement("canvas");
  const offCtx = offscreen.getContext("2d");
  const frozenA = document.createElement("canvas");
  const frozenB = document.createElement("canvas");
  frozenA.width = 280;
  frozenA.height = 158;
  frozenB.width = 280;
  frozenB.height = 158;

  const appState = {
    currentUrl: location.href,
    sessionStartMs: Date.now(),
    simOriginYtTime: 0,
    simData: null,
    injectDrop: false,
    capEnabled: false,
    drmBlocked: false,
    hasFrozenA: false,
    hasFrozenB: false,
    taintChecked: false,
    blackFrameCount: 0,
    hasDecodedPixels: false,
    cachedClips: null,
    simInFlight: false,
    tracePoints: [],
    recentLinkKbps: [],
    rafId: null,
    pollTimerId: null,
    simClockS: 0,
    dragOffset: null,
  };

  function isVideoPage() {
    return (
      location.pathname.startsWith("/watch") ||
      location.pathname.startsWith("/shorts/") ||
      Boolean(document.querySelector("video[data-lava-test-video]"))
    );
  }

  function getActiveVideo() {
    return (
      document.querySelector("video.html5-main-video") ||
      document.querySelector("video[data-lava-test-video]") ||
      document.querySelector("video")
    );
  }

  function getBufferAhead(video) {
    if (!video || !video.buffered || !Number.isFinite(video.currentTime)) return 0;
    const t = video.currentTime;
    for (let i = 0; i < video.buffered.length; i += 1) {
      const start = video.buffered.start(i);
      const end = video.buffered.end(i);
      if (t >= start - 0.1 && t <= end + 0.1) {
        return Math.max(0, end - t);
      }
    }
    return 0;
  }

  function getBrowserDownlinkKbps() {
    const conn = navigator.connection || navigator.mozConnection || navigator.webkitConnection;
    if (conn && typeof conn.downlink === "number" && Number.isFinite(conn.downlink) && conn.downlink > 0) {
      return conn.downlink * 1000;
    }
    return null;
  }

  function buildCapturedCsv() {
    if (appState.tracePoints.length < 2) return null;
    const lines = ["time_s,kbps"];
    let lastT = -1;
    for (const [t, kbps] of appState.tracePoints) {
      const fixedT = Number(t.toFixed(1));
      if (fixedT > lastT && kbps > 0) {
        lines.push(`${fixedT},${Math.round(kbps)}`);
        lastT = fixedT;
      }
    }
    return lines.length >= 3 ? lines.join("\n") + "\n" : null;
  }

  const EMBEDDED_TRACES = {
    mobile: [
      [0, 2200], [18, 720], [44, 3700], [113, 460], [142, 2500],
      [256, 1160], [350, 3200], [445, 570], [471, 2400],
    ],
    home: [
      [0, 8500], [52, 9800], [118, 7200], [207, 8300], [384, 9000],
    ],
    evening: [
      [0, 4200], [43, 2100], [127, 1850], [290, 1150],
      [350, 1700], [430, 800], [502, 2800],
    ],
  };

  const LAVA_CFG = {
    live: { b_target: 8, b_crit: 4, v_lyap: 1.2, w_stall: 3.5, w_drain: 0.4, kappa_cv: 0.65, eta_mode: 0.015, w_up: 0.045, w_down: 0.03, hysteresis: 0.015, alpha_c: 0.35, i_cold: 2 },
    balanced: { b_target: 10, b_crit: 3.5, v_lyap: 1.5, w_stall: 2.5, w_drain: 0.3, kappa_cv: 0.5, eta_mode: 0.035, w_up: 0.045, w_down: 0.025, hysteresis: 0.015, alpha_c: 0.55, i_cold: 2 },
    saver: { b_target: 10, b_crit: 3.5, v_lyap: 1.5, w_stall: 2.2, w_drain: 0.25, kappa_cv: 0.55, eta_mode: 0.16, w_up: 0.055, w_down: 0.02, hysteresis: 0.02, alpha_c: 0.5, i_cold: 1 },
  };
  const SEG_MB = LEVELS.map((b) => (b * SECONDS) / 8000);
  const LOG5 = Math.log(5);

  function getResourceUrl(relPath) {
    if (typeof chrome !== "undefined" && chrome.runtime?.id && typeof chrome.runtime.getURL === "function") {
      return chrome.runtime.getURL(relPath);
    }
    return `./${relPath}`;
  }

  function makeTraceObj(pairs) {
    const times = pairs.map((p) => p[0]);
    const rates = pairs.map((p) => p[1]);
    const rateAt = (t) => {
      let idx = 0;
      for (let i = 1; i < times.length; i += 1) {
        if (times[i] <= t) idx = i;
        else break;
      }
      return rates[idx];
    };
    const finish = (start, kb) => {
      let now = start;
      let left = kb;
      let guard = 0;
      while (left > 1e-9 && guard < 10000) {
        guard += 1;
        let nextPos = times.length;
        let rateIdx = 0;
        for (let i = 0; i < times.length; i += 1) {
          if (times[i] <= now) rateIdx = i;
          else { nextPos = i; break; }
        }
        const rate = rates[rateIdx];
        if (nextPos === times.length) return now + left / rate;
        const edge = times[nextPos];
        const cap = rate * (edge - now);
        if (left <= cap) return now + left / rate;
        left -= cap;
        now = edge;
      }
      return now;
    };
    return { times, rates, rateAt, finish };
  }

  function applyDropPairs(pairs, startS = 18, endS = 44, dropKbps = 450) {
    const base = makeTraceObj(pairs);
    const map = new Map();
    for (const [t, r] of pairs) {
      map.set(t, t >= startS && t < endS ? Math.min(r, dropKbps) : r);
    }
    if (!map.has(startS)) map.set(startS, Math.min(base.rateAt(startS), dropKbps));
    if (!map.has(endS)) map.set(endS, base.rateAt(endS));
    const keys = [...map.keys()].sort((a, b) => a - b);
    return keys.map((k) => [k, map.get(k)]);
  }

  function parseCsvPairs(csvText) {
    const lines = String(csvText || "").trim().split(/\r?\n/).slice(1);
    const pairs = [];
    for (const ln of lines) {
      const [ts, ks] = ln.split(",");
      const t = Number(ts);
      const k = Number(ks);
      if (Number.isFinite(t) && Number.isFinite(k) && k > 0) pairs.push([t, k]);
    }
    return pairs.length >= 2 ? pairs : null;
  }

  function runInlineSimulation(payload, loadedClips = null) {
    const segSource = loadedClips?.[payload.clipName] || loadedClips?.football;
    const segments = segSource
      ? segSource.map((s) => ({ complexity: s.complexity, quality: s.quality }))
      : Array.from({ length: 150 }, (_, i) => ({
          complexity: 0.35 + 0.45 * Math.abs(Math.sin(i * 0.23)),
          quality: [45, 60, 74, 86, 95],
        }));

    let traceName = payload.traceName || "mobile";
    let pairs = EMBEDDED_TRACES[traceName] || null;
    if (!pairs && payload.customTraceCsv) {
      pairs = parseCsvPairs(payload.customTraceCsv);
      traceName = "youtube-live";
    }
    if (!pairs) {
      pairs = EMBEDDED_TRACES.mobile;
      traceName = "mobile";
    }
    if (payload.injectDrop) {
      pairs = applyDropPairs(pairs);
    }
    const trace = makeTraceObj(pairs);
    const mode = LAVA_CFG[payload.mode] ? payload.mode : "balanced";
    const params = LAVA_CFG[mode];

    const evalBaseline = (st) => {
      if (!st.recent_kbps.length) return 0;
      const e = st.recent_kbps.slice(-3);
      const b = 0.75 * e.reduce((a, c) => a + c, 0) / e.length;
      let sel = 0;
      for (let i = 0; i < LEVELS.length; i += 1) if (LEVELS[i] <= b) sel = i;
      return sel;
    };

    let remMb = payload.dataCapMb ? Number(payload.dataCapMb) : null;
    let lamMb = remMb ? Math.max(0, 0.25 * (1 - (remMb / segments.length) / 1.5)) : 0;
    const explanationsB = [];

    const makeLavaFn = () => (st) => {
      const r = st.recent_kbps;
      let cSafe;
      let cv;
      let cliff = false;
      if (r.length === 0) {
        cSafe = 1.25 * LEVELS[params.i_cold];
        cv = 0.5;
      } else if (r.length === 1) {
        cSafe = 0.78 * Math.max(50, r[0]);
        cv = 0.35;
      } else {
        const s = r.slice(-3).map((x) => Math.max(50, x));
        const w = s.map((_, i) => 1.5 ** i);
        let hRec = w.reduce((a, b) => a + b, 0) / w.reduce((a, b, i) => a + b / s[i], 0);
        const mean = s.reduce((a, b) => a + b, 0) / s.length;
        cv = Math.sqrt(s.reduce((a, b) => a + (b - mean) ** 2, 0) / s.length) / Math.max(mean, 1e-6);
        const priorMean = s.slice(0, -1).reduce((a, b) => a + b, 0) / (s.length - 1);
        cliff = s[s.length - 1] < 0.65 * priorMean;
        if (cliff) hRec = Math.min(hRec, 0.85 * s[s.length - 1] + 0.15 * hRec);
        cSafe = hRec * Math.max(0.5, 1 - params.kappa_cv * Math.min(cv, 1)) * (cliff ? 0.9 : 1);
      }

      let maxAllowed = r.length === 0 ? params.i_cold : 4;
      let capMask = 4;
      if (remMb !== null) {
        const nRem = Math.max(1, segments.length - st.segment_index);
        const maxSeg = Math.max(SEG_MB[0], remMb - (nRem - 1) * SEG_MB[0]);
        capMask = 0;
        for (let i = 0; i < SEG_MB.length; i += 1) if (SEG_MB[i] <= maxSeg + 1e-9) capMask = i;
        maxAllowed = Math.min(maxAllowed, capMask);
      }

      const scores = [];
      for (let lvl = 0; lvl < LEVELS.length; lvl += 1) {
        const u = (Math.log(1 + 4 * (st.quality[lvl] / 100)) / LOG5) * (1 - 0.4 * params.alpha_c + params.alpha_c * st.complexity);
        const dHat = SECONDS * (LEVELS[lvl] / Math.max(cSafe, 1));
        const bNext = st.buffer_s - dHat;
        const stallP = Math.max(0, dHat - st.buffer_s);
        const gT = Math.max(0, (params.b_target - st.buffer_s) / params.b_target);
        const crit = Math.max(0, (params.b_crit - bNext) / params.b_crit);
        const pBuf = params.w_stall * (0.35 * crit * crit + stallP / SECONDS) + (gT / params.v_lyap) * (dHat / SECONDS) * params.w_drain + Math.max(0, dHat / SECONDS - 1) * (0.15 + 0.65 * gT);
        const dataCost = (params.eta_mode + lamMb) * SEG_MB[lvl];
        let pSmooth = 0;
        if (st.previous_level !== null && lvl !== st.previous_level) {
          const mStep = 0.5 * (Math.abs(st.quality[lvl] - st.quality[st.previous_level]) / 25) + 0.5 * Math.abs(lvl - st.previous_level);
          if (lvl > st.previous_level) pSmooth = params.w_up * mStep + params.hysteresis;
          else {
            const bPrev = st.buffer_s - SECONDS * (LEVELS[st.previous_level] / Math.max(cSafe, 1));
            pSmooth = params.w_down * mStep * (bPrev > params.b_crit ? 1 : Math.max(0, bPrev / params.b_crit));
          }
        }
        scores.push({ u, pBuf, dataCost, pSmooth, total: u - pBuf - dataCost - pSmooth });
      }

      let best = 0;
      for (let i = 1; i <= maxAllowed; i += 1) if (scores[i].total > scores[best].total) best = i;

      const cf = st.previous_level !== null && best < st.previous_level ? st.previous_level : best < 4 ? best + 1 : null;
      let reason = "OPTIMAL_QUALITY";
      let plain = `Selected max ${LEVELS[best]} kbps with healthy ${st.buffer_s.toFixed(1)}s buffer.`;
      if (cf !== null) {
        const aBuf = scores[cf].pBuf - scores[best].pBuf;
        const aData = scores[cf].dataCost - scores[best].dataCost;
        const aSm = scores[cf].pSmooth - scores[best].pSmooth;
        if (cf > maxAllowed) {
          reason = cf > capMask ? "DATA_BUDGET_CAP_MASK" : "COLD_START_GUARD";
          plain = reason === "DATA_BUDGET_CAP_MASK"
            ? `Capped at ${LEVELS[best]} kbps to keep budget for remaining segments.`
            : `Started conservatively at ${LEVELS[best]} kbps before throughput stabilized.`;
        } else if (aBuf >= aData && aBuf >= aSm && aBuf > 0) {
          reason = cv > 0.3 || cliff ? "VOLATILITY_HEADROOM" : "STALL_RISK_GUARD";
          plain = cliff || cv > 0.3
            ? `Chose ${LEVELS[best]} kbps over ${LEVELS[cf]} kbps due to volatile link (${Math.round(cSafe)} kbps safe).`
            : `Protected ${st.buffer_s.toFixed(1)}s buffer at ${LEVELS[best]} kbps to avoid stall.`;
        } else if (remMb !== null && aData >= aSm && aData > 0) {
          reason = "DATA_BUDGET_PACING";
          plain = `Saved ${(SEG_MB[cf] - SEG_MB[best]).toFixed(2)} MB at ${LEVELS[best]} kbps under budget pacing.`;
        } else if (aSm >= aData && aSm > 0) {
          reason = "SMOOTHNESS_HOLD";
          plain = `Held ${LEVELS[best]} kbps instead of ${LEVELS[cf]} kbps to avoid jarring quality jumps.`;
        } else {
          reason = "MARGINAL_UTILITY_CAP";
          plain = `Kept ${LEVELS[best]} kbps: diminishing perceptual gain at ${LEVELS[cf]} kbps.`;
        }
      }
      explanationsB.push({ reason_code: reason, plain_english: plain });

      if (remMb !== null) {
        const chosenMb = SEG_MB[best];
        const nRem = Math.max(1, segments.length - st.segment_index);
        if (nRem > 1) {
          const bBar = Math.max(SEG_MB[0], (remMb - chosenMb) / (nRem - 1));
          lamMb = Math.min(5, Math.max(0, lamMb + 0.12 * ((chosenMb - bBar) / Math.max(bBar, 0.15))));
        }
        remMb = Math.max(0, remMb - chosenMb);
      }
      return best;
    };

    const execSim = (polFn) => {
      let now = 0;
      let buffer = 0;
      let playbackStart = 0;
      let playing = false;
      const steps = [];
      const recent = [];
      const target = Math.min(8, segments.length * SECONDS);
      let qSum = 0;
      let kbSum = 0;
      let stallSum = 0;
      let stallCount = 0;
      let switches = 0;

      for (let i = 0; i < segments.length; i += 1) {
        if (playing && buffer > 12) {
          now += buffer - 12;
          buffer = 12;
        }
        const lvl = polFn({
          segment_index: i,
          complexity: segments[i].complexity,
          quality: segments[i].quality,
          buffer_s: buffer,
          recent_kbps: recent.slice(-3),
          previous_level: i > 0 ? steps[i - 1].level : null,
        });
        if (i > 0 && lvl !== steps[i - 1].level) switches += 1;
        const size = LEVELS[lvl] * SECONDS;
        const arrival = trace.finish(now, size);
        const elapsed = arrival - now;
        recent.push(size / elapsed);
        let stall = 0;
        if (playing) {
          stall = Math.max(0, elapsed - buffer);
          buffer = Math.max(0, buffer - elapsed);
        }
        if (stall > 0) {
          stallCount += 1;
          stallSum += stall;
        }
        buffer += SECONDS;
        if (!playing && buffer >= target) {
          playing = true;
          playbackStart = arrival;
        }
        qSum += segments[i].quality[lvl];
        kbSum += size;
        steps.push({ index: i, level: lvl, quality: segments[i].quality[lvl], kilobits: size, started_at: now, finished_at: arrival, buffer_s: buffer, stall_s: stall });
        now = arrival;
      }
      return {
        steps,
        playback_start: playbackStart,
        ended_at: now + buffer,
        summary: { quality: qSum / steps.length, transferred_mb: kbSum / 8000 },
        stats: { total_stall_s: stallSum, stall_count: stallCount, quality_switches: switches },
      };
    };

    const runA = execSim(evalBaseline);
    const runB = execSim(makeLavaFn());
    const durationS = Math.max(runA.ended_at, runB.ended_at, segments.length * SECONDS);
    const netCurve = [];
    for (let i = 0; i <= 120; i += 1) {
      const t = (i / 120) * durationS;
      netCurve.push({ t, kbps: trace.rateAt(t) });
    }
    return {
      ok: true,
      clipName: "football",
      traceName: payload.injectDrop ? `${traceName} (drop)` : traceName,
      mode,
      dataCapMb: payload.dataCapMb,
      durationS,
      netCurve,
      runA,
      runB,
      explanationsB,
    };
  }

  function requestSimulationFromBackground() {
    if (appState.simInFlight) return;
    const traceChoice = traceSelectEl?.value || "mobile";
    const mode = modeSelectEl?.value || "balanced";
    const payload = {
      type: "RUN_YT_SIMULATION",
      traceName: traceChoice,
      customTraceCsv: traceChoice === "live" ? buildCapturedCsv() : null,
      clipName: "football",
      mode,
      dataCapMb: appState.capEnabled ? 80 : null,
      injectDrop: appState.injectDrop,
    };

    // Always render immediately from pure in-script simulator (zero SW sleep / Trusted Types risk)
    const cachedClips = appState.cachedClips || null;
    appState.simData = runInlineSimulation(payload, cachedClips);
    updateStaticStats();

    if (!appState.cachedClips && typeof fetch === "function" && typeof chrome !== "undefined" && chrome.runtime?.id) {
      fetch(getResourceUrl("data/clips.json"))
        .then((r) => (r.ok ? r.json() : null))
        .then((raw) => {
          if (raw && typeof raw === "object") {
            appState.cachedClips = raw;
            appState.simData = runInlineSimulation(payload, raw);
            updateStaticStats();
          }
        })
        .catch(() => {});
    }

    if (typeof chrome !== "undefined" && chrome.runtime?.id && chrome.runtime?.sendMessage) {
      try {
        chrome.runtime.sendMessage(payload, (resp) => {
          if (!chrome.runtime?.lastError && resp?.ok) {
            appState.simData = resp;
            updateStaticStats();
          }
        });
      } catch {
        // Inline simulation already active cleanly.
      }
    }
  }

  function updateStaticStats() {
    const d = appState.simData;
    if (!d) return;
    const qDiff = d.runB.summary.quality - d.runA.summary.quality;
    const mbSavedPct = ((d.runA.summary.transferred_mb - d.runB.summary.transferred_mb) / Math.max(1e-6, d.runA.summary.transferred_mb)) * 100;
    const stallSaved = d.runA.stats.total_stall_s - d.runB.stats.total_stall_s;

    statQEl.textContent = `${d.runB.summary.quality.toFixed(1)} (${qDiff >= 0 ? "+" : ""}${qDiff.toFixed(1)})`;
    statDataEl.textContent = `${d.runB.summary.transferred_mb.toFixed(1)} MB (${mbSavedPct >= 0 ? `-${mbSavedPct.toFixed(0)}%` : `+${Math.abs(mbSavedPct).toFixed(0)}%`})`;
    statStallEl.textContent = `${d.runB.stats.total_stall_s.toFixed(1)}s vs ${d.runA.stats.total_stall_s.toFixed(1)}s`;
    footNoteEl.textContent = `${d.traceName} · ${d.mode.toUpperCase()}${d.dataCapMb ? ` · ${d.dataCapMb}MB` : ""} · saved ${stallSaved >= 0 ? `${stallSaved.toFixed(1)}s stall` : "adaptive"}`;
  }

  function drawSimulatedPane(canvas, ytVideo, frozenCanvas, frozenKey, sample, accentColor, label) {
    const ctx = canvas.getContext("2d");
    const w = canvas.width;
    const h = canvas.height;
    const step = sample.playingStep;
    const lvl = step ? step.level : 0;
    const [gw, gh] = GRID_BY_LEVEL[lvl] ?? GRID_BY_LEVEL[0];

    offscreen.width = gw;
    offscreen.height = gh;

    const freezeFrame = sample.isStalling || sample.phase === "buffering";
    let drewLive = false;

    if (!appState.drmBlocked && ytVideo && ytVideo.readyState >= 2 && ytVideo.videoWidth > 0) {
      if (!freezeFrame || !appState[frozenKey]) {
        try {
          offCtx.drawImage(ytVideo, 0, 0, gw, gh);
          if (!appState.hasDecodedPixels && ytVideo.currentTime > 0.5) {
            const px = offCtx.getImageData(Math.floor(gw * 0.5), Math.floor(gh * 0.5), 1, 1).data;
            const px2 = offCtx.getImageData(Math.floor(gw * 0.25), Math.floor(gh * 0.25), 1, 1).data;
            if (px[0] + px[1] + px[2] + px2[0] + px2[1] + px2[2] > 6) {
              appState.hasDecodedPixels = true;
              appState.blackFrameCount = 0;
            } else {
              appState.blackFrameCount += 1;
              if (appState.blackFrameCount > 45) {
                appState.drmBlocked = true;
              }
            }
          }
          if (!appState.drmBlocked) {
            const fCtx = frozenCanvas.getContext("2d");
            fCtx.drawImage(ytVideo, 0, 0, frozenCanvas.width, frozenCanvas.height);
            appState[frozenKey] = true;
            drewLive = true;
          }
        } catch {
          appState.drmBlocked = true;
        }
      } else {
        offCtx.drawImage(frozenCanvas, 0, 0, gw, gh);
        drewLive = true;
      }
    }

    if (!drewLive) {
      const t = performance.now() * 0.002;
      const grad = offCtx.createLinearGradient(0, 0, gw, gh);
      grad.addColorStop(0, "#0b1936");
      grad.addColorStop(0.55, "#152b54");
      grad.addColorStop(1, "#091326");
      offCtx.fillStyle = grad;
      offCtx.fillRect(0, 0, gw, gh);
      offCtx.fillStyle = accentColor;
      offCtx.beginPath();
      offCtx.arc((Math.sin(t) * 0.3 + 0.5) * gw, (Math.cos(t * 0.8) * 0.2 + 0.45) * gh, Math.max(2, gh * 0.14), 0, Math.PI * 2);
      offCtx.fill();
    }

    ctx.clearRect(0, 0, w, h);
    ctx.imageSmoothingEnabled = lvl >= 3;
    ctx.drawImage(offscreen, 0, 0, gw, gh, 0, 0, w, h);

    if (appState.drmBlocked) {
      ctx.fillStyle = "rgba(255,255,255,0.75)";
      ctx.font = "600 10px ui-sans-serif, system-ui, sans-serif";
      ctx.fillText("DRM Video (telemetry active)", 8, 16);
    }

    if (freezeFrame) {
      ctx.fillStyle = sample.isStalling ? "rgba(127, 29, 29, 0.56)" : "rgba(15, 23, 42, 0.58)";
      ctx.fillRect(0, 0, w, h);
      const angle = (performance.now() * 0.008) % (Math.PI * 2);
      ctx.strokeStyle = sample.isStalling ? "#fca5a5" : "#fde68a";
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.arc(w / 2, h / 2 - 4, 11, angle, angle + Math.PI * 1.35);
      ctx.stroke();

      ctx.fillStyle = "#ffffff";
      ctx.font = "bold 10px ui-sans-serif, system-ui, sans-serif";
      ctx.textAlign = "center";
      ctx.fillText(sample.isStalling ? "STALL · FROZEN" : "STARTUP...", w / 2, h / 2 + 19);
      ctx.textAlign = "start";
    }

    ctx.fillStyle = "rgba(2, 6, 23, 0.72)";
    ctx.fillRect(4, h - 18, Math.min(w - 8, label.length * 6.5 + 10), 14);
    ctx.fillStyle = accentColor;
    ctx.font = "bold 10px ui-monospace, monospace";
    ctx.fillText(label, 8, h - 8);
  }

  function drawMiniChart(simData, cursorS) {
    if (!simData || !chartCanvas) return;
    const ctx = chartCanvas.getContext("2d");
    const w = chartCanvas.width;
    const h = chartCanvas.height;
    ctx.clearRect(0, 0, w, h);

    const dur = Math.max(1, simData.durationS);
    const padX = 6;
    const padY = 8;
    const plotW = w - padX * 2;
    const plotH = h - padY * 2;
    const xOf = (t) => padX + (Math.max(0, Math.min(dur, t)) / dur) * plotW;
    const maxKbps = 6500;
    const yOf = (kbps) => padY + plotH - (Math.min(maxKbps, Math.max(0, kbps)) / maxKbps) * plotH;

    // Shade stalls on Baseline & LAVA
    for (const [steps, col] of [
      [simData.runA.steps, "rgba(251, 113, 133, 0.22)"],
      [simData.runB.steps, "rgba(239, 68, 68, 0.28)"],
    ]) {
      ctx.fillStyle = col;
      for (const s of steps) {
        if (s.stall_s > 0) {
          const sx = xOf(s.finished_at - s.stall_s);
          const sw = Math.max(2, xOf(s.finished_at) - sx);
          ctx.fillRect(sx, padY, sw, plotH);
        }
      }
    }

    // Network trace line
    ctx.beginPath();
    ctx.strokeStyle = "rgba(148, 163, 184, 0.55)";
    ctx.lineWidth = 1.2;
    ctx.setLineDash([3, 3]);
    for (let i = 0; i < simData.netCurve.length; i += 1) {
      const p = simData.netCurve[i];
      const x = xOf(p.t);
      const y = yOf(p.kbps);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
    ctx.setLineDash([]);

    // Step curves for Policy A (coral) and Policy B (cyan)
    for (const [steps, col] of [
      [simData.runA.steps, "#fb7185"],
      [simData.runB.steps, "#22d3ee"],
    ]) {
      ctx.beginPath();
      ctx.strokeStyle = col;
      ctx.lineWidth = 1.8;
      for (let i = 0; i < steps.length; i += 1) {
        const s = steps[i];
        const y = yOf(LEVELS[s.level]);
        const x1 = xOf(s.started_at);
        const x2 = xOf(s.finished_at);
        if (i === 0) ctx.moveTo(x1, y);
        else ctx.lineTo(x1, y);
        ctx.lineTo(x2, y);
      }
      ctx.stroke();
    }

    // Current YouTube-synced cursor playhead
    const cx = xOf(cursorS);
    ctx.beginPath();
    ctx.strokeStyle = "#ffffff";
    ctx.lineWidth = 1.5;
    ctx.moveTo(cx, 2);
    ctx.lineTo(cx, h - 2);
    ctx.stroke();
  }

  function renderRealtimeFrame() {
    if (!isVideoPage()) {
      if (hostEl) hostEl.style.display = "none";
      appState.rafId = null;
      return;
    }

    const ytVideo = getActiveVideo();
    if (!ytVideo) {
      appState.rafId = requestAnimationFrame(renderRealtimeFrame);
      return;
    }

    ensureHud();
    if (hudEl.classList.contains("is-collapsed")) {
      appState.rafId = requestAnimationFrame(renderRealtimeFrame);
      return;
    }

    const simData = appState.simData;
    if (simData) {
      const rawYtT = Number.isFinite(ytVideo.currentTime) ? ytVideo.currentTime : 0;
      const rel = Math.max(0, rawYtT - appState.simOriginYtTime);
      const cursorS = simData.durationS > 0 ? rel % simData.durationS : 0;
      appState.simClockS = cursorS;

      const sA = samplePlayback(simData.runA, cursorS);
      const sB = samplePlayback(simData.runB, cursorS);

      const kbpsA = sA.playingStep ? LEVELS[sA.playingStep.level] : 300;
      const kbpsB = sB.playingStep ? LEVELS[sB.playingStep.level] : 300;
      const segIdx = sB.playingStep ? sB.playingStep.index : 0;
      const exp = simData.explanationsB?.[segIdx];

      capAEl.textContent = `${kbpsA}k`;
      capBEl.textContent = `${kbpsB}k`;
      footAEl.textContent = `Buf ${sA.bufferS.toFixed(1)}s · ${sA.isStalling ? "STALL" : sA.phase === "buffering" ? "STARTUP" : "PLAY"}`;
      footBEl.textContent = `Buf ${sB.bufferS.toFixed(1)}s · ${sB.isStalling ? "STALL" : sB.phase === "buffering" ? "STARTUP" : "PLAY"}`;

      drawSimulatedPane(canvasA, ytVideo, frozenA, "hasFrozenA", sA, "#fb7185", `BASE ${kbpsA}k`);
      drawSimulatedPane(canvasB, ytVideo, frozenB, "hasFrozenB", sB, "#22d3ee", `LAVA ${kbpsB}k`);
      drawMiniChart(simData, cursorS);

      if (exp) {
        reasonCodeEl.textContent = `${exp.reason_code} · Seg ${segIdx + 1}`;
        reasonClockEl.textContent = `${cursorS.toFixed(1)}s`;
        reasonTextEl.textContent = exp.plain_english;
      }
    } else {
      const liveFallback = { phase: "playing", bufferS: getBufferAhead(ytVideo), isStalling: false, playingStep: { level: 4 } };
      drawSimulatedPane(canvasA, ytVideo, frozenA, "hasFrozenA", liveFallback, "#fb7185", "BASE LIVE");
      drawSimulatedPane(canvasB, ytVideo, frozenB, "hasFrozenB", liveFallback, "#22d3ee", "LAVA LIVE");
    }

    appState.rafId = requestAnimationFrame(renderRealtimeFrame);
  }

  function startLoop() {
    if (appState.rafId === null) {
      appState.rafId = requestAnimationFrame(renderRealtimeFrame);
    }
  }

  function ensureHud() {
    if (hostEl && document.body.contains(hostEl)) return;
    hostEl = document.createElement("div");
    hostEl.id = HOST_ID;
    shadow = hostEl.attachShadow({ mode: "closed" });

    const styleEl = document.createElement("style");
    styleEl.textContent = STYLES;
    shadow.appendChild(styleEl);

    hudEl = document.createElement("aside");
    hudEl.className = "hud";
    hudEl.setAttribute("aria-label", "LAVA OTT Real-Time YouTube Simulator");

    const head = document.createElement("div");
    head.className = "head";
    const brand = document.createElement("div");
    brand.className = "brand";
    brand.textContent = "LAVA OTT";
    const pill = document.createElement("span");
    pill.className = "pill";
    pill.textContent = "REAL-TIME SIM";
    brand.appendChild(pill);

    const headActions = document.createElement("div");
    headActions.className = "head-actions";

    const syncBtn = document.createElement("button");
    syncBtn.type = "button";
    syncBtn.className = "btn-mini";
    syncBtn.title = "Restart simulation clock from current video frame";
    syncBtn.textContent = "Restart 0s";
    syncBtn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      const v = getActiveVideo();
      appState.simOriginYtTime = v && Number.isFinite(v.currentTime) ? v.currentTime : 0;
    });

    toggleBtnEl = document.createElement("button");
    toggleBtnEl.type = "button";
    toggleBtnEl.className = "btn-mini";
    toggleBtnEl.textContent = "Minimize";
    toggleBtnEl.addEventListener("click", (ev) => {
      ev.stopPropagation();
      const collapsed = hudEl.classList.toggle("is-collapsed");
      toggleBtnEl.textContent = collapsed ? "Expand" : "Minimize";
    });
    headActions.append(syncBtn, toggleBtnEl);
    head.append(brand, headActions);

    // Dragging support on floating window header
    head.addEventListener("pointerdown", (ev) => {
      if (ev.target?.tagName === "BUTTON") return;
      const rect = hostEl.getBoundingClientRect();
      appState.dragOffset = { dx: ev.clientX - rect.left, dy: ev.clientY - rect.top };
      head.setPointerCapture?.(ev.pointerId);
    });
    head.addEventListener("pointermove", (ev) => {
      if (!appState.dragOffset) return;
      const rect = hostEl.getBoundingClientRect();
      const maxL = Math.max(0, window.innerWidth - rect.width);
      const maxT = Math.max(0, window.innerHeight - 48);
      const left = Math.max(0, Math.min(maxL, ev.clientX - appState.dragOffset.dx));
      const top = Math.max(0, Math.min(maxT, ev.clientY - appState.dragOffset.dy));
      hostEl.style.left = `${left}px`;
      hostEl.style.top = `${top}px`;
      hostEl.style.right = "auto";
      hostEl.style.bottom = "auto";
    });
    head.addEventListener("pointerup", () => {
      appState.dragOffset = null;
    });

    const body = document.createElement("div");
    body.className = "body";

    const topMeta = document.createElement("div");
    topMeta.className = "top-meta";
    titleEl = document.createElement("div");
    titleEl.className = "title";
    titleEl.textContent = "YouTube Video";
    ytStatEl = document.createElement("span");
    ytStatEl.className = "yt-stat";
    ytStatEl.textContent = "YT: —";
    topMeta.append(titleEl, ytStatEl);

    const controlsRow = document.createElement("div");
    controlsRow.className = "controls-row";

    traceSelectEl = document.createElement("select");
    traceSelectEl.setAttribute("aria-label", "Network condition");
    for (const [val, txt] of [
      ["mobile", "4G Mobile Cliff"],
      ["evening", "Evening Congestion"],
      ["home", "Home Fiber"],
      ["live", "Live Browser Link"],
    ]) {
      const opt = document.createElement("option");
      opt.value = val;
      opt.textContent = txt;
      traceSelectEl.appendChild(opt);
    }
    traceSelectEl.addEventListener("change", requestSimulationFromBackground);

    modeSelectEl = document.createElement("select");
    modeSelectEl.setAttribute("aria-label", "LAVA mode");
    for (const [val, txt] of [
      ["balanced", "LAVA Balanced"],
      ["live", "LAVA Live"],
      ["saver", "LAVA Saver"],
    ]) {
      const opt = document.createElement("option");
      opt.value = val;
      opt.textContent = txt;
      modeSelectEl.appendChild(opt);
    }
    modeSelectEl.addEventListener("change", requestSimulationFromBackground);

    dropBtnEl = document.createElement("button");
    dropBtnEl.type = "button";
    dropBtnEl.className = "btn-mini";
    dropBtnEl.setAttribute("aria-pressed", "false");
    dropBtnEl.textContent = "Drop";
    dropBtnEl.title = "Inject 450 kbps network tunnel drop";
    dropBtnEl.addEventListener("click", () => {
      appState.injectDrop = !appState.injectDrop;
      dropBtnEl.setAttribute("aria-pressed", String(appState.injectDrop));
      requestSimulationFromBackground();
    });

    capBtnEl = document.createElement("button");
    capBtnEl.type = "button";
    capBtnEl.className = "btn-mini btn-cyan";
    capBtnEl.setAttribute("aria-pressed", "false");
    capBtnEl.textContent = "80MB Cap";
    capBtnEl.title = "Toggle 80 MB LAVA budget cap";
    capBtnEl.addEventListener("click", () => {
      appState.capEnabled = !appState.capEnabled;
      capBtnEl.setAttribute("aria-pressed", String(appState.capEnabled));
      requestSimulationFromBackground();
    });
    controlsRow.append(traceSelectEl, modeSelectEl, dropBtnEl, capBtnEl);

    const previewGrid = document.createElement("div");
    previewGrid.className = "preview-grid";

    const makePane = (title, cls, cid) => {
      const pane = document.createElement("div");
      pane.className = `sim-pane ${cls}`;
      const cap = document.createElement("div");
      cap.className = "pane-cap";
      const lbl = document.createElement("span");
      lbl.className = cls === "sim-pane-a" ? "col-a" : "col-b";
      lbl.textContent = title;
      const rate = document.createElement("span");
      rate.textContent = "—";
      cap.append(lbl, rate);

      const cvs = document.createElement("canvas");
      cvs.id = cid;
      cvs.className = "sim-canvas";
      cvs.width = 280;
      cvs.height = 158;

      const foot = document.createElement("div");
      foot.className = "pane-foot";
      foot.textContent = "Buf 0.0s";

      pane.append(cap, cvs, foot);
      previewGrid.appendChild(pane);
      return { cvs, rate, foot };
    };

    const pA = makePane("A: Baseline", "sim-pane-a", "yt-sim-canvas-a");
    const pB = makePane("B: LAVA OTT", "sim-pane-b", "yt-sim-canvas-b");
    canvasA = pA.cvs;
    capAEl = pA.rate;
    footAEl = pA.foot;
    canvasB = pB.cvs;
    capBEl = pB.rate;
    footBEl = pB.foot;

    chartCanvas = document.createElement("canvas");
    chartCanvas.className = "chart-canvas";
    chartCanvas.width = 410;
    chartCanvas.height = 76;

    const statsRow = document.createElement("div");
    statsRow.className = "stats-row";
    const makeStat = (labelTxt) => {
      const box = document.createElement("div");
      box.className = "stat-box";
      const l = document.createElement("span");
      l.className = "stat-lbl";
      l.textContent = labelTxt;
      const v = document.createElement("span");
      v.className = "stat-val";
      v.textContent = "—";
      box.append(l, v);
      statsRow.appendChild(box);
      return v;
    };
    statQEl = makeStat("LAVA Quality");
    statDataEl = makeStat("LAVA Data");
    statStallEl = makeStat("Stalls (L vs B)");

    const reasonBox = document.createElement("div");
    reasonBox.className = "reason-box";
    const reasonHead = document.createElement("div");
    reasonHead.className = "reason-head";
    reasonCodeEl = document.createElement("span");
    reasonCodeEl.textContent = "Initializing simulator…";
    reasonClockEl = document.createElement("span");
    reasonClockEl.textContent = "0.0s";
    reasonHead.append(reasonCodeEl, reasonClockEl);
    reasonTextEl = document.createElement("div");
    reasonTextEl.className = "reason-text";
    reasonTextEl.textContent = "Syncing to live YouTube playback frames…";
    reasonBox.append(reasonHead, reasonTextEl);

    const footBar = document.createElement("div");
    footBar.className = "foot-bar";
    footNoteEl = document.createElement("span");
    footNoteEl.className = "foot-note";
    footNoteEl.textContent = "4G Mobile Cliff · BALANCED";

    const openBtn = document.createElement("button");
    openBtn.type = "button";
    openBtn.className = "open-btn";
    openBtn.textContent = "Open Full Studio";
    openBtn.addEventListener("click", () => {
      const video = getActiveVideo();
      const capture = {
        title: document.title.replace(/\s*-\s*YouTube$/, "").trim() || "YouTube Video",
        url: location.href,
        capturedAt: new Date().toISOString(),
        mode: modeSelectEl?.value || "balanced",
        resolution: video && video.videoWidth > 0 ? `${video.videoWidth}x${video.videoHeight}` : "unknown",
        bufferS: video ? Number(getBufferAhead(video).toFixed(2)) : 0,
        samplesCount: appState.tracePoints.length,
        traceCsv: buildCapturedCsv(),
      };
      try {
        if (!chrome?.runtime?.id || !chrome.runtime?.sendMessage) {
          reasonTextEl.textContent = "Extension updated — refresh this YouTube tab once (⌘R / F5) to open Full Studio.";
          return;
        }
        chrome.runtime.sendMessage({ type: "OPEN_SIMULATOR_FROM_YOUTUBE", capture });
      } catch {
        reasonTextEl.textContent = "Extension updated — refresh this YouTube tab once (⌘R / F5) to open Full Studio.";
      }
    });
    footBar.append(footNoteEl, openBtn);

    body.append(topMeta, controlsRow, previewGrid, chartCanvas, statsRow, reasonBox, footBar);
    hudEl.append(head, body);
    shadow.appendChild(hudEl);
    document.body.appendChild(hostEl);
  }

  function resetVideoSession() {
    appState.sessionStartMs = Date.now();
    appState.tracePoints = [];
    appState.recentLinkKbps = [];
    appState.drmBlocked = false;
    appState.hasFrozenA = false;
    appState.hasFrozenB = false;
    const v = getActiveVideo();
    appState.simOriginYtTime = v && Number.isFinite(v.currentTime) && v.currentTime > 8 ? v.currentTime : 0;
  }

  function pollTelemetry() {
    if (location.href !== appState.currentUrl) {
      appState.currentUrl = location.href;
      resetVideoSession();
      if (isVideoPage()) requestSimulationFromBackground();
    }

    if (!isVideoPage()) {
      if (hostEl) hostEl.style.display = "none";
      return;
    }

    const ytVideo = getActiveVideo();
    if (!ytVideo) {
      if (hostEl) hostEl.style.display = "none";
      return;
    }

    ensureHud();
    hostEl.style.display = "block";
    startLoop();

    if (!appState.simData) {
      requestSimulationFromBackground();
    }

    titleEl.textContent = document.title.replace(/\s*-\s*YouTube$/, "").trim() || "YouTube Video";
    const bufS = getBufferAhead(ytVideo);
    const linkKbps = getBrowserDownlinkKbps();
    const resStr = ytVideo.videoWidth > 0 ? `${ytVideo.videoWidth}×${ytVideo.videoHeight}` : "Loading";
    ytStatEl.textContent = `YT ${resStr} · ${bufS.toFixed(1)}s buf${linkKbps ? ` · ${Math.round(linkKbps)}k` : ""}`;

    const elapsedS = appState.tracePoints.length === 0 ? 0 : (Date.now() - appState.sessionStartMs) / 1000;
    if (linkKbps !== null && linkKbps > 0) {
      appState.recentLinkKbps = [...appState.recentLinkKbps, linkKbps].slice(-3);
      if (appState.tracePoints.length === 0 || elapsedS - appState.tracePoints[appState.tracePoints.length - 1][0] >= 1.2) {
        appState.tracePoints.push([appState.tracePoints.length === 0 ? 0 : elapsedS, linkKbps]);
        if (appState.tracePoints.length > 300) appState.tracePoints.shift();
      }
      if (traceSelectEl?.value === "live" && appState.tracePoints.length % 4 === 2) {
        requestSimulationFromBackground();
      }
    }
  }

  window.addEventListener("yt-navigate-finish", () => {
    appState.currentUrl = location.href;
    resetVideoSession();
    pollTelemetry();
  });

  appState.pollTimerId = setInterval(pollTelemetry, 1200);
  pollTelemetry();
})();
