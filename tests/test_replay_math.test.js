const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

function loadReplayContext() {
    let code = fs.readFileSync(path.join(__dirname, "..", "web", "replay.js"), "utf8");
    code = code.replace(/new ResizeObserver\(draw\)\.observe\(canvas\);\s*start\(\);\s*$/, "");

    const elements = new Map();
    const makeEl = (id = "") => {
        if (id && elements.has(id)) return elements.get(id);
        const el = {
            id,
            classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } },
            setAttribute() {},
            addEventListener() {},
            append() {},
            prepend() {},
            replaceChildren() {},
            querySelector() { return makeEl(); },
            querySelectorAll() { return []; },
            closest() { return null; },
            getContext() {
                return {
                    setTransform() {}, clearRect() {}, fillText() {}, beginPath() {},
                    moveTo() {}, lineTo() {}, stroke() {}, save() {}, restore() {},
                    setLineDash() {}, arc() {}, fill() {}, measureText: () => ({ width: 20 }),
                };
            },
            getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 300 }),
            style: {},
            clientWidth: 800,
            clientHeight: 300,
            value: "0",
            max: "1",
            hidden: false,
            textContent: "",
            innerHTML: "",
            dataset: {},
        };
        if (id) elements.set(id, el);
        return el;
    };

    const sandbox = {
        document: {
            getElementById: id => makeEl(id),
            createElement: () => makeEl(),
            querySelector: () => makeEl(),
            querySelectorAll: () => [],
            addEventListener() {},
            documentElement: { style: { setProperty() {} }, scrollHeight: 1000 },
        },
        window: {
            addEventListener() {},
            matchMedia: () => ({ matches: false }),
            devicePixelRatio: 1,
            innerHeight: 900,
        },
        requestAnimationFrame: () => 1,
        cancelAnimationFrame: () => {},
        URLSearchParams,
        Math, Number, String, Array, Object, Boolean, Error,
        setTimeout, clearTimeout, setInterval, clearInterval,
        console,
    };

    const ctx = vm.createContext(sandbox);
    vm.runInContext(code, ctx);
    return { ctx, slider: makeEl("time") };
}

test("stepped buffer and bitrate series match policySnapshotAt without interpolation drift", () => {
    const { ctx } = loadReplayContext();
    const steps = [
        { index: 0, level: 1, quality: 60, kilobits: 3000, started_at: 0.0, finished_at: 1.5, buffer_s: 4.0, stall_s: 0.0 },
        { index: 1, level: 3, quality: 88, kilobits: 12000, started_at: 1.5, finished_at: 6.2, buffer_s: 8.0, stall_s: 0.0 },
        { index: 2, level: 2, quality: 75, kilobits: 6000, started_at: 8.5, finished_at: 11.1, buffer_s: 9.7, stall_s: 0.0 },
    ];
    const mockReplay = {
        levels: [300, 750, 1500, 3000, 6000],
        network: [[0, 2000]],
        baseline: { steps, playback_start: 6.2, ended_at: 20.8, summary: {} },
        candidate: { steps, playback_start: 6.2, ended_at: 20.8, summary: {}, explanations: [] },
    };
    ctx.__data = mockReplay;
    vm.runInContext("replay = __data; duration = 21;", ctx);

    const bufSeries = ctx.buildBufferSeries(steps, 21, 6.2);
    const bitSeries = ctx.buildBitrateSeries(steps, 21);
    ctx.__buf = bufSeries;
    vm.runInContext("seriesMap.buffer = { baseline: __buf, candidate: __buf };", ctx);

    for (let t = 0; t <= 20; t += 0.5) {
        const snap = ctx.policySnapshotAt("candidate", t);
        assert.equal(ctx.seriesValueAt(bufSeries, t, "buffer"), snap.buffer, `buffer mismatch at t=${t}`);
        const activeOrLast = steps.find(s => s.started_at <= t && s.finished_at > t)
            || steps.findLast(s => s.finished_at <= t);
        if (activeOrLast) {
            assert.equal(ctx.seriesValueAt(bitSeries, t, "bitrate"), mockReplay.levels[activeOrLast.level], `bitrate mismatch at t=${t}`);
        }
    }
});

test("stepSegment advances past steps whose started_at rounds down with toFixed(1)", () => {
    const { ctx, slider } = loadReplayContext();
    const steps = [
        { index: 0, level: 0, quality: 40, kilobits: 1200, started_at: 115.62, finished_at: 119.62, buffer_s: 12.0, stall_s: 0.0 },
        { index: 1, level: 2, quality: 75, kilobits: 6000, started_at: 119.62, finished_at: 123.62, buffer_s: 12.0, stall_s: 0.0 },
        { index: 2, level: 2, quality: 75, kilobits: 6000, started_at: 123.62, finished_at: 125.02, buffer_s: 14.6, stall_s: 0.0 },
    ];
    const mockReplay = {
        levels: [300, 750, 1500, 3000, 6000],
        network: [[0, 2000]],
        baseline: { steps: steps.map(s => ({ ...s, level: 3 })), playback_start: 4.0, ended_at: 139.62, summary: {} },
        candidate: { steps, playback_start: 4.0, ended_at: 139.62, summary: {}, explanations: [] },
    };
    ctx.__data = mockReplay;
    vm.runInContext("replay = __data; duration = 140;", ctx);

    ctx.jumpToKeyDifference();
    const firstVal = Number(slider.value);
    assert.ok(firstVal >= steps[0].started_at && firstVal < steps[0].finished_at);

    ctx.stepSegment(1);
    const secondVal = Number(slider.value);
    assert.ok(secondVal > firstVal, `expected secondVal (${secondVal}) > firstVal (${firstVal})`);
    assert.ok(secondVal >= steps[1].started_at && secondVal < steps[1].finished_at);

    ctx.stepSegment(1);
    const thirdVal = Number(slider.value);
    assert.ok(thirdVal > secondVal, `expected thirdVal (${thirdVal}) > secondVal (${secondVal})`);
    assert.ok(thirdVal >= steps[2].started_at && thirdVal < steps[2].finished_at);
});
