const byId = id => document.getElementById(id);
const controls = byId("controls");
const canvas = byId("chart");
const context = canvas.getContext("2d");
const slider = byId("time");
const tooltip = byId("chart-tooltip");
const badge = byId("analytics-badge");
const badgeText = byId("analytics-badge-text");

const MAX_BUFFER_SCALE = 16;

const TRACE_META = {
    mobile: {
        label: "Weak Internet",
        desc: "Slow & unstable speed · Frequent buffering risk",
        tone: "is-weak",
        icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M4 20v-4"/><path d="M9 20v-8" opacity=".35"/><path d="M14 20v-12" opacity=".35"/><path d="M19 20V4" opacity=".35"/></svg>',
    },
    home: {
        label: "Stable Wi-Fi",
        desc: "Consistent fast speed · Smooth playback",
        tone: "is-stable",
        icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.55a11 11 0 0 1 14.08 0"/><path d="M8.53 16.11a6 6 0 0 1 6.95 0"/><circle cx="12" cy="20" r="1"/></svg>',
    },
    evening: {
        label: "Busy Network",
        desc: "Fluctuating speed · Variable playback",
        tone: "is-busy",
        icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="22 12 18 12 15 21 9 3 6 12 2 12"/></svg>',
    },
    custom: {
        label: "Custom Network",
        desc: "User-supplied CSV bandwidth trace",
        tone: "is-busy",
        icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="22 12 18 12 15 21 9 3 6 12 2 12"/></svg>',
    },
};

function getTraceMeta(key) {
    if (TRACE_META[key]) return TRACE_META[key];
    const title = key ? key.charAt(0).toUpperCase() + key.slice(1) : "Network";
    return {
        label: title,
        desc: "Network bandwidth trace",
        tone: "is-busy",
        icon: TRACE_META.evening.icon,
    };
}

const POLICIES = [
    { key: "baseline", label: "Baseline", color: "#EF4444", dashed: false },
    { key: "candidate", label: "LAVA (Candidate)", color: "#38BDF8", dashed: true },
];

const METRIC_ROWS = [
    {
        label: "Estimated picture quality / 100",
        direction: "Higher is better",
        better: "higher",
        field: "quality",
        format: value => value.toFixed(2),
    },
    {
        label: "Data used (MB)",
        direction: "Lower saves bandwidth",
        better: "lower",
        field: "transferred_mb",
        format: value => value.toFixed(2),
    },
    {
        label: "Estimated quality per MB",
        direction: "Higher is better",
        better: "higher",
        field: "quality_per_mb",
        format: value => value.toFixed(3),
    },
    {
        label: "Time stalled (%)",
        direction: "Lower is better",
        better: "lower",
        field: "rebuffer_ratio",
        format: value => (value * 100).toFixed(2) + "%",
    },
    {
        label: "Reported startup (s)",
        direction: "Lower is better",
        better: "lower",
        field: "startup_s",
        format: value => value.toFixed(2) + " s",
    },
];

let replay = null;
let duration = 0;
let chartView = "bitrate";
let scrubTimer = null;
let seriesMap = {
    stalls: { baseline: [], candidate: [] },
    bitrate: { baseline: [], candidate: [], network: [] },
    buffer: { baseline: [], candidate: [] },
};
let plotBounds = null;
let hoverTime = null;
let drawProgress = 1;
let animFrameId = null;
let kpiAnimFrameId = null;
let prevKpiValues = [];
let pendingKpiTargets = null;
let pendingGraphAnimation = false;
let revealObserver = null;
let lastCompletedConfig = null;

function prefersReducedMotion() {
    return typeof window !== "undefined" &&
        typeof window.matchMedia === "function" &&
        window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function escapeHtml(text) {
    const div = document.createElement("div");
    div.textContent = text;
    return div.innerHTML;
}

function showToast(type, title, message = "") {
    const stack = byId("toast-stack");
    if (!stack || typeof document.createElement !== "function") return;
    const toast = document.createElement("div");
    toast.className = `toast is-${type}`;
    toast.setAttribute("role", "status");

    const dot = document.createElement("span");
    dot.className = "toast-dot";
    dot.setAttribute("aria-hidden", "true");

    const body = document.createElement("div");
    const titleEl = document.createElement("div");
    titleEl.className = "toast-title";
    titleEl.textContent = title;
    body.append(titleEl);
    if (message) {
        const msgEl = document.createElement("div");
        msgEl.className = "toast-msg";
        msgEl.textContent = message;
        body.append(msgEl);
    }

    const closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.className = "toast-close";
    closeBtn.setAttribute("aria-label", "Dismiss notification");
    closeBtn.textContent = "×";

    let dismissed = false;
    const dismiss = () => {
        if (dismissed) return;
        dismissed = true;
        if (prefersReducedMotion()) {
            toast.remove?.();
            return;
        }
        toast.classList.add("is-leaving");
        setTimeout(() => toast.remove?.(), 220);
    };

    closeBtn.addEventListener("click", dismiss);
    toast.append(dot, body, closeBtn);
    stack.append(toast);
    while (stack.children && stack.children.length > 4) {
        stack.children[0].remove?.();
    }
    setTimeout(dismiss, 3800);
}

if (typeof window !== "undefined") {
    window.showToast = showToast;
}

function setBadge(state, text) {
    badge.classList.remove("is-running", "is-error");
    if (state === "running") badge.classList.add("is-running");
    if (state === "error") badge.classList.add("is-error");
    badgeText.textContent = text;
}

async function request(query = "") {
    const response = await fetch("/replay" + query);
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "Request failed");
    return data;
}

function totalStall(steps) {
    return steps.reduce((sum, step) => sum + (step.stall_s || 0), 0);
}

/**
 * Build exact cumulative buffering points [[time, cumulative_stall_s], ...]
 * directly from simulation step stall_s values without altering actual data.
 */
function buildCumulativeSeries(steps, totalDuration) {
    const points = [[0, 0]];
    let cumulative = 0;
    for (const step of steps) {
        const stall = step.stall_s || 0;
        if (stall > 0) {
            const stallStart = Math.max(step.started_at, step.finished_at - stall);
            points.push([stallStart, cumulative]);
            cumulative += stall;
            points.push([step.finished_at, cumulative]);
        }
    }
    if (totalDuration > points[points.length - 1][0]) {
        points.push([totalDuration, cumulative]);
    }
    return points;
}

function cumulativeAt(points, time) {
    if (!points.length) return 0;
    if (time <= points[0][0]) {
        let idx = 0;
        while (idx + 1 < points.length && Math.abs(points[idx + 1][0] - points[0][0]) < 1e-9) {
            idx += 1;
        }
        return points[idx][1];
    }
    for (let i = 1; i < points.length; i++) {
        const [t1, y1] = points[i];
        if (Math.abs(t1 - time) < 1e-9) {
            let idx = i;
            while (idx + 1 < points.length && Math.abs(points[idx + 1][0] - t1) < 1e-9) {
                idx += 1;
            }
            return points[idx][1];
        }
        if (time < t1) {
            const [t0, y0] = points[i - 1];
            if (Math.abs(t1 - t0) < 1e-9) return y1;
            const ratio = (time - t0) / (t1 - t0);
            return y0 + ratio * (y1 - y0);
        }
    }
    return points[points.length - 1][1];
}

function stepAt(points, time) {
    if (!points.length) return 0;
    let val = points[0][1];
    for (let i = 0; i < points.length; i++) {
        if (points[i][0] <= time + 1e-9) val = points[i][1];
        else break;
    }
    return val;
}

function seriesValueAt(points, time, view = chartView) {
    return view === "bitrate" ? stepAt(points, time) : cumulativeAt(points, time);
}

function buildBitrateSeries(steps, totalDuration) {
    if (!steps.length || !replay?.levels) return [[0, 0]];
    const points = [];
    let prevKbps = null;
    for (const step of steps) {
        const kbps = replay.levels[step.level] || 0;
        if (prevKbps !== null && step.started_at > points[points.length - 1][0]) {
            points.push([step.started_at, prevKbps]);
        }
        points.push([step.started_at, kbps]);
        points.push([step.finished_at, kbps]);
        prevKbps = kbps;
    }
    const lastKbps = replay.levels[steps[steps.length - 1].level] || 0;
    if (totalDuration > points[points.length - 1][0]) {
        points.push([totalDuration, lastKbps]);
    }
    return points;
}

function buildBufferSeries(steps, totalDuration, playbackStart = 0) {
    if (!steps.length) return [[0, 0]];
    const points = [[0, 0]];
    let prevBuf = 0;
    let prevFinished = 0;
    let playing = false;

    for (const step of steps) {
        const start = step.started_at;
        const finish = step.finished_at;
        const endBuf = step.buffer_s || 0;
        const stall = step.stall_s || 0;

        if (!playing) {
            if (start > prevFinished) {
                points.push([start, prevBuf]);
            }
            points.push([finish, prevBuf]);
            points.push([finish, endBuf]);
            if (playbackStart > 0 ? finish >= playbackStart - 1e-6 : endBuf > 0) {
                playing = true;
            }
        } else {
            if (start > prevFinished + 1e-6) {
                const capLevel = Math.max(0, prevBuf - (start - prevFinished));
                points.push([start, capLevel]);
            }
            if (stall > 0) {
                const stallStart = Math.max(start, finish - stall);
                points.push([stallStart, 0]);
                points.push([finish, 0]);
            } else {
                const preArrival = Math.max(0, endBuf - 4);
                points.push([finish, preArrival]);
            }
            points.push([finish, endBuf]);
        }
        prevBuf = endBuf;
        prevFinished = finish;
    }

    const drainEnd = prevFinished + prevBuf;
    if (prevBuf > 0 && drainEnd > prevFinished) {
        points.push([drainEnd, 0]);
    }
    if (totalDuration > points[points.length - 1][0]) {
        points.push([totalDuration, prevBuf]);
    }
    return points;
}

function buildNetworkSeries(network, totalDuration) {
    if (!network || !network.length) return [[0, 0]];
    const points = [];
    for (let i = 0; i < network.length; i++) {
        const [t, rate] = network[i];
        if (i > 0) points.push([t, network[i - 1][1]]);
        points.push([t, rate]);
    }
    const lastRate = network[network.length - 1][1];
    if (totalDuration > points[points.length - 1][0]) {
        points.push([totalDuration, lastRate]);
    }
    return points;
}

function seriesAreIdentical(a, b) {
    if (a.length !== b.length) return false;
    return a.every(([ta, ya], idx) => Math.abs(ta - b[idx][0]) < 1e-4 && Math.abs(ya - b[idx][1]) < 1e-4);
}

function networkRateAt(network, time) {
    if (!network || !network.length) return 0;
    let rate = network[0][1];
    for (const [t, r] of network) {
        if (t <= time) rate = r;
        else break;
    }
    return rate;
}

