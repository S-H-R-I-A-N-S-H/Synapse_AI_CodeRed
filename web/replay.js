const byId = id => document.getElementById(id);
const controls = byId("controls");
const canvas = byId("chart");
const context = canvas.getContext("2d");
const slider = byId("time");
const policies = [["baseline", "#81bcf5"], ["candidate", "#b9e482"]];
let replay;
let duration;

const metrics = [
    ["Estimated picture quality / 100", "quality", value => value.toFixed(2)],
    ["Data used (MB)", "transferred_mb", value => value.toFixed(2)],
    ["Estimated quality per MB", "quality_per_mb", value => value.toFixed(3)],
    ["Time stalled (%)", "rebuffer_ratio", value => (value * 100).toFixed(2)],
    ["Reported startup (s)", "startup_s", value => value.toFixed(2)],
];

async function request(query = "") {
    const response = await fetch("/replay" + query);
    const data = await response.json();
    if (!response.ok) throw new Error(data.error);
    return data;
}

function draw() {
    if (!replay) return;
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    const ratio = window.devicePixelRatio || 1;
    canvas.width = width * ratio;
    canvas.height = height * ratio;
    context.scale(ratio, ratio);
    context.font = "12px ui-monospace, monospace";
    const left = 47, right = width - 12;
    const x = time => left + (right - left) * time / duration;
    const all = policies.flatMap(([key]) => replay[key].steps);
    const networkMax = Math.max(...replay.network.map(([, rate]) => rate));
    const bufferMax = Math.max(1, ...all.map(step => step.buffer_s));
    const rateMax = Math.max(...replay.levels);
    const tracks = [
        ["Bandwidth (kbps)", networkMax.toFixed(0), networkMax],
        ["Buffer at segment arrival (s)", bufferMax.toFixed(0), bufferMax],
        ["Selected bitrate (kbps)", String(rateMax), rateMax],
    ];
    const trackTop = row => 19 + row * 96;
    const y = (row, value) => trackTop(row) + 62 * (1 - value / tracks[row][2]);

    tracks.forEach(([label, peak], row) => {
        context.fillStyle = "#dae3e7";
        context.fillText(label, left, trackTop(row) - 5);
        context.fillText(peak, 0, trackTop(row) + 10);
        context.fillText("0", 0, y(row, 0));
        context.strokeStyle = "#354653";
        context.strokeRect(left, trackTop(row), right - left, 62);
    });

    function line(points, row, color, dashed = false) {
        context.beginPath();
        context.strokeStyle = color;
        context.setLineDash(dashed ? [5, 4] : []);
        points.forEach(([time, value], index) => {
            if (index) context.lineTo(x(time), y(row, value));
            else context.moveTo(x(time), y(row, value));
        });
        context.stroke();
        context.setLineDash([]);
    }
    const network = replay.network.filter(([time]) => time <= duration);
    const bandwidth = network.flatMap(([time, rate], index) => [
        [time, rate], [network[index + 1]?.[0] ?? duration, rate],
    ]);
    line(bandwidth, 0, "#e0bd74");

    for (const [key, color] of policies) {
        const steps = replay[key].steps;
        const dashed = key === "candidate";
        line([[0, 0], ...steps.map(step => [step.finished_at, step.buffer_s])], 1, color, dashed);
        line(steps.flatMap(step => {
            const rate = replay.levels[step.level];
            return [[step.started_at, rate], [step.finished_at, rate]];
        }), 2, color, dashed);
        context.fillStyle = "#ff9785";
        for (const step of steps.filter(step => step.stall_s > 0)) {
            context.fillRect(x(step.finished_at), y(1, 0) + (dashed ? 6 : 1), 2, 4);
        }
    }
    const cursor = Number(slider.value);
    context.strokeStyle = "#e8e9e1";
    context.beginPath();
    context.moveTo(x(cursor), trackTop(0));
    context.lineTo(x(cursor), y(2, 0));
    context.stroke();
    context.fillStyle = "#dae3e7";
    context.fillText("0 s", left, 300);
    context.textAlign = "right";
    context.fillText(duration.toFixed(0) + " s", right, 300);
    context.textAlign = "start";

    const rate = network.findLast(([time]) => time <= cursor)?.[1];
    const details = policies.map(([key]) => {
        const steps = replay[key].steps;
        const current = steps.find(step => step.finished_at > cursor);
        const last = steps.findLast(step => step.finished_at <= cursor);
        const selection = current ? replay.levels[current.level] + " kbps" : "downloads complete";
        const stall = last?.stall_s ? ", " + last.stall_s.toFixed(1) + " s stall" : "";
        return key + " " + selection + ", last arrival buffer " + (last?.buffer_s ?? 0).toFixed(1) + " s" + stall;
    });
    byId("readout").textContent = cursor.toFixed(1) + " s · " + rate + " kbps network · " + details.join(" · ");
}

async function run() {
    const button = controls.querySelector("button");
    button.disabled = true;
    byId("status").textContent = "Running replay…";
    try {
        const query = new URLSearchParams({clip: byId("clip").value, trace: byId("trace").value});
        replay = await request("?" + query);
        duration = Math.ceil(Math.max(...policies.map(([key]) => replay[key].ended_at)));
        slider.max = duration;
        slider.value = 0;
        const rows = metrics.map(([label, field, format]) => {
            const row = document.createElement("tr");
            const name = document.createElement("th");
            name.scope = "row";
            name.textContent = label;
            row.append(name);
            for (const [key] of policies) row.insertCell().textContent = format(replay[key].summary[field]);
            return row;
        });
        byId("metrics").replaceChildren(...rows);
        byId("results").hidden = false;
        byId("status").textContent = replay.baseline.steps.length + " segments replayed for each policy.";
        draw();
    } catch (error) {
        replay = undefined;
        byId("results").hidden = true;
        byId("status").textContent = "Replay unavailable. " + error.message;
    } finally {
        button.disabled = false;
    }
}

async function start() {
    try {
        const options = await request();
        for (const [id, values, initial] of [
            ["clip", options.clips, "football"], ["trace", options.traces, "mobile"],
        ]) {
            byId(id).replaceChildren(...values.map(value => new Option(value, value)));
            if (values.includes(initial)) byId(id).value = initial;
        }
        await run();
    } catch (error) {
        byId("status").textContent = "Could not load the replay menu. " + error.message;
    }
}
controls.addEventListener("submit", event => {
    event.preventDefault();
    run();
});
slider.addEventListener("input", draw);
new ResizeObserver(draw).observe(canvas);
start();
