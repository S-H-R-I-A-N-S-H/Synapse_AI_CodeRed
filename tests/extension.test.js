import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const EXT_DIR = path.join(ROOT, "extension");

function readPngDimensions(filePath) {
  const buf = fs.readFileSync(filePath);
  assert.equal(buf.subarray(0, 8).toString("hex"), "89504e470d0a1a0a", `${filePath} must be a PNG`);
  assert.equal(buf.subarray(12, 16).toString("ascii"), "IHDR", `${filePath} missing IHDR`);
  return {
    width: buf.readUInt32BE(16),
    height: buf.readUInt32BE(20),
  };
}

test("manifest.json conforms to MV3 shell requirements and all paths exist", () => {
  const manifestPath = path.join(EXT_DIR, "manifest.json");
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));

  assert.equal(manifest.manifest_version, 3);
  assert.equal(manifest.name, "Smart Streaming Sim");
  assert.deepEqual(manifest.permissions, ["storage"]);
  assert.equal(manifest.host_permissions, undefined, "must have no host_permissions");

  assert.ok(manifest.action && typeof manifest.action === "object");
  assert.equal(manifest.action.default_popup, undefined, "action must have no popup");

  assert.ok(manifest.background?.service_worker);
  const workerPath = path.join(EXT_DIR, manifest.background.service_worker);
  assert.ok(fs.existsSync(workerPath), "background service worker must exist");

  for (const size of ["16", "48", "128"]) {
    const iconRel = manifest.icons?.[size];
    const actionIconRel = manifest.action.default_icon?.[size];
    assert.ok(iconRel, `icons.${size} required`);
    assert.equal(actionIconRel, iconRel, `action.default_icon.${size} matches icons.${size}`);
    const fullPath = path.join(EXT_DIR, iconRel);
    assert.ok(fs.existsSync(fullPath), `${iconRel} must exist`);
    const dims = readPngDimensions(fullPath);
    assert.deepEqual(dims, { width: Number(size), height: Number(size) });
  }
});

test("background.js opens app/index.html with chrome.tabs.create and handles YouTube LAVA bridge", async () => {
  const bgSource = fs.readFileSync(path.join(EXT_DIR, "background.js"), "utf8");
  assert.match(bgSource, /chrome\.action\.onClicked\.addListener/);
  assert.match(bgSource, /chrome\.runtime\.onMessage\.addListener/);
  assert.match(bgSource, /EVALUATE_LAVA/);
  assert.match(bgSource, /RUN_YT_SIMULATION/);
  assert.match(bgSource, /OPEN_SIMULATOR_FROM_YOUTUBE/);
  assert.match(bgSource, /chrome\.tabs\.create/);
  assert.match(bgSource, /app\/index\.html/);
  assert.ok(fs.existsSync(path.join(EXT_DIR, "app", "index.html")));

  const manifest = JSON.parse(fs.readFileSync(path.join(EXT_DIR, "manifest.json"), "utf8"));
  assert.ok(Array.isArray(manifest.content_scripts) && manifest.content_scripts.length >= 1);
  assert.ok(Array.isArray(manifest.web_accessible_resources) && manifest.web_accessible_resources.length >= 1);
  assert.deepEqual(manifest.web_accessible_resources[0].matches, ["https://www.youtube.com/*", "https://m.youtube.com/*"]);
  const ytScript = manifest.content_scripts[0].js[0];
  assert.ok(fs.existsSync(path.join(EXT_DIR, ytScript)), `${ytScript} must exist`);
  const ytSource = fs.readFileSync(path.join(EXT_DIR, ytScript), "utf8");
  assert.doesNotMatch(ytSource, /innerHTML|outerHTML|insertAdjacentHTML|eval\(/);
  assert.match(ytSource, /RUN_YT_SIMULATION/);
  assert.match(ytSource, /OPEN_SIMULATOR_FROM_YOUTUBE/);

  const prevChrome = globalThis.chrome;
  const prevFetch = globalThis.fetch;
  try {
    globalThis.chrome = { runtime: { getURL: (rel) => path.join(EXT_DIR, rel) } };
    globalThis.fetch = async (filePath) => ({
      ok: true,
      status: 200,
      text: async () => fs.readFileSync(filePath, "utf8"),
    });
    const { runYoutubeSimulationRequest } = await import("../extension/background.js");
    const simRes = await runYoutubeSimulationRequest({
      traceName: "mobile",
      clipName: "football",
      mode: "balanced",
      dataCapMb: 80,
      injectDrop: true,
    });
    assert.equal(simRes.ok, true);
    assert.equal(simRes.runA.steps.length, 150);
    assert.equal(simRes.runB.steps.length, 150);
    assert.equal(simRes.explanationsB.length, 150);
    assert.ok(simRes.runB.summary.transferred_mb <= 80.0 + 1e-6);
    assert.ok(simRes.netCurve.length >= 100);
  } finally {
    globalThis.chrome = prevChrome;
    globalThis.fetch = prevFetch;
  }
});

test("app/index.html is MV3 CSP-compliant with no inline scripts, handlers, or CDNs", () => {
  const html = fs.readFileSync(path.join(EXT_DIR, "app", "index.html"), "utf8");
  assert.doesNotMatch(html, /https?:\/\//i, "no external CDN or remote URLs");
  assert.doesNotMatch(html, /\son[a-z]+\s*=/i, "no inline event handlers");

  // Every <script> tag must have a src attribute and empty body.
  const scriptTags = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)];
  assert.equal(scriptTags.length, 1);
  assert.match(scriptTags[0][1], /type="module"/);
  assert.match(scriptTags[0][1], /src="\.\/app\.js"/);
  assert.equal(scriptTags[0][2].trim(), "", "no inline script content");

  // Referenced local assets exist.
  assert.ok(fs.existsSync(path.join(EXT_DIR, "app", "styles.css")));
  assert.ok(fs.existsSync(path.join(EXT_DIR, "app", "app.js")));

  // Required controls, summary area, preview panel, chart area, device & VMAF & compare views exist.
  for (const id of [
    "clip-select",
    "trace-select",
    "policy-a-select",
    "policy-b-select",
    "device-select",
    "device-assumption",
    "run-btn",
    "inject-drop-btn",
    "trace-upload",
    "vmaf-upload",
    "vmaf-clear-btn",
    "quality-source-badge",
    "summary-cards",
    "summary-body",
    "scatter-svg",
    "preview-a",
    "preview-b",
    "wipe-slider",
    "tank-a-wave",
    "tank-b-wave",
    "timeline-canvas",
    "timeline-svg",
    "play-btn",
    "pause-btn",
    "prev-event-btn",
    "next-event-btn",
    "time-slider",
    "compare-table",
    "compare-body",
    "export-csv-btn",
    "data-cap-input",
    "presets-group",
    "telemetry-grid",
    "health-pill",
    "lava-flowchart",
    "lava-explainer",
    "analysis-content",
    "jump-diff-btn",
    "video-upload",
    "video-reset-btn",
    "video-status",
    "sim-video-a",
    "sim-video-b",
    "youtube-session-banner",
    "yt-banner-text",
    "yt-banner-clear",
  ]) {
    assert.ok(html.includes(`id="${id}"`), `Missing element #${id}`);
  }
  assert.ok(html.includes("Illustration, not real video"), "Missing preview disclaimer");
  assert.ok(html.includes("modeling assumptions"), "Missing device assumption disclosure");

  const appJs = fs.readFileSync(path.join(EXT_DIR, "app", "app.js"), "utf8");
  assert.doesNotMatch(appJs, /innerHTML|outerHTML|insertAdjacentHTML/, "must render user text with textContent only");
  assert.match(appJs, /lava_balanced/);
  assert.match(appJs, /lava_live/);
  assert.match(appJs, /lava_saver/);
  assert.match(appJs, /imported VMAF/);
  assert.match(appJs, /proxy/);
  for (const listenerTarget of ["clipSelect", "traceSelect", "policyASelect", "policyBSelect", "deviceSelect"]) {
    assert.match(appJs, new RegExp(`${listenerTarget}\\.addEventListener\\(["']change["']`), `${listenerTarget} must cancel/rerun on change`);
  }
  const stylesCss = fs.readFileSync(path.join(EXT_DIR, "app", "styles.css"), "utf8");
  assert.match(stylesCss, /min-width:\s*0/, "grid items must set min-width: 0 to prevent horizontal overflow");
  assert.match(stylesCss, /prefers-reduced-motion:\s*reduce/, "must honor prefers-reduced-motion");
});