function policySnapshotAt(key, cursor) {
    const policyData = replay[key];
    const steps = policyData.steps;
    const current = steps.find(step => step.finished_at > cursor && step.started_at <= cursor);
    const upcoming = steps.find(step => step.finished_at > cursor);
    const last = steps.findLast(step => step.finished_at <= cursor);
    const active = current || upcoming || last;
    const bitrate = (current || upcoming) ? replay.levels[active.level] : null;
    const qualityScore = active ? active.quality : null;
    const bufSeries = seriesMap.buffer?.[key] || [];
    const buffer = bufSeries.length ? cumulativeAt(bufSeries, cursor) : (last ? last.buffer_s : 0);
    const stallActive = Boolean(
        current && current.stall_s > 0 && cursor >= (current.finished_at - current.stall_s)
    );
    const lastStall = last && last.stall_s > 0 ? last.stall_s : 0;
    return {
        bitrate,
        qualityScore,
        levelIndex: active ? active.level : null,
        buffer,
        stallActive,
        lastStall,
        playbackStart: policyData.playback_start || 0,
        endedAt: policyData.ended_at || 0,
    };
}

function niceTicks(maxVal, targetCount = 5) {
    const safeMax = maxVal > 0 ? maxVal : 2;
    const roughStep = safeMax / targetCount;
    const magnitude = Math.pow(10, Math.floor(Math.log10(roughStep)));
    const normalized = roughStep / magnitude;
    let niceStep;
    if (normalized <= 1) niceStep = 1;
    else if (normalized <= 2) niceStep = 2;
    else if (normalized <= 2.5) niceStep = 2.5;
    else if (normalized <= 5) niceStep = 5;
    else niceStep = 10;
    const step = niceStep * magnitude;
    const ceiling = Math.max(step, Math.ceil(safeMax / step) * step);
    const ticks = [];
    for (let v = 0; v <= ceiling + step * 0.001; v += step) {
        ticks.push(Number(v.toFixed(4)));
    }
    return { ceiling, step, ticks };
}

function formatTick(val, step) {
    if (chartView === "bitrate") {
        return val >= 1000 ? (val / 1000).toFixed(val % 1000 === 0 ? 0 : 1) + "M" : val.toFixed(0);
    }
    if (step >= 1 && Number.isInteger(val)) return val.toFixed(0) + "s";
    if (step >= 0.5) return val.toFixed(1) + "s";
    return val.toFixed(2) + "s";
}

function clipSeriesToTime(points, cutoff) {
    if (!points.length || cutoff >= duration) return points;
    const clipped = [points[0]];
    for (let i = 1; i < points.length; i++) {
        const [t1, y1] = points[i];
        if (t1 <= cutoff) {
            clipped.push(points[i]);
        } else {
            const [t0, y0] = points[i - 1];
            if (cutoff > t0 && t1 > t0) {
                const ratio = (cutoff - t0) / (t1 - t0);
                clipped.push([cutoff, y0 + ratio * (y1 - y0)]);
            }
            break;
        }
    }
    return clipped;
}

function startGraphAnimation() {
    if (animFrameId !== null && typeof cancelAnimationFrame === "function") {
        cancelAnimationFrame(animFrameId);
        animFrameId = null;
    }
    if (prefersReducedMotion() || typeof requestAnimationFrame !== "function") {
        drawProgress = 1;
        draw();
        return;
    }
    drawProgress = 0;
    const animDuration = 680;
    const startTime = typeof performance !== "undefined" ? performance.now() : Date.now();

    function frame(now) {
        const elapsed = (now || Date.now()) - startTime;
        const linear = Math.min(1, Math.max(0, elapsed / animDuration));
        drawProgress = 1 - Math.pow(1 - linear, 3);
        draw();
        if (linear < 1) {
            animFrameId = requestAnimationFrame(frame);
        } else {
            drawProgress = 1;
            animFrameId = null;
        }
    }
    animFrameId = requestAnimationFrame(frame);
}

function animateKpiNumbers(targets) {
    if (kpiAnimFrameId !== null && typeof cancelAnimationFrame === "function") {
        cancelAnimationFrame(kpiAnimFrameId);
        kpiAnimFrameId = null;
    }
    const grid = byId("kpi-grid");
    const valueEls = grid.querySelectorAll ? Array.from(grid.querySelectorAll(".kpi-value")) : [];
    if (!valueEls.length || prefersReducedMotion() || typeof requestAnimationFrame !== "function") {
        prevKpiValues = targets.map(t => t.raw);
        return;
    }

    const starts = targets.map((t, i) => (typeof prevKpiValues[i] === "number" ? prevKpiValues[i] : 0));
    const countDuration = 520;
    const startTime = typeof performance !== "undefined" ? performance.now() : Date.now();

    function step(now) {
        const elapsed = (now || Date.now()) - startTime;
        const linear = Math.min(1, Math.max(0, elapsed / countDuration));
        const eased = 1 - Math.pow(1 - linear, 3);

        valueEls.forEach((el, idx) => {
            const target = targets[idx];
            if (linear >= 1) {
                el.textContent = target.formatted;
            } else {
                const current = starts[idx] + (target.raw - starts[idx]) * eased;
                el.textContent = `${current.toFixed(target.decimals)}${target.suffix}`;
            }
        });

        if (linear < 1) {
            kpiAnimFrameId = requestAnimationFrame(step);
        } else {
            prevKpiValues = targets.map(t => t.raw);
            kpiAnimFrameId = null;
        }
    }
    kpiAnimFrameId = requestAnimationFrame(step);
}

function formatPctDelta(candVal, baseVal, better) {
    const diff = candVal - baseVal;
    const eps = 1e-4;
    if (Math.abs(diff) <= eps) return { text: "Tied", tone: "" };
    const pct = Math.abs(baseVal) > eps ? ` (${(Math.abs(diff) / Math.abs(baseVal) * 100).toFixed(1)}%)` : "";
    const improved = better === "higher" ? diff > 0 : diff < 0;
    const sign = diff > 0 ? "+" : "-";
    return {
        text: `${sign}${Math.abs(diff).toFixed(better === "higher" && Math.abs(diff) >= 10 ? 0 : 2)}${pct}`,
        tone: improved ? "is-positive" : "is-negative",
    };
}

function renderSummaryCards(data) {
    const baseSum = data.baseline.summary;
    const candSum = data.candidate.summary;
    const baseStall = totalStall(data.baseline.steps);
    const candStall = totalStall(data.candidate.steps);
    const baseAvgKbps = meanBitrateKbps(data.baseline.steps, data.levels);
    const candAvgKbps = meanBitrateKbps(data.candidate.steps, data.levels);
    const baseSwitches = countSwitches(data.baseline.steps);
    const candSwitches = countSwitches(data.candidate.steps);

    const stallDiff = baseStall - candStall;
    const stallPct = baseStall > 0.01 ? `${((Math.abs(stallDiff) / baseStall) * 100).toFixed(1)}%` : null;
    const buffDelta = Math.abs(stallDiff) < 0.05
        ? { text: "Tied", tone: "" }
        : stallDiff > 0
            ? { text: `-${stallDiff.toFixed(2)} s${stallPct ? ` (${stallPct})` : ""}`, tone: "is-positive" }
            : { text: `+${Math.abs(stallDiff).toFixed(2)} s${stallPct ? ` (${stallPct})` : ""}`, tone: "is-negative" };

    const startDiff = candSum.startup_s - baseSum.startup_s;
    const startPct = baseSum.startup_s > 0.01 ? ` (${((Math.abs(startDiff) / baseSum.startup_s) * 100).toFixed(1)}%)` : "";
    const startDelta = Math.abs(startDiff) < 0.05
        ? { text: "Tied", tone: "" }
        : startDiff < 0
            ? { text: `-${Math.abs(startDiff).toFixed(2)} s${startPct}`, tone: "is-positive" }
            : { text: `+${startDiff.toFixed(2)} s${startPct}`, tone: "is-negative" };

    const qualDiff = candSum.quality - baseSum.quality;
    const qualPct = baseSum.quality > 0.01 ? ` (${((Math.abs(qualDiff) / baseSum.quality) * 100).toFixed(1)}%)` : "";
    const qualDelta = Math.abs(qualDiff) < 0.1
        ? { text: "Tied", tone: "" }
        : qualDiff > 0
            ? { text: `+${qualDiff.toFixed(1)} pts${qualPct}`, tone: "is-positive" }
            : { text: `${qualDiff.toFixed(1)} pts${qualPct}`, tone: "is-negative" };

    const dataDiff = candSum.transferred_mb - baseSum.transferred_mb;
    const dataPct = baseSum.transferred_mb > 0.01 ? ` (${((Math.abs(dataDiff) / baseSum.transferred_mb) * 100).toFixed(1)}%)` : "";
    const dataDelta = Math.abs(dataDiff) < 0.05
        ? { text: "Tied", tone: "" }
        : dataDiff < 0
            ? { text: `-${Math.abs(dataDiff).toFixed(2)} MB${dataPct}`, tone: "is-positive" }
            : { text: `+${dataDiff.toFixed(2)} MB${dataPct}`, tone: "is-tradeoff" };

    const baseRebuf = baseSum.rebuffer_ratio * 100;
    const candRebuf = candSum.rebuffer_ratio * 100;
    const rebufDiff = candRebuf - baseRebuf;
    const rebufDelta = Math.abs(rebufDiff) < 0.05
        ? { text: "Tied", tone: "" }
        : rebufDiff < 0
            ? { text: `-${Math.abs(rebufDiff).toFixed(2)} pp`, tone: "is-positive" }
            : { text: `+${rebufDiff.toFixed(2)} pp`, tone: "is-negative" };

    const kbpsDiff = candAvgKbps - baseAvgKbps;
    const kbpsPct = baseAvgKbps > 1 ? ` (${((Math.abs(kbpsDiff) / baseAvgKbps) * 100).toFixed(1)}%)` : "";
    const kbpsDelta = Math.abs(kbpsDiff) < 10
        ? { text: "Tied", tone: "" }
        : kbpsDiff > 0
            ? { text: `+${kbpsDiff.toFixed(0)} kbps${kbpsPct}`, tone: "is-positive" }
            : { text: `${kbpsDiff.toFixed(0)} kbps${kbpsPct}`, tone: "is-tradeoff" };

    const cards = [
        {
            label: "Total Buffering Duration",
            raw: candStall,
            decimals: 2,
            suffix: " s",
            formatted: `${candStall.toFixed(2)} s`,
            accent: "accent-cyan",
            delta: buffDelta,
            sub: `Baseline: ${baseStall.toFixed(2)} s`,
        },
        {
            label: "Startup Time",
            raw: candSum.startup_s,
            decimals: 2,
            suffix: " s",
            formatted: `${candSum.startup_s.toFixed(2)} s`,
            accent: "accent-cyan",
            delta: startDelta,
            sub: `Baseline: ${baseSum.startup_s.toFixed(2)} s`,
        },
        {
            label: "Estimated Picture Quality",
            raw: candSum.quality,
            decimals: 1,
            suffix: " / 100",
            formatted: `${candSum.quality.toFixed(1)} / 100`,
            accent: "",
            delta: qualDelta,
            sub: `Baseline: ${baseSum.quality.toFixed(1)} / 100 (proxy scale)`,
        },
        {
            label: "Data Consumed",
            raw: candSum.transferred_mb,
            decimals: 2,
            suffix: " MB",
            formatted: `${candSum.transferred_mb.toFixed(2)} MB`,
            accent: "",
            delta: dataDelta,
            sub: `Baseline: ${baseSum.transferred_mb.toFixed(2)} MB · ${candSum.quality_per_mb.toFixed(3)} q/MB`,
        },
        {
            label: "Time Stalled",
            raw: candRebuf,
            decimals: 2,
            suffix: "%",
            formatted: `${candRebuf.toFixed(2)}%`,
            accent: "",
            delta: rebufDelta,
            sub: `Baseline: ${baseRebuf.toFixed(2)}% of total session`,
        },
        {
            label: "Average Bitrate",
            raw: candAvgKbps,
            decimals: 0,
            suffix: " kbps",
            formatted: `${candAvgKbps.toFixed(0)} kbps`,
            accent: "accent-cyan",
            delta: kbpsDelta,
            sub: `Baseline: ${baseAvgKbps.toFixed(0)} kbps · ${candSwitches} vs ${baseSwitches} switches`,
        },
    ];

    const tradeoffEl = byId("kpi-tradeoff-note");
    if (tradeoffEl) {
        if (stallDiff > 0.2 && dataDiff > 1.0) {
            tradeoffEl.textContent = `Trade-off: LAVA reduced buffering by ${stallDiff.toFixed(2)} s while using +${dataDiff.toFixed(2)} MB more data.`;
        } else if (stallDiff > 0.2 && qualDiff < -0.25) {
            tradeoffEl.textContent = `Trade-off: LAVA reduced buffering by ${stallDiff.toFixed(2)} s by trading ${Math.abs(qualDiff).toFixed(1)} quality pts.`;
        } else if (dataDiff < -1.0 && qualDiff < -0.25) {
            tradeoffEl.textContent = `Trade-off: LAVA saved ${Math.abs(dataDiff).toFixed(2)} MB with ${Math.abs(qualDiff).toFixed(1)} pts lower average quality.`;
        } else if (stallDiff < -0.2) {
            tradeoffEl.textContent = `Note: Baseline had ${Math.abs(stallDiff).toFixed(2)} s less buffering on this trace.`;
        } else {
            tradeoffEl.textContent = "Measured comparison across all segments using identical network and profile inputs.";
        }
    }

    byId("kpi-grid").innerHTML = cards.map((card, idx) => `
        <article class="kpi-card is-entering" style="--i: ${idx}">
            <div class="kpi-head">
                <span class="kpi-label">${escapeHtml(card.label)}</span>
                <span class="kpi-delta-pill ${card.delta.tone}">${escapeHtml(card.delta.text)}</span>
            </div>
            <strong class="kpi-value ${card.accent}">${escapeHtml(card.formatted)}</strong>
            <span class="kpi-sub">${escapeHtml(card.sub)}</span>
        </article>
    `).join("");

    const kpiSec = byId("sec-kpis");
    if (kpiSec && !kpiSec.hidden && (kpiSec.classList.contains("is-visible") || isInViewport(kpiSec))) {
        pendingKpiTargets = null;
        animateKpiNumbers(cards);
    } else {
        pendingKpiTargets = cards;
    }
}

function renderMetricsTable(data) {
    const tableMetrics = [
        ...METRIC_ROWS.map(row => ({
            ...row,
            baseVal: data.baseline.summary[row.field],
            candVal: data.candidate.summary[row.field],
        })),
        {
            label: "Cumulative buffering (s)",
            direction: "Lower is better",
            better: "lower",
            baseVal: totalStall(data.baseline.steps),
            candVal: totalStall(data.candidate.steps),
            format: value => value.toFixed(2) + " s",
        },
    ];

    const rows = tableMetrics.map(item => {
        const row = document.createElement("tr");
        const name = document.createElement("th");
        name.scope = "row";
        name.innerHTML = `${escapeHtml(item.label)}<span class="metric-dir">${escapeHtml(item.direction)}</span>`;
        row.append(name);

        const diff = item.candVal - item.baseVal;
        const eps = 1e-4;
        let winner = "tie";
        if (Math.abs(diff) > eps) {
            if (item.better === "higher") winner = diff > 0 ? "candidate" : "baseline";
            else winner = diff < 0 ? "candidate" : "baseline";
        }

        const baseCell = row.insertCell();
        baseCell.textContent = item.format(item.baseVal);
        if (winner === "baseline") baseCell.classList.add("is-winner-base");

        const candCell = row.insertCell();
        candCell.textContent = item.format(item.candVal);
        if (winner === "candidate") candCell.classList.add("is-winner");

        const edgeCell = row.insertCell();
        const pill = document.createElement("span");
        pill.className = "edge-pill";

        if (winner === "tie") {
            pill.classList.add("is-tie");
            pill.textContent = "Tied";
        } else {
            const isCand = winner === "candidate";
            pill.classList.add(isCand ? "is-cand" : "is-base");
            const prefix = isCand ? "Candidate " : "Baseline ";
            if (item.baseVal > eps) {
                const pct = Math.abs(diff / item.baseVal) * 100;
                const sign = item.better === "higher" ? (isCand ? "+" : "-") : (isCand ? "-" : "+");
                pill.textContent = `${prefix}${sign}${pct.toFixed(1)}%`;
            } else {
                pill.textContent = `${prefix}ahead`;
            }
        }
        edgeCell.append(pill);
        return row;
    });

    byId("metrics").replaceChildren(...rows);
}

function setAnalysisStatus(text, isError = false) {
    const pill = byId("analysis-status-pill");
    if (!pill) return;
    pill.textContent = text;
    pill.classList.toggle("is-error", isError);
}

function buildInsightCard({ name, direction, baseVal, candVal, better, unit, decimals, explainImproved, explainWorse, explainTied }) {
    const eps = decimals === 0 ? 0.5 : 0.05;
    const diff = candVal - baseVal;
    const absDiff = Math.abs(diff);

    let state = "neutral";
    if (absDiff >= eps) {
        if (better === "lower") state = diff < 0 ? "improved" : "worse";
        else state = diff > 0 ? "improved" : "worse";
    }

    let headline;
    let explain;
    let deltaClass = "is-neutral";
    if (state === "improved") {
        deltaClass = "is-improved";
        const pct = baseVal > 1e-4 ? ` (${((absDiff / baseVal) * 100).toFixed(1)}%)` : "";
        headline = better === "lower"
            ? `${absDiff.toFixed(decimals)} ${unit} less${pct}`
            : `+${absDiff.toFixed(decimals)} ${unit}${pct}`;
        explain = explainImproved;
    } else if (state === "worse") {
        deltaClass = "is-worse";
        const pct = baseVal > 1e-4 ? ` (${((absDiff / baseVal) * 100).toFixed(1)}%)` : "";
        headline = better === "lower"
            ? `+${absDiff.toFixed(decimals)} ${unit} more${pct}`
            : `-${absDiff.toFixed(decimals)} ${unit}${pct}`;
        explain = explainWorse;
    } else {
        headline = `Tied (${candVal.toFixed(decimals)} ${unit})`;
        explain = explainTied;
    }

    const maxVal = Math.max(baseVal, candVal);
    const candPct = maxVal > 1e-6 ? Math.max(4, (candVal / maxVal) * 100) : 0;
    const basePct = maxVal > 1e-6 ? Math.max(4, (baseVal / maxVal) * 100) : 0;

    return `
        <article class="insight-card">
            <div class="insight-card-head">
                <span class="insight-name">${escapeHtml(name)}</span>
                <span class="insight-dir">${escapeHtml(direction)}</span>
            </div>
            <div class="insight-delta ${deltaClass}">${escapeHtml(headline)}</div>
            <p class="insight-explain">${escapeHtml(explain)}</p>
            <div class="insight-bars">
                <div class="insight-bar-row">
                    <span class="bar-tag is-cand">Cand</span>
                    <div class="bar-track"><div class="bar-fill is-cand" style="width:${candPct.toFixed(1)}%"></div></div>
                    <span class="bar-val">${candVal.toFixed(decimals)} ${escapeHtml(unit)}</span>
                </div>
                <div class="insight-bar-row">
                    <span class="bar-tag is-base">Base</span>
                    <div class="bar-track"><div class="bar-fill is-base" style="width:${basePct.toFixed(1)}%"></div></div>
                    <span class="bar-val">${baseVal.toFixed(decimals)} ${escapeHtml(unit)}</span>
                </div>
            </div>
        </article>
    `;
}

function countSwitches(steps) {
    let switches = 0;
    for (let i = 1; i < steps.length; i++) {
        if (steps[i].level !== steps[i - 1].level) switches += 1;
    }
    return switches;
}

function meanBitrateKbps(steps, levels) {
    if (!steps.length || !levels?.length) return 0;
    return steps.reduce((sum, s) => sum + (levels[s.level] || 0), 0) / steps.length;
}

function meanBuffer(steps) {
    if (!steps.length) return 0;
    return steps.reduce((sum, s) => sum + (s.buffer_s || 0), 0) / steps.length;
}

function minPlayingBuffer(steps, playbackStart = 0) {
    const postStart = steps.filter(s => s.finished_at > playbackStart);
    const sample = postStart.length ? postStart : steps;
    if (!sample.length) return 0;
    return Math.min(...sample.map(s => s.stall_s > 0 ? 0 : Math.max(0, (s.buffer_s || 0) - 4)));
}