test("all ES module imports and relative data fetch URLs resolve on disk", () => {
  const appDir = path.join(EXT_DIR, "app");
  const appSource = fs.readFileSync(path.join(appDir, "app.js"), "utf8");

  // Check static ES module imports in app.js and engine/*.js.
  for (const [dir, source] of [
    [appDir, appSource],
    ...fs
      .readdirSync(path.join(EXT_DIR, "engine"))
      .filter((f) => f.endsWith(".js"))
      .map((f) => [
        path.join(EXT_DIR, "engine"),
        fs.readFileSync(path.join(EXT_DIR, "engine", f), "utf8"),
      ]),
  ]) {
    const imports = [...source.matchAll(/from\s+["']([^"']+)["']/g)];
    for (const [, spec] of imports) {
      assert.ok(spec.startsWith("."), `Expected relative ES module import, got ${spec}`);
      const resolved = path.resolve(dir, spec);
      assert.ok(fs.existsSync(resolved), `Broken import ${spec} from ${dir}`);
    }
  }

  // Verify bundled relative fetch URLs from app/ resolve to real files.
  assert.match(appSource, /\.\.\/data\/clips\.json/);
  assert.match(appSource, /\.\.\/data\/training-ground\.mp4/);
  assert.match(appSource, /\.\.\/data\/traces\/\$\{name\}\.csv/);
  assert.ok(fs.existsSync(path.resolve(appDir, "../data/clips.json")));
  assert.ok(fs.existsSync(path.resolve(appDir, "../data/training-ground.mp4")));
  for (const name of ["mobile", "home", "evening"]) {
    assert.ok(fs.existsSync(path.resolve(appDir, `../data/traces/${name}.csv`)));
  }

  // Verify engine/ stays pure (no DOM or chrome.* or fetch).
  for (const file of fs.readdirSync(path.join(EXT_DIR, "engine"))) {
    const src = fs.readFileSync(path.join(EXT_DIR, "engine", file), "utf8");
    assert.doesNotMatch(src, /\b(document|window|fetch)\b|chrome\./, `${file} must remain pure`);
  }
});