function renderAnalysis(data) {
    const container = byId("analysis-content");
    if (!container) return;
    if (!data?.baseline?.steps?.length || !data?.candidate?.steps?.length) {
        setAnalysisStatus("No replay data", true);
        container.innerHTML = `<div class="analysis-empty">Run a replay to view automated policy insights.</div>`;
        return;
    }

    const baseSteps = data.baseline.steps;
    const candSteps = data.candidate.steps;
    const baseSum = data.baseline.summary;
    const candSum = data.candidate.summary;
    const baseStall = totalStall(baseSteps);
    const candStall = totalStall(candSteps);

    const stallDelta = baseStall - candStall;
    const dataDelta = baseSum.transferred_mb - candSum.transferred_mb;
    const qualDelta = candSum.quality - baseSum.quality;
    const startDelta = baseSum.startup_s - candSum.startup_s;
    const qPerMbDelta = candSum.quality_per_mb - baseSum.quality_per_mb;

    const baseSwitches = countSwitches(baseSteps);
    const candSwitches = countSwitches(candSteps);
    const baseAvgKbps = meanBitrateKbps(baseSteps, data.levels);
    const candAvgKbps = meanBitrateKbps(candSteps, data.levels);

    const baseAvgBuf = meanBuffer(baseSteps);
    const candAvgBuf = meanBuffer(candSteps);
    const baseMinBuf = minPlayingBuffer(baseSteps, data.baseline.playback_start || 0);
    const candMinBuf = minPlayingBuffer(candSteps, data.candidate.playback_start || 0);

    setAnalysisStatus(`Analyzed · ${baseSteps.length} segments`, false);

    // Weighted net advantage score anchored strictly to measured deltas
    const lavaScore =
        (stallDelta >= 0.05 ? 2.5 : stallDelta <= -0.05 ? -2.5 : 0) +
        (stallDelta * 0.5) +
        (qualDelta / 6.0) +
        (dataDelta / Math.max(25, baseSum.transferred_mb * 0.25)) +
        (startDelta / 2.0);

    let bannerTag = "Balanced Performance";
    let bannerTagClass = "";
    let bannerText = "Baseline and LAVA performed within close margins across buffering, quality, and data usage on this trace.";

    if (lavaScore >= 0.6) {
        bannerTag = "LAVA Advantage";
        bannerTagClass = "is-green";
        const wins = [];
        if (stallDelta > 0.05) wins.push(`${stallDelta.toFixed(2)} s less buffering`);
        if (startDelta > 0.05) wins.push(`${startDelta.toFixed(2)} s faster startup`);
        if (dataDelta > 0.5) wins.push(`${dataDelta.toFixed(2)} MB less data`);
        if (qualDelta > 0.25) wins.push(`+${qualDelta.toFixed(2)} quality pts`);
        const tradeoffNote = qualDelta < -0.25
            ? `, trading ${Math.abs(qualDelta).toFixed(2)} quality pts`
            : (dataDelta < -1 ? `, using ${Math.abs(dataDelta).toFixed(2)} MB extra data` : "");
        bannerText = wins.length
            ? `LAVA led overall with ${wins.join(", ")}${tradeoffNote}.`
            : `LAVA achieved higher overall streaming efficiency (${qPerMbDelta >= 0 ? "+" : ""}${qPerMbDelta.toFixed(3)} q/MB).`;
    } else if (lavaScore <= -0.6 || (stallDelta < -0.2 && qualDelta < -0.25)) {
        bannerTag = "Baseline Advantage";
        bannerTagClass = "is-base";
        const wins = [];
        if (stallDelta < -0.05) wins.push(`${Math.abs(stallDelta).toFixed(2)} s less buffering`);
        if (qualDelta < -0.25) wins.push(`+${Math.abs(qualDelta).toFixed(2)} quality pts`);
        if (dataDelta < -0.5) wins.push(`${Math.abs(dataDelta).toFixed(2)} MB less data`);
        if (startDelta < -0.05) wins.push(`${Math.abs(startDelta).toFixed(2)} s faster startup`);
        bannerText = wins.length
            ? `Baseline led overall on this trace with ${wins.join(", ")}.`
            : "Baseline maintained higher quality efficiency across these segments.";
    }

    const switchExplain = candSwitches < baseSwitches
        ? `LAVA made fewer quality shifts (${candSwitches} vs ${baseSwitches} switches) for steadier visual resolution.`
        : (candSwitches > baseSwitches
            ? `LAVA adjusted bitrate ${candSwitches} times (vs ${baseSwitches}) across ${candAvgKbps.toFixed(0)} kbps avg vs ${baseAvgKbps.toFixed(0)} kbps.`
            : `Both policies switched quality tiers ${candSwitches} times.`);

    const bufExplainImproved = `LAVA held a ${(candAvgBuf - baseAvgBuf).toFixed(1)} s deeper buffer on average (min floor ${candMinBuf.toFixed(1)} s vs ${baseMinBuf.toFixed(1)} s).`;
    const bufExplainWorse = `Baseline held a ${(baseAvgBuf - candAvgBuf).toFixed(1)} s deeper buffer on average (min floor ${baseMinBuf.toFixed(1)} s vs ${candMinBuf.toFixed(1)} s).`;
    const bufExplainTied = `Both kept similar buffer depth (min floor LAVA ${candMinBuf.toFixed(1)} s vs Baseline ${baseMinBuf.toFixed(1)} s).`;

    const cardsHtml = [
        buildInsightCard({
            name: "Buffering",
            direction: "Lower is better",
            baseVal: baseStall,
            candVal: candStall,
            better: "lower",
            unit: "s",
            decimals: 2,
            explainImproved: "LAVA adapted bitrate earlier to protect playback continuity.",
            explainWorse: "Baseline experienced less total rebuffering on this network trace.",
            explainTied: baseStall === 0 ? "Zero buffering stalls for both policies." : "Both policies stalled for the same duration.",
        }),
        buildInsightCard({
            name: "Startup Time",
            direction: "Lower is better",
            baseVal: baseSum.startup_s,
            candVal: candSum.startup_s,
            better: "lower",
            unit: "s",
            decimals: 2,
            explainImproved: "LAVA chose lighter initial segments to begin playback sooner.",
            explainWorse: "Baseline filled the initial startup buffer slightly faster.",
            explainTied: "Both policies started playback in virtually identical time.",
        }),
        buildInsightCard({
            name: "Data Usage",
            direction: "Lower saves data",
            baseVal: baseSum.transferred_mb,
            candVal: candSum.transferred_mb,
            better: "lower",
            unit: "MB",
            decimals: 2,
            explainImproved: "LAVA avoided overspending bits where visual gains were small.",
            explainWorse: "LAVA transferred more MB to sustain higher average bitrate tiers.",
            explainTied: "Both policies transferred nearly identical total data.",
        }),
        buildInsightCard({
            name: "Picture Quality",
            direction: "Higher is better",
            baseVal: baseSum.quality,
            candVal: candSum.quality,
            better: "higher",
            unit: "pts",
            decimals: 2,
            explainImproved: "LAVA delivered higher average proxy picture quality.",
            explainWorse: "Baseline stayed at higher bitrate rungs more often.",
            explainTied: "Both achieved virtually identical visual quality.",
        }),
        buildInsightCard({
            name: "Average Bitrate & Switches",
            direction: `${candSwitches} vs ${baseSwitches} switches`,
            baseVal: baseAvgKbps,
            candVal: candAvgKbps,
            better: "higher",
            unit: "kbps",
            decimals: 0,
            explainImproved: switchExplain,
            explainWorse: switchExplain,
            explainTied: switchExplain,
        }),
        buildInsightCard({
            name: "Playback Buffer Depth",
            direction: "Higher cushion",
            baseVal: baseAvgBuf,
            candVal: candAvgBuf,
            better: "higher",
            unit: "s",
            decimals: 2,
            explainImproved: bufExplainImproved,
            explainWorse: bufExplainWorse,
            explainTied: bufExplainTied,
        }),
    ].join("");

    const bufPhrase = Math.abs(stallDelta) < 0.05
        ? (baseStall === 0 ? "Neither policy experienced buffering (0.00 s)" : `Both had similar buffering (~${candStall.toFixed(2)} s)`)
        : (stallDelta > 0 ? `LAVA reduced buffering by ${stallDelta.toFixed(2)} s` : `Baseline had ${Math.abs(stallDelta).toFixed(2)} s less buffering`);

    const startPhrase = Math.abs(startDelta) < 0.05
        ? `startup was identical (${candSum.startup_s.toFixed(2)} s)`
        : (startDelta > 0 ? `LAVA started ${startDelta.toFixed(2)} s faster` : `Baseline started ${Math.abs(startDelta).toFixed(2)} s faster`);

    const dataPhrase = Math.abs(dataDelta) < 0.1
        ? "both used virtually the same data"
        : (dataDelta > 0 ? `LAVA used ${dataDelta.toFixed(2)} MB less data` : `Baseline used ${Math.abs(dataDelta).toFixed(2)} MB less data`);

    const qualPhrase = Math.abs(qualDelta) < 0.25
        ? "picture quality was nearly identical"
        : (qualDelta > 0 ? `LAVA scored ${qualDelta.toFixed(2)} pts higher in quality` : `Baseline scored ${Math.abs(qualDelta).toFixed(2)} pts higher in quality`);

    let tradeoffPhrase;
    if (stallDelta > 0.2 && qualDelta > 0.25) {
        tradeoffPhrase = "LAVA achieved both fewer stalls and higher average quality simultaneously.";
    } else if (stallDelta > 0.2 && qualDelta < -0.25) {
        tradeoffPhrase = "Smoothness-for-quality trade-off: LAVA stepped down earlier to protect playback continuity.";
    } else if (dataDelta > 1 && qualDelta < -0.25) {
        tradeoffPhrase = "Data-vs-peak-quality trade-off: LAVA conserved bandwidth on lower-complexity scenes.";
    } else if (stallDelta < -0.2 && qualDelta < -0.25) {
        tradeoffPhrase = "Baseline outperformed LAVA on both buffering and average picture quality on this trace.";
    } else if (stallDelta < -0.2 && qualDelta > 0.25) {
        tradeoffPhrase = "LAVA pushed for higher picture quality at the cost of extra buffering.";
    } else if (dataDelta < -1 && qualDelta > 0.25 && Math.abs(stallDelta) < 0.2) {
        tradeoffPhrase = "LAVA invested extra bandwidth into higher picture quality without adding noticeable stalls.";
    } else {
        tradeoffPhrase = "No major smoothness-vs-quality penalty occurred on this trace.";
    }

    const explanations = data.candidate.explanations || [];
    const reasonCounts = {};
    for (const exp of explanations) {
        reasonCounts[exp.reason_code] = (reasonCounts[exp.reason_code] || 0) + 1;
    }
    const reasonChips = Object.entries(reasonCounts)
        .sort((a, b) => b[1] - a[1])
        .map(([code, count]) => `<span class="reason-chip">${escapeHtml(code)}: ${count}</span>`)
        .join("");

    container.innerHTML = `
        <div class="insight-banner">
            <span class="insight-banner-tag ${bannerTagClass}">${escapeHtml(bannerTag)}</span>
            <p class="insight-banner-text">${escapeHtml(bannerText)}</p>
        </div>
        <div class="insight-grid">${cardsHtml}</div>
        <div class="overall-insight">
            <div class="overall-title">Overall Insight</div>
            <p class="overall-text"><strong>${escapeHtml(bufPhrase)}</strong> and ${escapeHtml(startPhrase)}, while ${escapeHtml(dataPhrase)} and ${escapeHtml(qualPhrase)}. ${escapeHtml(tradeoffPhrase)}</p>
            ${reasonChips ? `<div class="reason-summary" aria-label="LAVA decision driver counts">${reasonChips}</div>` : ""}
        </div>
    `;
}

function updateTelemetryStrip(cursor, rate, baseInfo, candInfo) {
    const traceRaw = byId("trace").value || "mobile";
    const traceLabel = getTraceMeta(traceRaw).label;
    const netState = rate >= 3000 ? ["Strong", "is-cyan"] : rate >= 1200 ? ["Moderate", "is-blue"] : ["Constrained", "is-amber"];

    const candPct = Math.min(100, Math.max(0, (candInfo.buffer / MAX_BUFFER_SCALE) * 100));
    const basePct = Math.min(100, Math.max(0, (baseInfo.buffer / MAX_BUFFER_SCALE) * 100));

    let healthLabel = "Stable";
    let healthClass = "is-stable";
    if (cursor >= duration) {
        healthLabel = "Completed";
        healthClass = "is-completed";
    } else if (candInfo.stallActive || baseInfo.stallActive) {
        healthLabel = "Rebuffering";
        healthClass = "is-rebuffering";
    } else if (cursor < Math.max(candInfo.playbackStart, baseInfo.playbackStart)) {
        healthLabel = "Buffering";
        healthClass = "is-buffering";
    }

    const healthPill = byId("health-pill");
    healthPill.textContent = healthLabel;
    healthPill.className = `health-pill ${healthClass}`;

    const candBitrateText = candInfo.bitrate ? `${candInfo.bitrate} kbps (L${candInfo.levelIndex + 1})` : "Tail playout";
    const baseBitrateText = baseInfo.bitrate ? `${baseInfo.bitrate} kbps (L${baseInfo.levelIndex + 1})` : "Tail playout";
    const candQualText = candInfo.qualityScore !== null ? `Q ${candInfo.qualityScore.toFixed(1)}` : "Complete";
    const baseQualText = baseInfo.qualityScore !== null ? `Q ${baseInfo.qualityScore.toFixed(1)}` : "Complete";

    byId("telemetry-grid").innerHTML = `
        <div class="tele-card">
            <div class="tele-top">
                <span class="tele-label">Network Condition</span>
                <span class="tele-badge ${netState[1]}">${escapeHtml(netState[0])}</span>
            </div>
            <div class="tele-val">${rate.toFixed(0)} kbps</div>
            <div class="tele-sub">${escapeHtml(traceLabel)} · ${(rate / 1000).toFixed(2)} Mbps</div>
        </div>
        <div class="tele-card">
            <div class="tele-top">
                <span class="tele-label">Candidate Buffer</span>
                <span class="tele-badge is-cyan">Candidate</span>
            </div>
            <div class="tele-val">${candInfo.buffer.toFixed(1)} s</div>
            <div class="progress-track"><div class="progress-fill is-cyan" style="width:${candPct.toFixed(1)}%"></div></div>
        </div>
        <div class="tele-card">
            <div class="tele-top">
                <span class="tele-label">Baseline Buffer</span>
                <span class="tele-badge is-red">Baseline</span>
            </div>
            <div class="tele-val">${baseInfo.buffer.toFixed(1)} s</div>
            <div class="progress-track"><div class="progress-fill is-red" style="width:${basePct.toFixed(1)}%"></div></div>
        </div>
        <div class="tele-card">
            <div class="tele-top">
                <span class="tele-label">Selected Bitrate</span>
                <span class="tele-badge is-cyan">${escapeHtml(candQualText)}</span>
            </div>
            <div class="tele-val">${escapeHtml(candBitrateText)}</div>
            <div class="tele-sub">Baseline: ${escapeHtml(baseBitrateText)} · ${escapeHtml(baseQualText)}</div>
        </div>
    `;
}

function updateSliderFill() {
    if (!slider || !slider.style) return;
    const max = Number(slider.max) || 1;
    const val = Number(slider.value) || 0;
    const pct = Math.min(100, Math.max(0, (val / max) * 100));
    slider.style.background = `linear-gradient(90deg, #f5a623 0%, #f5a623 ${pct}%, rgba(148, 163, 184, 0.2) ${pct}%)`;
}

function activeStepIndexAt(steps, cursor) {
    if (!steps || !steps.length) return 0;
    const idx = steps.findIndex(step => step.finished_at > cursor && step.started_at <= cursor);
    if (idx >= 0) return idx;
    const upIdx = steps.findIndex(step => step.finished_at > cursor);
    if (upIdx >= 0) return upIdx;
    return steps.length - 1;
}

let prevFlowBitrate = null;

function renderLavaExplainer(cursor) {
    const box = byId("lava-explainer");
    if (!box || !replay?.candidate?.explanations?.length) return;
    const steps = replay.candidate.steps;
    const idx = activeStepIndexAt(steps, cursor);
    const step = steps[idx];
    const exp = replay.candidate.explanations[idx];
    if (!exp || !step) return;

    const isTail = cursor > step.finished_at;
    const windowLabel = isTail
        ? `${step.started_at.toFixed(1)}–${step.finished_at.toFixed(1)} s · tail playout`
        : `${step.started_at.toFixed(1)}–${step.finished_at.toFixed(1)} s`;

    const signed = v => `${v >= 0 ? "+" : ""}${v.toFixed(3)}`;
    const cf = exp.counterfactual;
    const cfHtml = cf
        ? `<strong>Why ${exp.selected_bitrate_kbps} over ${cf.vs_bitrate_kbps} kbps?</strong>
           <span>Margin: ${signed(cf.margin)} · Quality Δ: ${cf.delta_raw_quality_pts >= 0 ? "+" : ""}${cf.delta_raw_quality_pts.toFixed(1)} pts · Data Δ: ${cf.delta_mb >= 0 ? "+" : ""}${cf.delta_mb.toFixed(2)} MB</span>
           <span>Buffer adv: ${signed(cf.advantage_from_buffer)} · Data adv: ${signed(cf.advantage_from_data)} · Smoothness adv: ${signed(cf.advantage_from_smoothness)}</span>`
        : `<strong>Top Quality Selected</strong><span>Network, buffer (${exp.factors.buffer_s}s), and budget support the highest tier (6000 kbps).</span>`;

    box.innerHTML = `
        <div class="lava-exp-head">
            <span class="lava-reason-badge">${escapeHtml(exp.reason_code)}</span>
            <span class="tele-sub">Segment #${idx + 1} (${windowLabel}) · Mode: ${escapeHtml(exp.factors.mode)} · Safe BW: ${exp.factors.c_safe_kbps} kbps · Complexity: ${exp.factors.complexity}</span>
        </div>
        <p class="lava-plain">${escapeHtml(exp.plain_english)}</p>
        <div class="lava-exp-grid">
            <div class="lava-subcard">
                <strong>Score Breakdown (${exp.selected_bitrate_kbps} kbps)</strong>
                <span>Utility: +${exp.score_breakdown.utility.toFixed(3)} · Stall Penalty: -${exp.score_breakdown.stall_penalty.toFixed(3)}</span>
                <span>Data Cost: -${exp.score_breakdown.data_cost.toFixed(3)} · Smoothness: -${exp.score_breakdown.smoothness_penalty.toFixed(3)} · <strong>Total: ${exp.score_breakdown.total.toFixed(3)}</strong></span>
            </div>
            <div class="lava-subcard">
                ${cfHtml}
            </div>
        </div>
    `;

    const flowEl = byId("lava-flowchart");
    if (flowEl) {
        const f = exp.factors;
        const rc = exp.reason_code;
        const motionDriver = rc === "MARGINAL_UTILITY_CAP" || rc === "OPTIMAL_QUALITY";
        const netDriver = rc === "VOLATILITY_HEADROOM" || rc === "COLD_START_GUARD";
        const bufDriver = rc === "STALL_RISK_GUARD" || rc === "VOLATILITY_HEADROOM";
        const budgetDriver = rc === "DATA_BUDGET_PACING" || rc === "DATA_BUDGET_CAP_MASK" || rc === "MARGINAL_UTILITY_CAP";

        const motionText = f.complexity >= 0.7 ? "High action — extra bits help" : (f.complexity <= 0.3 ? "Calm scene — save data" : "Moderate motion");
        const netText = f.cv > 0.30 ? "Fluctuating — safety discount" : "Steady connection";
        const bufText = f.buffer_s < 4.5 ? "Low — protecting playback" : "Healthy cushion";
        const budgetText = f.lam_mb > 0 ? `Pacing active (λ=${f.lam_mb.toFixed(2)})` : `Mode: ${f.mode}`;

        flowEl.innerHTML = `
            <div class="flow-inputs">
                <div class="flow-node ${motionDriver ? "is-driver" : ""}">
                    <span class="flow-node-title">1. Scene Motion</span>
                    <span class="flow-node-val">${(f.complexity * 100).toFixed(0)}% Complexity</span>
                    <span class="flow-node-sub">${escapeHtml(motionText)}</span>
                </div>
                <div class="flow-node ${netDriver ? "is-driver" : ""}">
                    <span class="flow-node-title">2. Network Safety</span>
                    <span class="flow-node-val">${f.c_safe_kbps} kbps</span>
                    <span class="flow-node-sub">${escapeHtml(netText)} (CV ${f.cv.toFixed(2)})</span>
                </div>
                <div class="flow-node ${bufDriver ? "is-driver" : ""}">
                    <span class="flow-node-title">3. Buffer Guard</span>
                    <span class="flow-node-val">${f.buffer_s.toFixed(1)} s ready</span>
                    <span class="flow-node-sub">${escapeHtml(bufText)} → ${f.projected_post_dl_buffer_s.toFixed(1)} s</span>
                </div>
                <div class="flow-node ${budgetDriver ? "is-driver" : ""}">
                    <span class="flow-node-title">4. Data Budget</span>
                    <span class="flow-node-val">${escapeHtml(f.mode.toUpperCase())}</span>
                    <span class="flow-node-sub">${escapeHtml(budgetText)}</span>
                </div>
            </div>
            <div class="flow-arrow" aria-hidden="true">
                <svg class="flow-svg" viewBox="0 0 56 28" focusable="false">
                    <path class="flow-svg-rail" d="M2 14 H44"></path>
                    <path class="flow-svg-stream" d="M2 14 H44"></path>
                    <polygon class="flow-svg-head" points="42,8 54,14 42,20"></polygon>
                </svg>
            </div>
            <div class="flow-output">
                <span class="lava-reason-badge">${escapeHtml(rc)}</span>
                <div class="flow-output-kbps ${prevFlowBitrate !== null && prevFlowBitrate !== exp.selected_bitrate_kbps ? "is-updated" : ""}">${exp.selected_bitrate_kbps} kbps</div>
                <p class="lava-plain">${escapeHtml(exp.plain_english)}</p>
            </div>
        `;
        prevFlowBitrate = exp.selected_bitrate_kbps;
    }

    const diagRaw = byId("diag-segment-raw");
    if (diagRaw) {
        diagRaw.innerHTML = `
            <h4>Selected Segment #${idx + 1} Telemetry</h4>
            <pre class="diag-pre">${escapeHtml(JSON.stringify({
                segment: idx + 1,
                window_s: [step.started_at, step.finished_at],
                selected_kbps: exp.selected_bitrate_kbps,
                reason_code: exp.reason_code,
                factors: exp.factors,
                score_breakdown: exp.score_breakdown,
                counterfactual: exp.counterfactual,
            }, null, 2))}</pre>
        `;
    }
}

function updateInspector(cursor) {
    if (!replay) return;
    const rate = networkRateAt(replay.network, cursor);
    const baseCum = cumulativeAt(seriesMap.stalls.baseline, cursor);
    const candCum = cumulativeAt(seriesMap.stalls.candidate, cursor);
    const segIdx = activeStepIndexAt(replay.candidate.steps, cursor);

    const baseInfo = policySnapshotAt("baseline", cursor);
    const candInfo = policySnapshotAt("candidate", cursor);

    updateTelemetryStrip(cursor, rate, baseInfo, candInfo);
    updateSliderFill();

    const baseSelection = baseInfo.bitrate ? baseInfo.bitrate + " kbps" : "Playback tail";
    const candSelection = candInfo.bitrate ? candInfo.bitrate + " kbps" : "Playback tail";
    const baseStallTxt = baseInfo.lastStall ? ` · last stall ${baseInfo.lastStall.toFixed(2)} s` : "";
    const candStallTxt = candInfo.lastStall ? ` · last stall ${candInfo.lastStall.toFixed(2)} s` : "";

    byId("inspector-cards").innerHTML = `
        <div class="inspector-cell">
            <div class="cell-title">Segment &amp; Time</div>
            <div class="cell-val">Seg #${segIdx + 1} · ${cursor.toFixed(1)} s</div>
            <div class="cell-meta">of ${replay.candidate.steps.length} segments (${duration.toFixed(0)} s)</div>
        </div>
        <div class="inspector-cell">
            <div class="cell-title">Network Speed</div>
            <div class="cell-val">${rate.toFixed(0)} kbps</div>
            <div class="cell-meta">${(rate / 1000).toFixed(2)} Mbps available</div>
        </div>
        <div class="inspector-cell">
            <div class="cell-title baseline">Baseline</div>
            <div class="cell-val">${baseSelection}</div>
            <div class="cell-meta">buf ${baseInfo.buffer.toFixed(1)} s · ${baseCum.toFixed(2)} s stalled${baseStallTxt}</div>
        </div>
        <div class="inspector-cell">
            <div class="cell-title candidate">LAVA (Candidate)</div>
            <div class="cell-val">${candSelection}</div>
            <div class="cell-meta">buf ${candInfo.buffer.toFixed(1)} s · ${candCum.toFixed(2)} s stalled${candStallTxt}</div>
        </div>
    `;

    renderLavaExplainer(cursor);

    byId("readout").textContent =
        `Seg #${segIdx + 1} · ${cursor.toFixed(1)} s · ${rate.toFixed(0)} kbps net · ` +
        `Baseline ${baseSelection} (buf ${baseInfo.buffer.toFixed(1)} s) · ` +
        `LAVA ${candSelection} (buf ${candInfo.buffer.toFixed(1)} s)`;
}

function draw() {
    if (!replay || !replay.baseline.steps.length) return;
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    if (!width || !height) return;

    const ratio = window.devicePixelRatio || 1;
    const targetW = Math.round(width * ratio);
    const targetH = Math.round(height * ratio);
    if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
    }
    context.setTransform(ratio, 0, 0, ratio, 0, 0);

    const activeMap = seriesMap[chartView] || seriesMap.stalls;
    const basePts = activeMap.baseline;
    const candPts = activeMap.candidate;
    const netPts = chartView === "bitrate" ? activeMap.network : [];
    const maxY = Math.max(
        chartView === "bitrate" ? 6000 : (chartView === "buffer" ? 12 : 0),
        ...basePts.map(([, y]) => y),
        ...candPts.map(([, y]) => y),
        ...netPts.map(([, y]) => y)
    );
    const { ceiling, step, ticks } = niceTicks(maxY, 5);

    context.font = "12px ui-monospace, SFMono-Regular, Menlo, monospace";
    const maxTickWidth = Math.max(...ticks.map(t => context.measureText(formatTick(t, step)).width));
    const left = Math.max(58, Math.ceil(maxTickWidth) + 20);
    const right = width - 18;
    const top = 34;
    const bottom = height - 42;
    const plotW = Math.max(40, right - left);
    const plotH = Math.max(40, bottom - top);

    plotBounds = { left, right, top, bottom, plotW, plotH, ceiling };

    const xOf = t => left + (t / duration) * plotW;
    const yOf = v => bottom - (v / ceiling) * plotH;

    context.clearRect(0, 0, width, height);

    const yTitles = {
        bitrate: plotW < 340 ? "Bitrate & Network (kbps)" : "Selected Bitrate & Network Bandwidth (kbps)",
        buffer: plotW < 340 ? "Buffer Depth (s)" : "Playback Buffer Occupancy (seconds)",
        stalls: plotW < 340 ? "Cumulative Stall (s)" : "Cumulative Stall Time (seconds)",
    };
    context.fillStyle = "#cbd5e1";
    context.font = "600 12px Inter, 'Segoe UI', system-ui, sans-serif";
    context.textAlign = "left";
    context.textBaseline = "top";
    context.fillText(yTitles[chartView] || yTitles.stalls, left, 8);

    // Grid lines and Y ticks
    context.font = "11.5px ui-monospace, SFMono-Regular, Menlo, monospace";
    context.textBaseline = "middle";
    ticks.forEach(tick => {
        const y = yOf(tick);
        context.strokeStyle = tick === 0 ? "rgba(148, 163, 184, 0.35)" : "rgba(148, 163, 184, 0.12)";
        context.lineWidth = 1;
        context.beginPath();
        context.moveTo(left, y);
        context.lineTo(right, y);
        context.stroke();

        context.fillStyle = "#94a3b8";
        context.textAlign = "right";
        context.fillText(formatTick(tick, step), left - 10, y);
    });

    // Vertical X grid lines and X ticks
    const xTickCount = width < 520 ? 4 : 6;
    const { step: xStep } = niceTicks(duration, xTickCount);
    context.textBaseline = "top";
    let lastTickX = -Infinity;
    for (let t = 0; t <= duration + xStep * 0.001; t += xStep) {
        const clamped = Math.min(t, duration);
        const x = xOf(clamped);
        if (x - lastTickX < 38 && clamped < duration) continue;
        context.strokeStyle = clamped === 0 ? "rgba(148, 163, 184, 0.35)" : "rgba(148, 163, 184, 0.10)";
        context.lineWidth = 1;
        context.beginPath();
        context.moveTo(x, top);
        context.lineTo(x, bottom);
        context.stroke();

        context.fillStyle = "#94a3b8";
        context.textAlign = clamped === 0 ? "left" : (x >= right - 18 ? "right" : "center");
        context.fillText(clamped.toFixed(0) + "s", x, bottom + 8);
        lastTickX = x;
    }
    if (right - lastTickX > 44) {
        context.fillStyle = "#94a3b8";
        context.textAlign = "right";
        context.fillText(duration.toFixed(0) + "s", right, bottom + 8);
    }

    // X-axis title
    context.fillStyle = "#cbd5e1";
    context.font = "600 12px Inter, 'Segoe UI', system-ui, sans-serif";
    context.textAlign = "center";
    context.textBaseline = "bottom";
    context.fillText("Video Playback Timeline (seconds)", left + plotW / 2, height - 2);

    function drawLine(points, color, dashed, lineWidth, glowColor) {
        if (!points.length) return;
        context.save();
        context.beginPath();
        context.strokeStyle = color;
        context.lineWidth = lineWidth;
        context.lineJoin = "round";
        context.lineCap = "round";
        context.shadowColor = glowColor;
        context.shadowBlur = 7;
        context.setLineDash(dashed ? [8, 6] : []);
        points.forEach(([t, v], idx) => {
            const px = xOf(Math.min(t, duration));
            const py = yOf(v);
            if (idx === 0) context.moveTo(px, py);
            else context.lineTo(px, py);
        });
        context.stroke();
        context.restore();
    }

    const cutoffTime = drawProgress < 1 ? duration * drawProgress : duration;
    const visibleBase = clipSeriesToTime(basePts, cutoffTime);
    const visibleCand = clipSeriesToTime(candPts, cutoffTime);

    if (chartView === "bitrate" && netPts.length) {
        drawLine(clipSeriesToTime(netPts, cutoffTime), "rgba(148, 163, 184, 0.55)", false, 1.75, "transparent");
    }
    drawLine(visibleBase, "#EF4444", false, 3.0, "rgba(239, 68, 68, 0.35)");
    drawLine(visibleCand, "#38BDF8", true, 2.6, "rgba(56, 189, 248, 0.35)");

    if (drawProgress < 1 && visibleBase.length && visibleCand.length) {
        const [bt, by] = visibleBase[visibleBase.length - 1];
        const [ct, cy] = visibleCand[visibleCand.length - 1];
        for (const [pt, py, color] of [[bt, by, "#EF4444"], [ct, cy, "#38BDF8"]]) {
            context.save();
            context.beginPath();
            context.fillStyle = color;
            context.shadowColor = color;
            context.shadowBlur = 10;
            context.arc(xOf(Math.min(pt, duration)), yOf(py), 4, 0, Math.PI * 2);
            context.fill();
            context.restore();
        }
    }

    // Active inspection cursor (from timeline slider)
    const cursor = Number(slider.value);
    const cursorX = xOf(cursor);
    context.save();
    context.strokeStyle = "rgba(241, 245, 249, 0.75)";
    context.lineWidth = 1.5;
    context.beginPath();
    context.moveTo(cursorX, top);
    context.lineTo(cursorX, bottom);
    context.stroke();

    const baseAtCursor = cumulativeAt(basePts, cursor);
    const candAtCursor = cumulativeAt(candPts, cursor);
    const dotsOverlap = Math.abs(yOf(baseAtCursor) - yOf(candAtCursor)) < 2;
    for (const [val, color, radius] of [
        [baseAtCursor, "#EF4444", dotsOverlap ? 6 : 4.5],
        [candAtCursor, "#38BDF8", dotsOverlap ? 3.5 : 4.5],
    ]) {
        context.beginPath();
        context.fillStyle = color;
        context.arc(cursorX, yOf(val), radius, 0, Math.PI * 2);
        context.fill();
        context.strokeStyle = "#080f1e";
        context.lineWidth = 1.5;
        context.stroke();
    }
    context.restore();

    if (hoverTime !== null) {
        const hx = xOf(hoverTime);
        context.save();
        context.strokeStyle = "rgba(34, 211, 238, 0.45)";
        context.setLineDash([3, 3]);
        context.lineWidth = 1;
        context.beginPath();
        context.moveTo(hx, top);
        context.lineTo(hx, bottom);
        context.stroke();
        context.restore();
    }

    updateInspector(cursor);
}

function handlePointerMove(event) {
    if (!replay || !plotBounds) return;
    const rect = canvas.getBoundingClientRect();
    const px = event.clientX - rect.left;
    const py = event.clientY - rect.top;
    const { left, right, top, bottom, plotW } = plotBounds;

    if (px < left || px > right || py < top || py > bottom) {
        hoverTime = null;
        tooltip.hidden = true;
        draw();
        return;
    }

    const t = Math.max(0, Math.min(duration, ((px - left) / plotW) * duration));
    hoverTime = t;
    const activeMap = seriesMap[chartView] || seriesMap.stalls;
    const baseVal = seriesValueAt(activeMap.baseline, t);
    const candVal = seriesValueAt(activeMap.candidate, t);
    const rate = networkRateAt(replay.network, t);
    const segIdx = activeStepIndexAt(replay.candidate.steps, t) + 1;
    const unit = chartView === "bitrate" ? "kbps" : (chartView === "buffer" ? "s buf" : "s stall");
    const fmt = v => (chartView === "bitrate" ? v.toFixed(0) : v.toFixed(2));

    tooltip.innerHTML =
        `<div class="tip-time">${t.toFixed(1)} s (Seg #${segIdx}) · ${rate.toFixed(0)} kbps net</div>` +
        `<div class="tip-row is-base"><span>Baseline</span><strong>${fmt(baseVal)} ${unit}</strong></div>` +
        `<div class="tip-row is-cand"><span>LAVA</span><strong>${fmt(candVal)} ${unit}</strong></div>`;
    tooltip.hidden = false;

    const tipW = tooltip.offsetWidth || 170;
    const tipH = tooltip.offsetHeight || 64;
    const tipX = px + 14 + tipW > rect.width ? px - tipW - 14 : px + 14;
    const tipY = Math.max(8, Math.min(rect.height - tipH - 8, py - tipH / 2));
    tooltip.style.left = tipX + "px";
    tooltip.style.top = tipY + "px";
    draw();
}

function handlePointerLeave() {
    if (hoverTime === null && tooltip.hidden) return;
    hoverTime = null;
    tooltip.hidden = true;
    draw();
}

function handleChartClick(event) {
    if (!replay || !plotBounds) return;
    pendingGraphAnimation = false;
    drawProgress = 1;
    const rect = canvas.getBoundingClientRect();
    const px = event.clientX - rect.left;
    const { left, right, plotW } = plotBounds;
    if (px < left || px > right) return;
    const t = Math.max(0, Math.min(duration, ((px - left) / plotW) * duration));
    slider.value = t.toFixed(1);
    draw();
}

function isInViewport(el) {
    if (!el || typeof el.getBoundingClientRect !== "function" || typeof window === "undefined" || !window.innerHeight) {
        return true;
    }
    const rect = el.getBoundingClientRect();
    return rect.top < window.innerHeight && rect.bottom > 0;
}

function revealElement(el) {
    if (!el || el.hidden) return;
    if (!el.classList.contains("is-visible")) {
        el.classList.add("is-visible");
    }
    if (el.id === "sec-kpis" && pendingKpiTargets) {
        const targets = pendingKpiTargets;
        pendingKpiTargets = null;
        animateKpiNumbers(targets);
    }
    if (el.id === "sec-analytics") {
        const inspector = byId("sec-inspector");
        if (inspector) {
            inspector.classList.add("is-visible");
            if (!inspector.classList.contains("cards-settled")) {
                setTimeout(() => inspector.classList.add("cards-settled"), 550);
            }
        }
        if (pendingGraphAnimation) {
            pendingGraphAnimation = false;
            startGraphAnimation();
        }
    }
}

function observeReveals() {
    if (typeof document.querySelectorAll !== "function") return;
    const sections = Array.from(document.querySelectorAll(".reveal-section"));
    const resultsEl = byId("results");
    if (!sections.length) return;

    const isSectionReady = sec => {
        if (sec.hidden) return false;
        if (resultsEl?.hidden && resultsEl.contains?.(sec)) return false;
        return true;
    };

    if (prefersReducedMotion() || typeof IntersectionObserver !== "function") {
        sections.forEach(sec => {
            if (isSectionReady(sec)) revealElement(sec);
        });
        return;
    }

    if (!revealObserver) {
        revealObserver = new IntersectionObserver(entries => {
            entries.forEach(entry => {
                if (entry.isIntersecting && isSectionReady(entry.target)) {
                    revealElement(entry.target);
                    revealObserver.unobserve(entry.target);
                }
            });
        }, { threshold: 0.02, rootMargin: "0px 0px -10px 0px" });
    }

    sections.forEach(sec => {
        if (isSectionReady(sec) && !sec.classList.contains("is-visible")) {
            if (isInViewport(sec)) {
                revealElement(sec);
            } else {
                revealObserver.observe(sec);
            }
        }
    });
}

function initScrollParallax() {
    if (typeof window === "undefined" || typeof window.addEventListener !== "function") return;
    const rootStyle = document.documentElement?.style;
    if (!rootStyle) return;

    let ticking = false;
    const updateScrollVars = () => {
        ticking = false;
        if (prefersReducedMotion()) {
            rootStyle.setProperty("--scroll-y", "0px");
            rootStyle.setProperty("--scroll-progress", "0");
            return;
        }
        const scrollY = window.scrollY || window.pageYOffset || 0;
        const docHeight = (document.documentElement?.scrollHeight || 0) - (window.innerHeight || 0);
        const progress = docHeight > 0 ? Math.min(1, Math.max(0, scrollY / docHeight)) : 0;
        rootStyle.setProperty("--scroll-y", `${scrollY.toFixed(1)}px`);
        rootStyle.setProperty("--scroll-progress", progress.toFixed(4));
    };

    window.addEventListener("scroll", () => {
        if (!ticking) {
            ticking = true;
            if (typeof requestAnimationFrame === "function") {
                requestAnimationFrame(updateScrollVars);
            } else {
                updateScrollVars();
            }
        }
    }, { passive: true });
    updateScrollVars();
}

async function run(userTriggered = false) {
    const button = controls.querySelector("button[type='submit']");
    const btnLabel = button?.querySelector?.(".btn-label");
    const skeleton = byId("loading-skeleton");
    const errorPanel = byId("error-panel");
    const resultsEl = byId("results");

    if (button) button.disabled = true;
    if (btnLabel) btnLabel.textContent = "Running…";
    button?.classList.remove("is-pending-run");
    if (errorPanel) errorPanel.hidden = true;
    if (resultsEl) resultsEl.hidden = true;
    if (skeleton) skeleton.hidden = false;

    setBadge("running", "Running Simulation…");
    setAnalysisStatus("Analyzing…", false);
    byId("status")?.classList.remove("is-stale");
    byId("status").textContent = "Running Baseline and Candidate replay…";

    try {
        const selected = readSelectedConfig();
        const clipName = selected.clip;
        const traceName = selected.trace;
        const modeName = selected.mode;
        const capRaw = selected.cap;
        const params = { clip: clipName, trace: traceName, mode: modeName };
        if (capRaw) {
            const capNum = Number(capRaw);
            if (!Number.isFinite(capNum) || capNum <= 0) {
                throw new Error("Data Cap (MB) must be a positive number.");
            }
            params.data_cap_mb = String(capNum);
        }
        const query = new URLSearchParams(params);
        const data = await request("?" + query);
        if (!data.baseline?.steps?.length || !data.candidate?.steps?.length) {
            throw new Error("Replay returned no simulation steps.");
        }

        replay = data;
        duration = Math.max(
            1,
            Math.ceil(Math.max(data.baseline.ended_at || 0, data.candidate.ended_at || 0))
        );
        seriesMap = {
            stalls: {
                baseline: buildCumulativeSeries(data.baseline.steps, duration),
                candidate: buildCumulativeSeries(data.candidate.steps, duration),
            },
            bitrate: {
                baseline: buildBitrateSeries(data.baseline.steps, duration),
                candidate: buildBitrateSeries(data.candidate.steps, duration),
                network: buildNetworkSeries(data.network, duration),
            },
            buffer: {
                baseline: buildBufferSeries(data.baseline.steps, duration, data.baseline.playback_start || 0),
                candidate: buildBufferSeries(data.candidate.steps, duration, data.candidate.playback_start || 0),
            },
        };
        const activeSeries = seriesMap[chartView] || seriesMap.stalls;
        byId("identical-badge").hidden = !seriesAreIdentical(activeSeries.baseline, activeSeries.candidate);

        slider.max = duration;
        slider.value = 0;

        if (skeleton) skeleton.hidden = true;
        resultsEl.hidden = false;
        requestAnimationFrame(() => {
            const curTab = document.querySelector(".chart-tabs .chart-tab.is-active");
            if (curTab) syncTabGlider(curTab.closest(".chart-tabs"), curTab);
        });

        renderSummaryCards(data);
        renderMetricsTable(data);
        renderAnalysis(data);
        observeReveals();

        const completedConfig = { clip: clipName, trace: traceName, mode: modeName, cap: capRaw };
        lastCompletedConfig = completedConfig;
        const traceFriendly = getTraceMeta(traceName).label;
        syncSelectionStatus();

        const graphPanel = byId("sec-analytics");
        if (!graphPanel || graphPanel.classList.contains("is-visible") || isInViewport(graphPanel)) {
            pendingGraphAnimation = false;
            startGraphAnimation();
        } else {
            drawProgress = 0;
            pendingGraphAnimation = true;
            draw();
        }

        if (userTriggered) {
            showToast("success", "Replay completed", `${clipName} on ${traceFriendly} (${data.baseline.steps.length} segments).`);
        }
    } catch (error) {
        replay = null;
        lastCompletedConfig = null;
        if (skeleton) skeleton.hidden = true;
        resultsEl.hidden = true;
        if (errorPanel) {
            errorPanel.hidden = false;
            const errMsg = byId("error-message");
            if (errMsg) errMsg.textContent = error.message;
        }
        byId("status").textContent = "Replay unavailable. " + error.message;
        setBadge("error", "Simulation Error");
        setAnalysisStatus("Unavailable", true);
        if (byId("analysis-content")) {
            byId("analysis-content").innerHTML = `<div class="analysis-empty">${escapeHtml(error.message)}</div>`;
        }
        showToast("error", "Replay failed", error.message);
    } finally {
        if (button) button.disabled = false;
        if (btnLabel) btnLabel.textContent = "Run Simulation";
    }
}

function syncTracePicker() {
    const select = byId("trace");
    const triggerIcon = byId("trace-trigger-icon");
    const triggerTitle = byId("trace-trigger-title");
    const triggerDesc = byId("trace-trigger-desc");
    const menu = byId("trace-menu");
    if (!select) return;

    const meta = getTraceMeta(select.value || "mobile");
    if (triggerIcon) {
        triggerIcon.className = `trace-icon ${meta.tone}`;
        triggerIcon.innerHTML = meta.icon;
    }
    if (triggerTitle) triggerTitle.textContent = meta.label;
    if (triggerDesc) triggerDesc.textContent = meta.desc;

    if (menu && typeof menu.querySelectorAll === "function") {
        menu.querySelectorAll(".trace-option").forEach(opt => {
            const selected = opt.getAttribute("data-value") === select.value;
            opt.classList.toggle("is-selected", selected);
            opt.setAttribute("aria-selected", selected ? "true" : "false");
        });
    }
}

function buildTracePicker(values) {
    const select = byId("trace");
    const picker = byId("trace-picker");
    const trigger = byId("trace-trigger");
    const menu = byId("trace-menu");
    if (!select || !picker || !trigger || !menu) return;

    const configPanel = byId("sec-simulation");
    const closeMenu = () => {
        menu.hidden = true;
        trigger.setAttribute("aria-expanded", "false");
        configPanel?.classList?.remove("is-menu-open");
    };
    const openMenu = () => {
        menu.hidden = false;
        trigger.setAttribute("aria-expanded", "true");
        configPanel?.classList?.add("is-menu-open");
    };

    menu.innerHTML = values.map(value => {
        const meta = getTraceMeta(value);
        return `
            <button type="button" class="trace-option" role="option" data-value="${escapeHtml(value)}" aria-selected="false">
                <span class="trace-icon ${meta.tone}" aria-hidden="true">${meta.icon}</span>
                <span class="trace-trigger-copy">
                    <span class="trace-title">${escapeHtml(meta.label)}</span>
                    <span class="trace-desc">${escapeHtml(meta.desc)}</span>
                </span>
            </button>
        `;
    }).join("");

    if (typeof menu.querySelectorAll === "function") {
        menu.querySelectorAll(".trace-option").forEach(opt => {
            opt.addEventListener("click", () => {
                const val = opt.getAttribute("data-value");
                if (val && select.value !== val) {
                    select.value = val;
                    select.dispatchEvent?.(new Event("change", { bubbles: true }));
                }
                syncTracePicker();
                closeMenu();
                trigger.focus?.();
            });
        });
    }

    if (!picker.dataset?.bound) {
        if (picker.dataset) picker.dataset.bound = "1";
        trigger.addEventListener("click", () => {
            if (menu.hidden) openMenu();
            else closeMenu();
        });
        trigger.addEventListener("keydown", event => {
            if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                event.preventDefault();
                const opts = Array.from(select.options || []).map(o => o.value);
                if (!opts.length) return;
                const idx = opts.indexOf(select.value);
                const nextIdx = event.key === "ArrowDown"
                    ? (idx + 1) % opts.length
                    : (idx - 1 + opts.length) % opts.length;
                select.value = opts[nextIdx];
                select.dispatchEvent?.(new Event("change", { bubbles: true }));
                syncTracePicker();
            } else if (event.key === "Escape") {
                closeMenu();
            }
        });
        if (typeof document.addEventListener === "function") {
            document.addEventListener("click", event => {
                if (!picker.contains?.(event.target)) closeMenu();
            });
        }
        select.addEventListener("change", syncTracePicker);
    }

    syncTracePicker();
}

function readSelectedConfig() {
    return {
        clip: byId("clip")?.value || "",
        trace: byId("trace")?.value || "",
        mode: byId("mode")?.value || "balanced",
        cap: byId("data-cap")?.value?.trim() || "",
    };
}

function configsEqual(a, b) {
    return Boolean(a && b && a.clip === b.clip && a.trace === b.trace && a.mode === b.mode && a.cap === b.cap);
}

function formatConfigLabel(cfg) {
    const traceFriendly = getTraceMeta(cfg.trace).label;
    const capLabel = cfg.cap ? `, ${cfg.cap} MB cap` : "";
    return `"${cfg.clip}" (${traceFriendly} · LAVA ${cfg.mode}${capLabel})`;
}

function syncSelectionStatus() {
    const statusEl = byId("status");
    const runBtn = byId("run-replay-btn");
    const summaryPill = byId("config-summary-pill");
    const current = readSelectedConfig();
    if (summaryPill) {
        summaryPill.textContent = formatConfigLabel(current);
    }
    if (!lastCompletedConfig) {
        runBtn?.classList.remove("is-pending-run");
        statusEl?.classList.remove("is-stale");
        return;
    }
    if (configsEqual(current, lastCompletedConfig)) {
        statusEl?.classList.remove("is-stale");
        runBtn?.classList.remove("is-pending-run");
        if (statusEl && replay?.baseline?.steps?.length) {
            statusEl.textContent = `${replay.baseline.steps.length} segments simulated on ${formatConfigLabel(lastCompletedConfig)}.`;
        }
        const capLabel = lastCompletedConfig.cap ? `, ${lastCompletedConfig.cap} MB cap` : "";
        setBadge("ready", `Ready · ${lastCompletedConfig.mode}${capLabel}`);
    } else {
        statusEl?.classList.add("is-stale");
        runBtn?.classList.add("is-pending-run");
        if (statusEl) {
            statusEl.textContent =
                `Pending: ${formatConfigLabel(current)} — click Run Simulation to update (showing ${formatConfigLabel(lastCompletedConfig)}).`;
        }
        setBadge("running", "Pending Update");
    }
}

async function start() {
    initScrollParallax();
    observeReveals();
    try {
        setBadge("running", "Loading Profiles…");
        const options = await request();
        for (const [id, values, initial] of [
            ["clip", options.clips || [], "football"],
            ["trace", options.traces || [], "mobile"],
            ["mode", options.modes || ["live", "balanced", "saver"], "balanced"],
        ]) {
            const el = byId(id);
            if (!el) continue;
            el.replaceChildren(...values.map(value => {
                const label = id === "trace" ? getTraceMeta(value).label : value;
                return new Option(label, value);
            }));
            if (values.includes(initial)) el.value = initial;
        }
        buildTracePicker(options.traces || []);
        await run(false);
    } catch (error) {
        const skeleton = byId("loading-skeleton");
        const errorPanel = byId("error-panel");
        if (skeleton) skeleton.hidden = true;
        if (errorPanel) {
            errorPanel.hidden = false;
            const errMsg = byId("error-message");
            if (errMsg) errMsg.textContent = error.message;
        }
        byId("status").textContent = "Could not load the replay menu. " + error.message;
        setBadge("error", "Server Offline");
        showToast("error", "API connection failed", error.message);
    }
}

function stopAutoScrub() {
    if (scrubTimer !== null) {
        clearInterval(scrubTimer);
        scrubTimer = null;
    }
    const playBtn = byId("scrub-play");
    if (playBtn) playBtn.textContent = "Play";
}

function toggleAutoScrub() {
    if (!replay) return;
    pendingGraphAnimation = false;
    drawProgress = 1;
    if (scrubTimer !== null) {
        stopAutoScrub();
        return;
    }
    const playBtn = byId("scrub-play");
    if (playBtn) playBtn.textContent = "Pause";
    scrubTimer = setInterval(() => {
        const next = Number(slider.value) + 1.0;
        if (next >= duration) {
            slider.value = duration;
            draw();
            stopAutoScrub();
        } else {
            slider.value = next.toFixed(1);
            draw();
        }
    }, 180);
}

function snapStepCursor(timeSec) {
    return Math.min(duration, Math.ceil(timeSec * 10 - 1e-9) / 10).toFixed(1);
}

function stepSegment(delta) {
    if (!replay?.candidate?.steps?.length) return;
    pendingGraphAnimation = false;
    drawProgress = 1;
    stopAutoScrub();
    const steps = replay.candidate.steps;
    const cursor = Number(slider.value);
    const lastStep = steps[steps.length - 1];
    let target;
    if (delta < 0 && cursor > lastStep.finished_at + 0.05) {
        target = steps.length - 1;
    } else {
        const idx = activeStepIndexAt(steps, cursor);
        target = Math.max(0, Math.min(steps.length - 1, idx + delta));
    }
    slider.value = snapStepCursor(steps[target].started_at);
    draw();
}

function jumpToKeyDifference() {
    if (!replay?.baseline?.steps?.length || !replay?.candidate?.steps?.length) return;
    pendingGraphAnimation = false;
    drawProgress = 1;
    stopAutoScrub();
    const baseSteps = replay.baseline.steps;
    const candSteps = replay.candidate.steps;
    let bestIdx = 0;
    let bestGap = -1;
    for (let i = 0; i < Math.min(baseSteps.length, candSteps.length); i++) {
        const levelGap = Math.abs(baseSteps[i].level - candSteps[i].level);
        const stallGap = Math.abs(baseSteps[i].stall_s - candSteps[i].stall_s);
        const score = levelGap * 10 + stallGap;
        if (score > bestGap) {
            bestGap = score;
            bestIdx = i;
        }
    }
    slider.value = snapStepCursor(candSteps[bestIdx].started_at);
    draw();
}

function syncTabGlider(container, activeBtn) {
    if (!container || !activeBtn) return;
    let glider = container.querySelector(".tab-glider");
    if (!glider) {
        glider = document.createElement("span");
        glider.className = "tab-glider";
        glider.setAttribute("aria-hidden", "true");
        container.prepend(glider);
    }
    glider.style.width = `${activeBtn.offsetWidth}px`;
    glider.style.height = `${activeBtn.offsetHeight}px`;
    glider.style.transform = `translate(${activeBtn.offsetLeft}px, ${activeBtn.offsetTop}px)`;
    glider.classList.add("is-ready");
}

function initAnimatedInteractions() {
    const chartTabsBox = document.querySelector(".chart-tabs");
    const activeChartTab = chartTabsBox?.querySelector(".chart-tab.is-active");
    if (chartTabsBox && activeChartTab) {
        requestAnimationFrame(() => syncTabGlider(chartTabsBox, activeChartTab));
    }

    window.addEventListener("resize", () => {
        const curTab = document.querySelector(".chart-tabs .chart-tab.is-active");
        if (curTab) syncTabGlider(curTab.closest(".chart-tabs"), curTab);
    });

    document.querySelectorAll(".topbar-nav .nav-link").forEach(link => {
        link.addEventListener("click", () => {
            document.querySelectorAll(".topbar-nav .nav-link").forEach(n => n.classList.toggle("is-active", n === link));
        });
    });

    if (!prefersReducedMotion()) {
        document.addEventListener("mousemove", event => {
            const card = event.target?.closest?.(".kpi-card, .flow-node");
            if (!card) return;
            const rect = card.getBoundingClientRect();
            card.style.setProperty("--mx", `${event.clientX - rect.left}px`);
            card.style.setProperty("--my", `${event.clientY - rect.top}px`);
        }, { passive: true });
    }
}

document.querySelectorAll(".chart-tab").forEach(tab => {
    tab.addEventListener("click", () => {
        chartView = tab.dataset.view || "bitrate";
        pendingGraphAnimation = false;
        drawProgress = 1;
        document.querySelectorAll(".chart-tab").forEach(btn => {
            const active = btn === tab;
            btn.classList.toggle("is-active", active);
            btn.setAttribute("aria-pressed", active ? "true" : "false");
        });
        syncTabGlider(tab.closest(".chart-tabs"), tab);
        const wrap = canvas?.closest(".canvas-wrap");
        if (wrap) {
            wrap.classList.remove("is-swapping");
            void wrap.offsetWidth;
            wrap.classList.add("is-swapping");
        }
        const titles = {
            bitrate: "Bitrate & Network Timeline",
            buffer: "Playback Buffer Depth",
            stalls: "Cumulative Stall Time",
        };
        const titleEl = byId("timeline-title");
        if (titleEl) titleEl.textContent = titles[chartView] || titles.bitrate;
        const netLegend = byId("legend-network");
        if (netLegend) netLegend.hidden = chartView !== "bitrate";
        if (replay) {
            const activeSeries = seriesMap[chartView] || seriesMap.stalls;
            byId("identical-badge").hidden = !seriesAreIdentical(activeSeries.baseline, activeSeries.candidate);
        }
        draw();
    });
});

document.querySelectorAll(".preset-btn").forEach(btn => {
    btn.addEventListener("click", () => {
        document.querySelectorAll(".preset-btn").forEach(b => b.classList.toggle("is-active-preset", b === btn));
        stopAutoScrub();
        if (byId("clip") && btn.dataset.clip) byId("clip").value = btn.dataset.clip;
        if (byId("trace") && btn.dataset.trace) {
            byId("trace").value = btn.dataset.trace;
            syncTracePicker();
        }
        if (byId("mode") && btn.dataset.mode) byId("mode").value = btn.dataset.mode;
        if (byId("data-cap")) byId("data-cap").value = btn.dataset.cap || "";
        run(true);
    });
});

initAnimatedInteractions();

byId("scrub-play")?.addEventListener("click", toggleAutoScrub);
byId("scrub-prev")?.addEventListener("click", () => stepSegment(-1));
byId("scrub-next")?.addEventListener("click", () => stepSegment(1));
byId("scrub-diff")?.addEventListener("click", jumpToKeyDifference);

controls.addEventListener("submit", event => {
    event.preventDefault();
    document.querySelectorAll(".preset-btn").forEach(b => b.classList.remove("is-active-preset"));
    stopAutoScrub();
    run(true);
});

["clip", "trace", "mode"].forEach(id => {
    byId(id)?.addEventListener("change", syncSelectionStatus);
});
byId("data-cap")?.addEventListener("input", syncSelectionStatus);
slider.addEventListener("input", draw);
canvas.addEventListener("mousemove", handlePointerMove);
canvas.addEventListener("mouseleave", handlePointerLeave);
canvas.addEventListener("click", handleChartClick);
new ResizeObserver(draw).observe(canvas);
start();
